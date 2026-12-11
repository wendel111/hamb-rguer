// Valores monetários. Toda conta com dinheiro é feita em CENTAVOS INTEIROS e só vira reais no fim.
// Os registros continuam guardando reais (número com no máximo 2 casas), compatíveis com os dados antigos
// e com um futuro numeric(12,2) no PostgreSQL. Custos por grama/ml/unidade (custo médio) NÃO passam por
// aqui: são valores de avaliação de estoque e mantêm a precisão total; só os totais são arredondados.

const erro = (msg, codigo) => { const e = new Error(msg); if (codigo) e.code = codigo; return e; };

// Arredonda um número para o inteiro mais próximo, metade para longe do zero.
// toPrecision(15) remove o ruído binário (1.005 * 100 = 100.49999999999999 → 100.5 → 101).
export function arredInt(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return NaN;
  const r = Math.round(Number(Math.abs(n).toPrecision(15)));
  return n < 0 ? -r : r;
}

// Reais → centavos inteiros (R$ 12,34 → 1234). Inválido vira NaN.
export const centavos = (reais) => arredInt(Number(reais) * 100);

// Centavos inteiros → reais (1234 → 12.34). Nunca devolve -0.
export const reais = (c) => (c / 100) || 0;

// Arredonda um valor em reais para o centavo.
export const arredMoeda = (v) => reais(centavos(v));

// Soma valores em reais sem erro de ponto flutuante (0,10 + 0,20 = 0,30).
export const somaMoeda = (lista, fn = (x) => x) => reais(lista.reduce((a, x) => a + (centavos(fn(x)) || 0), 0));

// Valor monetário válido: finito, com no máximo 2 casas (depois do arredondamento) e não negativo.
export function exigirCentavos(v, rotulo = 'O valor', { permitirZero = false } = {}) {
  const c = centavos(v);
  if (!Number.isFinite(c)) throw erro(`${rotulo} é inválido.`, 'VALOR_INVALIDO');
  if (c < 0) throw erro(`${rotulo} não pode ser negativo.`, 'VALOR_NEGATIVO');
  if (!permitirZero && c === 0) throw erro(`${rotulo} deve ser maior que zero.`, 'VALOR_ZERO');
  return c;
}

// Rateio determinístico pelo método do maior resto.
// Divide `totalCentavos` proporcionalmente a `pesos` (inteiros ≥ 0). A soma das partes é SEMPRE igual ao total.
// Desempate dos centavos que sobram: maior resto primeiro; empate de resto → maior peso; empate → ordem original.
export function ratear(totalCentavos, pesos) {
  if (!Number.isInteger(totalCentavos)) throw erro('O valor a ratear precisa estar em centavos inteiros.');
  if (!pesos.length) { if (totalCentavos !== 0) throw erro('Não há itens para ratear o valor.'); return []; }
  if (pesos.some((p) => !Number.isFinite(p) || p < 0)) throw erro('Pesos de rateio inválidos.');
  const somaPesos = pesos.reduce((a, p) => a + p, 0);
  if (somaPesos === 0) {
    if (totalCentavos !== 0) throw erro('Não é possível ratear um valor entre itens de valor zero.');
    return pesos.map(() => 0);
  }
  const sinal = totalCentavos < 0 ? -1 : 1;
  const total = Math.abs(totalCentavos);
  const partes = pesos.map((p, i) => {
    const exato = (total * p) / somaPesos;
    const base = Math.floor(exato + 1e-9);
    return { i, p, base, resto: exato - base };
  });
  let sobra = total - partes.reduce((a, x) => a + x.base, 0);
  const ordem = [...partes].sort((a, b) => (b.resto - a.resto) || (b.p - a.p) || (a.i - b.i));
  for (let k = 0; sobra > 0; k = (k + 1) % ordem.length) { ordem[k].base += 1; sobra -= 1; }
  return partes.map((x) => sinal * x.base);
}

const FORMATO_BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
// Exibição em reais: arredonda para o centavo antes de formatar (evita "R$ -0,00" e 0,30000000000000004).
export const formatarMoeda = (v) => FORMATO_BRL.format(arredMoeda(+v || 0));
