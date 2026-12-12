// Produtos vendáveis: ligados a uma ficha técnica ou com custo informado (revenda).
import { esc, toast, parseNum, fmtMoeda, fmtPct } from '../utils.js';
import { criarProduto, editarProduto, definirProdutoAtivo, margemProduto } from '../calculations/recipes.js';
import { vazio, opcoes } from '../ui.js';

const CATEGORIAS = ['Lanches', 'Porções', 'Bebidas', 'Sobremesas', 'Combos', 'Outros'];
let form = null;

export function viewProdutos(ctx, box, refresh) {
  const d = ctx.store.obter();
  const fichas = d.fichas.filter((f) => f.tipo === 'produto');
  const lista = d.produtos.filter((p) => p.ativo);
  const arquivados = d.produtos.filter((p) => !p.ativo);

  box.innerHTML = `<button id="novo">${form === 'novo' ? 'Fechar cadastro' : 'Novo produto'}</button>
    <div id="frm"></div>
    ${lista.length || arquivados.length ? `<section class="card">${[...lista, ...arquivados].map((p) => {
      const m = margemProduto(d, p);
      return `<div class="item"><div><b>${esc(p.nome)}</b> ${p.ativo ? '' : '<span class="badge cinza">arquivado</span>'}
        <div class="mut">${esc(p.categoria)} · ${esc(m.origem)}</div>
        <div class="mut">Custo ${fmtMoeda(m.custo)} · lucro ${fmtMoeda(m.lucro)} (${fmtPct(m.margemPct)})</div>
        ${m.semCusto ? '<div class="mut neg">Ficha sem custo: registre compras dos insumos.</div>' : ''}</div>
        <div class="dir"><b>${fmtMoeda(p.precoVenda)}</b><br>
        <button class="sec mini" data-ed="${p.id}">Editar</button>
        <button class="sec mini" data-ar="${p.id}">${p.ativo ? 'Arquivar' : 'Reativar'}</button></div></div>`;
    }).join('')}</section>` : vazio('Nenhum produto ainda', 'Cadastre um produto para vender. Se ele tiver ficha técnica, o custo e a baixa de estoque são automáticos. Para bebidas e revenda, informe o custo manualmente.')}`;

  box.querySelector('#novo').addEventListener('click', () => { form = form === 'novo' ? null : 'novo'; refresh(); });
  box.querySelectorAll('[data-ed]').forEach((b) => b.addEventListener('click', () => { form = b.dataset.ed; refresh(); }));
  box.querySelectorAll('[data-ar]').forEach((b) => b.addEventListener('click', async () => {
    const p = d.produtos.find((x) => x.id === b.dataset.ar);
    const r = await ctx.store.atualizar((x) => definirProdutoAtivo(x, p.id, !p.ativo), `${p.ativo ? 'Arquivou' : 'Reativou'} o produto ${p.nome}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(p.ativo ? 'Produto arquivado.' : 'Produto reativado.');
    refresh();
  }));

  if (form) {
    const produto = form === 'novo' ? null : d.produtos.find((p) => p.id === form);
    desenharForm(ctx, box.querySelector('#frm'), refresh, d, fichas, produto);
  }
}

function desenharForm(ctx, el, refresh, d, fichas, produto) {
  const novo = !produto;
  el.innerHTML = `<section class="card"><h2>${novo ? 'Novo produto' : 'Editar produto'}</h2>
    <label for="p-nome">Nome</label><input id="p-nome" maxlength="60" value="${esc(produto?.nome || '')}">
    <label for="p-cat">Categoria</label><select id="p-cat">${opcoes(CATEGORIAS, produto?.categoria || 'Lanches')}</select>
    <label for="p-preco">Preço de venda (R$)</label><input id="p-preco" inputmode="decimal" value="${produto ? String(produto.precoVenda).replace('.', ',') : ''}">
    <label for="p-ficha">Ficha técnica</label>
    <select id="p-ficha"><option value="">Sem ficha (revenda / custo informado)</option>
      ${opcoes(fichas.filter((f) => f.ativo || f.id === produto?.fichaId).map((f) => [f.id, f.ativo ? f.nome : `${f.nome} (arquivada)`]), produto?.fichaId || '')}</select>
    <div id="bloco-custo">
      <label for="p-custo">Custo unitário (R$)</label><input id="p-custo" inputmode="decimal" value="${produto?.custoManual ? String(produto.custoManual).replace('.', ',') : ''}">
      <p class="mut">Use para bebidas, batatas compradas prontas ou qualquer item sem ficha.</p>
    </div>
    <p class="mut" id="p-resumo"></p>
    <button id="p-ok">${novo ? 'Criar produto' : 'Salvar alterações'}</button><button class="sec" id="p-x">Cancelar</button></section>`;

  const q = (s) => el.querySelector(s);
  const atualizarCusto = () => {
    const temFicha = !!q('#p-ficha').value;
    q('#bloco-custo').style.display = temFicha ? 'none' : '';
    const ficha = d.fichas.find((f) => f.id === q('#p-ficha').value);
    if (ficha) {
      const m = margemProduto(d, { precoVenda: parseNum(q('#p-preco').value) || 0, fichaId: ficha.id });
      q('#p-resumo').textContent = `Custo pela ficha: ${fmtMoeda(m.custo)} · margem ${fmtPct(m.margemPct)}`;
    } else {
      q('#p-resumo').textContent = '';
    }
  };
  q('#p-ficha').addEventListener('change', atualizarCusto);
  q('#p-preco').addEventListener('input', atualizarCusto);
  atualizarCusto();
  q('#p-x').addEventListener('click', () => { form = null; refresh(); });
  q('#p-ok').addEventListener('click', async () => {
    const f = {
      nome: q('#p-nome').value, categoria: q('#p-cat').value, precoVenda: parseNum(q('#p-preco').value),
      fichaId: q('#p-ficha').value || null, custoManual: q('#p-custo').value.trim() ? parseNum(q('#p-custo').value) : 0,
    };
    if (!(f.precoVenda >= 0) || Number.isNaN(f.precoVenda)) return toast('Informe o preço de venda.', 'erro');
    if (Number.isNaN(f.custoManual)) return toast('Confira o custo informado.', 'erro');
    const r = await ctx.store.atualizar((x) => (novo ? criarProduto(x, f) : editarProduto(x, produto.id, f)), `${novo ? 'Criou' : 'Editou'} o produto ${f.nome.trim()}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(novo ? 'Produto criado.' : 'Produto atualizado.');
    form = null; refresh();
  });
}
