# W Burger – Sistema de gestão

Sistema completo para uma hamburgueria artesanal. Roda no navegador.

- **Login e usuários ficam no Supabase** (e-mail e senha, papéis Proprietário, Gerente, Estoque e Caixa, uma empresa por conta). É preciso internet para entrar. Veja [SUPABASE.md](SUPABASE.md) para configurar.
- **Os dados de operação (vendas, estoque, cardápio, financeiro) têm dois modos**, escolhidos pela empresa: *local* (no `localStorage` de cada aparelho, sem sincronização) ou *Supabase* (os mesmos dados em todos os aparelhos). A empresa começa no modo local; a passagem é feita pelo proprietário em **Mais → Migração para o Supabase**. Veja [MIGRACAO-SUPABASE.md](MIGRACAO-SUPABASE.md).

O sistema **não vem com dados de exemplo**. Tudo o que aparece nas telas foi cadastrado pelo usuário.

---

## O que o sistema faz

| Área | Para quê serve |
| --- | --- |
| **Início** | Resumo do dia e do período escolhido: vendas, faturamento líquido, CMV, lucro bruto, caixa, resultado (DRE), alertas, estoque, compras recentes e mais vendidos. |
| **Estoque** | Insumos, compras com custo médio e situação do pagamento (à vista, pendente ou parcial), perdas, inventário físico e histórico de movimentações com estorno. |
| **Cardápio** | Fichas técnicas, produtos vendáveis e produção de preparos em lote. |
| **Vender** | Carrinho, desconto em R$ ou %, pagamento dividido entre formas, troco, baixa automática de estoque e histórico de vendas com cancelamento. |
| **Financeiro** | Fluxo de caixa (pagamentos efetivos), contas a pagar/receber com pagamentos parciais, lançamentos e resumo por categoria. |
| **Fornecedores** | Contatos e resumo das compras vinculadas a cada fornecedor. |
| **Relatórios** | DRE gerencial (operação, juros e o que fica fora do resultado), CMV, ticket médio, produtos mais vendidos, formas de pagamento, estoque e exportação CSV. |
| **Configurações** | Nome, tema, meta de CMV, backup/restauração, diagnóstico do armazenamento e histórico de alterações. |

### Regras importantes (para os números serem confiáveis)

1. **Todo estoque muda por uma movimentação rastreável.** Compra, perda, produção, venda, ajuste e estorno ficam no histórico.
2. **Nada é apagado.** Um erro vira estorno ou cancelamento, com motivo. O lançamento original continua visível.
3. **Custo médio ponderado.** Cada compra recalcula o custo médio do insumo. As saídas usam o custo médio do momento. Um estorno devolve (ou retira) exatamente o valor histórico do movimento original, nunca o custo atual.
4. **Venda consome os insumos da ficha técnica.** O CMV da venda é congelado no momento em que ela é registrada; mudanças futuras de preço não alteram o passado.
5. **Produto sem ficha** (bebida, revenda) usa o custo informado no cadastro e não baixa insumos.
6. **Produção** é só para fichas do tipo “Preparo (vira insumo)”, como molhos e blends. Produzir consome os insumos da ficha e dá entrada no insumo de saída. Itens do cardápio consomem insumos diretamente na venda, sem precisar produzir antes. Cada unidade vendida consome **uma porção** da ficha (quantidade da receita ÷ rendimento). Uma produção errada é desfeita em **Cardápio → Produção → Cancelar produção**, que estorna tudo de uma vez.
7. **Estoque negativo** exige autorização e justificativa, que ficam registradas na movimentação.
8. **Compra de insumo não é despesa.** Ela vira estoque e gera uma conta a pagar. O caixa só diminui quando o pagamento é registrado (à vista, parcial ou depois). O custo aparece no CMV quando o insumo é vendido. Despesas operacionais (aluguel, gás, energia etc.) são lançadas no Financeiro.
9. **Cancelar venda** devolve o estoque por estorno, marca a venda como cancelada e cancela a receita financeira vinculada.
10. **Movimentos de venda ou de produção não são estornados sozinhos** no Histórico: corrija pelo cancelamento da venda ou da produção.
11. **Faturamento não é lucro, e caixa não é lucro.** Aporte, empréstimo, pagamento de principal e transferência entre contas não entram no resultado; juros aparecem separados. Veja [REGRAS-FINANCEIRAS.md](REGRAS-FINANCEIRAS.md).
12. **Dinheiro é calculado em centavos inteiros.** Desconto é rateado entre os itens sem perder nem criar centavos; os pagamentos de uma venda precisam somar exatamente o total (troco só em dinheiro).

---

## Primeiros passos (roteiro para quem está começando)

1. **Configurações → Hamburgueria:** coloque o nome do seu negócio.
2. **Estoque → Insumos → Novo insumo:** cadastre pão, blend, queijo, molho, embalagem etc.
   - Escolha como o insumo é medido: peso (g), volume (ml) ou unidade (un).
   - Informe a unidade de compra (kg, L, un ou embalagem) e o estoque mínimo.
3. **Estoque → Compras:** registre a primeira compra com o valor total pago. O custo médio é calculado sozinho.
4. **Cardápio → Fichas técnicas:** crie a receita do hambúrguer com a quantidade de cada insumo e o rendimento (porções).
5. **Cardápio → Produtos:** cadastre o item vendável, o preço e vincule a ficha técnica.
   - Para bebida ou revenda, não vincule ficha e informe o custo unitário.
6. **Vender:** adicione os produtos, escolha o pagamento e finalize. O estoque e o financeiro são atualizados.
7. **Relatórios:** acompanhe receita, CMV, lucro e produtos mais vendidos.
8. **Configurações → Backup:** baixe um backup toda semana.

> Dica: cadastre primeiro os insumos e as compras. Sem custo de insumo, a ficha mostra “sem custo” e o CMV fica incompleto.

---

## Como abrir o sistema

O app precisa ser servido por um endereço web. **Não funciona clicando duas vezes no `index.html`**, porque os módulos JavaScript são bloqueados pelo navegador em `file://`.

### No computador (teste)

Na pasta do projeto, com Python instalado:

```bash
python3 -m http.server 8080
```

Abra `http://localhost:8080`.

Antes, configure o login (uma vez): copie `.env.example` para `.env`, preencha a URL e a chave **anon** do Supabase e rode `node scripts/gerar-config.mjs`. Sem isso o app mostra a tela “Login ainda não configurado”. Passo a passo em [SUPABASE.md](SUPABASE.md).

Alternativa sem Python: use a extensão “Live Server” do VS Code ou qualquer servidor estático.

### No celular (recomendado)

Publique a pasta em um serviço gratuito com HTTPS:

- GitHub Pages
- Netlify
- Cloudflare Pages

Depois abra o endereço no celular e use **“Adicionar à tela inicial”**. A instalação como app (PWA) exige HTTPS.

---

## Backup e segurança dos dados

- No **modo local**, os dados ficam somente neste aparelho e neste endereço: limpar os dados do navegador apaga o app. No **modo Supabase**, ficam no banco da empresa; o backup em arquivo continua disponível como cópia extra, e a restauração de arquivo fica desligada.
- **Baixe um backup toda semana** em Configurações e guarde o arquivo fora do celular (e-mail, nuvem ou pendrive).
- O backup é um arquivo JSON com todos os cadastros, movimentações, vendas e lançamentos.
- Ao restaurar, o sistema valida o arquivo, mostra uma prévia com as quantidades, exige um segundo toque de confirmação e guarda automaticamente uma cópia dos dados atuais antes de substituir. Também é possível baixar um backup dos dados atuais antes da restauração.
- Se o arquivo de dados ficar corrompido, o app entra em **modo de recuperação**: permite baixar o arquivo com problema, restaurar um backup ou começar do zero, sem apagar o original.
- Duas abas abertas ao mesmo tempo são compatíveis: cada alteração relê o armazenamento antes de gravar. Se outra aba gravou dados de uma versão mais nova do app, ou se os dados salvos estiverem danificados, a gravação é interrompida (nada é sobrescrito) e o app pede para recarregar ou entra em modo de recuperação.
- O limite do `localStorage` muda de navegador para navegador. O app **mede a capacidade real** ao abrir, avisa a partir de 70% de uso e, acima de 90%, **para de gravar** para proteger os dados (nada é apagado para liberar espaço). Baixe um backup assim que o aviso aparecer.
- **Configurações → Diagnóstico de rendimento** lista vendas antigas que baixaram estoque a mais (versões anteriores ignoravam o rendimento da ficha). Corrija com uma contagem física em Estoque → Inventário.

---

## Testes

Os cálculos ficam em `js/calculations/` e são funções puras, testadas com o test runner do Node.js.

```bash
node --test
```

Precisa do **Node.js 20 ou mais novo**. Os testes cobrem:

- armazenamento, validação, migração, backup, restauração, dados corrompidos, duas abas e armazenamento cheio;
- conversões de unidade, custo médio, perdas, inventário, estorno e estoque negativo;
- fichas técnicas, custo por porção, produtos, margem e produção de preparos;
- vendas, CMV, desconto, estoque insuficiente, cancelamento e financeiro vinculado;
- lançamentos financeiros, filtros por período, pendências e cancelamento;
- DRE gerencial, fluxo de caixa, compras a pagar, pagamentos parciais, rateio de desconto, pagamento dividido, precisão em centavos e preservação de dados antigos (Fase P1);
- perdas como despesa operacional, cancelamento com reembolso, devolução parcial e casos extremos do custo médio (revisão da P1);
- autenticação no navegador: recusa da chave service_role, permissões por papel, vínculo dos dados locais à empresa, mensagens de erro em português e validação dos campos;
- dados no Supabase: tradução dos registros sem perda, dois aparelhos, quedas de conexão, importação, conciliação e retorno ao modo local (com um simulador do banco).

A segurança do banco (RLS) é testada no próprio Supabase com `supabase/tests/rls_teste.sql` (veja [SUPABASE.md](SUPABASE.md)) e `supabase/tests/dados_teste.sql` (veja [MIGRACAO-SUPABASE.md](MIGRACAO-SUPABASE.md)).

> O test runner do Node não é necessário para usar o app. Ele serve para garantir que as contas continuam corretas depois de mudanças no código.

---

## Estrutura do projeto

```
index.html
manifest.json
sw.js
README.md
SUPABASE.md           como configurar o login no Supabase
.env.example          modelo das variáveis (o .env real fica fora do Git)
scripts/gerar-config.mjs   gera js/config.local.js a partir do .env
supabase/
  migrations/         tabelas, funções e políticas RLS
  tests/rls_teste.sql verificações de segurança (rodam no SQL Editor)
vendor/supabase/      SDK oficial supabase-js 2.120.0 (MIT), sem CDN
css/
  styles.css          tema e layout base
  components.css      componentes das novas telas
js/
  app.js              inicialização (login antes de abrir os dados) e rotas
  router.js           navegação por hash e bloqueio de rotas por papel
  config.local.js     gerado do .env (fora do Git)
  auth/
    config.js         valida URL e chave (recusa service_role)
    cliente.js        cliente do Supabase (único ponto de acesso)
    servico.js        login, cadastro, senha, empresa, convites, erros em português
    permissoes.js     o que cada papel vê
    vinculo.js        a que empresa pertencem os dados deste aparelho
    telas.js          telas de login, cadastro, recuperação e primeiro acesso
    fluxo.js          portão de entrada e vigilância da sessão
  storage.js          modo local: localStorage, validação, migração, backup
  dados/
    mapa.js           tradução registro do app ↔ linha do banco
    api.js            chamadas ao banco (RPC) e modo da empresa
    store-remota.js   modo Supabase: mesma interface da store local
    sincronia.js      aviso de gravação, novidades de outros aparelhos, troca de modo
    importador.js     backup, análise, importação e conciliação
  utils.js            formatação, datas, CSV, toasts
  ui.js               componentes pequenos de interface
  calculations/
    units.js          conversões (kg/g, L/ml, un/embalagem)
    inventory.js      custo médio, movimentações, inventário, estorno
    recipes.js        fichas, produtos, margem e produção
    sales.js          vendas, desconto rateado, pagamentos, CMV, cancelamento e resumos
    finance.js        lançamentos, naturezas, pagamentos e fluxo de caixa
    purchases.js      compras de insumos com conta a pagar
    dre.js            DRE gerencial
    money.js          dinheiro em centavos, arredondamento e rateio
    suppliers.js      fornecedores
  modules/
    dashboard.js
    inventory.js
    ingredients.js
    recipes.js
    products.js
    production.js
    sales.js
    finance.js
    suppliers.js
    reports.js
    more.js
    settings.js
    account.js        minha conta e gestão de usuários (proprietário)
    migration.js      migração para o Supabase e retorno (proprietário)
supabase/             migrations e testes do banco
tests/
assets/icons/
```

Cada arquivo tem uma responsabilidade. Para adicionar uma tela, crie o módulo, importe em `js/app.js` e inclua uma rota. Para mudar uma conta, altere `js/calculations/` e rode os testes.

---

## Decisões técnicas (e por que foram tomadas)

- **Sem framework e sem etapa de build.** O objetivo é ser fácil de publicar, abrir e manter. O login e o banco são do Supabase.
- **ES Modules.** O código é dividido em arquivos pequenos em vez de um único HTML gigante.
- **Serviço central de armazenamento.** Nenhum módulo grava direto no `localStorage`. Tudo passa por `store.atualizar`: a local (`storage.js`) ou a do Supabase (`dados/store-remota.js`), com as mesmas contas.
- **Chave versionada `wburger-data-v1`.** O campo `schemaVersion` dentro dos dados controla migrações. A versão atual do esquema é **3** (veja [REGRAS-FINANCEIRAS.md](REGRAS-FINANCEIRAS.md)).
- **Arredondamento só na tela.** As contas usam os valores completos; a interface formata em reais, gramas e percentuais.
- **Custo congelado na venda.** Cada item vendido guarda o custo unitário do momento, para o histórico não mudar quando o custo médio dos insumos mudar.
- **Serviço Worker.** Guarda os arquivos do app para abrir offline. Ao alterar qualquer arquivo, aumente `VERSAO` em `sw.js` para o celular atualizar.

---

## Limitações desta versão

- **No modo local não há sincronização entre aparelhos**, e quem tiver acesso ao aparelho e às ferramentas do navegador consegue ler os dados sem login.
- **No modo Supabase é preciso internet** para abrir o app e para gravar. As demais limitações estão em [MIGRACAO-SUPABASE.md](MIGRACAO-SUPABASE.md).
- **Não há fotos de produtos nem impressão de cupom fiscal.** A impressão disponível é a do navegador (Relatórios → Imprimir/PDF).
- **Não há integração com maquininha, nota fiscal ou estoque fiscal.**
- **O limite de armazenamento depende do navegador** (normalmente perto de 5 MB). O sistema não guarda imagens, então os dados costumam ser leves.

---

## Se algo der errado

1. **Não limpe os dados do navegador.**
2. Abra **Configurações → Backup** e tente baixar um backup.
3. Se a tela de recuperação aparecer, baixe primeiro o arquivo com problema e guarde-o.
4. Restaure o backup mais recente.
5. Se o app parecer desatualizado no celular, aumente `VERSAO` em `sw.js`, publique de novo e feche/abra o app.

Este projeto não altera os arquivos originais do protótipo. O sistema novo fica nesta pasta do aplicativo.
