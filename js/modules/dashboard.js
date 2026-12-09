import { esc, diasDesde, fmtData } from '../utils.js';
import { fazerBackup } from './settings.js';

export function inicio(ctx, el) {
  const d = ctx.store.obter();
  const dias = diasDesde(d.settings.ultimoBackup);
  const precisa = dias === null || dias > 7;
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
    <section class="card vazio">
      <h2>Estoque, vendas e CMV</h2>
      <p>Ainda não há nada para mostrar. Quando você cadastrar insumos e registrar vendas, os indicadores aparecem aqui. Nenhum número é inventado.</p>
      <p class="mut">Cadastro de insumos e estoque chega na Fase 2.</p>
    </section>`;
  el.querySelector('#bk').addEventListener('click', () => { fazerBackup(ctx); ctx.rerender(); });
}
