# Regras financeiras do W Burger (Fase P1)

Gestão gerencial, não contabilidade fiscal. Estas regras valem para tudo o que o app calcula a partir da versão 3 dos dados.

## 1. Três números diferentes

| Número | O que é | Onde aparece |
|---|---|---|
| **Faturamento** | Vendas do período: bruto (preço × quantidade), descontos e líquido. | Início, Relatórios |
| **Resultado (lucro ou prejuízo)** | DRE por competência: receita líquida − CMV − despesas operacionais − juros. | Relatórios → DRE, Início |
| **Caixa** | Dinheiro que entrou e saiu de fato, pela data do pagamento. | Financeiro → Caixa, Início |

Nenhum dos três substitui os outros.

## 2. DRE gerencial (competência)

```
  Receita bruta de vendas            (soma de preço × quantidade das vendas não canceladas)
(−) Descontos concedidos
 =  Vendas líquidas
(+) Outras receitas operacionais     (lançamentos "Outras receitas", "Outros" e "Vendas" manuais)
 =  Receita líquida
(−) CMV                              (custo congelado em cada venda)
 =  Lucro bruto
(−) Despesas administrativas         (aluguel, salários, energia, água, internet, gás, manutenção)
(−) Despesas comerciais              (marketing, taxas)
(−) Impostos e tributos
(−) Outras despesas operacionais
 =  Resultado operacional
(−) Juros e encargos financeiros
 =  Resultado do período
```

**Fora do resultado** (aparecem em quadro separado):

- aporte de capital;
- empréstimo recebido;
- pagamento de principal de empréstimo;
- transferência entre contas próprias;
- compras de insumos (viram estoque);
- custo de produção de preparos (vira estoque);
- perdas de estoque. Não estão no CMV e não viram despesa automaticamente; aparecem só para acompanhamento.

**Vendas canceladas** saem de tudo (receita, CMV e caixa). Na DRE aparecem só como informação (quantidade e valor). Não há dedução adicional, para não contar duas vezes.

**Despesas** entram na DRE pela data do lançamento, pagas ou não.

### Como cada lançamento é classificado

A classificação vem do tipo, da categoria e da origem do lançamento. Nenhum registro antigo é reescrito para isso.

| Lançamento | Natureza | DRE | Caixa |
|---|---|---|---|
| Venda registrada em Vender | venda | Receita (vem das vendas) | Operacional |
| Receita "Vendas" lançada à mão | vendas manuais | Outras receitas, **com aviso de possível duplicidade** | Operacional |
| Receita "Outras receitas" / "Outros" | receita operacional | Outras receitas | Operacional |
| Receita "Aporte" | aporte | Fora | Financiamento |
| Receita "Empréstimo" | empréstimo recebido | Fora | Financiamento |
| Despesas operacionais (aluguel, gás…) | despesa operacional | Despesas por grupo | Operacional |
| Despesa "Juros e encargos financeiros" | despesa financeira | Abaixo do resultado operacional | Financiamento |
| Despesa "Pagamento de empréstimo (principal)" | amortização | Fora | Financiamento |
| "Transferência entre contas" (receita ou despesa) | transferência | Fora | Não entra |
| Conta a pagar de compra de insumo | compra de estoque | Fora (vira CMV na venda) | Operacional |

### Avisos automáticos

O relatório avisa quando encontra classificações que podem estar erradas. Ele não corrige nada sozinho.

- **Venda com custo incompleto:** insumo sem custo conhecido ou produto sem custo informado.
- **Receita manual na categoria "Vendas":** pode duplicar vendas já registradas em Vender.
- **Despesa manual com fornecedor:** pode ser compra de insumo lançada como despesa, que pesaria duas vezes (despesa e CMV).
- **Compras anteriores à P1 sem conta a pagar:** não aparecem no caixa.
- **Diferença entre vendas e lançamentos de venda:** conciliação.

## 3. CMV e estoque

- **Custo por unidade vendida:** soma dos custos dos insumos da ficha dividida pelo rendimento.
- **Origem do CMV de cada item:** é a soma do custo dos movimentos de estoque que a venda gerou. CMV e estoque usam o mesmo valor.
- **Custo congelado:** o custo, o preço, o desconto e os pagamentos ficam gravados na venda. Uma nova compra mais cara, uma ficha alterada ou um preço novo não mudam vendas antigas.
- **Produção não gera CMV nem receita.** A entrada do preparo vale exatamente a soma dos insumos consumidos. O CMV só aparece quando o preparo é vendido.
- **Compra não gera CMV.** Ela entra no estoque pelo custo de aquisição (valor total da nota).
- **Valorização:** custo médio ponderado, sem mudança de método.
  - Entradas recalculam o médio.
  - Saídas usam o médio do momento.
  - Um estorno devolve ou retira o **valor histórico** do movimento original: (saldo × médio ± custo original) ÷ novo saldo.
  - Com isso, *saldo × custo médio = soma dos custos históricos dos movimentos*. Isso é conferido nos testes.
- **Estornos:**
  - Movimentos de venda só são desfeitos cancelando a venda; movimentos de produção, cancelando a produção.
  - Nada é estornado duas vezes.
  - Todo estorno aponta para o original (`estornoDe` / `estornadoPor`).

## 4. Compras, contas a pagar e caixa

Cada compra registrada em Estoque → Compras gera duas coisas:

1. **Entrada no estoque** pelo valor total, que recalcula o custo médio.
2. **Obrigação financeira** (lançamento de origem "compra"), com:
   - data da compra;
   - valor total;
   - vencimento;
   - lista de pagamentos, cada um com valor, data e forma;
   - valor pago, saldo pendente e situação (pendente, parcial, pago ou cancelado).

A forma de pagar a compra define o que acontece no caixa:

- **À vista:** a obrigação nasce quitada e o caixa diminui na data do pagamento.
- **Pendente:** o caixa não muda e o valor aparece em Financeiro → Contas a pagar.
- **Pagamento parcial:** reduz o saldo pendente. O restante continua em aberto até ser quitado.
- **Pagamento recusado:** acima do saldo, repetido (mesma chave), negativo, zero ou depois de quitado.
- **Estornar pagamento:** o pagamento fica no histórico, marcado como estornado, com motivo.
- **Cancelar a compra:**
  - Só é possível se não houver pagamento ativo. Se houver, estorne o pagamento antes.
  - O estorno da compra cancela a obrigação junto.
  - A obrigação não pode ser editada nem cancelada sozinha.
- **Sem despesa duplicada:** a compra nunca é despesa na DRE, e o pagamento só aparece uma vez no caixa.

## 5. Descontos

- Desconto **em R$** ou **em %** (não os dois). O percentual é arredondado no centavo (metade para cima).
- O desconto é **rateado entre os itens** proporcionalmente ao valor bruto de cada um, pelo método do maior resto:
  - a soma dos descontos dos itens é sempre exatamente o desconto total;
  - os centavos que sobram vão para o maior resto; em empate, para o item de maior valor; em novo empate, pela ordem.
- Cada item guarda o preço unitário, o valor bruto, o desconto rateado e o valor líquido.
- Vendas antigas não têm rateio gravado. Os relatórios calculam o rateio na hora, pela mesma regra, sem alterar o registro.

## 6. Pagamentos da venda

- Uma forma de pagamento cobre o total, ou o pagamento é **dividido** entre várias formas. A mesma forma pode repetir, por exemplo duas pessoas pagando por Pix.
- A soma dos pagamentos tem de ser **exatamente** o total da venda. Falta ou excesso são recusados com mensagem clara.
- **Troco:** só em Dinheiro, informando o valor recebido. O troco não é receita nem entrada de caixa.
- Valor negativo, valor zero e forma desconhecida são recusados.
- **Venda a prazo (fiado) não é suportada** nesta fase. Toda venda é recebida no ato.
- **Pedido repetido:** cada carrinho tem uma chave. Enviar o mesmo pedido duas vezes (clique duplo) não cria uma segunda venda.

## 7. Precisão monetária

- Todo cálculo com dinheiro é feito em **centavos inteiros** (`js/calculations/money.js`). O resultado é convertido para reais só no fim e na exibição (`Intl.NumberFormat`, pt-BR).
- Os registros guardam reais com no máximo 2 casas, compatíveis com `numeric(12,2)` no PostgreSQL.
- **Arredondamento:** metade para longe do zero, sem ruído binário (`1,005 → 1,01`).
- **Custos de avaliação de estoque** mantêm a precisão total e só são arredondados nos totais. Isso vale para o custo médio por grama, ml ou unidade e para o custo de cada movimento.
- **Quantidades físicas** (g, ml, un) não são arredondadas.

## 8. Formato dos dados (versão 3)

A versão 3 só troca o número da versão. Nenhum registro antigo é reescrito, e antes da migração uma cópia é guardada (`wburger-premigracao-v2-…`).

A troca de versão impede que uma aba com o código antigo grave por cima (proteção da P0).

Os campos novos existem só nos registros criados a partir da versão 3. Os registros antigos continuam válidos e são lidos assim:

| Registro antigo | Como é lido |
|---|---|
| Venda sem `pagamentos` | Um pagamento na `formaPagamento`, pelo total |
| Venda sem rateio | Rateio calculado na leitura |
| Lançamento só com `pago` | Um pagamento único. A data é a do lançamento se foi marcado como pago no próprio cadastro (até 60 s); senão, a data em que foi marcado. |
| Compra sem conta a pagar | Continua correta no estoque e no CMV, mas não aparece no caixa (há aviso) |

Os campos novos são estes:

| Onde | Campos novos |
|---|---|
| Venda | `pagamentos`, `troco`, `descontoTipo`, `descontoPercentual`, `custoIncompleto`, `chave`, `versaoCalculo` |
| Item da venda | `valorBruto`, `descontoRateado`, `valorLiquido`, `custoTotal`, `custoIncompleto` |
| Lançamento | `pagamentos`, `movimentoId` |
| Movimento de compra | `lancamentoId`, `dataCompra`, `chave` |

Um lançamento antigo só passa a ter lista de pagamentos quando o usuário registra ou estorna um pagamento nele. O pagamento antigo é preservado, com a mesma data.
