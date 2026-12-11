// Vender: monta o carrinho, registra a venda (baixa estoque pela ficha) e mostra o histórico.
import { esc, toast, parseNum, fmtMoeda, fmtData, fmtPct, hoje, inicioDoMes, uid } from '../utils.js';
import { margemProduto } from '../calculations/recipes.js';
import { criarVenda, cancelarVenda, resumoVendas, calcularDesconto, conferirPagamentos, pagamentosDaVenda } from '../calculations/sales.js';
import { centavos, reais, arredInt } from '../calculations/money.js';
import { FORMAS_PAGAMENTO } from '../calculations/finance.js';
import { vazio, opcoes, kpi } from '../ui.js';

const ABAS = [['nova', 'Nova venda'], ['historico', 'Histórico']];
let sub = 'nova';
let carrinho = {};
let pagamento = 'Dinheiro';
let desconto = '';
let descTipo = 'valor';      // 'valor' (R$) ou 'percentual' (%)
let divididos = null;        // null = uma forma só; senão [{ forma, valor }]
let recebido = '';           // valor entregue em dinheiro (para troco)
let chaveVenda = null;       // identifica o pedido: impede gravar a mesma venda duas vezes
let obs = '';
let permitirNegativo = false;
let justificativa = '';
let cancelando = null;
let motivoCancelamento = '';

export function vender(ctx, el) {
  el.innerHTML = `<h1>Vender</h1><div class="seg">${ABAS.map(([k, n]) => `<button class="${k === sub ? 'on' : ''}" data-s="${k}">${n}</button>`).join('')}</div><div id="v"></div>`;
  el.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
    sub = b.dataset.s; cancelando = null; vender(ctx, el);
  }));
  const box = el.querySelector('#v');
  if (sub === 'nova') viewNova(ctx, box, () => vender(ctx, el));
  else viewHistorico(ctx, box, () => vender(ctx, el));
}

function limparCarrinho() {
  carrinho = {}; desconto = ''; obs = ''; permitirNegativo = false; justificativa = '';
  descTipo = 'valor'; divididos = null; recebido = ''; chaveVenda = null;
}

function salvarCampos(box) {
  const q = (s) => box.querySelector(s);
  if (q('#v-desc')) desconto = q('#v-desc').value;
  if (q('#v-dt')) descTipo = q('#v-dt').value;
  if (q('#v-rec')) recebido = q('#v-rec').value;
  if (divididos) divididos = divididos.map((l, i) => ({ forma: q(`[data-pf="${i}"]`)?.value ?? l.forma, valor: q(`[data-pv="${i}"]`)?.value ?? l.valor }));
  if (q('#v-obs')) obs = q('#v-obs').value;
  if (q('#v-pag')) pagamento = q('#v-pag').value;
  if (q('#v-neg')) permitirNegativo = q('#v-neg').checked;
  if (q('#v-j')) justificativa = q('#v-j').value;
}

function viewNova(ctx, box, refresh) {
  const d = ctx.store.obter();
  const produtos = d.produtos.filter((p) => p.ativo);
  if (!produtos.length) {
    box.innerHTML = vazio('Nenhum produto para vender', 'Cadastre um produto no Cardápio. Se ele tiver ficha técnica, o estoque dos insumos é baixado automaticamente.');
    const b = document.createElement('button');
    b.textContent = 'Ir para o Cardápio';
    b.addEventListener('click', () => { location.hash = '#/cardapio'; });
    box.querySelector('.card').append(b);
    return;
  }

  const itens = Object.entries(carrinho).map(([id, qtd]) => {
    const p = produtos.find((x) => x.id === id);
    return p ? { p, qtd } : null;
  }).filter(Boolean);
  const subtotalC = itens.reduce((a, i) => a + arredInt(centavos(i.p.precoVenda) * i.qtd), 0);
  const subtotal = reais(subtotalC);
  let totalC = subtotalC, erroDesc = '', descontoC = 0;
  try {
    const n = parseNum(desconto);
    descontoC = calcularDesconto(subtotalC, descTipo === 'percentual' ? { descontoPercentual: Number.isFinite(n) ? n : 0 } : { desconto: Number.isFinite(n) ? n : 0 }).descontoC;
    totalC = subtotalC - descontoC;
  } catch (e) { erroDesc = e.message; }
  const total = reais(totalC);
  const linhasPag = montarPagamentos(total);
  let situacaoPag = '';
  if (itens.length && !erroDesc) {
    try {
      const r = conferirPagamentos(totalC, linhasPag);
      situacaoPag = r.trocoC > 0 ? `Troco: <b>${fmtMoeda(reais(r.trocoC))}</b>` : 'Pagamento confere com o total.';
    } catch (e) { situacaoPag = `<span class="neg">${esc(e.message)}</span>`; }
  }
  const custo = itens.reduce((a, i) => a + margemProduto(d, i.p).custo * i.qtd, 0);
  const temDinheiro = divididos ? divididos.some((l) => l.forma === 'Dinheiro') : pagamento === 'Dinheiro';

  box.innerHTML = `<section class="card"><h2>Produtos</h2>
    ${produtos.map((p) => {
      const m = margemProduto(d, p);
      const noCarrinho = carrinho[p.id] || 0;
      return `<div class="item"><div><b>${esc(p.nome)}</b> ${noCarrinho ? `<span class="badge azul">${noCarrinho} no carrinho</span>` : ''}
        <div class="mut">${esc(p.categoria)} · custo ${fmtMoeda(m.custo)} · margem ${fmtPct(m.margemPct)}</div>
        ${m.semCusto ? '<div class="mut neg">Custo incompleto: registre as compras dos insumos.</div>' : ''}</div>
        <div class="dir"><b>${fmtMoeda(p.precoVenda)}</b><br><button class="mini" data-add="${p.id}">Adicionar</button></div></div>`;
    }).join('')}</section>
    <section class="card"><h2>Carrinho</h2>
      ${itens.length ? itens.map(({ p, qtd }) => `<div class="item"><div><b>${esc(p.nome)}</b>
        <div class="mut">${fmtMoeda(p.precoVenda)} cada</div></div>
        <div class="dir"><b>${fmtMoeda(p.precoVenda * qtd)}</b>
        <div class="qtd"><button class="sec mini" data-menos="${p.id}" aria-label="Diminuir">−</button><span>${qtd}</span><button class="sec mini" data-mais="${p.id}" aria-label="Aumentar">+</button></div></div></div>`).join('')
      : '<p class="mut">O carrinho está vazio. Toque em "Adicionar" nos produtos acima.</p>'}
      <div class="item"><span>Subtotal</span><b>${fmtMoeda(subtotal)}</b></div>
      <div class="g2"><div><label for="v-desc">Desconto</label><input id="v-desc" inputmode="decimal" value="${esc(desconto)}" placeholder="0"></div>
        <div><label for="v-dt">Tipo de desconto</label><select id="v-dt">${opcoes([['valor', 'R$ (valor fixo)'], ['percentual', '% (percentual)']], descTipo)}</select></div></div>
      ${erroDesc ? `<p class="neg">${esc(erroDesc)}</p>` : descontoC ? `<p class="mut">Desconto aplicado: ${fmtMoeda(reais(descontoC))}, distribuído entre os itens proporcionalmente ao valor de cada um.</p>` : ''}
      <div class="total"><span>Total</span><b>${fmtMoeda(total)}</b></div>
      <p class="mut">Custo estimado dos insumos: ${fmtMoeda(custo)} · CMV ${fmtPct(total > 0 ? (custo / total) * 100 : 0)}</p>
      ${divididos ? `<h2>Pagamento dividido</h2>
        ${divididos.map((l, i) => `<div class="g2"><div><label for="pf${i}">Forma ${i + 1}</label><select id="pf${i}" data-pf="${i}">${opcoes(FORMAS_PAGAMENTO, l.forma)}</select></div>
          <div><label for="pv${i}">Valor (R$)</label><input id="pv${i}" data-pv="${i}" inputmode="decimal" value="${esc(l.valor)}"></div></div>
          ${divididos.length > 2 ? `<button class="sec mini" data-prm="${i}">Remover forma ${i + 1}</button>` : ''}`).join('')}
        <button class="sec mini" id="v-padd">Adicionar outra forma</button> <button class="sec mini" id="v-p1">Voltar para uma forma só</button>`
      : `<label for="v-pag">Forma de pagamento</label><select id="v-pag">${opcoes(FORMAS_PAGAMENTO, pagamento)}</select>
        <button class="sec mini" id="v-div" ${itens.length ? '' : 'disabled'}>Dividir pagamento</button>`}
      ${temDinheiro ? `<label for="v-rec">Valor recebido em dinheiro (opcional, para calcular troco)</label><input id="v-rec" inputmode="decimal" value="${esc(recebido)}">` : ''}
      ${situacaoPag ? `<p class="mut">${situacaoPag}</p>` : ''}
      <label for="v-obs">Observação</label><input id="v-obs" value="${esc(obs)}" placeholder="Mesa, nome do cliente, troco…">
      <label class="chk"><input type="checkbox" id="v-neg" ${permitirNegativo ? 'checked' : ''}> Autorizar estoque negativo (fica registrado)</label>
      <div id="v-just" style="display:${permitirNegativo ? 'block' : 'none'}"><label for="v-j">Justificativa</label><input id="v-j" value="${esc(justificativa)}"></div>
      <button id="v-ok" ${itens.length ? '' : 'disabled'}>Finalizar venda</button>
      ${itens.length ? '<button class="sec" id="v-limpar">Limpar carrinho</button>' : ''}
    </section>`;

  box.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => {
    salvarCampos(box); carrinho[b.dataset.add] = (carrinho[b.dataset.add] || 0) + 1; refresh();
  }));
  box.querySelectorAll('[data-mais]').forEach((b) => b.addEventListener('click', () => {
    salvarCampos(box); carrinho[b.dataset.mais] = (carrinho[b.dataset.mais] || 0) + 1; refresh();
  }));
  box.querySelectorAll('[data-menos]').forEach((b) => b.addEventListener('click', () => {
    salvarCampos(box); const id = b.dataset.menos; carrinho[id] = (carrinho[id] || 0) - 1;
    if (carrinho[id] <= 0) delete carrinho[id];
    refresh();
  }));
  box.querySelector('#v-limpar')?.addEventListener('click', () => { limparCarrinho(); refresh(); });
  box.querySelector('#v-neg').addEventListener('change', (e) => { box.querySelector('#v-just').style.display = e.target.checked ? 'block' : 'none'; });
  ['#v-desc', '#v-rec', '[data-pv]'].forEach((s) => box.querySelectorAll(s).forEach((i) => i.addEventListener('change', () => { salvarCampos(box); refresh(); })));
  ['#v-dt', '#v-pag', '[data-pf]'].forEach((s) => box.querySelectorAll(s).forEach((i) => i.addEventListener('change', () => { salvarCampos(box); refresh(); })));
  box.querySelector('#v-div')?.addEventListener('click', () => {
    salvarCampos(box);
    divididos = [{ forma: pagamento, valor: '' }, { forma: pagamento === 'Pix' ? 'Dinheiro' : 'Pix', valor: '' }];
    refresh();
  });
  box.querySelector('#v-padd')?.addEventListener('click', () => { salvarCampos(box); divididos.push({ forma: 'Dinheiro', valor: '' }); refresh(); });
  box.querySelector('#v-p1')?.addEventListener('click', () => { salvarCampos(box); pagamento = divididos[0]?.forma || 'Dinheiro'; divididos = null; refresh(); });
  box.querySelectorAll('[data-prm]').forEach((b) => b.addEventListener('click', () => { salvarCampos(box); divididos.splice(Number(b.dataset.prm), 1); refresh(); }));
  box.querySelector('#v-ok').addEventListener('click', () => {
    salvarCampos(box);
    const lista = Object.entries(carrinho).map(([produtoId, quantidade]) => ({ produtoId, quantidade }));
    const n = parseNum(desconto);
    if (String(desconto).trim() && !Number.isFinite(n)) return toast('O desconto digitado não é um número válido.', 'erro');
    chaveVenda = chaveVenda || uid();
    let venda;
    const r = ctx.store.atualizar((x) => { venda = criarVenda(x, {
      itens: lista, ...(descTipo === 'percentual' ? { descontoPercentual: n || 0 } : { desconto: n || 0 }),
      formaPagamento: divididos ? undefined : pagamento, pagamentos: montarPagamentos(null), observacao: obs,
      valorRecebido: !divididos && pagamento === 'Dinheiro' && String(recebido).trim() ? parseNum(recebido) : undefined,
      permitirNegativo, justificativaNegativo: justificativa, chave: chaveVenda,
    }); }, 'Venda registrada');
    if (!r.ok) return toast(r.erro + (r.codigo === 'ESTOQUE_INSUFICIENTE' ? ' Ajuste o carrinho, faça uma compra ou autorize o estoque negativo.' : ''), 'erro');
    toast(`Venda #${venda.numero} salva: ${fmtMoeda(venda.total)}${venda.troco > 0 ? ` · troco ${fmtMoeda(venda.troco)}` : ''}. CMV ${fmtPct(venda.total > 0 ? (venda.custoTotal / venda.total) * 100 : 0)}.`);
    limparCarrinho();
    refresh();
  });
}

// Linhas de pagamento para a venda. Com uma forma só, ela cobre o total (o `total` null deixa a venda decidir).
function montarPagamentos(total) {
  const rec = parseNum(recebido);
  const comRecebido = (l) => (l.forma === 'Dinheiro' && Number.isFinite(rec) && String(recebido).trim() ? { ...l, recebido: rec } : l);
  if (!divididos) return total === null ? undefined : [comRecebido({ forma: pagamento, valor: total })];
  let usouRecebido = false;
  return divididos.map((l) => {
    const linha = { forma: l.forma, valor: parseNum(l.valor) };
    if (!usouRecebido && l.forma === 'Dinheiro' && String(recebido).trim()) { usouRecebido = true; return comRecebido(linha); }
    return linha;
  });
}

function viewHistorico(ctx, box, refresh) {
  const d = ctx.store.obter();
  const resumo = resumoVendas(d.vendas, inicioDoMes(), hoje());
  const vendas = d.vendas.slice(-60).reverse();

  box.innerHTML = `<div class="kpis">
      ${kpi('Vendas hoje', fmtMoeda(resumoVendas(d.vendas, hoje(), hoje()).receita))}
      ${kpi('Receita no mês', fmtMoeda(resumo.receita))}
      ${kpi('CMV no mês', fmtPct(resumo.cmvPct), fmtMoeda(resumo.custo))}
      ${kpi('Ticket médio', fmtMoeda(resumo.ticketMedio))}
    </div>
    <section class="card">${vendas.length ? vendas.map((v) => `<div class="item"><div><b>Venda #${v.numero}</b> ${v.cancelada ? '<span class="badge">cancelada</span>' : ''}
      <div class="mut">${fmtData(v.em)} · ${pagamentosDaVenda(v).map((p) => `${esc(p.forma)} ${fmtMoeda(p.valor)}`).join(' + ') || esc(v.formaPagamento || '—')}${v.troco > 0 ? ` · troco ${fmtMoeda(v.troco)}` : ''}</div>
      ${v.desconto > 0 ? `<div class="mut">Subtotal ${fmtMoeda(v.subtotal)} · desconto ${fmtMoeda(v.desconto)}${v.descontoTipo === 'percentual' ? ` (${fmtPct(v.descontoPercentual)})` : ''}</div>` : ''}
      <div class="mut">${(v.itens || []).map((i) => `${esc(i.produtoNome)} ×${i.quantidade}`).join(' · ') || 'sem itens'}</div>
      ${v.cancelada && v.motivoCancelamento ? `<div class="mut neg">Motivo: ${esc(v.motivoCancelamento)}</div>` : ''}
      ${v.observacao ? `<div class="mut">${esc(v.observacao)}</div>` : ''}
      ${cancelando === v.id ? `<label for="cm">Motivo do cancelamento</label><input id="cm" value="${esc(motivoCancelamento)}">
        <button class="mini perigo" id="cok">Confirmar cancelamento</button><button class="sec mini" id="cx">Voltar</button>` : ''}</div>
      <div class="dir"><b>${fmtMoeda(v.total)}</b><div class="mut">CMV ${fmtMoeda(v.custoTotal)}</div>
      ${!v.cancelada && cancelando !== v.id ? `<button class="sec mini" data-c="${v.id}">Cancelar venda</button>` : ''}</div></div>`).join('') : '<p class="mut">Nenhuma venda registrada ainda. Use a aba "Nova venda".</p>'}</section>`;

  box.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', () => { cancelando = b.dataset.c; motivoCancelamento = ''; refresh(); }));
  box.querySelector('#cx')?.addEventListener('click', () => { cancelando = null; refresh(); });
  box.querySelector('#cok')?.addEventListener('click', () => {
    motivoCancelamento = box.querySelector('#cm').value;
    if (!motivoCancelamento.trim()) return toast('Informe o motivo do cancelamento.', 'erro');
    const r = ctx.store.atualizar((x) => cancelarVenda(x, cancelando, motivoCancelamento), 'Venda cancelada');
    if (!r.ok) return toast(r.erro, 'erro');
    toast('Venda cancelada. O estoque foi devolvido e a receita, cancelada.');
    cancelando = null; motivoCancelamento = ''; refresh();
  });
}
