# Dados da operação no Supabase

Como os dados de vendas, estoque, cardápio e financeiro saem do `localStorage` de um aparelho e passam a ficar no Supabase, iguais em todos os aparelhos da empresa. As regras de cálculo são as mesmas de [REGRAS-FINANCEIRAS.md](REGRAS-FINANCEIRAS.md): nenhuma foi alterada.

## Como funciona

- **Uma fonte por vez.** O campo `configuracoes.fonte`, no banco, diz onde a empresa grava: `local` (cada aparelho, como antes) ou `supabase` (todos juntos). O app nunca grava nos dois. Em modo `local` o banco recusa operações; em modo `supabase` ele recusa importações.
- **O app calcula, o banco confere.** A operação é calculada pelas funções da P1. Só os registros alterados vão para o banco, em uma transação (`aplicar_operacao`). O banco refaz saldo e custo médio de cada movimento, baixa pela ficha técnica, totais, soma do rateio, pagamentos e CMV. Qualquer diferença desfaz tudo.
- **Dois aparelhos ao mesmo tempo.** Cada gravação leva o número da última mudança conhecida (`revisao`). Se outro aparelho gravou antes, o app busca as novidades e refaz a operação sobre os dados novos.
- **Conexão ruim.** Cada operação tem uma chave única: reenviar não duplica. Sem confirmação, o app avisa e confere sozinho quando a conexão voltar.
- **Sincronização.** As telas buscam novidades a cada 15 segundos e ao voltar para o app. Se você estiver digitando, aparece “Atualizar tela” em vez de apagar o que digitou.

## Banco

| Migration | O que faz |
|---|---|
| `20261211000100_auth_multiusuario.sql` | já aplicada: login, empresas, papéis |
| `20261212000100_dados_operacionais.sql` | tabelas, relacionamentos, histórico congelado, RLS |
| `20261212000200_operacoes_transacionais.sql` | gravação transacional, leitura, importação, corte |

A chave de cada tabela é `(organizacao_id, id)` e toda referência usa o par: um registro não consegue apontar para outra empresa.

| Tabela | Conteúdo | owner | gerente | estoque | caixa |
|---|---|---|---|---|---|
| `configuracoes` | nome, tema, meta, modo, revisão | lê | lê | lê | lê |
| `fornecedores` | fornecedores | lê | lê | lê | — |
| `insumos` | saldo e custo médio | lê | lê | lê | lê |
| `fichas_tecnicas`, `ficha_ingredientes`, `produtos` | cardápio | lê | lê | — | lê |
| `producoes` | produções | lê | lê | — | — |
| `movimentos_estoque` | compras, consumos, perdas, ajustes, estornos | lê | lê | lê | — |
| `vendas`, `venda_itens`, `venda_pagamentos` | vendas e CMV congelado | lê | lê | — | lê |
| `lancamentos`, `lancamento_pagamentos`, `lancamento_reembolsos` | receitas, despesas, contas, pagamentos | lê | lê | só compras | só vendas |
| `operacoes` | histórico e idempotência | lê | lê | — | — |
| `importacoes` | importações e conciliações | lê | — | — | — |

**Ninguém escreve direto nas tabelas**, nem o owner: toda gravação passa pelas funções, que conferem empresa e papel. O caixa só registra vendas. O estoque só cadastra insumos e fornecedores, registra compras, perdas, ajustes e estornos. O gerente faz tudo, menos configurações, importação e mudança de modo.

## Passo a passo da migração definitiva

Faça com a loja parada, no aparelho que tem os **dados verdadeiros**, entrando como proprietário.

**Antes de ativar, todos os aparelhos precisam estar com esta versão do app e no mesmo endereço.** A versão antiga não conhece o modo `supabase` e continuaria gravando só no aparelho. Os dados locais também são separados por endereço: se a loja usa um site publicado, `localhost` não enxerga esses dados. Nesse caso, exporte o backup lá e use-o como origem no passo 3.

1. **Prepare o banco.** No Supabase, abra *SQL Editor* → *New query* e rode, nesta ordem, o conteúdo inteiro de:
   1. `supabase/migrations/20261212000100_dados_operacionais.sql`
   2. `supabase/migrations/20261212000200_operacoes_transacionais.sql`
   Rode cada arquivo inteiro, sem nenhum trecho selecionado (com texto selecionado, o painel executa só a seleção). Cada um é uma transação: se der erro, nada dele fica gravado. Não são repetíveis: rodar de novo um arquivo já aplicado para com “already exists”, sem mudar nada.
2. **Teste o banco.** Rode `supabase/tests/dados_teste.sql`. A última linha precisa ser `OK: … verificações dos dados operacionais passaram`. O teste termina em `ROLLBACK` e não deixa nada gravado. O painel pode avisar sobre “destructive operations”: são comandos que o teste executa para provar que o banco os recusa, e uma alteração temporária que o `ROLLBACK` desfaz. **Se aparecer `FALHOU` ou qualquer erro, pare aqui** e guarde a mensagem.
3. No app, abra **Mais → Migração para o Supabase** e siga os passos da tela:
   1. **Backup**: baixa dois arquivos e testa a restauração. Guarde fora do aparelho.
   2. **Análise**: mostra o que será importado, o que foi rejeitado e por quê, e o que merece conferência.
   3. **Importação**: tudo ou nada. Pode repetir.
   4. **Conciliação**: lê de volta e compara cada registro, DRE, caixa, CMV, estoque e contas, no total e por mês. Baixe o relatório.
   5. **Ativação**: só libera com a conciliação aprovada e sem nenhuma diferença.
4. **Confira nos outros aparelhos**: abra o app e compare as telas. Eles passam ao novo modo sozinhos em até um minuto, ou ao recarregar.

### O que a importação não faz

Não recalcula histórico, não cria conta a pagar para compra antiga, não inventa pagamento, custo ou data, e não corrige registro inconsistente: ele é **rejeitado** com o motivo, junto com os que dependem dele, e a ativação fica bloqueada. Ids antigos que não são UUID viram sempre o mesmo UUID, e o original fica guardado em `extras.idOriginal`.

## Como voltar atrás (rollback)

**Antes de ativar**: não há o que desfazer. O app continua no modo local.

**Depois de ativar**: *Mais → Migração para o Supabase → Voltar ao modo local*. O app baixa um backup do que está no Supabase, testa, grava esses dados neste aparelho (guardando a cópia anterior) e só então muda o modo. Se algo falhar no meio, ou se outro aparelho gravar durante a cópia, a empresa continua no Supabase e o app pede para tentar de novo. Use **só esse aparelho** depois: os outros têm dados antigos. Para migrar de novo, repita os passos; se a análise apontar registros diferentes, marque *Substituir no banco pela versão deste aparelho*.

**Voltar à versão anterior do código**: primeiro volte ao modo local pelo app. Depois use a tag `backup/pre-migracao-79d7ff0`. Não use a versão antiga com a empresa em modo `supabase`: ela não conhece esse modo e gravaria só no aparelho.

## Testar no computador e no celular

1. **Computador**: abra a pasta com o *Live Server* do VS Code e entre no endereço que ele mostrar.
2. **Celular na mesma rede Wi-Fi**: descubra o IP do computador (`ipconfig`, linha IPv4) e abra `http://IP:PORTA` no celular, com a mesma porta. Se não abrir, o firewall do Windows está bloqueando a porta na rede privada. Nesse endereço sem HTTPS não há instalação como aplicativo nem uso offline; o login por senha funciona.
3. Entre nos dois com a **mesma empresa** e faça, depois da ativação:

| Teste | Esperado |
|---|---|
| Cadastrar um insumo no computador | aparece no celular em até 15 segundos |
| Vender no celular | estoque, DRE e caixa mudam no computador |
| Recarregar a página nos dois | nada se perde |
| Tocar duas vezes em “Finalizar venda” | uma venda só |
| Vender nos dois ao mesmo tempo | duas vendas, números seguidos, estoque correto |
| Desligar o Wi-Fi e tentar vender | mensagem “Sem resposta”; ao voltar, o app diz se gravou |
| Entrar como caixa | só Vender e Mais |

Estes testes gravam de verdade na empresa em que você entrou. Para não sujar a operação, faça com lançamentos reais do dia ou cancele os de teste.

## Testes automáticos

- `node --test`: regras financeiras, tradução dos registros, dois aparelhos, quedas de conexão, importação, conciliação e retorno. O banco aqui é um **simulador**; ele lê das migrations as colunas que não podem mudar, mas não substitui o PostgreSQL.
- `supabase/tests/dados_teste.sql`: no PostgreSQL de verdade, com os mesmos pacotes que o app envia. Gerado por `node supabase/tests/gerar_dados_teste.mjs`.

## Limitações

- Com a empresa no Supabase é preciso internet para **abrir** o app e para **gravar**. Com a página já aberta, dá para consultar o que foi carregado.
- O banco confere a soma do rateio do desconto, mas não a distribuição centavo a centavo entre os itens. Também não limita desconto por papel nem exige que o cancelamento com devolução traga o reembolso: essas regras estão só no app.
- *Substituir no banco pela versão deste aparelho* grava por cima do banco e não guarda a versão anterior. Só use no aparelho em que o retorno ao modo local foi feito.
- Quem já gravou operações não pode ser apagado em *Authentication → Users* (o banco preserva o autor). Desative a pessoa em Usuários.
- As migrations rodadas no SQL Editor não entram no histórico do Supabase CLI. Antes de um `supabase db push`, marque as três como aplicadas com `supabase migration repair --status applied`. Depois de aplicadas, não edite estes arquivos: toda correção vai em uma migration nova.
- O caixa lê o custo médio dos insumos, porque a venda congela o CMV no aparelho.
- O app carrega todo o histórico ao abrir. Com muitos milhares de vendas, será preciso carregar por período.
- Dados que existem só em outros aparelhos não são juntados: escolha o aparelho certo antes de importar.
- Com os dados no Supabase, “Restaurar backup” fica desligado, porque substituiria os dados de todos.
