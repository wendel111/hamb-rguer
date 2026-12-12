// Tradução entre os registros do app (camelCase, aninhados) e as linhas do banco (snake_case, relacionais).
// Regra: ida e volta não mudam nenhum valor. Campo desconhecido não se perde (vai para `extras`).
import { diaDe } from '../utils.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
export const ehUuid = (v) => UUID.test(String(v));

// Ids antigos gerados sem crypto.randomUUID ("id-…", "legado-…") viram um UUID fixo: o mesmo id gera sempre o
// mesmo UUID, em qualquer aparelho. É isso que mantém as referências e impede duplicar numa reimportação.
export function idBanco(id) {
  const s = String(id);
  if (UUID.test(s)) return s.toLowerCase();
  let hex = '';
  for (let n = 0; n < 4; n++) {
    let h = Math.imul(0x811c9dc5 ^ (n * 0x9e3779b1), 1);
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i) ^ (i << 8), 0x01000193);
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
    hex += (h >>> 0).toString(16).padStart(8, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// Tipos: s texto · n número · b sim/não · t instante · d dia · D dia ou instante (colunas dia + instante) · i id · I lista de ids · k chave (texto)
// "?" no fim: quando está vazio no banco, o campo não existe no registro (assim eram os registros antigos).
const campos = (txt) => txt.trim().split(/\s+/).map((c) => {
  const [js, tipo, col] = c.split(':');
  return { js, tipo: tipo[0], opcional: tipo.endsWith('?'), col: col || js.replace(/[A-Z]/g, (l) => '_' + l.toLowerCase()) };
});

const PAGAMENTO = campos('id:i valor:n em:D forma:s chave:k registradoEm:t estornado:b estornadoEm:t? motivoEstorno:s?');

// `legado`: lista que não existia em registros antigos. Ausente → coluna formato_legado = true (nada é inventado).
export const MAPA = {
  fornecedores: { tabela: 'fornecedores', campos: campos('id:i nome:s contato:s telefone:s email:s cnpj:s observacoes:s ativo:b criadoEm:t') },
  insumos: { tabela: 'insumos', campos: campos('id:i nome:s categoria:s tipo:s unidadeCompra:s conteudoEmbalagem:n estoqueMinimo:n estoqueAtual:n custoMedio:n custoConhecido:b ativo:b criadoEm:t') },
  fichas: {
    tabela: 'fichas_tecnicas', campos: campos('id:i nome:s tipo:s categoria:s tipoMedida:s unidadeRendimento:s rendimento:n insumoProduzidoId:i modoPreparo:s observacoes:s ativo:b criadoEm:t'),
    filhos: { itens: { campos: campos('insumoId:i quantidade:n unidade:s') } },
  },
  produtos: { tabela: 'produtos', campos: campos('id:i nome:s categoria:s precoVenda:n fichaId:i custoManual:n ativo:b criadoEm:t') },
  producoes: { tabela: 'producoes', campos: campos('id:i fichaId:i fichaNome:s insumoProduzidoId:i insumoNome:s lotes:n quantidade:n unidadeRendimento:s custoTotal:n custoUnitarioBase:n custoIncompleto:b? observacao:s em:t movimentosIds:I estornosIds:I? cancelada:b canceladaEm:t motivoCancelamento:s') },
  vendas: {
    tabela: 'vendas', campos: campos('id:i numero:n em:t subtotal:n desconto:n descontoTipo:s descontoPercentual:n total:n custoTotal:n custoIncompleto:b lucro:n formaPagamento:s troco:n chave:k versaoCalculo:n? observacao:s movimentosIds:I cancelada:b canceladaEm:t motivoCancelamento:s tipoCancelamento:s?'),
    filhos: {
      itens: { campos: campos('produtoId:i produtoNome:s quantidade:n precoUnitario:n valorBruto:n? descontoRateado:n? valorLiquido:n? custoUnitario:n? custoTotal:n? custoIncompleto:b fichaId:i rendimentoFicha:n?') },
      pagamentos: { campos: campos('forma:s valor:n recebido:n? troco:n?'), legado: true },
    },
  },
  financeiro: {
    tabela: 'lancamentos', campos: campos('id:i tipo:s categoria:s descricao:s valor:n em:D vencimento:d pago:b pagoEm:t formaPagamento:s fornecedorId:i origem:s vendaId:i movimentoId:i cancelado:b canceladoEm:t? motivoCancelamento:s tipoCancelamento:s? criadoEm:t'),
    filhos: {
      pagamentos: { campos: PAGAMENTO, legado: true },
      reembolsos: { campos: campos('id:i valor:n em:D forma:s motivo:s chave:k registradoEm:t estornado:b estornadoEm:t? motivoEstorno:s?'), omitirVazia: true },
    },
  },
  movimentos: { tabela: 'movimentos_estoque', campos: campos('id:i insumoId:i insumoNome:s tipo:s quantidade:n delta:n custoTotal:n custoMedioApos:n estoqueApos:n em:t descricao:s origemId:i estornoDe:i estornadoPor:i fornecedorId:i vendaId:i producaoId:i lancamentoId:i? negativoAutorizado:b justificativaNegativo:s custoIncompleto:b? custoMedioMantido:b? diferencaValor:n? motivoPerda:s? classificacaoPerda:s? dataCompra:d? chave:k?') },
};
export const COLECOES_BANCO = Object.keys(MAPA);

// Colunas numéricas obrigatórias no banco: ausente no registro antigo = 0 (é como o app já as lia).
const ZERO = new Set(['estoque_minimo', 'estoque_atual', 'custo_medio']);
const CONTROLE = new Set(['ordem', 'revisao', 'importado', 'extras', 'posicao', 'formato_legado']);

const erroCampo = (js, v) => Object.assign(new Error(`campo "${js}" inválido: ${String(v).slice(0, 40)}`), { campo: js });

function instante(js, v) {
  const t = Date.parse(v);
  if (!Number.isFinite(t)) throw erroCampo(js, v);
  return new Date(t).toISOString();
}
function dia(js, v) {
  const d = diaDe(v);
  if (!DIA.test(d) || !Number.isFinite(Date.parse(d + 'T00:00:00Z'))) throw erroCampo(js, v);
  return d;
}

function escrever(linha, c, v) {
  const vazio = v === undefined || v === null || v === '';
  switch (c.tipo) {
    case 's': linha[c.col] = v === undefined || v === null ? null : String(v); break;
    case 'k': linha[c.col] = vazio ? null : String(v); break;
    case 'n':
      if (v === undefined || v === null) linha[c.col] = ZERO.has(c.col) ? 0 : null;
      else if (typeof v !== 'number' || !Number.isFinite(v)) throw erroCampo(c.js, v);
      else linha[c.col] = v;
      break;
    case 'b': linha[c.col] = v === true; break;
    case 't': linha[c.col] = vazio ? null : instante(c.js, v); break;
    case 'd': linha[c.col] = vazio ? null : dia(c.js, v); break;
    case 'D':
      if (vazio) throw erroCampo(c.js, v);
      linha.dia = dia(c.js, v);
      linha.instante = DIA.test(String(v)) ? null : instante(c.js, v);
      break;
    case 'i': linha[c.col] = vazio ? null : idBanco(v); break;
    case 'I': linha[c.col] = Array.isArray(v) ? v.map(idBanco) : (c.opcional ? null : []); break;
  }
}

function ler(reg, c, linha) {
  let v = c.tipo === 'D' ? (linha.instante ?? linha.dia) : linha[c.col];
  if (v === undefined) v = null;
  if (v !== null && (c.tipo === 't' || (c.tipo === 'D' && !DIA.test(String(v))))) v = new Date(v).toISOString();
  if (c.tipo === 'n' && v !== null) v = Number(v);
  if (c.tipo === 'b') v = v === true;
  if (c.opcional && (v === null || v === false)) return;
  reg[c.js] = v;
}

function paraLinhaCampos(reg, def) {
  const linha = {}, conhecidos = new Set(Object.keys(def.filhos || {}));
  for (const c of def.campos) { conhecidos.add(c.js); escrever(linha, c, reg[c.js]); }
  const extras = {};
  for (const k of Object.keys(reg)) if (!conhecidos.has(k) && reg[k] !== undefined) extras[k] = reg[k];
  if (typeof reg.id === 'string' && !ehUuid(reg.id)) extras.idOriginal = reg.id;
  linha.extras = extras;
  return linha;
}

// Registro do app → linha do banco (com as listas internas). Lança erro se um campo não puder ser gravado sem mudar.
export function paraLinha(colecao, reg) {
  const def = MAPA[colecao];
  const linha = paraLinhaCampos(reg, def);
  for (const [nome, filho] of Object.entries(def.filhos || {})) {
    const lista = reg[nome];
    if (filho.legado) linha.formato_legado = !Array.isArray(lista);
    linha[nome] = (Array.isArray(lista) ? lista : []).map((x) => paraLinhaCampos(x, filho));
  }
  return linha;
}

// Linha do banco → registro do app, no mesmo formato que as regras da P1 já usam.
export function paraRegistro(colecao, linha) {
  const def = MAPA[colecao];
  const reg = {};
  for (const c of def.campos) ler(reg, c, linha);
  for (const [nome, filho] of Object.entries(def.filhos || {})) {
    const lista = (linha[nome] || []).map((x) => {
      const r = {};
      for (const c of filho.campos) ler(r, c, x);
      return { ...r, ...(x.extras || {}) };
    });
    if (filho.legado && linha.formato_legado) continue;
    if (filho.omitirVazia && !lista.length) continue;
    reg[nome] = lista;
  }
  return { ...reg, ...(linha.extras || {}) };
}

// Forma comparável de um registro (para conciliar origem × banco): vazio, null e ausente são a mesma coisa.
export function canonico(colecao, reg) {
  const limpar = (v) => {
    if (Array.isArray(v)) return v.map(limpar);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).filter((k) => !CONTROLE.has(k) || k === 'extras' || k === 'formato_legado').sort()
        .map((k) => [k, limpar(v[k])]).filter(([k, x]) => !(x === null || x === '' || x === false || (k === 'extras' && !Object.keys(x).length))));
    }
    return v === undefined ? null : v;
  };
  return JSON.stringify(limpar(paraLinha(colecao, reg)));
}

// ---------- settings ----------
export const paraLinhaConfig = (s) => ({
  nome: s.nome, tema: s.tema, meta_cmv: s.metaCMV ?? 35,
  ultimo_backup: s.ultimoBackup ? instante('ultimoBackup', s.ultimoBackup) : null,
});
export const paraSettings = (c, nomePadrao = 'W Burger') => ({
  nome: c?.nome || nomePadrao, tema: c?.tema || 'auto',
  ultimoBackup: c?.ultimo_backup ? new Date(c.ultimo_backup).toISOString() : null,
  metaCMV: c?.meta_cmv == null ? 35 : Number(c.meta_cmv),
});
