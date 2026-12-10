// Unidades e conversões. Tudo é convertido para a unidade-base (g, ml ou un) ANTES de qualquer cálculo.
export const UNIDADES = {
  kg: { tipo: 'massa', fator: 1000 }, g: { tipo: 'massa', fator: 1 },
  L: { tipo: 'volume', fator: 1000 }, ml: { tipo: 'volume', fator: 1 },
  un: { tipo: 'contagem', fator: 1 },
};
export const BASE_POR_TIPO = { massa: 'g', volume: 'ml', contagem: 'un' };

export function unidadesCompativeis(tipo, comEmbalagem = true) {
  const l = Object.keys(UNIDADES).filter((u) => UNIDADES[u].tipo === tipo);
  return comEmbalagem ? [...l, 'emb'] : l;
}

export function paraBase(qtd, unidade, insumo) {
  if (!Number.isFinite(qtd)) throw new Error('Quantidade inválida.');
  if (unidade === 'emb') {
    if (!(insumo.conteudoEmbalagem > 0)) throw new Error('Este insumo não tem o conteúdo da embalagem informado.');
    return qtd * insumo.conteudoEmbalagem;
  }
  const u = UNIDADES[unidade];
  if (!u) throw new Error(`Unidade desconhecida: ${unidade}.`);
  if (u.tipo !== insumo.tipo) throw new Error(`Não é possível usar ${unidade} em um insumo medido em ${BASE_POR_TIPO[insumo.tipo]}.`);
  return qtd * u.fator;
}

// Custo por unidade-base a partir do custo por unidade informada (ex.: R$ 38 por kg → R$ 0,038 por g).
export const custoPorBase = (custoUnit, unidade, insumo) => custoUnit / paraBase(1, unidade, insumo);
