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
(−) Devoluções e abatimentos         (dinheiro devolvido de vendas que continuam válidas, na data do reembolso)
 =  Vendas líquidas
(+) Outras receitas operacionais     (lançamentos "Outras receitas", "Outros" e "Vendas" manuais)
 =  Receita líquida
(−) CMV                              (custo congelado em cada venda)
 =  Lucro bruto
(−) Despesas administrativas         (aluguel, salários, energia, água, internet, gás, manutenção)
(−) Despesas comerciais              (marketing, taxas)
(−) Impostos e tributos
(−) Perdas de estoque (custo)        (perdas classificadas, por motivo; fora do CMV)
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
- perdas registradas antes da classificação de perdas (só acompanhamento, ver 2.1);
- ajustes de inventário (diferença entre sistema e contagem, pelo custo).

### 2.1 Perdas de estoque

- Cada perda é registrada em Estoque → Perdas com um motivo: **vencimento**, **deterioração**, **erro operacional** (preparo, queda, acidente), **sobra descartada** ou **outro**.
- Ela vale o **custo médio do insumo no momento** (o mesmo valor que sai do estoque) e entra na DRE no grupo **Perdas de estoque**, dentro das despesas operacionais, com o detalhe por motivo.
- Não é CMV: o CMV continua sendo só o custo do que foi vendido.
- Não gera lançamento financeiro nem mexe no caixa: o dinheiro já saiu quando o insumo foi comprado. Por isso não há dupla contagem.
- Perda estornada sai da DRE e o estoque volta pelo custo histórico da perda.
- **Perdas antigas** (registradas antes desta regra, sem motivo classificado) **não foram convertidas em despesa** e os registros não foram alterados. Aparecem em "Fora do resultado" e geram um aviso.
- Perda de insumo sem custo conhecido vale zero e gera aviso.
- Diferenças de inventário (ajustes) continuam fora do resultado nesta fase; aparecem como informação.

### 2.2 Cancelamento, reembolso e devolução

Toda venda é recebida no ato. Ao cancelar, é preciso dizer o que aconteceu com o dinheiro:

| Situação | Estoque e CMV | DRE | Caixa |
|---|---|---|---|
| **Registrada por engano** (o dinheiro não entrou) | Estoque volta | A venda sai da receita | O recebimento sai do caixa (anulação) |
| **Cliente reembolsado** (pagou e recebeu de volta) | Estoque volta | A venda sai da receita | A entrada fica na data original; o reembolso é uma **saída na data em que foi devolvido** |
| **Devolução parcial** (abatimento, a venda continua) | Não muda (os itens foram consumidos) | "Devoluções e abatimentos" na data do reembolso | Saída na data do reembolso |

- O total devolvido nunca passa do valor recebido (o troco não conta como recebido).
- O reembolso não pode ter data anterior à venda.
- O mesmo reembolso não é registrado duas vezes (chave do formulário) e a venda não é cancelada duas vezes.
- Venda com devolução não pode ser cancelada como "registrada por engano", porque o dinheiro entrou.
- Devolução parcial seguida de cancelamento devolve só o que falta, e a DRE não deduz duas vezes: a venda cancelada já saiu inteira.
- Um reembolso lançado por engano é **estornado** (fica no histórico, marcado) e sai do caixa.
- **Cancelamentos antigos** (antes desta regra) continuam tratados como anulação, como eram. Nenhuma venda antiga foi alterada.
- Devolução de **itens** com volta ao estoque (ex.: refrigerante fechado) não é suportada: exigiria estorno parcial de movimentos. Use o cancelamento da venda inteira ou a devolução em dinheiro.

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
- **Perdas sem custo** e **perdas anteriores à classificação**.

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
  - **Saldo zero:** o médio fica como referência; a próxima entrada define o custo.
  - **Entrada sem custo** (ex.: preparo feito com insumos sem custo): com saldo valorizado, o médio se dilui e o valor do estoque não muda; sem saldo, o insumo passa a custo desconhecido (médio 0). O custo antigo nunca é herdado por unidades que não custaram nada. O movimento fica marcado como "custo incompleto".
  - **Estoque negativo** (só com autorização): as saídas sem estoque usam o médio do momento; a compra seguinte define o custo do que sobra. A diferença entre o custo estimado e o real dessas saídas aparece na conciliação do estoque, sem reescrever vendas.
  - **Estorno impossível de recalcular** (ex.: estornar uma compra cujo custo já saiu em vendas, deixando valor negativo; ou movimento antigo sem custo gravado): o médio fica como estava, o estorno guarda `custoMedioMantido` e a diferença (`diferencaValor`) para a conciliação. Nada é inventado.
  - Nenhuma operação produz `NaN` ou `Infinity`; quantidade zero ou inválida é recusada.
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

As mesmas regras valem com os dados no Supabase: o app calcula com as mesmas funções e o banco confere antes de gravar ([MIGRACAO-SUPABASE.md](MIGRACAO-SUPABASE.md)).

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
| Movimento de perda (revisão) | `motivoPerda`, `classificacaoPerda` |
| Qualquer movimento (revisão) | `custoIncompleto`, e no estorno `custoMedioMantido` e `diferencaValor` quando o médio não pôde ser recalculado |
| Lançamento de venda (revisão) | `reembolsos`, `tipoCancelamento` |
| Venda (revisão) | `tipoCancelamento` (`anulacao` ou `reembolso`) |
| Produção (revisão) | `custoIncompleto` |

A revisão não mudou a versão dos dados (continua 3): os campos novos são opcionais e os registros antigos são lidos sem eles.

Um lançamento antigo só passa a ter lista de pagamentos quando o usuário registra ou estorna um pagamento nele. O pagamento antigo é preservado, com a mesma data.
