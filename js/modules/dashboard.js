import { esc, diasDesde, fmtData, fmtMoeda, fmtQtd } from '../utils.js';
import { valorEstoque, abaixoDoMinimo, comprasRecentes } from '../calculations/inventory.js';
import { fazerBackup } from './settings.js';

export function inicio(ctx, el) {
  const d = ctx.store.obter();
  const dias = diasDesde(d.settings.ultimoBackup);
  const precisa = dias === null || dias > 7;
  const ativos = d.insumos.filter((i) => i.ativo);
  const baixos = abaixoDoMinimo(d.insumos);
  const compras = comprasRecentes(d.movimentos, 3);
  el.innerHTML = `
    <h1>${esc(d.settings.nome)}</h1>
    <p class="mut">Gestão de estoque, custos e vendas</p>
    ${ctx.backendReal ? '' : '<div class="card erro"><b>Armazenamento bloqueado.</b> O navegador não permite salvar dados (aba privada?). Nada do que você fizer será mantido. Abra o app em uma aba normal.</div>'}
    ${ctx.store.aviso() ? `<div class="card aviso">${esc(ctx.store.aviso())}</div>` : ''}
    <section class="card ${precisa ? 'aviso' : ''}">
      <h2>Backup</h2>
      <p>${d.settings.ultimoBackup ? `Último backup: ${fmtData(d.settings.ultimoBackup)}${dias > 0 ? ` (há ${dias} dia${dias > 1 ? 's' : ''})` : ' (hoje)'}.` : 'Você ainda não fez nenhum backup.'}</p>
      <p class="mut">Seus dados ficam só neste aparelho. Se você limpar os dados do navegador, eles somem. Guarde o arquivo de backup fora do celular.</p>
      <button id="bk">Baixar backup agora</button>
    </section>
    ${ativos.length ? `<section class="card"><h2>Estoque</h2>
      <div class="item"><span>Valor em estoque (a custo médio)</span><b>${fmtMoeda(valorEstoque(d.insumos))}</b></div>
      <div class="item"><span>Insumos cadastrados</span><b>${ativos.length}</b></div>
      <div class="item"><span>Abaixo do mínimo</span><b class="${baixos.length ? 'neg' : ''}">${baixos.length}</b></div>
      ${baixos.slice(0, 5).map((i) => `<div class="mut">• ${esc(i.nome)}: ${fmtQtd(i.estoqueAtual, i.tipo)} (mínimo ${fmtQtd(i.estoqueMinimo, i.tipo)})</div>`).join('')}</section>
    <section class="card"><h2>Compras recentes</h2>${compras.length ? compras.map((m) => `<div class="item"><span>${esc(m.insumoNome)}<div class="mut">${fmtData(m.em)}</div></span><b>${fmtMoeda(m.custoTotal)}</b></div>`).join('') : '<p class="mut">Nenhuma compra registrada ainda.</p>'}</section>`
    : `<section class="card vazio"><h2>Estoque</h2><p>Nenhum insumo cadastrado. Comece pela aba Estoque, em "Novo insumo".</p></section>`}
    <section class="card vazio">
      <h2>Vendas, faturamento e CMV</h2>
      <p>Ainda não há nada para mostrar. Esses indicadores aparecem depois que o módulo de vendas existir (Fase 4). Nenhum número é inventado.</p>
    </section>`;
  el.querySelector('#bk').addEventListener('click', () => { fazerBackup(ctx); ctx.rerender(); });
}
