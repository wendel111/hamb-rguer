// Produção de preparos: consome os insumos da ficha e dá entrada no insumo produzido.
import { esc, toast, parseNum, fmtMoeda, fmtQtd, fmtData } from '../utils.js';
import { paraBase, BASE_POR_TIPO } from '../calculations/units.js';
import { custoFicha, rendimentoBase, produzir, cancelarProducao } from '../calculations/recipes.js';
import { vazio, opcoes } from '../ui.js';

let fichaSel = '';
let cancelando = null;
let selecionadaPorFicha = null;

export function definirFichaProducao(id) {
  selecionadaPorFicha = id;
  fichaSel = id;
}

export function viewProducao(ctx, box, refresh, irPara) {
  const d = ctx.store.obter();
  const fichas = d.fichas.filter((f) => f.ativo && f.tipo === 'preparo');
  const historico = d.producoes.slice(-30).reverse();

  if (!fichas.length) {
    box.innerHTML = vazio('Nenhum preparo cadastrado', 'Produção serve para preparos em lote, como molhos e blends. Crie uma ficha do tipo "Preparo (vira insumo)" na aba Fichas técnicas.');
    const b = document.createElement('button');
    b.textContent = 'Ir para Fichas técnicas';
    b.addEventListener('click', () => irPara('fichas'));
    box.querySelector('.card').append(b);
    return;
  }

  if (selecionadaPorFicha) { fichaSel = selecionadaPorFicha; selecionadaPorFicha = null; }
  if (!fichas.some((f) => f.id === fichaSel)) fichaSel = fichas[0].id;

  box.innerHTML = `<section class="card"><h2>Produzir preparo</h2>
    <label for="pr-ficha">Ficha de preparo</label><select id="pr-ficha">${opcoes(fichas.map((f) => [f.id, f.nome]), fichaSel)}</select>
    <label for="pr-lotes">Quantos lotes (receitas) você produziu?</label><input id="pr-lotes" inputmode="decimal" value="1">
    <div id="pr-prev"></div>
    <label for="pr-obs">Observação</label><input id="pr-obs" placeholder="Ex.: produção da manhã">
    <label class="chk"><input type="checkbox" id="pr-neg"> Autorizar estoque negativo (fica registrado)</label>
    <div id="pr-just" style="display:none"><label for="pr-j">Justificativa</label><input id="pr-j"></div>
    <button id="pr-ok">Registrar produção</button></section>
    <h2>Produções recentes</h2>
    <section class="card">${historico.length ? historico.map((p) => `<div class="item"><div><b>${esc(p.fichaNome)}</b> ${p.cancelada ? '<span class="badge">cancelada</span>' : ''}
      <div class="mut">${fmtData(p.em)} · ${esc(p.lotes)} lote${p.lotes === 1 ? '' : 's'} · rendeu ${fmtQtd(p.quantidade, d.insumos.find((i) => i.id === p.insumoProduzidoId)?.tipo)}</div>
      ${p.observacao ? `<div class="mut">${esc(p.observacao)}</div>` : ''}
      ${p.cancelada ? `<div class="mut neg">Cancelada em ${fmtData(p.canceladaEm)}: ${esc(p.motivoCancelamento)}</div>` : ''}
      ${cancelando === p.id ? `<label for="pc-m">Motivo do cancelamento</label><input id="pc-m">
        <label class="chk"><input type="checkbox" id="pc-neg"> Autorizar estoque negativo do preparo (se ele já foi usado)</label>
        <div id="pc-just" style="display:none"><label for="pc-j">Justificativa</label><input id="pc-j"></div>
        <button class="mini perigo" id="pc-ok">Confirmar cancelamento</button><button class="sec mini" id="pc-x">Voltar</button>` : ''}</div>
      <div class="dir"><b>${fmtMoeda(p.custoTotal)}</b><div class="mut">${p.custoUnitarioBase ? `${fmtMoeda(p.custoUnitarioBase)}/${BASE_POR_TIPO[d.insumos.find((i) => i.id === p.insumoProduzidoId)?.tipo] || 'un'}` : ''}</div>
      ${!p.cancelada && cancelando !== p.id ? `<button class="sec mini" data-pc="${p.id}">Cancelar produção</button>` : ''}</div></div>`).join('') : '<p class="mut">Nenhuma produção registrada ainda.</p>'}</section>`;

  const q = (s) => box.querySelector(s);
  function atualizarPreview() {
    const ficha = d.fichas.find((f) => f.id === q('#pr-ficha').value);
    const lotes = parseNum(q('#pr-lotes').value);
    if (!ficha) { q('#pr-prev').innerHTML = ''; return; }
    const c = custoFicha(d, ficha);
    const n = lotes > 0 ? lotes : 1;
    let rend = '';
    try { rend = fmtQtd(rendimentoBase(ficha) * n, ficha.tipoMedida); } catch { rend = '—'; }
    const linhas = ficha.itens.map((item) => {
      const ins = d.insumos.find((i) => i.id === item.insumoId);
      if (!ins) return '';
      const necessario = paraBase(item.quantidade, item.unidade, ins) * n;
      const falta = necessario - Math.max(0, ins.estoqueAtual);
      return `<div class="item"><span>${esc(ins.nome)}</span><span class="${falta > 1e-9 ? 'neg' : ''}">${fmtQtd(necessario, ins.tipo)}${falta > 1e-9 ? ` (faltam ${fmtQtd(falta, ins.tipo)})` : ''}</span></div>`;
    }).join('');
    q('#pr-prev').innerHTML = `<div class="card aviso"><b>${n} ${n === 1 ? 'lote' : 'lotes'}</b> → ${rend} · custo estimado ${fmtMoeda(c.total * n)}
      <div class="mut">Confira os insumos necessários:</div>${linhas}</div>`;
  }

  q('#pr-ficha').addEventListener('change', () => { fichaSel = q('#pr-ficha').value; atualizarPreview(); });
  q('#pr-lotes').addEventListener('input', atualizarPreview);
  q('#pr-neg').addEventListener('change', (e) => { q('#pr-just').style.display = e.target.checked ? '' : 'none'; });
  atualizarPreview();

  box.querySelectorAll('[data-pc]').forEach((b) => b.addEventListener('click', () => { cancelando = b.dataset.pc; refresh(); }));
  q('#pc-x')?.addEventListener('click', () => { cancelando = null; refresh(); });
  q('#pc-neg')?.addEventListener('change', (e) => { q('#pc-just').style.display = e.target.checked ? '' : 'none'; });
  q('#pc-ok')?.addEventListener('click', async () => {
    const motivo = q('#pc-m').value;
    if (!motivo.trim()) return toast('Informe o motivo do cancelamento.', 'erro');
    const r = await ctx.store.atualizar((x) => cancelarProducao(x, cancelando, motivo, {
      permitirNegativo: q('#pc-neg').checked, justificativaNegativo: q('#pc-j').value,
    }), 'Produção cancelada');
    if (!r.ok) return toast(r.erro + (r.codigo === 'ESTOQUE_INSUFICIENTE' ? ' O preparo já foi usado: autorize o estoque negativo com justificativa ou faça um inventário.' : ''), 'erro');
    cancelando = null;
    toast('Produção cancelada. Os insumos foram devolvidos e a entrada do preparo foi estornada.');
    refresh();
  });

  q('#pr-ok').addEventListener('click', async () => {
    const lotes = parseNum(q('#pr-lotes').value);
    if (!(lotes > 0)) return toast('Informe quantos lotes foram produzidos.', 'erro');
    const r = await ctx.store.atualizar((x) => produzir(x, {
      fichaId: q('#pr-ficha').value, lotes, observacao: q('#pr-obs').value,
      permitirNegativo: q('#pr-neg').checked, justificativaNegativo: q('#pr-j').value,
    }), 'Produção de preparo');
    if (!r.ok) return toast(r.erro + (r.codigo === 'ESTOQUE_INSUFICIENTE' ? ' Confira o estoque ou autorize o negativo.' : ''), 'erro');
    toast('Produção registrada. O insumo de saída recebeu a quantidade.');
    refresh();
  });
}
