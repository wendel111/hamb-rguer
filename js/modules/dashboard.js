import { esc, diasDesde, fmtData, fmtMoeda, fmtQtd, fmtPct, hoje, inicioDoMes } from '../utils.js';
import { valorEstoque, abaixoDoMinimo } from '../calculations/inventory.js';
import { resumoVendas } from '../calculations/sales.js';
import { resumoFinanceiro } from '../calculations/finance.js';
import { fazerBackup } from './settings.js';
import { kpi } from '../ui.js';

export function inicio(ctx, el) {
  const d = ctx.store.obter();
  const dias = diasDesde(d.settings.ultimoBackup);
  const precisa = dias === null || dias > 7;
  const ativos = d.insumos.filter((i) => i.ativo);
  const baixos = abaixoDoMinimo(d.insumos);
  const vendasHoje = resumoVendas(d.vendas, hoje(), hoje());
  const vendasMes = resumoVendas(d.vendas, inicioDoMes(), hoje());
  const financeiroMes = resumoFinanceiro(d.financeiro, inicioDoMes(), hoje());
  const recentes = d.vendas.filter((v) => !v.cancelada).slice(-4).reverse();
  const top = vendasMes.ranking[0];
  const meta = d.settings.metaCMV ?? 35;

  el.innerHTML = `
    <h1>${esc(d.settings.nome)}</h1>
    <p class="mut">Gestão de estoque, custos, vendas e financeiro</p>
    ${ctx.backendReal ? '' : '<div class="card erro"><b>Armazenamento bloqueado.</b> O navegador não permite salvar dados (aba privada?). Nada do que você fizer será mantido. Abra o app em uma aba normal.</div>'}
    ${ctx.store.aviso() ? `<div class="card aviso">${esc(ctx.store.aviso())}</div>` : ''}

    <section class="card ${precisa ? 'aviso' : ''}">
      <h2>Backup</h2>
      <p>${d.settings.ultimoBackup ? `Último backup: ${fmtData(d.settings.ultimoBackup)}${dias > 0 ? ` (há ${dias} dia${dias > 1 ? 's' : ''})` : ' (hoje)'}.` : 'Você ainda não fez nenhum backup.'}</p>
      <p class="mut">Seus dados ficam só neste aparelho. Limpar os dados do navegador apaga tudo. Guarde o arquivo de backup fora do celular.</p>
      <button id="bk">Baixar backup agora</button>
    </section>

    <div class="kpis">
      ${kpi('Vendas hoje', fmtMoeda(vendasHoje.receita), `${vendasHoje.quantidade} venda${vendasHoje.quantidade === 1 ? '' : 's'}`)}
      ${kpi('Receita no mês', fmtMoeda(vendasMes.receita), `${vendasMes.quantidade} venda${vendasMes.quantidade === 1 ? '' : 's'}`)}
      ${kpi('CMV no mês', fmtPct(vendasMes.cmvPct), `meta ${fmtPct(meta)} · ${fmtMoeda(vendasMes.custo)}`, vendasMes.receita > 0 && vendasMes.cmvPct <= meta ? 'ok' : vendasMes.receita > 0 ? 'neg' : '')}
      ${kpi('Saldo financeiro', fmtMoeda(financeiroMes.saldo), 'receitas − despesas do mês', financeiroMes.saldo >= 0 ? 'ok' : 'neg')}
    </div>

    <section class="card"><h2>Ações rápidas</h2><div class="acoes">
      <button data-ir="vender">Vender</button>
      <button class="sec" data-ir="cardapio">Cardápio</button>
      <button class="sec" data-ir="estoque">Estoque</button>
      <button class="sec" data-ir="relatorios">Relatórios</button>
    </div></section>

    ${ativos.length ? `<section class="card"><h2>Estoque</h2>
      <div class="item"><span>Valor em estoque (custo médio)</span><b>${fmtMoeda(valorEstoque(d.insumos))}</b></div>
      <div class="item"><span>Insumos ativos</span><b>${ativos.length}</b></div>
      <div class="item"><span>Abaixo do mínimo</span><b class="${baixos.length ? 'neg' : 'pos'}">${baixos.length}</b></div>
      ${baixos.slice(0, 5).map((i) => `<div class="mut">• ${esc(i.nome)}: ${fmtQtd(i.estoqueAtual, i.tipo)} (mínimo ${fmtQtd(i.estoqueMinimo, i.tipo)})</div>`).join('')}</section>`
    : `<section class="card vazio"><h2>Estoque</h2><p class="mut">Nenhum insumo cadastrado. Comece pela aba Estoque, em "Novo insumo".</p><button class="sec" data-ir="estoque">Ir para o Estoque</button></section>`}

    <section class="card"><h2>Vendas recentes</h2>
      ${recentes.length ? recentes.map((v) => `<div class="item"><span>Venda #${v.numero}<div class="mut">${fmtData(v.em)} · ${esc(v.formaPagamento || '')}</div></span><b>${fmtMoeda(v.total)}</b></div>`).join('') : '<p class="mut">Nenhuma venda registrada ainda.</p>'}
      ${top ? `<p class="mut">Produto mais vendido no mês: <b>${esc(top.nome)}</b> (${top.quantidade} un).</p>` : ''}
      <button class="sec" data-ir="vender">Abrir Vender</button>
    </section>

    <section class="card"><h2>Cardápio</h2>
      <div class="item"><span>Fichas técnicas ativas</span><b>${d.fichas.filter((f) => f.ativo).length}</b></div>
      <div class="item"><span>Produtos ativos</span><b>${d.produtos.filter((p) => p.ativo).length}</b></div>
      <div class="item"><span>Preparos produzidos (total)</span><b>${d.producoes.length}</b></div>
    </section>`;

  el.querySelector('#bk').addEventListener('click', () => { fazerBackup(ctx); ctx.rerender(); });
  el.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => { location.hash = '#/' + b.dataset.ir; }));
}
