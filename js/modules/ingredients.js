// Lista, cadastro e edição de insumos.
import { esc, toast, parseNum, fmtQtd, fmtCustoUnit, fmtNum } from '../utils.js';
import { BASE_POR_TIPO, unidadesCompativeis } from '../calculations/units.js';
import { CATEGORIAS, criarInsumo, editarInsumo, definirAtivo } from '../calculations/inventory.js';

let busca = '', mostrarArq = false, form = null; // form: null | 'novo' | id do insumo
const TIPOS = { massa: 'Peso (g)', volume: 'Volume (ml)', contagem: 'Unidade (un)' };
const nomeUn = (u) => (u === 'emb' ? 'embalagem' : u);

export function viewInsumos(ctx, box, refresh) {
  const insumos = ctx.store.obter().insumos;
  const lista = insumos.filter((i) => (mostrarArq || i.ativo) && i.nome.toLowerCase().includes(busca.toLowerCase()));
  box.innerHTML = `
    <button id="novo">Novo insumo</button>
    <div id="frm"></div>
    <label for="busca">Buscar</label><input id="busca" value="${esc(busca)}" placeholder="Nome do insumo">
    <label class="chk"><input type="checkbox" id="arq" ${mostrarArq ? 'checked' : ''}> Mostrar arquivados</label>
    <section class="card">${lista.length ? lista.map((i) => {
      const baixo = i.ativo && i.estoqueMinimo > 0 && i.estoqueAtual <= i.estoqueMinimo;
      return `<div class="item"><div><b>${esc(i.nome)}</b> ${baixo ? '<span class="badge">repor</span>' : ''}${i.ativo ? '' : '<span class="badge cinza">arquivado</span>'}
        <div class="mut">${esc(i.categoria)} · custo médio ${i.custoConhecido ? fmtCustoUnit(i.custoMedio, i.tipo) : 'ainda sem custo'}</div>
        <div class="mut">Mínimo ${fmtQtd(i.estoqueMinimo, i.tipo)} · compra em ${nomeUn(i.unidadeCompra)}${i.unidadeCompra === 'emb' ? ` (${fmtNum(i.conteudoEmbalagem)} ${BASE_POR_TIPO[i.tipo]})` : ''}</div></div>
        <div class="dir"><b class="${i.estoqueAtual < 0 ? 'neg' : ''}">${fmtQtd(i.estoqueAtual, i.tipo)}</b><br>
        <button class="sec mini" data-ed="${i.id}">Editar</button><button class="sec mini" data-ar="${i.id}">${i.ativo ? 'Arquivar' : 'Reativar'}</button></div></div>`;
    }).join('') : `<p class="mut">${insumos.length ? 'Nenhum insumo encontrado.' : 'Nenhum insumo cadastrado ainda. Toque em "Novo insumo" para começar.'}</p>`}</section>`;
  box.querySelector('#novo').addEventListener('click', () => { form = form === 'novo' ? null : 'novo'; refresh(); });
  box.querySelector('#busca').addEventListener('input', (e) => { busca = e.target.value; refresh(); box.querySelector('#busca')?.focus(); });
  box.querySelector('#arq').addEventListener('change', (e) => { mostrarArq = e.target.checked; refresh(); });
  box.querySelectorAll('[data-ed]').forEach((b) => b.addEventListener('click', () => { form = b.dataset.ed; refresh(); }));
  box.querySelectorAll('[data-ar]').forEach((b) => b.addEventListener('click', async () => {
    const i = insumos.find((x) => x.id === b.dataset.ar);
    const r = await ctx.store.atualizar((d) => definirAtivo(d, i.id, !i.ativo), `${i.ativo ? 'Arquivou' : 'Reativou'} o insumo ${i.nome}`);
    if (!r.ok) toast(r.erro, 'erro'); else { toast(i.ativo ? 'Insumo arquivado. O histórico foi mantido.' : 'Insumo reativado.'); refresh(); }
  }));
  if (form) desenharForm(ctx, box.querySelector('#frm'), refresh, form === 'novo' ? null : insumos.find((i) => i.id === form));
}

function desenharForm(ctx, el, refresh, ins) {
  const novo = !ins;
  el.innerHTML = `<section class="card"><h2>${novo ? 'Novo insumo' : 'Editar insumo'}</h2>
    <label for="f-nome">Nome</label><input id="f-nome" maxlength="60" value="${esc(ins?.nome || '')}">
    <label for="f-cat">Categoria</label><select id="f-cat">${CATEGORIAS.map((c) => `<option ${c === (ins?.categoria || 'Carnes') ? 'selected' : ''}>${c}</option>`).join('')}</select>
    <label for="f-tipo">Como é medido</label><select id="f-tipo" ${novo ? '' : 'disabled'}>${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${k === ins?.tipo ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <label for="f-uc">Unidade de compra</label><select id="f-uc"></select>
    <div id="f-embw"><label for="f-emb" id="f-embl">Quanto vem em cada embalagem</label><input id="f-emb" inputmode="decimal" value="${ins?.conteudoEmbalagem ?? ''}"></div>
    <label for="f-min" id="f-minl">Estoque mínimo</label><input id="f-min" inputmode="decimal" value="${ins ? String(ins.estoqueMinimo).replace('.', ',') : ''}" placeholder="0">
    ${novo ? `<div class="g2"><div><label for="f-qi">Estoque inicial (na unidade de compra)</label><input id="f-qi" inputmode="decimal" placeholder="0"></div>
      <div><label for="f-ci">Custo por unidade de compra (R$)</label><input id="f-ci" inputmode="decimal" placeholder="opcional"></div></div>
      <p class="mut">Sem custo informado, o custo médio é definido na primeira compra.</p>` : '<p class="mut">O estoque só muda por compra, perda, inventário ou estorno.</p>'}
    <button id="f-ok">${novo ? 'Cadastrar insumo' : 'Salvar alterações'}</button><button class="sec" id="f-x">Cancelar</button></section>`;
  const q = (s) => el.querySelector(s);
  const atualizar = () => {
    const tipo = q('#f-tipo').value, atual = q('#f-uc').value || ins?.unidadeCompra;
    q('#f-uc').innerHTML = unidadesCompativeis(tipo).map((u) => `<option value="${u}" ${u === atual ? 'selected' : ''}>${nomeUn(u)}</option>`).join('');
    q('#f-embw').style.display = q('#f-uc').value === 'emb' ? '' : 'none';
    q('#f-embl').textContent = `Quanto vem em cada embalagem (em ${BASE_POR_TIPO[tipo]})`;
    q('#f-minl').textContent = `Estoque mínimo (em ${BASE_POR_TIPO[tipo]})`;
  };
  q('#f-tipo').addEventListener('change', () => { q('#f-uc').innerHTML = ''; atualizar(); });
  q('#f-uc').addEventListener('change', atualizar);
  atualizar();
  q('#f-x').addEventListener('click', () => { form = null; refresh(); });
  q('#f-ok').addEventListener('click', async () => {
    const f = {
      nome: q('#f-nome').value, categoria: q('#f-cat').value, tipo: q('#f-tipo').value, unidadeCompra: q('#f-uc').value,
      conteudoEmbalagem: parseNum(q('#f-emb').value), estoqueMinimo: q('#f-min').value.trim() ? parseNum(q('#f-min').value) : 0,
      qtdInicial: novo && q('#f-qi').value.trim() ? parseNum(q('#f-qi').value) : 0, custoUnitInicial: novo ? parseNum(q('#f-ci').value) : NaN,
    };
    if (Number.isNaN(f.estoqueMinimo) || Number.isNaN(f.qtdInicial)) { toast('Confira os números digitados.', 'erro'); return; }
    const r = await ctx.store.atualizar((d) => (novo ? criarInsumo(d, f) : editarInsumo(d, ins.id, f)), `${novo ? 'Cadastrou' : 'Editou'} o insumo ${f.nome.trim()}`);
    if (!r.ok) { toast(r.erro, 'erro'); return; }
    toast(novo ? 'Insumo cadastrado.' : 'Alterações salvas.');
    form = null; refresh();
  });
}
