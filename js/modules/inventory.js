// Tela "Estoque": insumos, compras, perdas, inventário e histórico de movimentações.
import { esc, toast, parseNum, fmtQtd, fmtMoeda, fmtCustoUnit, fmtData } from '../utils.js';
import { paraBase, unidadesCompativeis } from '../calculations/units.js';
import { registrarMovimento, estornar, diferencasInventario, aplicarInventario, comprasRecentes, ROTULOS, bloqueioEstornoIsolado } from '../calculations/inventory.js';
import { viewInsumos } from './ingredients.js';

const SUBS = [['insumos', 'Insumos'], ['compras', 'Compras'], ['perdas', 'Perdas'], ['inventario', 'Inventário'], ['historico', 'Histórico']];
let sub = 'insumos', estornando = null, filtroHist = '', contagens = {}, conferir = false, justInv = '';
const nomeUn = (u) => (u === 'emb' ? 'embalagem' : u);
const optsInsumos = (l) => l.map((i) => `<option value="${i.id}">${esc(i.nome)}</option>`).join('');

export function definirAbaEstoque(aba) { sub = aba; }

export function estoque(ctx, el) {
  el.innerHTML = `<h1>Estoque</h1><div class="seg">${SUBS.map(([k, n]) => `<button class="${k === sub ? 'on' : ''}" data-s="${k}">${n}</button>`).join('')}</div><div id="v"></div>`;
  el.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => { sub = b.dataset.s; estornando = null; conferir = false; estoque(ctx, el); }));
  ({ insumos: viewInsumos, compras: viewCompras, perdas: viewPerdas, inventario: viewInventario, historico: viewHistorico })[sub](ctx, el.querySelector('#v'), () => estoque(ctx, el));
}

const vazio = (box) => { box.innerHTML = '<div class="card vazio"><p>Cadastre um insumo primeiro, na aba Insumos.</p></div>'; };

function campoQtd(box, ativos) {
  const sel = box.querySelector('[data-ins]'), un = box.querySelector('[data-un]');
  const preencher = () => {
    const i = ativos.find((x) => x.id === sel.value);
    un.innerHTML = unidadesCompativeis(i.tipo, i.conteudoEmbalagem > 0).map((u) => `<option value="${u}" ${u === i.unidadeCompra ? 'selected' : ''}>${nomeUn(u)}</option>`).join('');
  };
  sel.addEventListener('change', preencher); preencher();
}

function viewCompras(ctx, box, refresh) {
  const d = ctx.store.obter(), ativos = d.insumos.filter((i) => i.ativo);
  if (!ativos.length) return vazio(box);
  const rec = comprasRecentes(d.movimentos, 10);
  const fornecedores = d.fornecedores.filter((f) => f.ativo);
  box.innerHTML = `<section class="card"><h2>Registrar compra</h2>
    <label for="ci">Insumo</label><select id="ci" data-ins>${optsInsumos(ativos)}</select>
    <div class="g2"><div><label for="cq">Quantidade</label><input id="cq" inputmode="decimal"></div><div><label for="cu">Unidade</label><select id="cu" data-un></select></div></div>
    <label for="cv">Valor total pago (R$)</label><input id="cv" inputmode="decimal">
    <label for="cf">Fornecedor</label><select id="cf"><option value="">Sem fornecedor</option>${fornecedores.map((f) => `<option value="${f.id}">${esc(f.nome)}</option>`).join('')}</select>
    <label for="cd">Observação (nota, marca…)</label><input id="cd">
    <button id="cs">Salvar compra</button></section>
    <h2>Compras recentes</h2><section class="card">${rec.length ? rec.map((m) => { const i = d.insumos.find((x) => x.id === m.insumoId); const f = d.fornecedores.find((x) => x.id === m.fornecedorId); return `<div class="item"><div><b>${esc(m.insumoNome)}</b><div class="mut">${fmtData(m.em)}${f ? ' · ' + esc(f.nome) : ''}${m.descricao && m.descricao !== 'Compra' ? ' · ' + esc(m.descricao) : ''}</div></div><div class="dir">${fmtMoeda(m.custoTotal)}<div class="mut">${fmtQtd(m.quantidade, i?.tipo)} · ${fmtCustoUnit(m.custoTotal / m.quantidade, i?.tipo)}</div></div></div>`; }).join('') : '<p class="mut">Nenhuma compra registrada.</p>'}</section>`;
  campoQtd(box, ativos);
  box.querySelector('#cs').addEventListener('click', () => {
    const i = ativos.find((x) => x.id === box.querySelector('#ci').value), q = parseNum(box.querySelector('#cq').value), v = parseNum(box.querySelector('#cv').value);
    if (!(q > 0)) return toast('Informe a quantidade comprada (maior que zero).', 'erro');
    if (!(v > 0)) return toast('Informe o valor total pago (maior que zero).', 'erro');
    let base; try { base = paraBase(q, box.querySelector('#cu').value, i); } catch (e) { return toast(e.message, 'erro'); }
    let medio;
    const r = ctx.store.atualizar((x) => { medio = registrarMovimento(x, { insumoId: i.id, tipo: 'compra', quantidade: base, custoTotal: v, descricao: box.querySelector('#cd').value.trim() || 'Compra', fornecedorId: box.querySelector('#cf').value || null }).custoMedioApos; }, `Compra de ${i.nome}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(`Compra salva. Novo custo médio de ${i.nome}: ${fmtCustoUnit(medio, i.tipo)}.`);
    refresh();
  });
}

function viewPerdas(ctx, box, refresh) {
  const ativos = ctx.store.obter().insumos.filter((i) => i.ativo);
  if (!ativos.length) return vazio(box);
  box.innerHTML = `<section class="card"><h2>Registrar perda ou desperdício</h2>
    <label for="pi">Insumo</label><select id="pi" data-ins>${optsInsumos(ativos)}</select>
    <div class="g2"><div><label for="pq">Quantidade</label><input id="pq" inputmode="decimal"></div><div><label for="pu">Unidade</label><select id="pu" data-un></select></div></div>
    <label for="pm">Motivo</label><select id="pm"><option>Vencimento</option><option>Erro de preparo</option><option>Queda ou acidente</option><option>Sobra descartada</option><option>Outro</option></select>
    <label for="po">Observação</label><input id="po">
    <label class="chk"><input type="checkbox" id="pn"> Autorizar estoque negativo (fica registrado)</label>
    <div id="pj" style="display:none"><label for="pjt">Justificativa</label><input id="pjt"></div>
    <button id="ps">Registrar perda</button></section>`;
  campoQtd(box, ativos);
  box.querySelector('#pn').addEventListener('change', (e) => { box.querySelector('#pj').style.display = e.target.checked ? '' : 'none'; });
  box.querySelector('#ps').addEventListener('click', () => {
    const i = ativos.find((x) => x.id === box.querySelector('#pi').value), q = parseNum(box.querySelector('#pq').value);
    if (!(q > 0)) return toast('Informe a quantidade perdida (maior que zero).', 'erro');
    let base; try { base = paraBase(q, box.querySelector('#pu').value, i); } catch (e) { return toast(e.message, 'erro'); }
    const obs = box.querySelector('#po').value.trim(), motivo = box.querySelector('#pm').value;
    const r = ctx.store.atualizar((x) => registrarMovimento(x, { insumoId: i.id, tipo: 'perda', quantidade: base, descricao: `Perda — ${motivo}${obs ? ': ' + obs : ''}`, permitirNegativo: box.querySelector('#pn').checked, justificativaNegativo: box.querySelector('#pjt').value }), `Perda de ${i.nome}`);
    if (!r.ok) return toast(r.erro + (r.codigo === 'ESTOQUE_INSUFICIENTE' ? ' Confira a quantidade ou autorize o estoque negativo.' : ''), 'erro');
    toast('Perda registrada.'); refresh();
  });
}

function viewInventario(ctx, box, refresh) {
  const d = ctx.store.obter(), ativos = d.insumos.filter((i) => i.ativo);
  if (!ativos.length) return vazio(box);
  const difs = conferir ? diferencasInventario(d.insumos, contagens) : [];
  box.innerHTML = `<section class="card"><h2>Inventário físico</h2><p class="mut">Digite o que você contou (na unidade-base: g, ml ou un). Deixe em branco o que não contou.</p>
    ${ativos.map((i) => `<div class="item"><div><b>${esc(i.nome)}</b><div class="mut">No sistema: ${fmtQtd(i.estoqueAtual, i.tipo)}</div></div><div style="width:110px"><input data-c="${i.id}" inputmode="decimal" placeholder="${i.tipo === 'massa' ? 'g' : i.tipo === 'volume' ? 'ml' : 'un'}" value="${Number.isFinite(contagens[i.id]) ? String(contagens[i.id]).replace('.', ',') : ''}"></div></div>`).join('')}
    <label for="ij">Justificativa da correção</label><input id="ij" placeholder="Ex.: contagem de sexta-feira" value="${esc(justInv)}">
    <button id="ic">Conferir diferenças</button></section>
    ${conferir ? `<section class="card"><h2>Diferenças</h2>${difs.length ? difs.map((x) => `<div class="item"><span>${esc(x.insumo.nome)}</span><span class="${x.diff > 0 ? 'pos' : 'neg'}">${x.diff > 0 ? '+' : '−'}${fmtQtd(Math.abs(x.diff), x.insumo.tipo)}</span></div>`).join('') + '<button id="ia">Confirmar ajustes no estoque</button>' : '<p class="mut">Nenhuma diferença. O estoque já confere com a contagem.</p>'}</section>` : ''}`;
  const ler = () => { contagens = {}; box.querySelectorAll('[data-c]').forEach((e) => { const v = parseNum(e.value); if (Number.isFinite(v)) contagens[e.dataset.c] = v; }); };
  box.querySelector('#ic').addEventListener('click', () => { ler(); justInv = box.querySelector('#ij').value; if (Object.values(contagens).some((v) => v < 0)) return toast('A contagem não pode ser negativa.', 'erro'); conferir = true; refresh(); });
  box.querySelector('#ia')?.addEventListener('click', () => {
    const r = ctx.store.atualizar((x) => aplicarInventario(x, contagens, box.querySelector('#ij').value), 'Inventário físico aplicado');
    if (!r.ok) return toast(r.erro, 'erro');
    contagens = {}; conferir = false; justInv = ''; toast('Estoque corrigido. Cada ajuste ficou no histórico.'); refresh();
  });
}

function viewHistorico(ctx, box, refresh) {
  const d = ctx.store.obter();
  const movs = d.movimentos.filter((m) => !filtroHist || m.insumoId === filtroHist).slice(-60).reverse();
  box.innerHTML = `<label for="hf">Filtrar por insumo</label><select id="hf"><option value="">Todos</option>${d.insumos.map((i) => `<option value="${i.id}" ${i.id === filtroHist ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</select>
    <section class="card">${movs.length ? movs.map((m) => {
      const i = d.insumos.find((x) => x.id === m.insumoId);
      const bloqueio = m.tipo !== 'estorno' && !m.estornadoPor ? bloqueioEstornoIsolado(d, m) : null;
      const pode = m.tipo !== 'estorno' && !m.estornadoPor && !bloqueio;
      return `<div class="item"><div><b>${ROTULOS[m.tipo]}</b> · ${esc(m.insumoNome)}${m.estornadoPor ? ' <span class="badge cinza">estornada</span>' : ''}${m.negativoAutorizado ? ' <span class="badge">negativo autorizado</span>' : ''}
        <div class="mut">${fmtData(m.em)}${m.descricao ? ' · ' + esc(m.descricao) : ''}</div>
        ${bloqueio ? `<div class="mut">${esc(bloqueio.mensagem)}</div>` : ''}
        ${estornando === m.id ? `<label for="em">Motivo do estorno</label><input id="em"><button class="mini" id="eok">Confirmar estorno</button><button class="sec mini" id="ex">Cancelar</button>` : ''}</div>
        <div class="dir"><b class="${m.delta > 0 ? 'pos' : 'neg'}">${m.delta > 0 ? '+' : '−'}${fmtQtd(Math.abs(m.delta), i?.tipo)}</b><div class="mut">saldo ${fmtQtd(m.estoqueApos, i?.tipo)}</div>
        ${pode && estornando !== m.id ? `<button class="sec mini" data-e="${m.id}">Estornar</button>` : ''}</div></div>`;
    }).join('') : '<p class="mut">Nenhuma movimentação ainda. Compras, perdas e ajustes aparecem aqui.</p>'}</section>`;
  box.querySelector('#hf').addEventListener('change', (e) => { filtroHist = e.target.value; refresh(); });
  box.querySelectorAll('[data-e]').forEach((b) => b.addEventListener('click', () => { estornando = b.dataset.e; refresh(); }));
  box.querySelector('#ex')?.addEventListener('click', () => { estornando = null; refresh(); });
  box.querySelector('#eok')?.addEventListener('click', () => {
    const r = ctx.store.atualizar((x) => estornar(x, estornando, box.querySelector('#em').value), 'Estorno de movimentação');
    if (!r.ok) return toast(r.erro, 'erro');
    estornando = null; toast('Estorno registrado. O lançamento original foi mantido.'); refresh();
  });
}
