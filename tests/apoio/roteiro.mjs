// Roteiro de uma semana de loja usando as operações reais do app. Serve para a store local e para a remota.
// Recebe `fazer(descricao, fn)`, que executa a operação e devolve o resultado da função.
import { criarInsumo, editarInsumo, registrarPerda, aplicarInventario, estornar } from '../../js/calculations/inventory.js';
import { criarFicha, editarFicha, criarProduto, editarProduto, produzir, cancelarProducao } from '../../js/calculations/recipes.js';
import { criarVenda, cancelarVenda, registrarReembolso, estornarReembolso } from '../../js/calculations/sales.js';
import { criarLancamento, editarLancamento, registrarPagamento, estornarPagamento, marcarPago, cancelarLancamento } from '../../js/calculations/finance.js';
import { registrarCompra } from '../../js/calculations/purchases.js';
import { criarFornecedor, editarFornecedor } from '../../js/calculations/suppliers.js';

export async function roteiro(fazer) {
  const r = {};
  r.forn = await fazer('Fornecedor', (d) => criarFornecedor(d, { nome: 'Açougue São João', telefone: '11 99999-0000' }));
  await fazer('Edita fornecedor', (d) => editarFornecedor(d, r.forn.id, { nome: 'Açougue São João', contato: 'João', observacoes: 'entrega às terças' }));
  r.blend = await fazer('Insumo com saldo inicial', (d) => criarInsumo(d, { nome: 'Blend', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 500, qtdInicial: 5, custoUnitInicial: 33.37 }));
  r.pao = await fazer('Insumo sem custo', (d) => criarInsumo(d, { nome: 'Pão', categoria: 'Pães', tipo: 'contagem', unidadeCompra: 'emb', conteudoEmbalagem: 12, estoqueMinimo: 0, qtdInicial: 0 }));
  r.maio = await fazer('Insumo do molho', (d) => criarInsumo(d, { nome: 'Maionese', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 3, custoUnitInicial: 18.9 }));
  await fazer('Edita insumo', (d) => editarInsumo(d, r.maio.id, { nome: 'Maionese da casa', categoria: 'Molhos e temperos', unidadeCompra: 'kg', estoqueMinimo: 250 }));

  // Compras: à vista, pendente, parcial e estornada.
  r.c1 = await fazer('Compra à vista', (d) => registrarCompra(d, { insumoId: r.pao.id, quantidade: 144, valorTotal: 187.2, em: '2026-12-01', situacao: 'pago', forma: 'Pix', dataPagamento: '2026-12-01', chave: 'compra-0001' }));
  r.c2 = await fazer('Compra pendente', (d) => registrarCompra(d, { insumoId: r.blend.id, quantidade: 7000, valorTotal: 251.93, em: '2026-12-02', situacao: 'pendente', vencimento: '2026-12-20', fornecedorId: r.forn.id, chave: 'compra-0002' }));
  r.c3 = await fazer('Compra parcial', (d) => registrarCompra(d, { insumoId: r.maio.id, quantidade: 1000, valorTotal: 21.35, em: '2026-12-02', situacao: 'parcial', valorPago: 10, forma: 'Dinheiro', dataPagamento: '2026-12-02', chave: 'compra-0003' }));
  r.c4 = await fazer('Compra errada', (d) => registrarCompra(d, { insumoId: r.maio.id, quantidade: 500, valorTotal: 90, em: '2026-12-02', situacao: 'pendente', chave: 'compra-0004' }));
  await fazer('Estorna compra errada', (d) => estornar(d, r.c4.movimento.id, 'digitada em dobro'));
  await fazer('Pagamento parcial', (d) => registrarPagamento(d, r.c2.lancamento.id, { valor: 100, em: '2026-12-04', forma: 'Pix', chave: 'pag-00001' }));
  r.pg = await fazer('Pagamento errado', (d) => registrarPagamento(d, r.c2.lancamento.id, { valor: 51.93, em: '2026-12-05', forma: 'Pix' }));
  await fazer('Estorna pagamento', (d) => estornarPagamento(d, r.c2.lancamento.id, r.pg.id, 'valor errado'));
  await fazer('Quita o restante', (d) => registrarPagamento(d, r.c2.lancamento.id, { valor: 151.93, em: '2026-12-06', forma: 'Dinheiro' }));

  // Fichas e produção.
  r.fMolho = await fazer('Ficha de preparo', (d) => criarFicha(d, { nome: 'Molho especial', tipo: 'preparo', tipoMedida: 'massa', unidadeRendimento: 'kg', rendimento: 1.2, itens: [{ insumoId: r.maio.id, quantidade: 1.1, unidade: 'kg' }] }));
  r.prod = await fazer('Produção', (d) => produzir(d, { fichaId: r.fMolho.id, lotes: 1.5, observacao: 'manhã' }));
  r.prodErr = await fazer('Produção errada', (d) => produzir(d, { fichaId: r.fMolho.id, lotes: 0.5 }));
  await fazer('Cancela produção', (d) => cancelarProducao(d, r.prodErr.id, 'lote não saiu'));
  r.fX = await fazer('Ficha do lanche (rende 3)', (d) => criarFicha(d, { nome: 'X Burger', tipo: 'produto', rendimento: 3, itens: [
    { insumoId: r.blend.id, quantidade: 480, unidade: 'g' }, { insumoId: r.pao.id, quantidade: 3, unidade: 'un' }, { insumoId: r.fMolho.insumoProduzidoId, quantidade: 70, unidade: 'g' }] }));
  r.pX = await fazer('Produto com ficha', (d) => criarProduto(d, { nome: 'X Burger', precoVenda: 27.9, fichaId: r.fX.id }));
  r.pR = await fazer('Produto de revenda', (d) => criarProduto(d, { nome: 'Refrigerante', categoria: 'Bebidas', precoVenda: 6.5, custoManual: 2.79 }));

  // Vendas: dividida com troco, percentual, reembolsada, anulada, devolução parcial e cortesia.
  r.v1 = await fazer('Venda dividida com troco', (d) => criarVenda(d, { itens: [{ produtoId: r.pX.id, quantidade: 2 }, { produtoId: r.pR.id, quantidade: 3 }], desconto: 5.01,
    pagamentos: [{ forma: 'Pix', valor: 40 }, { forma: 'Dinheiro', valor: 30.29, recebido: 50 }], chave: 'venda-00001', observacao: 'sem cebola' }));
  r.v2 = await fazer('Venda com desconto percentual', (d) => criarVenda(d, { itens: [{ produtoId: r.pX.id, quantidade: 7 }], descontoPercentual: 7.5, formaPagamento: 'Cartão de crédito', chave: 'venda-00002' }));
  await fazer('Compra mais cara', (d) => registrarCompra(d, { insumoId: r.blend.id, quantidade: 2000, valorTotal: 99.99, em: '2026-12-08', situacao: 'pago', forma: 'Pix', chave: 'compra-0005' }));
  await fazer('Muda a ficha e o preço', (d) => {
    editarFicha(d, r.fX.id, { nome: 'X Burger', rendimento: 2, itens: [{ insumoId: r.blend.id, quantidade: 320, unidade: 'g' }, { insumoId: r.pao.id, quantidade: 2, unidade: 'un' }] });
    editarProduto(d, r.pX.id, { nome: 'X Burger', precoVenda: 29.9, fichaId: r.fX.id });
  });
  r.v3 = await fazer('Venda que será reembolsada', (d) => criarVenda(d, { itens: [{ produtoId: r.pX.id, quantidade: 1 }], formaPagamento: 'Pix', chave: 'venda-00003' }));
  const diaVenda = r.v3.em;
  await fazer('Cancela com reembolso', (d) => cancelarVenda(d, r.v3.id, 'cliente desistiu', { modo: 'reembolso', em: diaVenda, forma: 'Pix', chave: 'reemb-0001' }));
  r.v4 = await fazer('Venda por engano', (d) => criarVenda(d, { itens: [{ produtoId: r.pR.id, quantidade: 1 }], formaPagamento: 'Dinheiro', valorRecebido: 10, chave: 'venda-00004' }));
  await fazer('Anula venda', (d) => cancelarVenda(d, r.v4.id, 'digitada errado'));
  r.re = await fazer('Devolução parcial', (d) => registrarReembolso(d, r.v1.id, { valor: 10, em: diaVenda, forma: 'Pix', motivo: 'lanche frio', chave: 'reemb-0002' }));
  await fazer('Estorna devolução', (d) => estornarReembolso(d, r.v1.id, r.re.id, 'cliente recusou'));
  await fazer('Devolução parcial certa', (d) => registrarReembolso(d, r.v1.id, { valor: 7.35, em: diaVenda, forma: 'Pix', motivo: 'abatimento', chave: 'reemb-0003' }));
  r.v5 = await fazer('Venda grátis (100%)', (d) => criarVenda(d, { itens: [{ produtoId: r.pR.id, quantidade: 1 }], descontoPercentual: 100, chave: 'venda-00005' }));

  // Perdas e inventário.
  await fazer('Perda', (d) => registrarPerda(d, { insumoId: r.blend.id, quantidade: 333, motivo: 'vencimento', observacao: 'geladeira desligou' }));
  await fazer('Inventário', (d) => aplicarInventario(d, { [r.blend.id]: 8000.5, [r.pao.id]: 130 }, 'contagem de sexta'));
  await fazer('Perda com negativo autorizado', (d) => registrarPerda(d, { insumoId: r.pao.id, quantidade: 131, motivo: 'outro', permitirNegativo: true, justificativaNegativo: 'contagem atrasada' }));
  await fazer('Compra cobre o negativo', (d) => registrarCompra(d, { insumoId: r.pao.id, quantidade: 60, valorTotal: 84.5, em: '2026-12-09', situacao: 'pago', forma: 'Dinheiro', chave: 'compra-0006' }));

  // Financeiro.
  r.alu = await fazer('Aluguel pendente', (d) => criarLancamento(d, { tipo: 'despesa', categoria: 'Aluguel', descricao: 'Aluguel dezembro', valor: 1800, em: '2026-12-05', vencimento: '2026-12-10' }));
  await fazer('Paga aluguel em parte', (d) => registrarPagamento(d, r.alu.id, { valor: 900.1, em: '2026-12-10', forma: 'Pix' }));
  r.gas = await fazer('Gás pago', (d) => criarLancamento(d, { tipo: 'despesa', categoria: 'Gás', descricao: 'Botijão', valor: 130, em: '2026-12-03', pago: true, formaPagamento: 'Dinheiro' }));
  await fazer('Edita gás', (d) => editarLancamento(d, r.gas.id, { tipo: 'despesa', categoria: 'Gás', descricao: 'Botijão P13', valor: 135.5, em: '2026-12-03', pago: true, formaPagamento: 'Dinheiro', dataPagamento: '2026-12-03' }));
  await fazer('Marca pendente', (d) => marcarPago(d, r.gas.id, false));
  await fazer('Quita de novo', (d) => marcarPago(d, r.gas.id, true, { em: '2026-12-07', forma: 'Pix' }));
  await fazer('Empréstimo', (d) => criarLancamento(d, { tipo: 'receita', categoria: 'Empréstimo', descricao: 'Banco', valor: 3000, em: '2026-12-01', pago: true, formaPagamento: 'Pix' }));
  await fazer('Juros', (d) => criarLancamento(d, { tipo: 'despesa', categoria: 'Juros e encargos financeiros', descricao: 'Juros', valor: 45.67, em: '2026-12-08', pago: true }));
  r.mkt = await fazer('Marketing', (d) => criarLancamento(d, { tipo: 'despesa', categoria: 'Marketing', descricao: 'Panfleto', valor: 80, em: '2026-12-08' }));
  await fazer('Cancela marketing', (d) => cancelarLancamento(d, r.mkt.id, 'não foi feito'));
  await fazer('Evento', (d) => criarLancamento(d, { tipo: 'receita', categoria: 'Outras receitas', descricao: 'Evento', valor: 250.25, em: '2026-11-28', pago: true, dataPagamento: '2026-12-01' }));
  await fazer('Configurações', (d) => { d.settings.metaCMV = 32.5; d.settings.nome = 'Burger Teste'; });
  return r;
}
