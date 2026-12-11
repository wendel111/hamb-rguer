// Diagnósticos somente leitura. Nada aqui altera `dados`.
import { paraBase } from './units.js';
import { diaDe } from '../utils.js';

const EPS = 1e-6;

// B1: até a correção, cada unidade vendida baixava a receita inteira da ficha, ignorando o rendimento.
// Vendas antigas não guardam `rendimentoFicha` nos itens; vendas novas guardam e já saem corretas.
// O diagnóstico compara, por venda e por insumo, o que foi baixado (movimentos) com o que deveria ter sido
// baixado pela ficha ATUAL. Se a ficha foi editada depois da venda, o resultado é uma estimativa.
export function diagnosticoRendimento(dados) {
  const fichasPorId = new Map(dados.fichas.map((f) => [f.id, f]));
  const insumosPorId = new Map(dados.insumos.map((i) => [i.id, i]));
  const fichasAfetadas = dados.fichas.filter((f) => f.tipo === 'produto' && Number(f.rendimento) !== 1)
    .map((f) => ({ id: f.id, nome: f.nome, rendimento: f.rendimento, ativo: f.ativo }));
  const idsAfetadas = new Set(fichasAfetadas.map((f) => f.id));

  const vendas = [];
  const porInsumo = new Map();
  const avisos = [];
  let canceladasIgnoradas = 0;

  for (const v of dados.vendas) {
    const itensLegados = (v.itens || []).filter((i) => i.fichaId && idsAfetadas.has(i.fichaId) && i.rendimentoFicha === undefined);
    if (!itensLegados.length) continue;
    if (v.cancelada) { canceladasIgnoradas++; continue; } // o cancelamento devolveu tudo o que foi baixado

    // Esperado, pela ficha atual, para TODOS os itens com ficha desta venda (vários produtos podem usar o mesmo insumo).
    const esperado = new Map();
    let estimativa = false;
    for (const item of v.itens || []) {
      if (!item.fichaId) continue;
      const ficha = fichasPorId.get(item.fichaId);
      if (!ficha) { estimativa = true; continue; }
      const rend = item.rendimentoFicha ?? (Number(ficha.rendimento) > 0 ? Number(ficha.rendimento) : 1);
      for (const fi of ficha.itens || []) {
        const ins = insumosPorId.get(fi.insumoId);
        if (!ins) { estimativa = true; continue; }
        let base;
        try { base = paraBase(fi.quantidade, fi.unidade, ins); } catch { estimativa = true; continue; }
        esperado.set(ins.id, (esperado.get(ins.id) || 0) + (base / rend) * item.quantidade);
      }
    }

    const movs = dados.movimentos.filter((m) => m.vendaId === v.id && m.tipo === 'consumo_venda' && !m.estornadoPor);
    const baixado = new Map();
    const custoBaixado = new Map();
    for (const m of movs) {
      baixado.set(m.insumoId, (baixado.get(m.insumoId) || 0) + m.quantidade);
      custoBaixado.set(m.insumoId, (custoBaixado.get(m.insumoId) || 0) + m.custoTotal);
    }

    const diferencas = [];
    for (const [insumoId, qtdBaixada] of baixado) {
      const exp = esperado.get(insumoId) ?? 0;
      const excesso = qtdBaixada - exp;
      if (Math.abs(excesso) <= EPS) continue;
      const valorUnit = qtdBaixada > 0 ? custoBaixado.get(insumoId) / qtdBaixada : 0;
      const ins = insumosPorId.get(insumoId);
      diferencas.push({ insumoId, insumoNome: ins?.nome || 'Insumo removido', tipo: ins?.tipo || 'contagem', baixado: qtdBaixada, esperado: exp, excesso, valorExcesso: excesso * valorUnit });
      const acc = porInsumo.get(insumoId) || { insumoId, insumoNome: ins?.nome || 'Insumo removido', tipo: ins?.tipo || 'contagem', excesso: 0, valorExcesso: 0, vendas: 0, movimentosIds: [] };
      acc.excesso += excesso;
      acc.valorExcesso += excesso * valorUnit;
      acc.vendas += 1;
      acc.movimentosIds.push(...movs.filter((m) => m.insumoId === insumoId).map((m) => m.id));
      porInsumo.set(insumoId, acc);
    }
    if (!diferencas.length) continue;
    if (estimativa) avisos.push(`Venda #${v.numero}: ficha ou insumo foi removido/alterado; valores estimados.`);
    vendas.push({
      vendaId: v.id, numero: v.numero, em: v.em, dia: diaDe(v.em),
      produtos: itensLegados.map((i) => `${i.produtoNome} ×${i.quantidade}`), estimativa, diferencas,
      movimentosIds: movs.map((m) => m.id),
    });
  }

  const dias = vendas.map((v) => v.dia).sort();
  return {
    fichasAfetadas,
    vendas,
    porInsumo: [...porInsumo.values()].sort((a, b) => b.valorExcesso - a.valorExcesso),
    periodo: dias.length ? { de: dias[0], ate: dias[dias.length - 1] } : null,
    totalMovimentos: vendas.reduce((a, v) => a + v.movimentosIds.length, 0),
    valorTotalExcesso: [...porInsumo.values()].reduce((a, x) => a + x.valorExcesso, 0),
    canceladasIgnoradas,
    avisos,
  };
}
