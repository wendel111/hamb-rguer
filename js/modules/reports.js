// Relatórios: DRE simplificada, vendas, produtos, formas de pagamento e estoque.
import { esc, fmtMoeda, fmtPct, fmtNum, fmtDia, hoje, inicioDoMes, isoDia, baixarCSV, moedaCSV } from '../utils.js';
import { resumoVendas, pagamentosDaVenda } from '../calculations/sales.js';
import { resumoFinanceiro, fluxoCaixa, NATUREZAS, naturezaLancamento, situacaoLancamento, valorPago } from '../calculations/finance.js';
import { calcularDRE } from '../calculations/dre.js';
import { valorEstoque, abaixoDoMinimo } from '../calculations/inventory.js';
import { kpi } from '../ui.js';

const PERIODOS = [['mes', 'Este mês'], ['30', 'Últimos 30 dias'], ['7', 'Últimos 7 dias'], ['hoje', 'Hoje'], ['tudo', 'Tudo'], ['custom', 'Escolher datas']];
let preset = 'mes';
let deCustom = '';
let ateCustom = '';

function intervalo() {
  const h = hoje();
  if (preset === 'hoje') return { de: h, ate: h };
  if (preset === '7' || preset === '30') {
    const d = new Date(); d.setDate(d.getDate() - (Number(preset) - 1));
    return { de: isoDia(d), ate: h };
  }
  if (preset === 'tudo') return { de: '', ate: '' };
  if (preset === 'custom') return { de: deCustom || inicioDoMes(), ate: ateCustom || h };
  return { de: inicioDoMes(), ate: h };
}

export function relatorios(ctx, el) {
  const d = ctx.store.obter();
  const { de, ate } = intervalo();
  const rv = resumoVendas(d.vendas, de, ate);
  const rf = resumoFinanceiro(d.financeiro, de, ate);
  const dre = calcularDRE(d, de, ate);
  const cx = fluxoCaixa(d.financeiro, de, ate);
  const meta = d.settings.metaCMV ?? 35;
  const dentroMeta = dre.receitaLiquida > 0 && dre.cmvPct <= meta;
  const baixos = abaixoDoMinimo(d.insumos);
  const fora = dre.foraDoResultado;
  const linha = (rotulo, valor, cls = '') => `<tr><td>${rotulo}</td><td class="${cls}">${fmtMoeda(valor)}</td></tr>`;
  const forte = (rotulo, valor) => `<tr><td><b>${rotulo}</b></td><td><b class="${valor >= 0 ? 'pos' : 'neg'}">${fmtMoeda(valor)}</b></td></tr>`;

  el.innerHTML = `<h1>Relatórios</h1>
    <div class="seg">${PERIODOS.map(([k, n]) => `<button class="${k === preset ? 'on' : ''}" data-p="${k}">${n}</button>`).join('')}</div>
    ${preset === 'custom' ? `<div class="g2"><div><label for="rd">De</label><input type="date" id="rd" value="${esc(deCustom)}"></div><div><label for="ra">Até</label><input type="date" id="ra" value="${esc(ateCustom)}"></div></div><button id="r-aplicar">Aplicar datas</button>` : ''}
    <p class="mut">${de || ate ? `Período: ${de ? fmtDia(de) : 'início'} até ${ate ? fmtDia(ate) : 'hoje'}` : 'Todos os dados registrados'}</p>
    <div class="kpis">
      ${kpi('Faturamento líquido', fmtMoeda(dre.vendasLiquidas), `${rv.quantidade} venda${rv.quantidade === 1 ? '' : 's'} · bruto ${fmtMoeda(dre.receitaBruta)}`)}
      ${kpi('CMV', fmtMoeda(dre.cmv), `${fmtPct(dre.cmvPct)} da receita líquida · meta ${fmtPct(meta)}`, dentroMeta ? 'ok' : 'neg')}
      ${kpi('Lucro bruto', fmtMoeda(dre.lucroBruto))}
      ${kpi('Resultado operacional', fmtMoeda(dre.resultadoOperacional), 'antes de juros', dre.resultadoOperacional >= 0 ? 'ok' : 'neg')}
      ${kpi('Resultado do período', fmtMoeda(dre.resultado), 'lucro ou prejuízo', dre.resultado >= 0 ? 'ok' : 'neg')}
      ${kpi('Saldo de caixa', fmtMoeda(cx.saldo), 'entradas − saídas efetivas')}
      ${kpi('Ticket médio', fmtMoeda(rv.ticketMedio))}
      ${kpi('Itens vendidos', fmtNum(rv.itens))}
    </div>
    ${dre.avisos.length ? `<section class="card aviso"><h2>Pontos para conferir</h2>${dre.avisos.map((a) => `<p>• ${esc(a.texto)}</p>`).join('')}</section>` : ''}
    <section class="card"><h2>DRE gerencial</h2>
      <table>
        ${linha('Receita bruta de vendas', dre.receitaBruta)}
        ${linha('(−) Descontos concedidos', -dre.descontos)}
        ${dre.devolucoes ? linha('(−) Devoluções e abatimentos (na data do reembolso)', -dre.devolucoes) : ''}
        ${linha('= Vendas líquidas', dre.vendasLiquidas)}
        ${dre.outrasReceitas ? linha('(+) Outras receitas operacionais', dre.outrasReceitas) : ''}
        ${forte('= Receita líquida', dre.receitaLiquida)}
        ${linha('(−) CMV — custo dos produtos vendidos', -dre.cmv)}
        ${forte('= Lucro bruto', dre.lucroBruto)}
        ${dre.despesasPorGrupo.map((g) => linha(`(−) ${g.rotulo}`, -g.valor)).join('')}
        ${dre.perdasPorMotivo.map((p) => `<tr><td class="mut">&nbsp;&nbsp;&nbsp;perdas por ${esc(p.rotulo.toLowerCase())}</td><td class="mut">${fmtMoeda(p.valor)}</td></tr>`).join('')}
        ${forte('= Resultado operacional', dre.resultadoOperacional)}
        ${linha('(−) Juros e encargos financeiros', -dre.despesasFinanceiras)}
        ${forte('= Resultado do período', dre.resultado)}
      </table>
      <p class="mut">Competência: vendas pela data da venda, despesas pela data do lançamento (pagas ou não). O CMV é o custo congelado em cada venda e não muda se o preço dos insumos mudar depois. Vendas canceladas não entram (${dre.informativo.vendasCanceladas} no período, ${fmtMoeda(dre.informativo.valorCancelado)}). Devoluções de dinheiro em vendas que continuam válidas entram na data do reembolso. Perdas de estoque são despesa operacional pelo custo médio do momento, fora do CMV.</p>
    </section>
    <section class="card"><h2>Fora do resultado</h2>
      <p class="mut">Movimentam dinheiro ou estoque, mas não são receita nem despesa.</p>
      <table>
        ${linha('Aportes de capital', fora.aportes)}
        ${linha('Empréstimos recebidos', fora.emprestimosRecebidos)}
        ${linha('Pagamento de principal de empréstimos', fora.amortizacoes)}
        ${linha('Transferências entre contas próprias', fora.transferencias)}
        ${linha('Compras de insumos (viraram estoque)', fora.comprasEstoque)}
        ${linha(`Custo de produção de preparos (${dre.informativo.lotesProduzidos} ${dre.informativo.lotesProduzidos === 1 ? 'lote' : 'lotes'})`, dre.informativo.custoProducao)}
        ${linha('Perdas anteriores à classificação (não entram no resultado)', dre.informativo.perdasAnteriores)}
        ${linha('Ajustes de inventário (líquido, pelo custo)', dre.informativo.ajustesInventario)}
      </table>
      <p class="mut">Perdas registradas antes da classificação não foram convertidas em despesa: aparecem aqui só para acompanhamento. Ajustes de inventário (diferença entre o sistema e a contagem) também ficam fora do resultado.</p>
    </section>
    <section class="card"><h2>Produtos mais vendidos</h2>
      ${rv.ranking.length ? `<table><tr><td>Produto</td><td>Qtd</td><td>Receita</td></tr>${rv.ranking.map((p) => `<tr><td>${esc(p.nome)}</td><td>${fmtNum(p.quantidade)}</td><td>${fmtMoeda(p.receita)}</td></tr>`).join('')}</table>` : '<p class="mut">Nenhuma venda no período.</p>'}
    </section>
    <section class="card"><h2>Formas de pagamento</h2>
      ${Object.keys(rv.porForma).length ? `<table>${Object.entries(rv.porForma).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${fmtMoeda(v)}</td></tr>`).join('')}</table>` : '<p class="mut">Nenhuma venda no período.</p>'}
    </section>
    <section class="card"><h2>Estoque hoje</h2>
      <div class="item"><span>Valor em estoque (custo médio)</span><b>${fmtMoeda(valorEstoque(d.insumos))}</b></div>
      <div class="item"><span>Insumos abaixo do mínimo</span><b class="${baixos.length ? 'neg' : ''}">${baixos.length}</b></div>
      ${baixos.slice(0, 8).map((i) => `<div class="mut">• ${esc(i.nome)}: ${fmtNum(i.estoqueAtual)} ${i.tipo === 'massa' ? 'g' : i.tipo === 'volume' ? 'ml' : 'un'} (mínimo ${fmtNum(i.estoqueMinimo)})</div>`).join('')}
    </section>
    <section class="card"><h2>Exportar</h2>
      <button class="sec" id="csv-vendas">Baixar vendas do período (CSV)</button>
      <button class="sec" id="csv-fin">Baixar financeiro do período (CSV)</button>
      <button class="sec" id="imprimir">Imprimir / salvar PDF</button>
    </section>`;

  el.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => { preset = b.dataset.p; relatorios(ctx, el); }));
  el.querySelector('#r-aplicar')?.addEventListener('click', () => {
    deCustom = el.querySelector('#rd').value; ateCustom = el.querySelector('#ra').value;
    if (deCustom && ateCustom && deCustom > ateCustom) { el.querySelector('#rd').value = ateCustom; deCustom = ateCustom; }
    relatorios(ctx, el);
  });
  el.querySelector('#csv-vendas').addEventListener('click', () => {
    const linhas = [['Venda', 'Data', 'Pagamento', 'Itens', 'Total', 'CMV', 'Lucro', 'Situação']];
    linhas[0] = ['Venda', 'Data', 'Pagamentos', 'Itens', 'Subtotal', 'Desconto', 'Total', 'CMV', 'Lucro bruto', 'Situação'];
    for (const v of rv.lista) linhas.push([v.numero, fmtDia(v.em), pagamentosDaVenda(v).map((p) => `${p.forma} ${moedaCSV(p.valor)}`).join(' + '), (v.itens || []).map((i) => `${i.produtoNome} x${i.quantidade}`).join(' | '), moedaCSV(v.subtotal ?? v.total), moedaCSV(v.desconto || 0), moedaCSV(v.total), moedaCSV(v.custoTotal), moedaCSV(v.total - (v.custoTotal || 0)), v.cancelada ? 'cancelada' : 'ok']);
    baixarCSV(`wburger-vendas-${de || 'inicio'}-a-${ate || 'hoje'}.csv`, linhas);
  });
  el.querySelector('#csv-fin').addEventListener('click', () => {
    const linhas = [['Data', 'Tipo', 'Categoria', 'Natureza', 'Descrição', 'Valor', 'Pago', 'Situação', 'Origem']];
    for (const l of rf.lista) linhas.push([fmtDia(l.em), l.tipo, l.categoria, NATUREZAS[naturezaLancamento(l)].rotulo, l.descricao, moedaCSV(l.valor), moedaCSV(valorPago(l)), situacaoLancamento(l), l.origem]);
    baixarCSV(`wburger-financeiro-${de || 'inicio'}-a-${ate || 'hoje'}.csv`, linhas);
  });
  el.querySelector('#imprimir').addEventListener('click', () => window.print());
}
