// Vender: monta o carrinho, registra a venda (baixa estoque pela ficha) e mostra o histórico.
import { esc, toast, parseNum, fmtMoeda, fmtData, fmtPct, hoje, inicioDoMes } from '../utils.js';
import { margemProduto } from '../calculations/recipes.js';
import { criarVenda, cancelarVenda, resumoVendas } from '../calculations/sales.js';
import { FORMAS_PAGAMENTO } from '../calculations/finance.js';
import { vazio, opcoes, kpi } from '../ui.js';

const ABAS = [['nova', 'Nova venda'], ['historico', 'Histórico']];
let sub = 'nova';
let carrinho = {};
let pagamento = 'Dinheiro';
let desconto = '';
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
}

function salvarCampos(box) {
  const q = (s) => box.querySelector(s);
  if (q('#v-desc')) desconto = q('#v-desc').value;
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
  const subtotal = itens.reduce((a, i) => a + i.p.precoVenda * i.qtd, 0);
  const desc = parseNum(desconto) || 0;
  const total = Math.max(0, subtotal - desc);
  const custo = itens.reduce((a, i) => a + margemProduto(d, i.p).custo * i.qtd, 0);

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
      <label for="v-desc">Desconto (R$)</label><input id="v-desc" inputmode="decimal" value="${esc(desconto)}" placeholder="0">
      <div class="total"><span>Total</span><b>${fmtMoeda(total)}</b></div>
      <p class="mut">Custo estimado dos insumos: ${fmtMoeda(custo)} · CMV ${fmtPct(subtotal > 0 ? (custo / subtotal) * 100 : 0)}</p>
      <label for="v-pag">Forma de pagamento</label><select id="v-pag">${opcoes(FORMAS_PAGAMENTO, pagamento)}</select>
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
  box.querySelector('#v-ok').addEventListener('click', () => {
    salvarCampos(box);
    const lista = Object.entries(carrinho).map(([produtoId, quantidade]) => ({ produtoId, quantidade }));
    let venda;
    const r = ctx.store.atualizar((x) => { venda = criarVenda(x, {
      itens: lista, desconto: parseNum(desconto) || 0, formaPagamento: pagamento, observacao: obs,
      permitirNegativo, justificativaNegativo: justificativa,
    }); }, 'Venda registrada');
    if (!r.ok) return toast(r.erro + (r.codigo === 'ESTOQUE_INSUFICIENTE' ? ' Ajuste o carrinho, faça uma compra ou autorize o estoque negativo.' : ''), 'erro');
    toast(`Venda #${venda.numero} salva: ${fmtMoeda(venda.total)}. CMV ${fmtPct(venda.total > 0 ? (venda.custoTotal / venda.total) * 100 : 0)}.`);
    limparCarrinho();
    refresh();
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
      <div class="mut">${fmtData(v.em)} · ${esc(v.formaPagamento || '—')}</div>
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
