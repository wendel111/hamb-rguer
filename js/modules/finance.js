// Financeiro: fluxo de caixa, contas a pagar/receber (com pagamentos parciais) e lançamentos.
// O lucro do período fica em Relatórios → DRE. Aqui o "saldo" é de caixa: só pagamentos efetivos.
import { esc, toast, parseNum, fmtMoeda, fmtDia, hoje, inicioDoMes, isoDia } from '../utils.js';
import {
  TIPOS_LANCAMENTO, CATEGORIAS_RECEITA, CATEGORIAS_DESPESA, FORMAS_PAGAMENTO, NATUREZAS,
  criarLancamento, editarLancamento, marcarPago, cancelarLancamento, resumoFinanceiro, lancamentosNoPeriodo,
  fluxoCaixa, emAberto, registrarPagamento, estornarPagamento, pagamentosDe, situacaoLancamento, valorPago, saldoPendente, naturezaLancamento, reembolsosDe,
} from '../calculations/finance.js';
import { opcoes, kpi } from '../ui.js';

const ABAS = [['resumo', 'Caixa'], ['contas', 'Contas a pagar/receber'], ['lancamentos', 'Lançamentos']];
const PERIODOS = [['mes', 'Este mês'], ['30', 'Últimos 30 dias'], ['7', 'Últimos 7 dias'], ['hoje', 'Hoje'], ['tudo', 'Tudo']];
let sub = 'resumo';
let preset = 'mes';
let form = null;
let filtroTipo = '';
let filtroStatus = '';
let cancelando = null;
let motivo = '';
let pagando = null;      // lançamento com o formulário de pagamento aberto
let estornandoPg = null; // { l, p }

export function definirAbaFinanceiro(aba) { sub = aba; }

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
    ${sub === 'contas' ? '' : `<label for="fin-p">Período</label><select id="fin-p">${opcoes(PERIODOS, preset)}</select>`}
    <div id="v"></div>`;
  el.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => { sub = b.dataset.s; form = null; cancelando = null; pagando = null; estornandoPg = null; financeiro(ctx, el); }));
  el.querySelector('#fin-p')?.addEventListener('change', (e) => { preset = e.target.value; financeiro(ctx, el); });
  const box = el.querySelector('#v');
  if (sub === 'resumo') viewResumo(ctx, box);
  else if (sub === 'contas') viewContas(ctx, box, () => financeiro(ctx, el));
  else viewLancamentos(ctx, box, el);
}

const rotuloNat = (k) => NATUREZAS[k]?.rotulo || k;

function viewResumo(ctx, box) {
  const d = ctx.store.obter();
  const { de, ate } = intervalo();
  const cx = fluxoCaixa(d.financeiro, de, ate);
  const r = resumoFinanceiro(d.financeiro, de, ate);
  const aPagar = emAberto(d.financeiro, 'despesa').reduce((a, l) => a + saldoPendente(l), 0);
  const aReceber = emAberto(d.financeiro, 'receita').reduce((a, l) => a + saldoPendente(l), 0);
  const despesasCat = Object.entries(r.porCategoria).filter(([k]) => k.startsWith('despesa:')).sort((a, b) => b[1] - a[1]);
  const linhaGrupo = (nome, g, nota) => `<div class="item"><div><b>${nome}</b><div class="mut">${nota}</div></div>
    <div class="dir"><span class="pos">+ ${fmtMoeda(g.entradas)}</span><br><span class="neg">− ${fmtMoeda(g.saidas)}</span><br><b class="${g.saldo >= 0 ? 'pos' : 'neg'}">${fmtMoeda(g.saldo)}</b></div></div>`;

  box.innerHTML = `<div class="kpis">
      ${kpi('Entradas de caixa', fmtMoeda(cx.entradas), 'recebimentos efetivos', 'ok')}
      ${kpi('Saídas de caixa', fmtMoeda(cx.saidas), 'pagamentos efetivos', 'neg')}
      ${kpi('Saldo de caixa', fmtMoeda(cx.saldo), 'não é lucro', cx.saldo >= 0 ? 'ok' : 'neg')}
      ${kpi('A pagar (em aberto)', fmtMoeda(aPagar))}
      ${kpi('A receber (em aberto)', fmtMoeda(aReceber))}
    </div>
    <p class="mut">Caixa = dinheiro que entrou e saiu de fato, pela data do pagamento. Contas pendentes não mexem no caixa. O lucro do período está em Relatórios → DRE.</p>
    <section class="card"><h2>Fluxo de caixa do período</h2>
      ${linhaGrupo('Operacional', cx.grupos.operacional, 'vendas, outras receitas, despesas e pagamento de compras de insumos')}
      ${linhaGrupo('Financiamento', cx.grupos.financiamento, 'empréstimos, aportes, pagamento de principal e juros')}
      ${Object.keys(cx.porNatureza).length ? Object.entries(cx.porNatureza).map(([k, g]) => `<div class="item"><span class="mut">${esc(rotuloNat(k))}</span><span>${g.entradas ? `<span class="pos">+ ${fmtMoeda(g.entradas)}</span> ` : ''}${g.saidas ? `<span class="neg">− ${fmtMoeda(g.saidas)}</span>` : ''}</span></div>`).join('') : '<p class="mut">Nenhum pagamento no período.</p>'}
      ${r.porNatureza.transferencia ? `<p class="mut">Transferências entre contas próprias no período (${fmtMoeda(r.porNatureza.transferencia)}) não entram no caixa nem no resultado.</p>` : ''}
    </section>
    <section class="card"><h2>Despesas lançadas no período (por categoria)</h2>
      ${despesasCat.length ? despesasCat.map(([k, v]) => `<div class="item"><span>${esc(k.split(':')[1])}</span><b>${fmtMoeda(v)}</b></div>`).join('') : '<p class="mut">Nenhuma despesa no período.</p>'}
      ${r.porNatureza.compra_estoque ? `<div class="item"><span class="mut">Compras de insumos (estoque, não é despesa)</span><b>${fmtMoeda(r.porNatureza.compra_estoque)}</b></div>` : ''}
    </section>
    <section class="card"><h2>Últimos pagamentos do período</h2>
      ${cx.movimentos.length ? [...cx.movimentos].reverse().slice(0, 10).map((m) => `<div class="item"><div><b>${esc(m.descricao)}</b><div class="mut">${fmtDia(m.dia)} · ${esc(rotuloNat(m.natureza))}${m.forma ? ' · ' + esc(m.forma) : ''}</div></div>
        <b class="${m.lado === 'entrada' ? 'pos' : 'neg'}">${m.lado === 'entrada' ? '+' : '−'} ${fmtMoeda(m.valor)}</b></div>`).join('') : '<p class="mut">Nenhum pagamento no período.</p>'}
    </section>`;
}

function badgeSituacao(l) {
  const s = situacaoLancamento(l);
  if (s === 'pago') return `<span class="badge verde">${l.tipo === 'receita' ? 'recebido' : 'pago'}</span>`;
  if (s === 'parcial') return `<span class="badge">parcial: falta ${fmtMoeda(saldoPendente(l))}</span>`;
  if (s === 'cancelado') return '<span class="badge cinza">cancelado</span>';
  return '<span class="badge">pendente</span>';
}
const badgeOrigem = (l) => (l.origem === 'venda' ? '<span class="badge azul">venda</span>' : l.origem === 'compra' ? '<span class="badge azul">compra de insumo</span>' : '');

function historicoPagamentos(l, comBotoes) {
  const lista = pagamentosDe(l);
  if (!lista.length) return '';
  return `<div class="mut">${lista.map((p) => `${p.estornado ? '<s>' : ''}${fmtDia(p.em)}: ${fmtMoeda(p.valor)}${p.forma ? ' · ' + esc(p.forma) : ''}${p.estornado ? `</s> (estornado: ${esc(p.motivoEstorno || '')})` : ''}${comBotoes && !p.estornado && l.origem !== 'venda' ? ` <button class="sec mini" data-epg="${l.id}|${p.id}">Estornar pagamento</button>` : ''}`).join('<br>')}</div>`;
}

function viewContas(ctx, box, refresh) {
  const d = ctx.store.obter();
  const pagar = emAberto(d.financeiro, 'despesa').sort((a, b) => String(a.vencimento || a.em).localeCompare(String(b.vencimento || b.em)));
  const receber = emAberto(d.financeiro, 'receita').sort((a, b) => String(a.vencimento || a.em).localeCompare(String(b.vencimento || b.em)));
  const comPagamentos = d.financeiro.filter((l) => !l.cancelado && l.origem !== 'venda' && pagamentosDe(l).some((p) => !p.estornado) && saldoPendente(l) === 0)
    .sort((a, b) => String(b.em).localeCompare(String(a.em))).slice(0, 10);
  const linha = (l) => `<div class="item"><div><b>${esc(l.descricao)}</b> ${badgeOrigem(l)} ${badgeSituacao(l)}
      <div class="mut">${fmtDia(l.em)} · ${esc(l.categoria)}${l.vencimento ? ` · vence ${fmtDia(l.vencimento)}` : ''} · total ${fmtMoeda(l.valor)} · pago ${fmtMoeda(valorPago(l))}</div>
      ${historicoPagamentos(l, true)}
      ${pagando === l.id ? `<div class="g2"><div><label for="pg-v">Valor (R$)</label><input id="pg-v" inputmode="decimal" value="${String(saldoPendente(l)).replace('.', ',')}"></div>
        <div><label for="pg-d">Data do pagamento</label><input type="date" id="pg-d" value="${hoje()}"></div></div>
        <label for="pg-f">Forma</label><select id="pg-f">${opcoes(FORMAS_PAGAMENTO, l.formaPagamento || 'Pix')}</select>
        <button class="mini" id="pg-ok">Confirmar ${l.tipo === 'receita' ? 'recebimento' : 'pagamento'}</button><button class="sec mini" id="pg-x">Voltar</button>` : ''}
      ${estornandoPg?.l === l.id ? `<label for="ep-m">Motivo do estorno do pagamento</label><input id="ep-m"><button class="mini perigo" id="ep-ok">Confirmar estorno</button><button class="sec mini" id="ep-x">Voltar</button>` : ''}</div>
    <div class="dir"><b class="${l.tipo === 'receita' ? 'pos' : 'neg'}">${fmtMoeda(saldoPendente(l))}</b>
      ${pagando !== l.id && saldoPendente(l) > 0 ? `<div><button class="sec mini" data-pg="${l.id}">${l.tipo === 'receita' ? 'Registrar recebimento' : 'Registrar pagamento'}</button></div>` : ''}</div></div>`;

  box.innerHTML = `<p class="mut">Contas em aberto de qualquer data. Pagamentos podem ser parciais; o saldo pendente continua aqui até ser quitado.</p>
    <section class="card"><h2>A pagar · ${fmtMoeda(pagar.reduce((a, l) => a + saldoPendente(l), 0))}</h2>${pagar.length ? pagar.map(linha).join('') : '<p class="mut">Nenhuma conta a pagar em aberto.</p>'}</section>
    <section class="card"><h2>A receber · ${fmtMoeda(receber.reduce((a, l) => a + saldoPendente(l), 0))}</h2>${receber.length ? receber.map(linha).join('') : '<p class="mut">Nenhuma conta a receber em aberto.</p>'}</section>
    <section class="card"><h2>Quitadas recentemente</h2>${comPagamentos.length ? comPagamentos.map(linha).join('') : '<p class="mut">Nada quitado ainda.</p>'}</section>`;

  box.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => { pagando = b.dataset.pg; estornandoPg = null; refresh(); }));
  box.querySelector('#pg-x')?.addEventListener('click', () => { pagando = null; refresh(); });
  box.querySelector('#pg-ok')?.addEventListener('click', async () => {
    const valor = parseNum(box.querySelector('#pg-v').value);
    if (!(valor > 0)) return toast('Informe um valor maior que zero.', 'erro');
    const l = d.financeiro.find((x) => x.id === pagando);
    const r = await ctx.store.atualizar((x) => registrarPagamento(x, pagando, { valor, em: box.querySelector('#pg-d').value, forma: box.querySelector('#pg-f').value }), `Pagamento registrado: ${l.descricao}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast('Pagamento registrado.');
    pagando = null; refresh();
  });
  box.querySelectorAll('[data-epg]').forEach((b) => b.addEventListener('click', () => { const [l, p] = b.dataset.epg.split('|'); estornandoPg = { l, p }; pagando = null; refresh(); }));
  box.querySelector('#ep-x')?.addEventListener('click', () => { estornandoPg = null; refresh(); });
  box.querySelector('#ep-ok')?.addEventListener('click', async () => {
    const m = box.querySelector('#ep-m').value;
    if (!m.trim()) return toast('Informe o motivo do estorno.', 'erro');
    const r = await ctx.store.atualizar((x) => estornarPagamento(x, estornandoPg.l, estornandoPg.p, m), 'Pagamento estornado');
    if (!r.ok) return toast(r.erro, 'erro');
    toast('Pagamento estornado. Ele continua no histórico.');
    estornandoPg = null; refresh();
  });
}

function viewLancamentos(ctx, box, el) {
  const d = ctx.store.obter();
  const { de, ate } = intervalo();
  let lista = lancamentosNoPeriodo(d.financeiro, de, ate);
  if (filtroTipo) lista = lista.filter((l) => l.tipo === filtroTipo);
  if (filtroStatus === 'pago') lista = lista.filter((l) => situacaoLancamento(l) === 'pago');
  if (filtroStatus === 'pendente') lista = lista.filter((l) => ['pendente', 'parcial'].includes(situacaoLancamento(l)));
  lista = [...lista].sort((a, b) => String(b.em).localeCompare(String(a.em)) || String(b.criadoEm).localeCompare(String(a.criadoEm)));

  box.innerHTML = `<button id="novo">${form === 'novo' ? 'Fechar cadastro' : 'Novo lançamento'}</button>
    <div id="frm"></div>
    <div class="g2"><div><label for="ft">Tipo</label><select id="ft">${opcoes([['', 'Todos'], ['receita', 'Receitas'], ['despesa', 'Despesas']], filtroTipo)}</select></div>
      <div><label for="fs">Situação</label><select id="fs">${opcoes([['', 'Todas'], ['pago', 'Pagas/recebidas'], ['pendente', 'Pendentes ou parciais']], filtroStatus)}</select></div></div>
    <section class="card">${lista.length ? lista.map((l) => `<div class="item"><div><b>${esc(l.descricao)}</b> ${badgeOrigem(l)} ${badgeSituacao(l)}
      <div class="mut">${fmtDia(l.em)} · ${esc(l.categoria)} · ${esc(rotuloNat(naturezaLancamento(l)))}${l.formaPagamento ? ' · ' + esc(l.formaPagamento) : ''}${l.vencimento ? ` · vence ${fmtDia(l.vencimento)}` : ''}</div>
      ${historicoPagamentos(l, false)}
      ${reembolsosDe(l).map((r) => `<div class="mut${r.estornado ? '' : ' neg'}">Reembolso ${fmtDia(r.em)}: − ${fmtMoeda(r.valor)}${r.forma ? ' · ' + esc(r.forma) : ''}${r.estornado ? ' (estornado)' : ''}</div>`).join('')}
      ${l.cancelado ? `<div class="mut neg">Cancelado: ${esc(l.motivoCancelamento)}${l.tipoCancelamento === 'reembolso' ? ' (com reembolso: a entrada continua no caixa)' : ''}</div>` : ''}
      ${cancelando === l.id ? `<label for="lm">Motivo do cancelamento</label><input id="lm" value="${esc(motivo)}"><button class="mini perigo" id="lok">Confirmar</button><button class="sec mini" id="lx">Voltar</button>` : ''}</div>
      <div class="dir"><b class="${l.tipo === 'receita' ? 'pos' : 'neg'}">${l.tipo === 'receita' ? '+' : '−'} ${fmtMoeda(l.valor)}</b>
      ${l.origem === 'manual' && !l.cancelado ? `<div><button class="sec mini" data-pg="${l.id}">${l.pago ? 'Marcar pendente' : 'Quitar'}</button>
        <button class="sec mini" data-ed="${l.id}">Editar</button><button class="sec mini" data-cx="${l.id}">Cancelar</button></div>` : ''}
      ${l.origem === 'compra' && !l.cancelado && saldoPendente(l) > 0 ? '<div class="mut">Pague em Contas a pagar</div>' : ''}</div></div>`).join('') : '<p class="mut">Nenhum lançamento com esses filtros.</p>'}</section>`;

  box.querySelector('#novo').addEventListener('click', () => { form = form === 'novo' ? null : 'novo'; viewLancamentos(ctx, box, el); });
  box.querySelector('#ft').addEventListener('change', (e) => { filtroTipo = e.target.value; viewLancamentos(ctx, box, el); });
  box.querySelector('#fs').addEventListener('change', (e) => { filtroStatus = e.target.value; viewLancamentos(ctx, box, el); });

  box.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', async () => {
    const l = d.financeiro.find((x) => x.id === b.dataset.pg);
    const r = await ctx.store.atualizar((x) => marcarPago(x, l.id, !l.pago), `${l.pago ? 'Marcou como pendente' : 'Quitou'}: ${l.descricao}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(l.pago ? 'Pagamentos estornados: o lançamento voltou a ficar pendente.' : 'Lançamento quitado com data de hoje.');
    viewLancamentos(ctx, box, el);
  }));
  box.querySelectorAll('[data-ed]').forEach((b) => b.addEventListener('click', () => { form = b.dataset.ed; viewLancamentos(ctx, box, el); }));
  box.querySelectorAll('[data-cx]').forEach((b) => b.addEventListener('click', () => { cancelando = b.dataset.cx; motivo = ''; viewLancamentos(ctx, box, el); }));
  box.querySelector('#lx')?.addEventListener('click', () => { cancelando = null; viewLancamentos(ctx, box, el); });
  box.querySelector('#lok')?.addEventListener('click', async () => {
    motivo = box.querySelector('#lm').value;
    if (!motivo.trim()) return toast('Informe o motivo do cancelamento.', 'erro');
    const r = await ctx.store.atualizar((x) => cancelarLancamento(x, cancelando, motivo), 'Lançamento cancelado');
    if (!r.ok) return toast(r.erro, 'erro');
    toast('Lançamento cancelado. Ele continua no histórico.');
    cancelando = null; motivo = ''; viewLancamentos(ctx, box, el);
  });

  if (form) {
    const l = form === 'novo' ? null : d.financeiro.find((x) => x.id === form);
    desenharForm(ctx, box.querySelector('#frm'), el, d, l);
  }
}

const DICAS = {
  Aporte: 'Dinheiro colocado pelos sócios: entra no caixa, mas não é receita nem lucro.',
  'Empréstimo': 'Dinheiro emprestado: entra no caixa, mas não é receita nem lucro. Os juros vão em despesas, categoria "Juros e encargos financeiros".',
  'Pagamento de empréstimo (principal)': 'Devolução do valor emprestado: sai do caixa, mas não é despesa. Lance os juros separados.',
  'Juros e encargos financeiros': 'Custo do dinheiro emprestado: aparece na DRE como despesa financeira, abaixo do resultado operacional.',
  'Transferência entre contas': 'Dinheiro movido entre contas próprias: não é receita nem despesa e não entra no caixa nem no resultado.',
  Vendas: 'Vendas registradas em Vender já entram sozinhas. Use esta categoria só para vendas que não passaram pelo app, senão contam duas vezes.',
};

function desenharForm(ctx, box, el, d, l) {
  const novo = !l;
  const tipoInicial = l?.tipo || 'despesa';
  box.innerHTML = `<section class="card"><h2>${novo ? 'Novo lançamento' : 'Editar lançamento'}</h2>
    <div class="g2"><div><label for="l-tipo">Tipo</label><select id="l-tipo">${opcoes(Object.entries(TIPOS_LANCAMENTO).map(([k, v]) => [k, v]), tipoInicial)}</select></div>
      <div><label for="l-cat">Categoria</label><select id="l-cat"></select></div></div>
    <p class="mut" id="l-dica"></p>
    <label for="l-desc">Descrição</label><input id="l-desc" maxlength="80" value="${esc(l?.descricao || '')}">
    <div class="g2"><div><label for="l-valor">Valor (R$)</label><input id="l-valor" inputmode="decimal" value="${l ? String(l.valor).replace('.', ',') : ''}"></div>
      <div><label for="l-em">Data (competência)</label><input type="date" id="l-em" value="${esc(l?.em || hoje())}"></div></div>
    <div class="g2"><div><label for="l-venc">Vencimento (opcional)</label><input type="date" id="l-venc" value="${esc(l?.vencimento || '')}"></div>
      <div><label for="l-forma">Forma de pagamento</label><select id="l-forma"><option value="">—</option>${opcoes(FORMAS_PAGAMENTO, l?.formaPagamento || '')}</select></div></div>
    <label for="l-forn">Fornecedor (opcional)</label><select id="l-forn"><option value="">—</option>${opcoes(d.fornecedores.filter((f) => f.ativo).map((f) => [f.id, f.nome]), l?.fornecedorId || '')}</select>
    <label class="chk"><input type="checkbox" id="l-pago" ${l?.pago ? 'checked' : ''}> Já foi ${tipoInicial === 'receita' ? 'recebido' : 'pago'} por inteiro</label>
    <div id="l-dp" style="display:none"><label for="l-dpg">Data do pagamento</label><input type="date" id="l-dpg" value="${esc(l?.em || hoje())}"></div>
    ${l && situacaoLancamento(l) === 'parcial' ? `<p class="mut">Já pago: ${fmtMoeda(valorPago(l))}. Pagamentos parciais são registrados em Contas a pagar/receber.</p>` : ''}
    <button id="l-ok">${novo ? 'Salvar lançamento' : 'Salvar alterações'}</button><button class="sec" id="l-x">Cancelar</button></section>`;

  const q = (s) => box.querySelector(s);
  const categorias = () => (q('#l-tipo').value === 'receita' ? CATEGORIAS_RECEITA : CATEGORIAS_DESPESA);
  const dica = () => { q('#l-dica').textContent = DICAS[q('#l-cat').value] || ''; };
  const atualizarCats = () => {
    const atual = l?.categoria;
    const lista = [...categorias()];
    if (atual && !lista.includes(atual)) lista.unshift(atual);
    q('#l-cat').innerHTML = opcoes(lista, atual && lista.includes(atual) ? atual : lista[0]);
    dica();
  };
  const mostrarData = () => { q('#l-dp').style.display = q('#l-pago').checked && !(l?.pago) ? '' : 'none'; };
  q('#l-tipo').addEventListener('change', atualizarCats);
  q('#l-cat').addEventListener('change', dica);
  q('#l-pago').addEventListener('change', mostrarData);
  atualizarCats(); mostrarData();
  q('#l-x').addEventListener('click', () => { form = null; viewLancamentos(ctx, box.parentElement, el); });
  q('#l-ok').addEventListener('click', async () => {
    const dados = {
      tipo: q('#l-tipo').value, categoria: q('#l-cat').value, descricao: q('#l-desc').value,
      valor: parseNum(q('#l-valor').value), em: q('#l-em').value, vencimento: q('#l-venc').value || null,
      pago: q('#l-pago').checked, dataPagamento: q('#l-dpg').value || null,
      formaPagamento: q('#l-forma').value || null, fornecedorId: q('#l-forn').value || null,
    };
    if (!(dados.valor > 0)) return toast('Informe um valor maior que zero.', 'erro');
    const r = await ctx.store.atualizar((x) => (novo ? criarLancamento(x, dados) : editarLancamento(x, l.id, dados)), `${novo ? 'Criou' : 'Editou'} o lançamento ${dados.descricao.trim()}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(novo ? 'Lançamento salvo.' : 'Lançamento atualizado.');
    form = null; viewLancamentos(ctx, box.parentElement, el);
  });
}
