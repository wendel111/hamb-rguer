// Cardápio: fichas técnicas, produtos e produção em abas.
import { esc, toast, parseNum, fmtMoeda, fmtQtd, fmtNum } from '../utils.js';
import { BASE_POR_TIPO, UNIDADES, unidadesCompativeis } from '../calculations/units.js';
import {
  TIPOS_FICHA, TIPOS_MEDIDA, custoFicha, criarFicha, editarFicha, definirFichaAtiva, rendimentoBase,
} from '../calculations/recipes.js';
import { vazio, opcoes } from '../ui.js';
import { viewProdutos } from './products.js';
import { viewProducao, definirFichaProducao } from './production.js';

const ABAS = [['fichas', 'Fichas técnicas'], ['produtos', 'Produtos'], ['producao', 'Produção']];
const CATEGORIAS = ['Lanches', 'Porções', 'Bebidas', 'Sobremesas', 'Preparos', 'Outros'];
let sub = 'fichas';
let form = null;       // null | 'novo' | id
let itensState = [];

export function cardapio(ctx, el) {
  el.innerHTML = `<h1>Cardápio</h1>
    <div class="seg">${ABAS.map(([k, n]) => `<button class="${k === sub ? 'on' : ''}" data-s="${k}">${n}</button>`).join('')}</div>
    <div id="v"></div>`;
  el.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
    sub = b.dataset.s; form = null; cardapio(ctx, el);
  }));
  const irPara = (s) => { sub = s; form = null; cardapio(ctx, el); };
  ({ fichas: viewFichas, produtos: viewProdutos, producao: viewProducao })[sub](ctx, el.querySelector('#v'), () => cardapio(ctx, el), irPara);
}

function viewFichas(ctx, box, refresh, irPara) {
  const d = ctx.store.obter();
  const lista = d.fichas.filter((f) => f.ativo);
  const arquivadas = d.fichas.filter((f) => !f.ativo);

  box.innerHTML = `<button id="nova">${form === 'novo' ? 'Fechar cadastro' : 'Nova ficha técnica'}</button>
    <div id="frm"></div>
    ${lista.length || arquivadas.length ? `<section class="card">${[...lista, ...arquivadas].map((f) => {
      const c = custoFicha(d, f);
      let rend = '';
      try {
        rend = f.tipo === 'produto'
          ? `rende ${fmtNum(f.rendimento)} porç${f.rendimento === 1 ? 'ão' : 'ões'}`
          : `rende ${fmtQtd(rendimentoBase(f), f.tipoMedida)}`;
      } catch { rend = 'rendimento inválido'; }
      return `<div class="item"><div><b>${esc(f.nome)}</b>
        ${f.tipo === 'preparo' ? '<span class="badge azul">preparo</span>' : ''}
        ${f.ativo ? '' : '<span class="badge cinza">arquivada</span>'}
        ${c.semCusto ? '<span class="badge">sem custo</span>' : ''}
        <div class="mut">${esc(f.categoria)} · ${esc(rend)}</div>
        <div class="mut">Custo total ${fmtMoeda(c.total)}${f.tipo === 'produto' ? ` · porção ${fmtMoeda(c.custoPorcao)}` : c.custoPorUnidadeBase !== null ? ` · ${fmtMoeda(c.custoPorUnidadeBase)}/${BASE_POR_TIPO[f.tipoMedida]}` : ''}</div>
        <div class="mut">${f.itens.length} insumo${f.itens.length === 1 ? '' : 's'}</div></div>
        <div class="dir"><button class="sec mini" data-ed="${f.id}">Editar</button>
        ${f.tipo === 'preparo' && f.ativo ? `<button class="sec mini" data-pr="${f.id}">Produzir</button>` : ''}
        <button class="sec mini" data-ar="${f.id}">${f.ativo ? 'Arquivar' : 'Reativar'}</button></div></div>`;
    }).join('')}</section>` : vazio('Nenhuma ficha ainda', 'Crie a primeira ficha técnica com os insumos e a quantidade usada em cada receita. O custo é calculado automaticamente pelo custo médio dos insumos.')}`;

  box.querySelector('#nova').addEventListener('click', () => { form = form === 'novo' ? null : 'novo'; itensState = []; refresh(); });
  box.querySelectorAll('[data-ed]').forEach((b) => b.addEventListener('click', () => { form = b.dataset.ed; itensState = []; refresh(); }));
  box.querySelectorAll('[data-ar]').forEach((b) => b.addEventListener('click', async () => {
    const f = d.fichas.find((x) => x.id === b.dataset.ar);
    const r = await ctx.store.atualizar((x) => definirFichaAtiva(x, f.id, !f.ativo), `${f.ativo ? 'Arquivou' : 'Reativou'} a ficha ${f.nome}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(f.ativo ? 'Ficha arquivada. As vendas antigas não mudam.' : 'Ficha reativada.');
    refresh();
  }));
  box.querySelectorAll('[data-pr]').forEach((b) => b.addEventListener('click', () => {
    definirFichaProducao(b.dataset.pr);
    irPara('producao');
  }));

  if (form) {
    const ficha = form === 'novo' ? null : d.fichas.find((f) => f.id === form);
    if (form === 'novo' && !itensState.length) itensState = [{ insumoId: '', quantidade: '', unidade: '' }];
    if (ficha && !itensState.length) itensState = ficha.itens.map((i) => ({ ...i }));
    desenharForm(ctx, box.querySelector('#frm'), refresh, d, ficha);
  }
}

function desenharForm(ctx, el, refresh, d, ficha) {
  const novo = !ficha;
  const idsNaFicha = new Set((ficha?.itens || []).map((i) => i.insumoId));
  const insumos = d.insumos.filter((i) => i.ativo || idsNaFicha.has(i.id));
  const tipoInicial = ficha ? ficha.tipo : 'produto';
  const medidaInicial = ficha ? ficha.tipoMedida : 'massa';
  el.innerHTML = `<section class="card"><h2>${novo ? 'Nova ficha técnica' : 'Editar ficha técnica'}</h2>
    <label for="f-nome">Nome</label><input id="f-nome" maxlength="60" value="${esc(ficha?.nome || '')}">
    <label for="f-cat">Categoria</label><select id="f-cat">${opcoes(CATEGORIAS, ficha?.categoria || 'Lanches')}</select>
    <label for="f-tipo">Tipo</label><select id="f-tipo" ${novo ? '' : 'disabled'}>${opcoes(Object.entries(TIPOS_FICHA).map(([k, v]) => [k, v]), tipoInicial)}</select>
    <div id="bloco-produto">
      <label for="f-rend">Rendimento (quantas porções esta receita rende)</label>
      <input id="f-rend" inputmode="decimal" value="${ficha?.tipo === 'produto' ? String(ficha.rendimento).replace('.', ',') : ''}" placeholder="1">
    </div>
    <div id="bloco-preparo">
      <label for="f-medida">Como o preparo é medido</label>
      <select id="f-medida" ${novo ? '' : 'disabled'}>${opcoes(Object.entries(TIPOS_MEDIDA).map(([k, v]) => [k, v]), medidaInicial)}</select>
      <div class="g2"><div><label for="f-rq">Rendimento</label><input id="f-rq" inputmode="decimal" value="${ficha?.tipo === 'preparo' ? String(ficha.rendimento).replace('.', ',') : ''}"></div>
        <div><label for="f-ru">Unidade</label><select id="f-ru"></select></div></div>
      <label for="f-outs">Insumo que recebe o preparo</label>
      <select id="f-outs"></select>
      <p class="mut">Ao produzir, esse insumo recebe a quantidade e o custo do preparo.</p>
    </div>
    <div class="linha-titulo"><b>Insumos da receita</b><button class="sec mini" id="add-item" type="button">+ Insumo</button></div>
    <div id="itens"></div>
    <label for="f-modo">Modo de preparo</label><textarea id="f-modo" rows="3">${esc(ficha?.modoPreparo || '')}</textarea>
    <label for="f-obs">Observações</label><input id="f-obs" value="${esc(ficha?.observacoes || '')}">
    ${ficha && ficha.tipo === 'preparo' ? `<p class="mut">O insumo de saída já está ligado a esta ficha: ${esc(d.insumos.find((i) => i.id === ficha.insumoProduzidoId)?.nome || 'removido')}.</p>` : ''}
    <button id="f-ok">${novo ? 'Criar ficha' : 'Salvar alterações'}</button><button class="sec" id="f-x">Cancelar</button></section>`;

  const q = (s) => el.querySelector(s);
  const tipo = () => q('#f-tipo').value;
  const medida = () => q('#f-medida').value;

  function unidadesRendimento(t) {
    const unidades = Object.keys(UNIDADES).filter((u) => UNIDADES[u].tipo === t);
    q('#f-ru').innerHTML = opcoes(unidades, ficha?.unidadeRendimento || BASE_POR_TIPO[t]);
  }

  function insumosSaida(t) {
    const compat = insumos.filter((i) => i.tipo === t);
    q('#f-outs').innerHTML = `<option value="">Criar novo insumo automaticamente</option>` +
      opcoes(compat.map((i) => [i.id, `${i.nome} (${BASE_POR_TIPO[i.tipo]})`]), ficha?.insumoProduzidoId || '');
    q('#f-outs').disabled = !novo;
  }

  function atualizarTipo() {
    const t = tipo();
    q('#bloco-produto').style.display = t === 'produto' ? '' : 'none';
    q('#bloco-preparo').style.display = t === 'preparo' ? '' : 'none';
    if (t === 'preparo') { unidadesRendimento(medida()); insumosSaida(medida()); }
  }

  // ----- linhas de insumos -----
  function preencherUnidades(row, item) {
    const sel = row.querySelector('[data-ins]');
    const insumo = insumos.find((i) => i.id === sel.value);
    const un = row.querySelector('[data-u]');
    if (!insumo) { un.innerHTML = '<option value="">—</option>'; return; }
    const compativeis = unidadesCompativeis(insumo.tipo, false);
    const escolhida = compativeis.includes(item?.unidade) ? item.unidade : BASE_POR_TIPO[insumo.tipo];
    un.innerHTML = opcoes(compativeis, escolhida);
  }

  function lerItens() {
    return [...q('#itens').querySelectorAll('[data-i]')].map((row) => ({
      insumoId: row.querySelector('[data-ins]').value,
      quantidade: parseNum(row.querySelector('[data-q]').value),
      unidade: row.querySelector('[data-u]').value,
    })).filter((i) => i.insumoId);
  }

  function renderItens() {
    const box = q('#itens');
    if (!insumos.length) {
      box.innerHTML = '<p class="mut">Nenhum insumo ativo. Cadastre insumos na aba Estoque antes de montar a ficha.</p>';
      return;
    }
    if (!itensState.length) itensState = [{ insumoId: '', quantidade: '', unidade: '' }];
    box.innerHTML = itensState.map((item, i) => {
      const escolhido = item.insumoId || insumos[0].id;
      return `<div class="item-linha" data-i="${i}">
        <select data-ins>${opcoes(insumos.map((x) => [x.id, x.ativo ? x.nome : `${x.nome} (arquivado)`]), escolhido)}</select>
        <div class="g2"><input data-q inputmode="decimal" placeholder="Quantidade" value="${item.quantidade === '' || item.quantidade === undefined ? '' : String(item.quantidade).replace('.', ',')}">
        <select data-u></select></div>
        <button class="sec mini" type="button" data-del="${i}">Remover</button></div>`;
    }).join('');
    box.querySelectorAll('[data-i]').forEach((row, i) => {
      const sel = row.querySelector('[data-ins]');
      preencherUnidades(row, itensState[i]);
      sel.addEventListener('change', () => { itensState = lerItens(); preencherUnidades(row, { unidade: '' }); });
      row.querySelector('[data-del]')?.addEventListener('click', () => {
        itensState = lerItens(); itensState.splice(i, 1); renderItens();
      });
    });
  }

  q('#add-item').addEventListener('click', () => {
    itensState = lerItens();
    itensState.push({ insumoId: '', quantidade: '', unidade: '' });
    renderItens();
  });

  q('#f-tipo').addEventListener('change', atualizarTipo);
  q('#f-medida').addEventListener('change', () => { unidadesRendimento(medida()); insumosSaida(medida()); });
  q('#f-x').addEventListener('click', () => { form = null; itensState = []; refresh(); });

  atualizarTipo();
  renderItens();

  q('#f-ok').addEventListener('click', async () => {
    const t = tipo();
    const rendimento = parseNum(t === 'produto' ? q('#f-rend').value : q('#f-rq').value);
    if (!(rendimento > 0)) return toast('Informe o rendimento (maior que zero).', 'erro');
    const f = {
      nome: q('#f-nome').value, categoria: q('#f-cat').value, tipo: t,
      rendimento, tipoMedida: t === 'produto' ? 'contagem' : medida(),
      unidadeRendimento: t === 'produto' ? 'un' : q('#f-ru').value,
      insumoProduzidoId: t === 'preparo' ? (q('#f-outs').value || null) : null,
      itens: lerItens(), modoPreparo: q('#f-modo').value, observacoes: q('#f-obs').value,
    };
    if (!f.itens.length) return toast('Inclua pelo menos um insumo na ficha.', 'erro');
    if (f.itens.some((i) => !(i.quantidade > 0))) return toast('Confira as quantidades dos insumos.', 'erro');
    const r = await ctx.store.atualizar((x) => (novo ? criarFicha(x, f) : editarFicha(x, ficha.id, f)), `${novo ? 'Criou' : 'Editou'} a ficha ${f.nome.trim()}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(novo ? 'Ficha criada.' : 'Ficha atualizada.');
    form = null; itensState = []; refresh();
  });
}
