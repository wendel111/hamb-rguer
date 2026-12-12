import { esc, diasDesde, fmtData, fmtMoeda, fmtNum, fmtQtd, fmtPct, hoje, inicioDoMes, isoDia } from '../utils.js';
import { valorEstoque, abaixoDoMinimo } from '../calculations/inventory.js';
import { resumoVendas } from '../calculations/sales.js';
import { fluxoCaixa, emAberto, saldoPendente } from '../calculations/finance.js';
import { calcularDRE } from '../calculations/dre.js';
import { somaMoeda } from '../calculations/money.js';
import { fazerBackup } from './settings.js';
import { definirAbaEstoque } from './inventory.js';
import { definirAbaFinanceiro } from './finance.js';
import { kpi } from '../ui.js';

const PERIODOS = [['mes', 'Este mês'], ['30', 'Últimos 30 dias'], ['7', 'Últimos 7 dias'], ['hoje', 'Hoje']];
let periodo = 'mes';

function intervalo() {
  const h = hoje();
  if (periodo === 'hoje') return { de: h, ate: h };
  if (periodo === '7' || periodo === '30') {
    const d = new Date(); d.setDate(d.getDate() - (Number(periodo) - 1));
    return { de: isoDia(d), ate: h };
  }
  return { de: inicioDoMes(), ate: h };
}

export function inicio(ctx, el) {
  const d = ctx.store.obter();
  const dias = diasDesde(d.settings.ultimoBackup);
  const precisa = dias === null || dias > 7;
  const ativos = d.insumos.filter((i) => i.ativo);
  const baixos = abaixoDoMinimo(d.insumos);
  const { de, ate } = intervalo();
  const vendasHoje = resumoVendas(d.vendas, hoje(), hoje());
  const vendas = resumoVendas(d.vendas, de, ate);
  const caixa = fluxoCaixa(d.financeiro, de, ate);
  const dre = calcularDRE(d, de, ate);
  const recentes = d.vendas.filter((v) => !v.cancelada).slice(-4).reverse();
  const compras = d.movimentos.filter((m) => m.tipo === 'compra' && !m.estornadoPor).slice(-4).reverse();
  const totalAPagar = somaMoeda(emAberto(d.financeiro, 'despesa'), saldoPendente);
  const top = vendas.ranking.slice(0, 3);
  const meta = d.settings.metaCMV ?? 35;
  const nomeInsumo = (id) => d.insumos.find((i) => i.id === id)?.nome || 'Insumo removido';
  const nomeFornecedor = (id) => d.fornecedores.find((f) => f.id === id)?.nome || '';
  const cap = ctx.store.capacidade();

  el.innerHTML = `
    <h1>${esc(d.settings.nome)}</h1>
    <p class="mut">Gestão de estoque, custos, vendas e financeiro</p>
    ${ctx.backendReal ? '' : '<div class="card erro"><b>Armazenamento bloqueado.</b> O navegador não permite salvar dados (aba privada?). Nada do que você fizer será mantido. Abra o app em uma aba normal.</div>'}
    ${ctx.store.aviso() ? `<div class="card aviso">${esc(ctx.store.aviso())}</div>` : ''}
    ${cap.nivel === 'alerta' || cap.nivel === 'critico' ? `<div class="card ${cap.nivel === 'critico' ? 'erro' : 'aviso'}"><b>Armazenamento em ${Math.round(cap.pct * 100)}% da capacidade deste navegador.</b>
      ${cap.nivel === 'critico' ? 'Para proteger seus dados, novas gravações estão bloqueadas.' : 'Perto do limite, o app vai parar de gravar para proteger os dados.'} Baixe um backup agora. <button class="sec mini" data-ir="config">Ver armazenamento</button></div>` : ''}

    <section class="card ${precisa ? 'aviso' : ''}">
      <h2>Backup</h2>
      <p>${d.settings.ultimoBackup ? `Último backup: ${fmtData(d.settings.ultimoBackup)}${dias > 0 ? ` (há ${dias} dia${dias > 1 ? 's' : ''})` : ' (hoje)'}.` : 'Você ainda não fez nenhum backup.'}</p>
      <p class="mut">${ctx.store.modo === 'supabase' ? 'Os dados ficam no Supabase e aparecem em todos os aparelhos da empresa. O arquivo de backup é uma cópia extra: guarde fora do celular.' : 'Seus dados ficam só neste aparelho. Limpar os dados do navegador apaga tudo. Guarde o arquivo de backup fora do celular.'}</p>
      <button id="bk">Baixar backup agora</button>
    </section>

    <div class="linha-titulo"><b>Indicadores</b><select id="d-per" aria-label="Período dos indicadores">${PERIODOS.map(([k, n]) => `<option value="${k}" ${k === periodo ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="kpis">
      ${kpi('Vendas hoje', fmtMoeda(vendasHoje.receita), `${vendasHoje.quantidade} venda${vendasHoje.quantidade === 1 ? '' : 's'}`)}
      ${kpi('Faturamento líquido do período', fmtMoeda(dre.vendasLiquidas), `${vendas.quantidade} venda${vendas.quantidade === 1 ? '' : 's'}${dre.devolucoes ? ` · devoluções ${fmtMoeda(dre.devolucoes)}` : ''}`)}
      ${kpi('CMV do período', fmtPct(dre.cmvPct), `${fmtMoeda(dre.cmv)} · meta ${fmtPct(meta)}`, dre.receitaLiquida > 0 && dre.cmvPct <= meta ? 'ok' : dre.receitaLiquida > 0 ? 'neg' : '')}
      ${kpi('Lucro bruto (receita − CMV)', fmtMoeda(dre.lucroBruto), `margem ${fmtPct(dre.receitaLiquida > 0 ? (dre.lucroBruto / dre.receitaLiquida) * 100 : 0)}`, dre.receitaLiquida > 0 && dre.lucroBruto >= 0 ? 'ok' : dre.receitaLiquida > 0 ? 'neg' : '')}
    </div>

    <section class="card"><div class="linha-titulo"><b>Financeiro do período</b><button class="sec mini" data-ir="financeiro">Abrir</button></div>
      <div class="item"><span>Entradas de caixa</span><b class="pos">${fmtMoeda(caixa.entradas)}</b></div>
      <div class="item"><span>Saídas de caixa</span><b class="neg">${fmtMoeda(caixa.saidas)}</b></div>
      <div class="item"><span>Saldo de caixa (não é lucro)</span><b class="${caixa.saldo >= 0 ? 'pos' : 'neg'}">${fmtMoeda(caixa.saldo)}</b></div>
      <div class="item"><span>Resultado do período (DRE)</span><b class="${dre.resultado >= 0 ? 'pos' : 'neg'}">${fmtMoeda(dre.resultado)}</b></div>
    </section>

    ${baixos.length || totalAPagar > 0 ? `<section class="card aviso"><h2>Alertas</h2>
      ${baixos.length ? `<div class="item"><span>${baixos.length} insumo${baixos.length === 1 ? '' : 's'} abaixo do mínimo</span><button class="sec mini" data-ir="estoque">Ver estoque</button></div>` : ''}
      ${totalAPagar > 0 ? `<div class="item"><span>${fmtMoeda(totalAPagar)} em contas a pagar</span><button class="sec mini" data-ir="financeiro" data-fin="contas">Ver contas</button></div>` : ''}
    </section>` : ''}

    <section class="card"><h2>Ações rápidas</h2><div class="acoes">
      <button data-ir="vender">Vender</button>
      <button class="sec" data-ir="cardapio">Cardápio</button>
      <button class="sec" data-ir="estoque">Estoque</button>
      <button class="sec" data-ir="relatorios">Relatórios</button>
    </div></section>

    ${ativos.length ? `<section class="card"><h2>Estoque</h2>
      <div class="item"><span>Valor em estoque (custo médio)</span><b>${fmtMoeda(valorEstoque(d.insumos))}</b></div>
      <div class="item"><span>Insumos ativos</span><b>${ativos.length}</b></div>
      <div class="item"><span>Abaixo do mínimo</span><b class="${baixos.length ? 'neg' : 'pos'}">${baixos.length}</b></div>
      ${baixos.slice(0, 5).map((i) => `<div class="mut">• ${esc(i.nome)}: ${fmtQtd(i.estoqueAtual, i.tipo)} (mínimo ${fmtQtd(i.estoqueMinimo, i.tipo)})</div>`).join('')}
      <div class="linha-titulo"><b>Compras recentes</b><button class="sec mini" data-ir="estoque" data-aba="compras">Ver compras</button></div>
      ${compras.length ? compras.map((m) => {
        const ins = d.insumos.find((i) => i.id === m.insumoId);
        const forn = nomeFornecedor(m.fornecedorId);
        return `<div class="item"><div><b>${esc(nomeInsumo(m.insumoId))}</b>
          <div class="mut">${fmtData(m.em)} · ${fmtQtd(m.quantidade, ins?.tipo)}${forn ? ' · ' + esc(forn) : ''}</div></div>
          <b>${fmtMoeda(m.custoTotal)}</b></div>`;
      }).join('') : '<p class="mut">Nenhuma compra registrada ainda.</p>'}
    </section>`
    : `<section class="card vazio"><h2>Estoque</h2><p class="mut">Nenhum insumo cadastrado. Comece pela aba Estoque, em "Novo insumo".</p><button class="sec" data-ir="estoque">Ir para o Estoque</button></section>`}

    <section class="card"><h2>Vendas recentes</h2>
      ${recentes.length ? recentes.map((v) => `<div class="item"><span>Venda #${v.numero}<div class="mut">${fmtData(v.em)} · ${esc(v.formaPagamento || '')}</div></span><b>${fmtMoeda(v.total)}</b></div>`).join('') : '<p class="mut">Nenhuma venda registrada ainda.</p>'}
      ${top.length ? `<div class="linha-titulo"><b>Mais vendidos no período</b></div>
        ${top.map((p) => `<div class="item"><span>${esc(p.nome)}</span><span>${fmtNum(p.quantidade)} un · ${fmtMoeda(p.receita)}</span></div>`).join('')}` : ''}
      <button class="sec" data-ir="vender">Abrir Vender</button>
    </section>

    <section class="card"><h2>Cardápio</h2>
      <div class="item"><span>Fichas técnicas ativas</span><b>${d.fichas.filter((f) => f.ativo).length}</b></div>
      <div class="item"><span>Produtos ativos</span><b>${d.produtos.filter((p) => p.ativo).length}</b></div>
      <div class="item"><span>Lotes produzidos (total)</span><b>${d.producoes.filter((p) => !p.cancelada).reduce((a, p) => a + (p.lotes || 0), 0)}</b></div>
    </section>`;

  el.querySelector('#d-per').addEventListener('change', (e) => { periodo = e.target.value; inicio(ctx, el); });
  el.querySelector('#bk').addEventListener('click', async () => { await fazerBackup(ctx); ctx.rerender(); });
  el.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.aba) definirAbaEstoque(b.dataset.aba);
    if (b.dataset.fin) definirAbaFinanceiro(b.dataset.fin);
    location.hash = '#/' + b.dataset.ir;
  }));
}
