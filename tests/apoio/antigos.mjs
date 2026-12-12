import { dadosVazios } from '../../js/storage.js';

// Registros como as versões antigas do app gravavam (sem rateio, sem lista de pagamentos, ids sem UUID).
export function dadosAntigos() {
  const d = dadosVazios();
  const em = '2026-09-10T22:30:00.000Z';
  d.settings = { nome: 'Antiga', tema: 'escuro', ultimoBackup: '2026-09-01T10:00:00.000Z', metaCMV: 30 };
  d.insumos.push({ id: 'id-abc1', nome: 'Carne', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', conteudoEmbalagem: null, estoqueMinimo: 0, estoqueAtual: 4840, custoMedio: 0.03333333333333333, custoConhecido: true, ativo: true, criadoEm: em });
  d.movimentos.push(
    { id: 'id-m1', insumoId: 'id-abc1', insumoNome: 'Carne', tipo: 'compra', quantidade: 5000, delta: 5000, custoTotal: 166.66666666666666, custoMedioApos: 0.03333333333333333, estoqueApos: 5000, em, descricao: 'Compra', origemId: null, estornoDe: null, estornadoPor: null },
    { id: 'id-m2', insumoId: 'id-abc1', insumoNome: 'Carne', tipo: 'consumo_venda', quantidade: 160, delta: -160, custoTotal: 5.333333333333333, custoMedioApos: 0.03333333333333333, estoqueApos: 4840, em, descricao: 'Venda #1', origemId: 'id-v1', vendaId: 'id-v1', estornoDe: null, estornadoPor: null });
  d.fichas.push({ id: 'id-f1', nome: 'X', tipo: 'produto', categoria: 'Lanches', tipoMedida: 'contagem', unidadeRendimento: 'un', rendimento: 1, itens: [{ insumoId: 'id-abc1', quantidade: 160, unidade: 'g' }], insumoProduzidoId: null, modoPreparo: '', observacoes: '', ativo: true, criadoEm: em });
  d.produtos.push({ id: 'id-p1', nome: 'X', categoria: 'Lanches', precoVenda: 20, fichaId: 'id-f1', custoManual: 0, ativo: true, criadoEm: em });
  d.vendas.push({ id: 'id-v1', numero: 1, em, itens: [{ produtoId: 'id-p1', produtoNome: 'X', quantidade: 1, precoUnitario: 20, custoUnitario: 5.333333333333333, custoTotal: 5.333333333333333, fichaId: 'id-f1' }], subtotal: 20, desconto: 2, total: 18, custoTotal: 5.333333333333333, lucro: 12.666666666666668, formaPagamento: 'Pix', observacao: '', movimentosIds: ['id-m2'], cancelada: false, canceladaEm: null, motivoCancelamento: '', campoEstranho: { a: 1 } });
  d.financeiro.push(
    { id: 'id-l1', tipo: 'receita', categoria: 'Vendas', descricao: 'Venda #1', valor: 18, em, vencimento: null, pago: true, pagoEm: em, formaPagamento: 'Pix', fornecedorId: null, origem: 'venda', vendaId: 'id-v1', cancelado: false, motivoCancelamento: '', criadoEm: em },
    { id: 'id-l2', tipo: 'despesa', categoria: 'Energia', descricao: 'Luz', valor: 99.999, em: '2026-09-11', vencimento: null, pago: true, pagoEm: '2026-09-15T12:00:00.000Z', formaPagamento: null, fornecedorId: null, origem: 'manual', vendaId: null, cancelado: false, motivoCancelamento: '', criadoEm: '2026-09-11T12:00:00.000Z' });
  d.log.push({ id: 'id-log1', em, descricao: 'Compra de Carne' });
  return d;
}
