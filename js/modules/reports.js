// Relatórios: DRE simplificada, vendas, produtos, formas de pagamento e estoque.
import { esc, fmtMoeda, fmtPct, fmtNum, fmtDia, hoje, inicioDoMes, isoDia, baixarCSV, noIntervalo } from '../utils.js';
import { resumoVendas } from '../calculations/sales.js';
import { resumoFinanceiro } from '../calculations/finance.js';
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
  const outras = rf.lista.filter((l) => l.tipo === 'receita' && l.origem !== 'venda').reduce((a, l) => a + l.valor, 0);
  const despesas = rf.totalDespesas;
  const lucroBruto = rv.receita - rv.custo;
  const resultado = lucroBruto + outras - despesas;
  const meta = d.settings.metaCMV ?? 35;
  const dentroMeta = rv.receita > 0 && rv.cmvPct <= meta;
  const baixos = abaixoDoMinimo(d.insumos);
  const producoes = d.producoes.filter((p) => !p.cancelada && noIntervalo(p.em, de, ate));
  const custoProducao = producoes.reduce((a, p) => a + p.custoTotal, 0);
  const lotesProduzidos = producoes.reduce((a, p) => a + (p.lotes || 0), 0);

  el.innerHTML = `<h1>Relatórios</h1>
    <div class="seg">${PERIODOS.map(([k, n]) => `<button class="${k === preset ? 'on' : ''}" data-p="${k}">${n}</button>`).join('')}</div>
    ${preset === 'custom' ? `<div class="g2"><div><label for="rd">De</label><input type="date" id="rd" value="${esc(deCustom)}"></div><div><label for="ra">Até</label><input type="date" id="ra" value="${esc(ateCustom)}"></div></div><button id="r-aplicar">Aplicar datas</button>` : ''}
    <p class="mut">${de || ate ? `Período: ${de ? fmtDia(de) : 'início'} até ${ate ? fmtDia(ate) : 'hoje'}` : 'Todos os dados registrados'}</p>
    <div class="kpis">
      ${kpi('Receita de vendas', fmtMoeda(rv.receita), `${rv.quantidade} venda${rv.quantidade === 1 ? '' : 's'}`)}
      ${kpi('CMV', fmtMoeda(rv.custo), `${fmtPct(rv.cmvPct)} da receita · meta ${fmtPct(meta)}`, dentroMeta ? 'ok' : 'neg')}
      ${kpi('Lucro bruto', fmtMoeda(lucroBruto), `margem ${fmtPct(rv.margemPct)}`)}
      ${kpi('Despesas', fmtMoeda(despesas), '', 'neg')}
      ${kpi('Resultado', fmtMoeda(resultado), 'lucro bruto + outras receitas − despesas', resultado >= 0 ? 'ok' : 'neg')}
      ${kpi('Ticket médio', fmtMoeda(rv.ticketMedio))}
      ${kpi('Itens vendidos', fmtNum(rv.itens))}
      ${kpi('Custo de produção', fmtMoeda(custoProducao), `${lotesProduzidos} lote${lotesProduzidos === 1 ? '' : 's'}`)}
    </div>
    <section class="card"><h2>DRE simplificada</h2>
      <table>
        <tr><td>Receita de vendas</td><td>${fmtMoeda(rv.receita)}</td></tr>
        <tr><td>(−) CMV — custo dos insumos vendidos</td><td>${fmtMoeda(rv.custo)}</td></tr>
        <tr><td><b>= Lucro bruto</b></td><td><b>${fmtMoeda(lucroBruto)}</b></td></tr>
        <tr><td>(+) Outras receitas</td><td>${fmtMoeda(outras)}</td></tr>
        <tr><td>(−) Despesas operacionais</td><td>${fmtMoeda(despesas)}</td></tr>
        <tr><td><b>= Resultado do período</b></td><td><b class="${resultado >= 0 ? 'pos' : 'neg'}">${fmtMoeda(resultado)}</b></td></tr>
      </table>
      <p class="mut">O CMV usa o custo dos insumos no momento da venda. Compras de insumos não entram como despesa aqui: elas viram estoque.</p>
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
    for (const v of rv.lista) linhas.push([v.numero, fmtDia(v.em), v.formaPagamento, (v.itens || []).map((i) => `${i.produtoNome} x${i.quantidade}`).join(' | '), v.total.toFixed(2).replace('.', ','), v.custoTotal.toFixed(2).replace('.', ','), (v.total - v.custoTotal).toFixed(2).replace('.', ','), v.cancelada ? 'cancelada' : 'ok']);
    baixarCSV(`wburger-vendas-${de || 'inicio'}-a-${ate || 'hoje'}.csv`, linhas);
  });
  el.querySelector('#csv-fin').addEventListener('click', () => {
    const linhas = [['Data', 'Tipo', 'Categoria', 'Descrição', 'Valor', 'Pago', 'Origem']];
    for (const l of rf.lista) linhas.push([fmtDia(l.em), l.tipo, l.categoria, l.descricao, l.valor.toFixed(2).replace('.', ','), l.pago ? 'sim' : 'não', l.origem]);
    baixarCSV(`wburger-financeiro-${de || 'inicio'}-a-${ate || 'hoje'}.csv`, linhas);
  });
  el.querySelector('#imprimir').addEventListener('click', () => window.print());
}
