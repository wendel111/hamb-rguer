// DRE gerencial (regime de competência) do período. Somente leitura: não altera nenhum registro.
// Separa operação (vendas, CMV, despesas operacionais), resultado financeiro (juros) e o que NÃO é resultado
// (aportes, empréstimos, pagamento de principal, transferências e compras de estoque).
import { noIntervalo } from '../utils.js';
import { resumoVendas } from './sales.js';
import { lancamentosDoPeriodo, naturezaLancamento, grupoDespesa, ROTULOS_GRUPO_DESPESA, reembolsosAtivos } from './finance.js';
import { perdaClassificada, MOTIVOS_PERDA } from './inventory.js';
import { centavos, reais, formatarMoeda } from './money.js';

const c = (v) => centavos(v) || 0;

export function calcularDRE(dados, de, ate) {
  const rv = resumoVendas(dados.vendas, de, ate);
  const lanc = lancamentosDoPeriodo(dados.financeiro, de, ate);
  const somaNat = (nat, filtro = () => true) => lanc.filter((l) => naturezaLancamento(l) === nat && filtro(l)).reduce((a, l) => a + c(l.valor), 0);

  // Devoluções e abatimentos: dinheiro devolvido (na data do reembolso) de vendas que continuam válidas.
  // Reembolsos de vendas canceladas não entram aqui: a venda inteira já saiu da receita (sem dupla contagem).
  const vendaAtiva = new Set(dados.vendas.filter((v) => !v.cancelada).map((v) => v.id));
  let devolucoesC = 0;
  for (const l of dados.financeiro) {
    if (l.origem !== 'venda' || l.cancelado || !vendaAtiva.has(l.vendaId)) continue;
    for (const r of reembolsosAtivos(l)) if (noIntervalo(r.em, de, ate)) devolucoesC += c(r.valor);
  }

  // Receitas e deduções
  const brutaC = c(rv.receitaBruta);
  const descontosC = c(rv.descontos);
  const vendasAposDescontoC = c(rv.receita);
  const vendasLiquidasC = vendasAposDescontoC - devolucoesC;
  const vendasManuaisC = somaNat('receita_vendas_manual');
  const outrasC = somaNat('receita_operacional') + vendasManuaisC;
  const receitaLiquidaC = vendasLiquidasC + outrasC;

  // Custos: CMV congelado em cada venda (não é recalculado com preços atuais).
  const cmvC = c(rv.custo);
  const lucroBrutoC = receitaLiquidaC - cmvC;

  // Despesas operacionais por grupo
  const grupos = { administrativas: 0, comerciais: 0, tributarias: 0, perdas: 0, outras: 0 };
  for (const l of lanc) if (naturezaLancamento(l) === 'despesa_operacional') grupos[grupoDespesa(l.categoria)] += c(l.valor);
  // Perdas de estoque classificadas (registradas a partir desta versão): despesa operacional pelo custo histórico
  // do movimento, fora do CMV. Perdas estornadas não entram. Perdas antigas, sem classificação, ficam só no informativo.
  const perdasPeriodo = dados.movimentos.filter((m) => m.tipo === 'perda' && !m.estornadoPor && noIntervalo(m.em, de, ate));
  const perdasClass = perdasPeriodo.filter(perdaClassificada);
  const perdasAntigas = perdasPeriodo.filter((m) => !perdaClassificada(m));
  const perdasPorMotivo = {};
  for (const m of perdasClass) {
    const v = c(m.custoTotal || 0);
    grupos.perdas += v;
    perdasPorMotivo[m.motivoPerda] = (perdasPorMotivo[m.motivoPerda] || 0) + v;
  }
  const despesasOpC = Object.values(grupos).reduce((a, x) => a + x, 0);
  const resultadoOperacionalC = lucroBrutoC - despesasOpC;
  const jurosC = somaNat('despesa_financeira');
  const resultadoC = resultadoOperacionalC - jurosC;

  // Fora do resultado
  const comprasMov = dados.movimentos.filter((m) => m.tipo === 'compra' && !m.estornadoPor && noIntervalo(m.dataCompra || m.em, de, ate));
  const comprasEstoqueC = comprasMov.reduce((a, m) => a + c(m.custoTotal), 0);

  // Informativo
  const canceladas = dados.vendas.filter((v) => v.cancelada && noIntervalo(v.em, de, ate));
  const perdasAntigasC = c(perdasAntigas.reduce((a, m) => a + (m.custoTotal || 0), 0));
  const ajustesInventarioC = c(dados.movimentos.filter((m) => (m.tipo === 'ajuste_negativo' || m.tipo === 'ajuste_positivo') && !m.estornadoPor && noIntervalo(m.em, de, ate)).reduce((a, m) => a + Math.sign(m.delta) * (m.custoTotal || 0), 0));
  const producoes = dados.producoes.filter((p) => !p.cancelada && noIntervalo(p.em, de, ate));
  const custoProducaoC = c(producoes.reduce((a, p) => a + (p.custoTotal || 0), 0));

  // Conciliação: receita das vendas × lançamentos financeiros gerados por elas.
  const lancVendasC = somaNat('venda');
  const avisos = [];
  if (lancVendasC !== vendasAposDescontoC) avisos.push({ codigo: 'CONCILIACAO_VENDAS', texto: `As vendas do período somam ${fmt(vendasAposDescontoC)}, mas os lançamentos financeiros de vendas somam ${fmt(lancVendasC)}. Confira vendas sem lançamento ou lançamentos de data diferente.` });
  if (rv.semCusto) avisos.push({ codigo: 'CUSTO_INCOMPLETO', texto: `${rv.semCusto} venda${rv.semCusto === 1 ? '' : 's'} com custo incompleto ou ausente (insumo sem custo conhecido ou produto sem custo). O CMV está subestimado nessas vendas.` });
  if (vendasManuaisC) avisos.push({ codigo: 'VENDAS_MANUAIS', texto: `${fmt(vendasManuaisC)} em receitas lançadas à mão na categoria "Vendas". Se essas vendas também foram registradas em Vender, estão contadas duas vezes.` });
  const despesasComFornecedor = lanc.filter((l) => naturezaLancamento(l) === 'despesa_operacional' && l.origem === 'manual' && l.fornecedorId);
  if (despesasComFornecedor.length) avisos.push({ codigo: 'POSSIVEL_COMPRA_COMO_DESPESA', texto: `${despesasComFornecedor.length} despesa${despesasComFornecedor.length === 1 ? '' : 's'} manual com fornecedor (${fmt(despesasComFornecedor.reduce((a, l) => a + c(l.valor), 0))}). Se forem compras de insumos também registradas no Estoque, pesam duas vezes (despesa e CMV).`, ids: despesasComFornecedor.map((l) => l.id) });
  const perdasSemCusto = perdasClass.filter((m) => m.custoIncompleto);
  if (perdasSemCusto.length) avisos.push({ codigo: 'PERDAS_SEM_CUSTO', texto: `${perdasSemCusto.length} perda${perdasSemCusto.length === 1 ? '' : 's'} de insumo sem custo conhecido: o valor das perdas está subestimado.`, ids: perdasSemCusto.map((m) => m.id) });
  if (perdasAntigas.length) avisos.push({ codigo: 'PERDAS_ANTERIORES', texto: `${perdasAntigas.length} perda${perdasAntigas.length === 1 ? '' : 's'} registrada${perdasAntigas.length === 1 ? '' : 's'} antes da classificação de perdas (${fmt(perdasAntigasC)}): não entram no resultado e não foram convertidas em despesa. Aparecem só no informativo.`, ids: perdasAntigas.map((m) => m.id) });
  const comprasSemFinanceiro = comprasMov.filter((m) => !m.lancamentoId);
  if (comprasSemFinanceiro.length) avisos.push({ codigo: 'COMPRAS_SEM_FINANCEIRO', texto: `${comprasSemFinanceiro.length} compra${comprasSemFinanceiro.length === 1 ? '' : 's'} registrada${comprasSemFinanceiro.length === 1 ? '' : 's'} antes desta versão (${fmt(comprasSemFinanceiro.reduce((a, m) => a + c(m.custoTotal), 0))}) sem conta a pagar: não aparecem no fluxo de caixa. Elas continuam corretas no estoque e no CMV.`, ids: comprasSemFinanceiro.map((m) => m.id) });

  const R = reais;
  return {
    periodo: { de, ate },
    receitaBruta: R(brutaC), descontos: R(descontosC), devolucoes: R(devolucoesC), vendasLiquidas: R(vendasLiquidasC),
    outrasReceitas: R(outrasC), vendasManuais: R(vendasManuaisC), receitaLiquida: R(receitaLiquidaC),
    cmv: R(cmvC), cmvPct: receitaLiquidaC > 0 ? (cmvC / receitaLiquidaC) * 100 : 0,
    lucroBruto: R(lucroBrutoC),
    despesasOperacionais: R(despesasOpC),
    perdas: R(grupos.perdas),
    perdasPorMotivo: Object.entries(perdasPorMotivo).map(([k, v]) => ({ motivo: k, rotulo: MOTIVOS_PERDA[k] || k, valor: R(v) })),
    despesasPorGrupo: Object.entries(grupos).filter(([, v]) => v).map(([k, v]) => ({ grupo: k, rotulo: ROTULOS_GRUPO_DESPESA[k], valor: R(v) })),
    resultadoOperacional: R(resultadoOperacionalC),
    despesasFinanceiras: R(jurosC),
    resultado: R(resultadoC),
    foraDoResultado: {
      aportes: R(somaNat('aporte')), emprestimosRecebidos: R(somaNat('emprestimo_recebido')),
      amortizacoes: R(somaNat('amortizacao')), transferencias: R(somaNat('transferencia')),
      comprasEstoque: R(comprasEstoqueC),
    },
    informativo: {
      vendas: rv.quantidade, vendasCanceladas: canceladas.length, valorCancelado: R(canceladas.reduce((a, v) => a + c(v.total), 0)),
      perdasEstoque: R(perdasAntigasC), perdasAnteriores: R(perdasAntigasC), ajustesInventario: R(ajustesInventarioC), custoProducao: R(custoProducaoC), lotesProduzidos: producoes.reduce((a, p) => a + (p.lotes || 0), 0),
    },
    avisos,
  };
}

const fmt = (cent) => formatarMoeda(reais(cent));
