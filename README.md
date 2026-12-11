# W Burger – Sistema de gestão

Sistema completo para uma hamburgueria artesanal. Roda no navegador, sem servidor, sem cadastro e sem internet depois da primeira abertura.
Os dados ficam no `localStorage` do próprio aparelho. **Não existe sincronização automática entre celulares e computadores.**

O sistema **não vem com dados de exemplo**. Tudo o que aparece nas telas foi cadastrado pelo usuário.

---

## O que o sistema faz

| Área | Para quê serve |
| --- | --- |
| **Início** | Resumo do dia e do período escolhido: vendas, faturamento, CMV, margem de contribuição, saldo financeiro, alertas, estoque, compras recentes e mais vendidos. |
| **Estoque** | Insumos, compras com custo médio, perdas, inventário físico e histórico de movimentações com estorno. |
| **Cardápio** | Fichas técnicas, produtos vendáveis e produção de preparos em lote. |
| **Vender** | Carrinho, forma de pagamento, desconto, baixa automática de estoque e histórico de vendas com cancelamento. |
| **Financeiro** | Receitas, despesas, contas a pagar/receber, filtros por período e resumo por categoria. |
| **Fornecedores** | Contatos e resumo das compras vinculadas a cada fornecedor. |
| **Relatórios** | DRE simplificada, CMV, lucro, ticket médio, produtos mais vendidos, formas de pagamento, estoque e exportação CSV. |
| **Configurações** | Nome, tema, meta de CMV, backup/restauração, diagnóstico do armazenamento e histórico de alterações. |

### Regras importantes (para os números serem confiáveis)

1. **Todo estoque muda por uma movimentação rastreável.** Compra, perda, produção, venda, ajuste e estorno ficam no histórico.
2. **Nada é apagado.** Um erro vira estorno ou cancelamento, com motivo. O lançamento original continua visível.
3. **Custo médio ponderado.** Cada compra recalcula o custo médio do insumo. As saídas usam o custo médio do momento.
4. **Venda consome os insumos da ficha técnica.** O CMV da venda é congelado no momento em que ela é registrada; mudanças futuras de preço não alteram o passado.
5. **Produto sem ficha** (bebida, revenda) usa o custo informado no cadastro e não baixa insumos.
6. **Produção** é só para fichas do tipo “Preparo (vira insumo)”, como molhos e blends. Produzir consome os insumos da ficha e dá entrada no insumo de saída. Itens do cardápio consomem insumos diretamente na venda, sem precisar produzir antes. Cada unidade vendida consome **uma porção** da ficha (quantidade da receita ÷ rendimento). Uma produção errada é desfeita em **Cardápio → Produção → Cancelar produção**, que estorna tudo de uma vez.
7. **Estoque negativo** exige autorização e justificativa, que ficam registradas na movimentação.
8. **Compra de insumo não é despesa.** Ela vira estoque. A despesa aparece no CMV quando o insumo é vendido. Despesas operacionais (aluguel, gás, energia etc.) são lançadas no Financeiro.
9. **Cancelar venda** devolve o estoque por estorno, marca a venda como cancelada e cancela a receita financeira vinculada.
10. **Movimentos de venda ou de produção não são estornados sozinhos** no Histórico: corrija pelo cancelamento da venda ou da produção.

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

Alternativa sem Python: use a extensão “Live Server” do VS Code ou qualquer servidor estático.

### No celular (recomendado)

Publique a pasta em um serviço gratuito com HTTPS:

- GitHub Pages
- Netlify
- Cloudflare Pages

Depois abra o endereço no celular e use **“Adicionar à tela inicial”**. A instalação como app (PWA) exige HTTPS.

---

## Backup e segurança dos dados

- Os dados ficam **somente neste aparelho e neste endereço**. Limpar os dados do navegador apaga o app.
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
- lançamentos financeiros, filtros por período, pendências e cancelamento.

> O test runner do Node não é necessário para usar o app. Ele serve para garantir que as contas continuam corretas depois de mudanças no código.

---

## Estrutura do projeto

```
index.html
manifest.json
sw.js
README.md
css/
  styles.css          tema e layout base
  components.css      componentes das novas telas
js/
  app.js              inicialização e rotas
  router.js           navegação por hash
  storage.js          localStorage, validação, migração, backup
  utils.js            formatação, datas, CSV, toasts
  ui.js               componentes pequenos de interface
  calculations/
    units.js          conversões (kg/g, L/ml, un/embalagem)
    inventory.js      custo médio, movimentações, inventário, estorno
    recipes.js        fichas, produtos, margem e produção
    sales.js          vendas, CMV, cancelamento e resumos
    finance.js        lançamentos, resumos e DRE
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
tests/
assets/icons/
```

Cada arquivo tem uma responsabilidade. Para adicionar uma tela, crie o módulo, importe em `js/app.js` e inclua uma rota. Para mudar uma conta, altere `js/calculations/` e rode os testes.

---

## Decisões técnicas (e por que foram tomadas)

- **Sem framework, sem backend, sem login.** O objetivo é ser fácil de publicar, abrir e manter. O navegador guarda tudo.
- **ES Modules.** O código é dividido em arquivos pequenos em vez de um único HTML gigante.
- **Serviço central de armazenamento.** Nenhum módulo grava direto no `localStorage`. Tudo passa por `storage.js`, que valida, migra e trata erros.
- **Chave versionada `wburger-data-v1`.** O campo `schemaVersion` dentro dos dados controla migrações. A versão atual do esquema é **2** (a versão 1 não tinha produção nem meta de CMV).
- **Arredondamento só na tela.** As contas usam os valores completos; a interface formata em reais, gramas e percentuais.
- **Custo congelado na venda.** Cada item vendido guarda o custo unitário do momento, para o histórico não mudar quando o custo médio dos insumos mudar.
- **Serviço Worker.** Guarda os arquivos do app para abrir offline. Ao alterar qualquer arquivo, aumente `VERSAO` em `sw.js` para o celular atualizar.

---

## Limitações desta versão

- **Não há sincronização entre aparelhos.** Para usar em outro celular, restaure um backup.
- **Não há autenticação.** Quem tiver acesso ao aparelho e ao navegador vê os dados.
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
