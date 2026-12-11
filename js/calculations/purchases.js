// Compras de insumos: entrada no estoque (custo de aquisição) + obrigação financeira (conta a pagar).
// A compra NÃO é despesa na DRE: vira estoque e só aparece no resultado como CMV quando o produto é vendido.
// O caixa só diminui quando há pagamento efetivo (à vista, parcial ou quitação posterior).
import { diaDe, hoje } from '../utils.js';
import { registrarMovimento } from './inventory.js';
import { criarLancamento, CAT_COMPRA } from './finance.js';
import { exigirCentavos, reais } from './money.js';

const erro = (msg, codigo) => { const e = new Error(msg); if (codigo) e.code = codigo; return e; };

export const SITUACOES_COMPRA = { pago: 'Paga à vista', pendente: 'A pagar (fica pendente)', parcial: 'Paga em parte' };

// quantidade já na unidade-base (g, ml, un). valorTotal em reais.
export function registrarCompra(dados, f) {
  if (f.chave && dados.movimentos.some((m) => m.chave === f.chave)) throw erro('Esta compra já foi registrada (envio repetido). Nada foi gravado de novo.', 'COMPRA_DUPLICADA');
  const ins = dados.insumos.find((i) => i.id === f.insumoId);
  if (!ins) throw erro('Insumo não encontrado.');
  const valorC = exigirCentavos(f.valorTotal, 'O valor total da compra');
  const dia = diaDe(f.em) || hoje();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw erro('Data da compra inválida.');
  const situacao = f.situacao || 'pago';
  if (!SITUACOES_COMPRA[situacao]) throw erro('Escolha a situação do pagamento da compra.');
  let pagoC = 0;
  if (situacao === 'pago') pagoC = valorC;
  if (situacao === 'parcial') {
    pagoC = exigirCentavos(f.valorPago, 'O valor já pago');
    if (pagoC >= valorC) throw erro('No pagamento parcial, o valor pago deve ser menor que o total. Se pagou tudo, escolha "Paga à vista".', 'PAGAMENTO_ACIMA');
  }
  const dataPagamento = diaDe(f.dataPagamento) || dia;
  const descricao = String(f.descricao || '').trim();

  const movimento = registrarMovimento(dados, {
    insumoId: ins.id, tipo: 'compra', quantidade: f.quantidade, custoTotal: reais(valorC),
    descricao: descricao || 'Compra', fornecedorId: f.fornecedorId || null,
  });
  const lancamento = criarLancamento(dados, {
    tipo: 'despesa', categoria: CAT_COMPRA, descricao: `Compra de ${ins.nome}${descricao && descricao !== 'Compra' ? ` (${descricao})` : ''}`,
    valor: reais(valorC), em: dia, vencimento: situacao === 'pago' ? null : (f.vencimento || null),
    formaPagamento: f.forma || null, fornecedorId: f.fornecedorId || null, origem: 'compra', movimentoId: movimento.id,
    pagamentos: pagoC > 0 ? [{ valor: reais(pagoC), em: dataPagamento, forma: f.forma || null }] : [],
  });
  movimento.lancamentoId = lancamento.id;
  movimento.dataCompra = dia;
  movimento.chave = f.chave || null;
  return { movimento, lancamento };
}

// Obrigação financeira de uma compra (compras anteriores à P1 não têm).
export const obrigacaoDaCompra = (dados, mov) =>
  dados.financeiro.find((l) => l.origem === 'compra' && l.movimentoId === mov.id) || null;
