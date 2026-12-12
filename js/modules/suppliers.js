// Fornecedores: cadastro simples, com resumo de compras vinculadas.
import { esc, toast, fmtMoeda, fmtData } from '../utils.js';
import { criarFornecedor, editarFornecedor, definirFornecedorAtivo, comprasDoFornecedor } from '../calculations/suppliers.js';
import { vazio } from '../ui.js';

let form = null;
let mostrarArq = false;

export function fornecedores(ctx, el) {
  const d = ctx.store.obter();
  const lista = d.fornecedores.filter((f) => mostrarArq || f.ativo);
  el.innerHTML = `<h1>Fornecedores</h1>
    <button id="novo">${form === 'novo' ? 'Fechar cadastro' : 'Novo fornecedor'}</button>
    <div id="frm"></div>
    <label class="chk"><input type="checkbox" id="arq" ${mostrarArq ? 'checked' : ''}> Mostrar arquivados</label>
    ${lista.length ? `<section class="card">${lista.map((f) => {
      const compras = comprasDoFornecedor(d, f.id);
      const total = compras.reduce((a, m) => a + (m.custoTotal || 0), 0);
      return `<div class="item"><div><b>${esc(f.nome)}</b> ${f.ativo ? '' : '<span class="badge cinza">arquivado</span>'}
        <div class="mut">${[f.contato, f.telefone, f.email].filter(Boolean).map(esc).join(' · ') || 'Sem contato informado'}</div>
        ${f.cnpj ? `<div class="mut">CNPJ: ${esc(f.cnpj)}</div>` : ''}
        <div class="mut">${compras.length} compra${compras.length === 1 ? '' : 's'} · ${fmtMoeda(total)}</div>
        ${compras.length ? `<div class="mut">Última: ${fmtData(compras[compras.length - 1].em)}</div>` : ''}
        ${f.observacoes ? `<div class="mut">${esc(f.observacoes)}</div>` : ''}</div>
        <div class="dir"><button class="sec mini" data-ed="${f.id}">Editar</button>
        <button class="sec mini" data-ar="${f.id}">${f.ativo ? 'Arquivar' : 'Reativar'}</button></div></div>`;
    }).join('')}</section>` : vazio('Nenhum fornecedor cadastrado', 'Cadastre quem vende os insumos para a hamburgueria. Depois você pode vincular as compras a cada fornecedor na aba Estoque.')}`;

  el.querySelector('#novo').addEventListener('click', () => { form = form === 'novo' ? null : 'novo'; fornecedores(ctx, el); });
  el.querySelector('#arq').addEventListener('change', (e) => { mostrarArq = e.target.checked; fornecedores(ctx, el); });
  el.querySelectorAll('[data-ed]').forEach((b) => b.addEventListener('click', () => { form = b.dataset.ed; fornecedores(ctx, el); }));
  el.querySelectorAll('[data-ar]').forEach((b) => b.addEventListener('click', async () => {
    const f = d.fornecedores.find((x) => x.id === b.dataset.ar);
    const r = await ctx.store.atualizar((x) => definirFornecedorAtivo(x, f.id, !f.ativo), `${f.ativo ? 'Arquivou' : 'Reativou'} o fornecedor ${f.nome}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(f.ativo ? 'Fornecedor arquivado. As compras antigas continuam no histórico.' : 'Fornecedor reativado.');
    fornecedores(ctx, el);
  }));

  if (form) {
    const f = form === 'novo' ? null : d.fornecedores.find((x) => x.id === form);
    desenharForm(ctx, el.querySelector('#frm'), el, f);
  }
}

function desenharForm(ctx, box, el, f) {
  const novo = !f;
  box.innerHTML = `<section class="card"><h2>${novo ? 'Novo fornecedor' : 'Editar fornecedor'}</h2>
    <label for="s-nome">Nome</label><input id="s-nome" maxlength="80" value="${esc(f?.nome || '')}">
    <label for="s-contato">Pessoa de contato</label><input id="s-contato" value="${esc(f?.contato || '')}">
    <div class="g2"><div><label for="s-tel">Telefone</label><input id="s-tel" inputmode="tel" value="${esc(f?.telefone || '')}"></div>
      <div><label for="s-cnpj">CNPJ</label><input id="s-cnpj" inputmode="numeric" value="${esc(f?.cnpj || '')}"></div></div>
    <label for="s-email">E-mail</label><input id="s-email" inputmode="email" value="${esc(f?.email || '')}">
    <label for="s-obs">Observações</label><textarea id="s-obs" rows="2">${esc(f?.observacoes || '')}</textarea>
    <button id="s-ok">${novo ? 'Cadastrar fornecedor' : 'Salvar alterações'}</button><button class="sec" id="s-x">Cancelar</button></section>`;
  box.querySelector('#s-x').addEventListener('click', () => { form = null; fornecedores(ctx, el); });
  box.querySelector('#s-ok').addEventListener('click', async () => {
    const dados = {
      nome: box.querySelector('#s-nome').value, contato: box.querySelector('#s-contato').value,
      telefone: box.querySelector('#s-tel').value, email: box.querySelector('#s-email').value,
      cnpj: box.querySelector('#s-cnpj').value, observacoes: box.querySelector('#s-obs').value,
    };
    const r = await ctx.store.atualizar((x) => (novo ? criarFornecedor(x, dados) : editarFornecedor(x, f.id, dados)), `${novo ? 'Cadastrou' : 'Editou'} o fornecedor ${dados.nome.trim()}`);
    if (!r.ok) return toast(r.erro, 'erro');
    toast(novo ? 'Fornecedor cadastrado.' : 'Fornecedor atualizado.');
    form = null; fornecedores(ctx, el);
  });
}
