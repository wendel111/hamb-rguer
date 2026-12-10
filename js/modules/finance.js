// Financeiro: receitas, despesas, contas a pagar/receber e resumo por período.
import { esc, toast, parseNum, fmtMoeda, fmtDia, fmtData, hoje, inicioDoMes, isoDia } from '../utils.js';
import {
  TIPOS_LANCAMENTO, CATEGORIAS_RECEITA, CATEGORIAS_DESPESA, FORMAS_PAGAMENTO,
  criarLancamento, editarLancamento, marcarPago, cancelarLancamento, resumoFinanceiro, lancamentosNoPeriodo,
} from '../calculations/finance.js';
import { vazio, opcoes, kpi } from '../ui.js';

const ABAS = [['resumo', 'Resumo'], ['lancamentos', 'Lançamentos']];
const PERIODOS = [['mes', 'Este mês'], ['30', 'Últimos 30 dias'], ['7', 'Últimos 7 dias'], ['hoje', 'Hoje'], ['tudo', 'Tudo']];
let sub = 'resumo';
let preset = 'mes';
let form = null;
let filtroTipo = '';
let filtroStatus = '';
let cancelando = null;
let motivo = '';

function intervalo(p = preset) {
  const h = hoje();
  if (p === 'hoje') return { de: h, ate: h };
  if (p === '7' || p === '30') {
    const d = new Date(); d.setDate(d.getDate() - (Number(p) - 1));
    return { de: isoDia(d), ate: h };
  }
  if (p === 'tudo') return { de: '', ate: '' };
  return { de: inicioDoMes(), ate: h };
}

export function financeiro(ctx, el) {
  el.innerHTML = `<h1>Financeiro</h1>
    <div class="seg">${ABAS.map(([k, n]) => `<button class="${k === sub ? 'on' : ''}" data-s="${k}">${n}</button>`).join('')}</div>
    <label for="fin-p">Período</label><select id="fin-p">${opcoes(PERIODOS, preset)}</select>
    <div id="v"></div>`;
  el.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => { sub = b.dataset.s; form = null; cancelando = null; financeiro(ctx, el); }));
  el.querySelector('#fin-p').addEventListener('change', (e) => { preset = e.target.value; financeiro(ctx, el); });
  const box = el.querySelector('#v');
  if (sub === 'resumo') viewResumo(ctx, box, el);
  else viewLancamentos(ctx, box, el);
}

function viewResumo(ctx, box, el) {
  const d = ctx.store.obter();
  const { de, ate } = intervalo();
  const r = resumoFinanceiro(d.financeiro, de, ate);
  const despesasCat = Object.entries(r.porCategoria).filter(([k]) => k.startsWith('despesa:')).sort((a, b) => b[1] - a[1]);
  const receitasCat = Object.entries(r.porCategoria).filter(([k]) => k.startsWith('receita:')).sort((a, b) => b[1] - a[1]);
  const recentes = [...r.lista].sort((a, b) => String(b.em).localeCompare(String(a.em))).slice(0, 8);

  box.innerHTML = `<div class="kpis">
      ${kpi('Receitas', fmtMoeda(r.totalReceitas), '', 'ok')}
      ${kpi('Despesas', fmtMoeda(r.totalDespesas), '', 'neg')}
      ${kpi('Saldo', fmtMoeda(r.saldo), '', r.saldo >= 0 ? 'ok' : 'neg')}
      ${kpi('A receber', fmtMoeda(r.pendentesReceber))}
      ${kpi('A pagar', fmtMoeda(r.pendentesPagar))}
    </div>
    <section class="card"><h2>Despesas por categoria</h2>
      ${despesasCat.length ? despesasCat.map(([k, v]) => `<div class="item"><span>${esc(k.split(':')[1])}</span><b>${fmtMoeda(v)}</b></div>`).join('') : '<p class="mut">Nenhuma despesa no período.</p>'}</section>
    <section class="card"><h2>Receitas por categoria</h2>
      ${receitasCat.length ? receitasCat.map(([k, v]) => `<div class="item"><span>${esc(k.split(':')[1])}</span><b>${fmtMoeda(v)}</b></div>`).join('') : '<p class="mut">Nenhuma receita no período.</p>'}</section>
    <section class="card"><h2>Últimos lançamentos</h2>
      ${recentes.length ? recentes.map((l) => linhaLancamento(l)).join('') : '<p class="mut">Nenhum lançamento no período.</p>'}</section>`;
}

function linhaLancamento(l) {
  return `<div class="item"><div><b>${esc(l.descricao)}</b> ${l.origem === 'venda' ? '<span class="badge azul">venda</span>' : ''} ${l.pago ? '' : '<span class="badge">pendente</span>'}
    <div class="mut">${fmtDia(l.em)} · ${esc(l.categoria)}${l.formaPagamento ? ' · ' + esc(l.formaPagamento) : ''}${l.vencimento ? ` · vence ${fmtDia(l.vencimento)}` : ''}</div></div>
    <div class="dir"><b class="${l.tipo === 'receita' ? 'pos' : 'neg'}">${l.tipo === 'receita' ? '+' : '−'} ${fmtMoeda(l.valor)}</b></div></div>`;
}

function viewLancamentos(ctx, box, el) {
  const d = ctx.store.obter();
  const { de, ate } = intervalo();
  let lista = lancamentosNoPeriodo(d.financeiro, de, ate);
  if (filtroTipo) lista = lista.filter((l) => l.tipo === filtroTipo);
  if (filtroStatus === 'pago') lista = lista.filter((l) => l.pago);
  if (filtroStatus === 'pendente') lista = lista.filter((l) => !l.pago);
  lista = [...lista].sort((a, b) => String(b.em).localeCompare(String(a.em)) || String(b.criadoEm).localeCompare(String(a.criadoEm)));

  box.innerHTML = `<button id="novo">${form === 'novo' ? 'Fechar cadastro' : 'Novo lançamento'}</button>
    <div id="frm"></div>
    <div class="g2"><div><label for="ft">Tipo</label><select id="ft">${opcoes([['', 'Todos'], ['receita', 'Receitas'], ['despesa', 'Despesas']], filtroTipo)}</select></div>
      <div><label for="fs">Situação</label><select id="fs">${opcoes([['', 'Todas'], ['pago', 'Pagas/recebidas'], ['pendente', 'Pendentes']], filtroStatus)}</select></div></div>
    <section class="card">${lista.length ? lista.map((l) => `<div class="item"><div><b>${esc(l.descricao)}</b> ${l.origem === 'venda' ? '<span class="badge azul">venda</span>' : ''} ${l.pago ? '<span class="badge verde">pago</span>' : '<span class="badge">pendente</span>'}
      <div class="mut">${fmtDia(l.em)} · ${esc(l.categoria)}${l.formaPagamento ? ' · ' + esc(l.formaPagamento) : ''}${l.vencimento ? ` · vence ${fmtDia(l.vencimento)}` : ''}</div>
      ${l.cancelado ? `<div class="mut neg">Cancelado: ${esc(l.motivoCancelamento)}</div>` : ''}
      ${cancelando === l.id ? `<label for="lm">Motivo do cancelamento</label><input id="lm" value="${esc(motivo)}"><button class="mini perigo" id="lok">Confirmar</button><button class="sec mini" id="lx">Voltar</button>` : ''}</div>
      <div class="dir"><b class="${l.tipo === 'receita' ? 'pos' : 'neg'}">${l.tipo === 'receita' ? '+' : '−'} ${fmtMoeda(l.valor)}</b>
      ${l.origem !== 'venda' && !l.cancelado ? `<div><button class="sec mini" data-pg="${l.id}">${l.pago ? 'Marcar pendente' : 'Marcar pago'}</button>
        <button class="sec mini" data-ed="${l.id}">Editar</button><button class="sec mini" data-cx="${l.id}">Cancelar</button></div>` : ''}</div></div>`).join('') : '<p class="mut">Nenhum lançamento com esses filtros.</p>'}</section>`;

  box.querySelector('#novo').addEventListener('click', () => { form = form === 'novo' ? null : 'novo'; viewLancamentos(ctx, box, el); });
  box.querySelector('#ft').addEventListener('change', (e) => { filtroTipo = e.target.value; viewLancamentos(ctx, box, el); });
  box.querySelector('#fs').addEventListener('change', (e) => { filtroStatus = e.target.value; viewLancamentos(ctx, box, el); });

  box.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => {
    const l = d.financeiro.find((x) => x.id === b.dataset.pg);
    const r = ctx.store.atualizar((x) => marcarPago(x, l.id, !l.pago), `${l.pago ? 'Marcou como pendente' : 'Marcou como pago'}: ${l.descricao}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(l.pago ? 'Lançamento marcado como pendente.' : 'Lançamento marcado como pago.');
    viewLancamentos(ctx, box, el);
  }));
  box.querySelectorAll('[data-ed]').forEach((b) => b.addEventListener('click', () => { form = b.dataset.ed; viewLancamentos(ctx, box, el); }));
  box.querySelectorAll('[data-cx]').forEach((b) => b.addEventListener('click', () => { cancelando = b.dataset.cx; motivo = ''; viewLancamentos(ctx, box, el); }));
  box.querySelector('#lx')?.addEventListener('click', () => { cancelando = null; viewLancamentos(ctx, box, el); });
  box.querySelector('#lok')?.addEventListener('click', () => {
    motivo = box.querySelector('#lm').value;
    if (!motivo.trim()) return toast('Informe o motivo do cancelamento.', 'erro');
    const r = ctx.store.atualizar((x) => cancelarLancamento(x, cancelando, motivo), 'Lançamento cancelado');
    if (!r.ok) return toast(r.erro, 'erro');
    toast('Lançamento cancelado. Ele continua no histórico.');
    cancelando = null; motivo = ''; viewLancamentos(ctx, box, el);
  });

  if (form) {
    const l = form === 'novo' ? null : d.financeiro.find((x) => x.id === form);
    desenharForm(ctx, box.querySelector('#frm'), el, d, l);
  }
}

function desenharForm(ctx, box, el, d, l) {
  const novo = !l;
  const tipoInicial = l?.tipo || 'despesa';
  box.innerHTML = `<section class="card"><h2>${novo ? 'Novo lançamento' : 'Editar lançamento'}</h2>
    <div class="g2"><div><label for="l-tipo">Tipo</label><select id="l-tipo">${opcoes(Object.entries(TIPOS_LANCAMENTO).map(([k, v]) => [k, v]), tipoInicial)}</select></div>
      <div><label for="l-cat">Categoria</label><select id="l-cat"></select></div></div>
    <label for="l-desc">Descrição</label><input id="l-desc" maxlength="80" value="${esc(l?.descricao || '')}">
    <div class="g2"><div><label for="l-valor">Valor (R$)</label><input id="l-valor" inputmode="decimal" value="${l ? String(l.valor).replace('.', ',') : ''}"></div>
      <div><label for="l-em">Data</label><input type="date" id="l-em" value="${esc(l?.em || hoje())}"></div></div>
    <div class="g2"><div><label for="l-venc">Vencimento (opcional)</label><input type="date" id="l-venc" value="${esc(l?.vencimento || '')}"></div>
      <div><label for="l-forma">Forma de pagamento</label><select id="l-forma"><option value="">—</option>${opcoes(FORMAS_PAGAMENTO, l?.formaPagamento || '')}</select></div></div>
    <label for="l-forn">Fornecedor (opcional)</label><select id="l-forn"><option value="">—</option>${opcoes(d.fornecedores.filter((f) => f.ativo).map((f) => [f.id, f.nome]), l?.fornecedorId || '')}</select>
    <label class="chk"><input type="checkbox" id="l-pago" ${l?.pago ? 'checked' : ''}> Já foi ${tipoInicial === 'receita' ? 'recebido' : 'pago'}</label>
    <button id="l-ok">${novo ? 'Salvar lançamento' : 'Salvar alterações'}</button><button class="sec" id="l-x">Cancelar</button></section>`;

  const q = (s) => box.querySelector(s);
  const categorias = () => (q('#l-tipo').value === 'receita' ? CATEGORIAS_RECEITA : CATEGORIAS_DESPESA);
  const atualizarCats = () => {
    const atual = l?.categoria;
    const lista = [...categorias()];
    if (atual && !lista.includes(atual)) lista.unshift(atual);
    q('#l-cat').innerHTML = opcoes(lista, atual && lista.includes(atual) ? atual : lista[0]);
  };
  q('#l-tipo').addEventListener('change', atualizarCats);
  atualizarCats();
  q('#l-x').addEventListener('click', () => { form = null; viewLancamentos(ctx, box.parentElement, el); });
  q('#l-ok').addEventListener('click', () => {
    const dados = {
      tipo: q('#l-tipo').value, categoria: q('#l-cat').value, descricao: q('#l-desc').value,
      valor: parseNum(q('#l-valor').value), em: q('#l-em').value, vencimento: q('#l-venc').value || null,
      pago: q('#l-pago').checked, formaPagamento: q('#l-forma').value || null, fornecedorId: q('#l-forn').value || null,
    };
    if (!(dados.valor > 0)) return toast('Informe um valor maior que zero.', 'erro');
    const r = ctx.store.atualizar((x) => (novo ? criarLancamento(x, dados) : editarLancamento(x, l.id, dados)), `${novo ? 'Criou' : 'Editou'} o lançamento ${dados.descricao.trim()}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(novo ? 'Lançamento salvo.' : 'Lançamento atualizado.');
    form = null; viewLancamentos(ctx, box.parentElement, el);
  });
}
