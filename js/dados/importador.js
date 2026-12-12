// Importador localStorage → Supabase: backup, análise, carga e conciliação. Funções puras (sem tela e sem rede).
// Nada aqui altera os dados de origem. Nenhum custo, pagamento, data ou conta a pagar é criado ou recalculado:
// o que não puder ser gravado sem mudar é REJEITADO e mostrado para análise.
import { diaDe, agora } from '../utils.js';
import { criarStore, criarMemoria, COLECOES } from '../storage.js';
import { centavos, reais } from '../calculations/money.js';
import { calcularDRE } from '../calculations/dre.js';
import { resumoVendas } from '../calculations/sales.js';
import { fluxoCaixa, emAberto, saldoPendente, pagamentosAtivos } from '../calculations/finance.js';
import { valorEstoque, conciliacaoValorEstoque } from '../calculations/inventory.js';
import { MAPA, COLECOES_BANCO, paraLinha, paraLinhaConfig, idBanco, canonico } from './mapa.js';

export const NOMES_COLECAO = { fornecedores: 'Fornecedores', insumos: 'Insumos', fichas: 'Fichas técnicas', produtos: 'Produtos', producoes: 'Produções', vendas: 'Vendas', financeiro: 'Lançamentos financeiros', movimentos: 'Movimentações de estoque', log: 'Histórico de alterações' };

// ---------- Backup ----------
// Cópia literal de todas as chaves do W Burger neste navegador. A sessão de login (chaves sb-…) fica de fora.
export function copiaCompleta(storage) {
  const chaves = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith('wburger')) chaves[k] = storage.getItem(k);
  }
  return JSON.stringify({ app: 'wburger', tipo: 'copia-completa-localstorage', formato: 1, exportadoEm: agora(), chaves });
}

const semCarimbo = (d) => JSON.stringify([d.settings, COLECOES.filter((c) => c !== 'log').map((c) => d[c])]);
// Prova que o arquivo serve para voltar: restaura numa store em memória e compara registro a registro.
export function validarBackup(texto, dados) {
  const s = criarStore(criarMemoria());
  s.carregar();
  const a = s.analisarBackup(texto);
  if (!a.ok) return { ok: false, erro: a.erros.join(' ') };
  const r = s.restaurar(a);
  if (!r.ok) return { ok: false, erro: r.erro };
  if (semCarimbo(s.obter()) !== semCarimbo(dados)) return { ok: false, erro: 'O backup restaurado não ficou igual aos dados originais.' };
  return { ok: true, resumo: a.resumo };
}

// ---------- Análise ----------
const TIPOS_MEDIDA = ['massa', 'volume', 'contagem'];
const UNIDADES = ['kg', 'g', 'L', 'ml', 'un', 'emb'];
const TIPOS_MOV = ['estoque_inicial', 'compra', 'producao', 'consumo_producao', 'consumo_venda', 'perda', 'ajuste_positivo', 'ajuste_negativo', 'estorno'];
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const pgtos = (l, nome) => l[nome].flatMap((p) => [[num(p.valor) && p.valor > 0, `${nome}: valor inválido`], [nome === 'pagamentos' && !('id' in p) ? !!p.forma : !!p.id, `${nome}: registro incompleto`]]);

// Mesmas exigências das tabelas: o que falhar aqui seria recusado pelo banco.
const EXIGE = {
  fornecedores: (l) => [[l.nome?.trim(), 'sem nome']],
  insumos: (l) => [[l.nome?.trim(), 'sem nome'], [TIPOS_MEDIDA.includes(l.tipo), 'tipo de medida inválido'], [UNIDADES.includes(l.unidade_compra), 'unidade de compra inválida'], [l.custo_medio >= 0, 'custo médio negativo']],
  fichas: (l) => [[l.nome?.trim(), 'sem nome'], [['produto', 'preparo'].includes(l.tipo), 'tipo inválido'], [l.tipo_medida === null || TIPOS_MEDIDA.includes(l.tipo_medida), 'medida inválida'],
    ...l.itens.flatMap((i) => [[i.insumo_id, 'ingrediente sem insumo'], [num(i.quantidade) && i.quantidade > 0, 'ingrediente sem quantidade'], [UNIDADES.includes(i.unidade), 'ingrediente com unidade inválida']])],
  produtos: (l) => [[l.nome?.trim(), 'sem nome'], [num(l.preco_venda) && l.preco_venda >= 0, 'preço inválido'], [l.custo_manual === null || l.custo_manual >= 0, 'custo inválido']],
  producoes: (l) => [[l.em, 'sem data'], [l.ficha_id, 'sem ficha'], [l.insumo_produzido_id, 'sem insumo produzido'], [num(l.lotes) && num(l.quantidade), 'quantidade inválida']],
  vendas: (l) => [[Number.isInteger(l.numero), 'sem número'], [l.em, 'sem data'], [num(l.total) && l.total >= 0, 'total inválido'],
    [l.tipo_cancelamento === null || ['anulacao', 'reembolso'].includes(l.tipo_cancelamento), 'tipo de cancelamento inválido'],
    ...l.itens.map((i) => [num(i.quantidade), 'item sem quantidade']), ...pgtos(l, 'pagamentos')],
  financeiro: (l) => [[['receita', 'despesa'].includes(l.tipo), 'tipo inválido'], [num(l.valor), 'sem valor'], [['manual', 'venda', 'compra'].includes(l.origem), 'origem desconhecida'],
    [l.tipo_cancelamento === null || ['anulacao', 'reembolso'].includes(l.tipo_cancelamento), 'tipo de cancelamento inválido'], ...pgtos(l, 'pagamentos'), ...pgtos(l, 'reembolsos')],
  movimentos: (l) => [[l.insumo_id, 'sem insumo'], [TIPOS_MOV.includes(l.tipo), 'tipo inválido'], [num(l.quantidade) && num(l.delta), 'quantidade inválida'], [l.em, 'sem data']],
};

// Referências: [coluna, coleção apontada]. "itens.x" = dentro da lista.
const REFS = {
  fornecedores: [], insumos: [],
  fichas: [['insumo_produzido_id', 'insumos'], ['itens.insumo_id', 'insumos']],
  produtos: [['ficha_id', 'fichas']],
  producoes: [['ficha_id', 'fichas'], ['insumo_produzido_id', 'insumos']],
  vendas: [['itens.produto_id', 'produtos'], ['itens.ficha_id', 'fichas']],
  financeiro: [['fornecedor_id', 'fornecedores'], ['venda_id', 'vendas'], ['movimento_id', 'movimentos']],
  movimentos: [['insumo_id', 'insumos'], ['estorno_de', 'movimentos'], ['estornado_por', 'movimentos'], ['fornecedor_id', 'fornecedores'], ['venda_id', 'vendas'], ['producao_id', 'producoes'], ['lancamento_id', 'financeiro']],
};
const valoresRef = (l, col) => (col.startsWith('itens.') ? l.itens.map((i) => i[col.slice(6)]) : [l[col]]).filter(Boolean);

export const rotulo = (c, r) => ({
  vendas: () => `Venda #${r.numero ?? '?'}`, financeiro: () => r.descricao || 'Lançamento', movimentos: () => `${r.tipo || 'Movimento'} de ${r.insumoNome || '?'}`, producoes: () => `Produção de ${r.fichaNome || '?'}`,
}[c]?.() || r.nome || r.id);

export function analisar(dados) {
  const aceitos = {}, rejeitados = [], avisos = [];
  const rejeitar = (colecao, reg, motivo) => rejeitados.push({ colecao, id: reg?.id ?? null, rotulo: rotulo(colecao, reg || {}), motivo });
  let idsConvertidos = 0;

  for (const c of COLECOES_BANCO) {
    aceitos[c] = new Map();
    const chaves = new Set(), filhosVistos = new Set();
    for (const reg of dados[c]) {
      let linha;
      try { linha = paraLinha(c, reg); } catch (e) { rejeitar(c, reg, e.message); continue; }
      const falha = EXIGE[c](linha).find(([ok]) => !ok);
      if (falha) { rejeitar(c, reg, falha[1]); continue; }
      if (aceitos[c].has(linha.id)) { rejeitar(c, reg, 'identificador repetido'); continue; }
      if (linha.chave && chaves.has(linha.chave)) { rejeitar(c, reg, 'mesma chave de envio de outro registro (possível duplicidade)'); continue; }
      const idsFilhos = [...(linha.pagamentos || []), ...(linha.reembolsos || [])].map((x) => x.id).filter(Boolean);
      if (idsFilhos.some((x, i) => filhosVistos.has(x) || idsFilhos.indexOf(x) !== i)) { rejeitar(c, reg, 'pagamento com identificador repetido'); continue; }
      idsFilhos.forEach((x) => filhosVistos.add(x));
      if (linha.chave) chaves.add(linha.chave);
      if (linha.extras.idOriginal) idsConvertidos++;
      aceitos[c].set(linha.id, { reg, linha });
    }
  }
  // Quem aponta para um registro inexistente (ou rejeitado) também não entra: nenhuma referência é apagada em silêncio.
  for (let mudou = true; mudou;) {
    mudou = false;
    for (const c of COLECOES_BANCO) for (const [id, { reg, linha }] of aceitos[c]) {
      const solta = REFS[c].find(([col, alvo]) => valoresRef(linha, col).some((v) => !aceitos[alvo].has(v)));
      if (solta) { rejeitar(c, reg, `aponta para um registro que não existe em ${NOMES_COLECAO[solta[1]]} (${solta[0]})`); aceitos[c].delete(id); mudou = true; }
    }
  }

  // ----- Avisos: importados como estão, mas merecem conferência.
  const avisar = (codigo, texto, ids = []) => avisos.push({ codigo, texto, ids });
  const n = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;
  const somas = new Map();
  for (const m of dados.movimentos) somas.set(m.insumoId, (somas.get(m.insumoId) || 0) + (m.delta || 0));
  const estoque = dados.insumos.filter((i) => Math.abs((i.estoqueAtual || 0) - (somas.get(i.id) || 0)) > 1e-6);
  if (estoque.length) avisar('ESTOQUE_DIVERGENTE', `${n(estoque.length, 'insumo tem', 'insumos têm')} saldo diferente da soma das movimentações: ${estoque.map((i) => i.nome).join(', ')}. O saldo é importado como está; corrija com um inventário.`, estoque.map((i) => i.id));
  const somaErrada = dados.vendas.filter((v) => { const it = v.itens || []; return it.length && Math.abs(it.reduce((a, i) => a + (centavos(i.valorLiquido ?? (i.precoUnitario || 0) * (i.quantidade || 0)) || 0), 0) - (it[0].valorLiquido === undefined ? (centavos(v.desconto || 0) || 0) : 0) - centavos(v.total)) > 1; });
  if (somaErrada.length) avisar('VENDA_SOMA', `${n(somaErrada.length, 'venda', 'vendas')} em que os itens não fecham com o total: ${somaErrada.map((v) => '#' + v.numero).join(', ')}. Os valores são mantidos.`, somaErrada.map((v) => v.id));
  const numeros = new Map();
  for (const v of dados.vendas) numeros.set(v.numero, (numeros.get(v.numero) || 0) + 1);
  const repetidos = [...numeros].filter(([, q]) => q > 1).map(([k]) => '#' + k);
  if (repetidos.length) avisar('NUMERO_REPETIDO', `Número de venda repetido: ${repetidos.join(', ')}. Os registros são importados com os números originais.`);
  const comLanc = new Set(dados.financeiro.map((l) => l.vendaId).filter(Boolean));
  const semLanc = dados.vendas.filter((v) => !v.cancelada && v.total > 0 && !comLanc.has(v.id));
  if (semLanc.length) avisar('VENDA_SEM_LANCAMENTO', `${n(semLanc.length, 'venda', 'vendas')} sem recebimento no financeiro: ${semLanc.map((v) => '#' + v.numero).join(', ')}. Nenhum recebimento é criado.`, semLanc.map((v) => v.id));
  const compras = dados.movimentos.filter((m) => m.tipo === 'compra' && !m.lancamentoId && !m.estornadoPor);
  if (compras.length) avisar('COMPRA_SEM_OBRIGACAO', `${n(compras.length, 'compra antiga', 'compras antigas')} sem conta a pagar registrada. Continuam assim: não há evidência de dívida pendente, então nenhuma conta é criada.`, compras.map((m) => m.id));
  const legados = dados.financeiro.filter((l) => !Array.isArray(l.pagamentos));
  if (legados.length) avisar('LANCAMENTO_ANTIGO', `${n(legados.length, 'lançamento antigo', 'lançamentos antigos')} só com a marca pago/pendente. O formato é mantido; nenhum pagamento é inventado.`, legados.map((l) => l.id));
  const acima = dados.financeiro.filter((l) => Array.isArray(l.pagamentos) && pagamentosAtivos(l).reduce((a, p) => a + (centavos(p.valor) || 0), 0) > centavos(l.valor));
  if (acima.length) avisar('PAGO_ACIMA', `${n(acima.length, 'lançamento', 'lançamentos')} com pagamentos maiores que o valor: ${acima.map((l) => l.descricao).join(', ')}.`, acima.map((l) => l.id));
  const fracao = (v) => num(v) && Math.abs(v * 100 - Math.round(v * 100)) > 1e-6;
  const quebrados = [...dados.vendas.filter((v) => fracao(v.total) || fracao(v.desconto)), ...dados.financeiro.filter((l) => fracao(l.valor))];
  if (quebrados.length) avisar('FRACAO_CENTAVO', `${n(quebrados.length, 'registro antigo', 'registros antigos')} com fração de centavo. O valor original é mantido sem arredondar.`, quebrados.map((x) => x.id));
  const idsMov = new Set(dados.movimentos.map((m) => m.id));
  const soltos = [...dados.vendas, ...dados.producoes].filter((v) => (v.movimentosIds || []).some((id) => !idsMov.has(id)));
  if (soltos.length) avisar('MOVIMENTO_AUSENTE', `${n(soltos.length, 'registro lista', 'registros listam')} movimentos de estoque que não existem mais.`, soltos.map((x) => x.id));
  if (idsConvertidos) avisar('IDS_CONVERTIDOS', `${n(idsConvertidos, 'identificador antigo foi convertido', 'identificadores antigos foram convertidos')} para UUID. O original fica guardado no registro e a conversão é sempre a mesma.`);

  const log = [];
  for (const l of dados.log) {
    if (!Number.isFinite(Date.parse(l.em))) { rejeitar('log', l, 'sem data'); continue; }
    log.push({ id: idBanco(l.id), em: new Date(l.em).toISOString(), descricao: String(l.descricao || '').slice(0, 300) });
  }
  const contagens = Object.fromEntries([...COLECOES_BANCO, 'log'].map((c) => [c, {
    origem: dados[c].length, aceitos: c === 'log' ? log.length : aceitos[c].size, rejeitados: rejeitados.filter((r) => r.colecao === c).length,
  }]));
  const carga = { configuracoes: paraLinhaConfig(dados.settings), operacoes: log };
  for (const c of COLECOES_BANCO) if (aceitos[c].size) carga[MAPA[c].tabela] = [...aceitos[c].values()].map((x) => x.linha);
  return { carga, contagens, rejeitados, avisos, ok: rejeitados.length === 0 };
}

// ---------- Conciliação ----------
// Compara origem e banco registro a registro. Serve antes da carga (o que é novo?) e depois (ficou igual?).
export function compararRegistros(origem, banco) {
  const r = {};
  for (const c of COLECOES_BANCO) {
    const noBanco = new Map(banco[c].map((x) => [idBanco(x.id), x]));
    const s = { origem: origem[c].length, banco: banco[c].length, iguais: 0, diferentes: [], ausentes: [], sobrando: [] };
    for (const x of origem[c]) {
      const id = idBanco(x.id), b = noBanco.get(id);
      if (!b) { s.ausentes.push({ id: x.id, rotulo: rotulo(c, x) }); continue; }
      noBanco.delete(id);
      let a;
      try { a = canonico(c, x); } catch { a = null; }
      if (a !== null && a === canonico(c, b)) s.iguais++; else s.diferentes.push({ id: x.id, rotulo: rotulo(c, x) });
    }
    for (const x of noBanco.values()) s.sobrando.push({ id: x.id, rotulo: rotulo(c, x) });
    r[c] = s;
  }
  return r;
}

const semIds = (v) => {
  if (Array.isArray(v)) return v.map(semIds);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !['ids', 'lancamentoId', 'insumoId', 'lista'].includes(k)).map(([k, x]) => [k, semIds(x)]));
  return v;
};

// Tudo o que os relatórios mostram, calculado pelas MESMAS funções da P1 (geral e mês a mês).
export function fotografia(dados) {
  const meses = new Set();
  const marcar = (v) => { const d = diaDe(v); if (d) meses.add(d.slice(0, 7)); };
  dados.vendas.forEach((v) => marcar(v.em));
  dados.movimentos.forEach((m) => { marcar(m.em); marcar(m.dataCompra); });
  dados.financeiro.forEach((l) => { marcar(l.em); pagamentosAtivos(l).forEach((p) => marcar(p.em)); (l.reembolsos || []).forEach((x) => marcar(x.em)); });
  const periodo = (de, ate) => ({ dre: semIds(calcularDRE(dados, de, ate)), caixa: semIds(fluxoCaixa(dados.financeiro, de, ate)), vendas: semIds(resumoVendas(dados.vendas, de, ate)) });
  const somaC = (l) => reais(l.reduce((a, x) => a + centavos(saldoPendente(x)), 0));
  return {
    geral: periodo('', ''),
    meses: Object.fromEntries([...meses].sort().map((m) => [m, periodo(m + '-01', m + '-31')])),
    estoque: { valor: valorEstoque(dados.insumos), insumos: Object.fromEntries(dados.insumos.map((i) => [idBanco(i.id), { quantidade: i.estoqueAtual, custoMedio: i.custoMedio }])), conciliacao: semIds(conciliacaoValorEstoque(dados)) },
    contas: { aPagar: somaC(emAberto(dados.financeiro, 'despesa')), aReceber: somaC(emAberto(dados.financeiro, 'receita')) },
  };
}

export function compararFotografias(a, b, caminho = '') {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => compararFotografias(a[k], b[k], caminho ? `${caminho}.${k}` : k));
  }
  return Object.is(a, b) || ((a ?? null) === (b ?? null)) ? [] : [{ caminho, antes: a ?? null, depois: b ?? null }];
}

export function conciliar(origem, banco, rejeitados = []) {
  const registros = compararRegistros(origem, banco);
  const antes = fotografia(origem), depois = fotografia(banco);
  const financeiro = compararFotografias(antes, depois);
  const logBanco = new Set(banco.log.map((l) => l.id));
  const logAusente = origem.log.filter((l) => Number.isFinite(Date.parse(l.em)) && !logBanco.has('log:' + idBanco(l.id)) && !logBanco.has(l.id)).length;
  const configOk = JSON.stringify(paraLinhaConfig(origem.settings)) === JSON.stringify(paraLinhaConfig(banco.settings));
  const registrosOk = Object.values(registros).every((s) => !s.diferentes.length && !s.ausentes.length && !s.sobrando.length);
  const g = (f) => f.geral;
  const indicadores = [
    ['Receita bruta', g(antes).dre.receitaBruta, g(depois).dre.receitaBruta], ['Receita líquida', g(antes).dre.receitaLiquida, g(depois).dre.receitaLiquida],
    ['CMV', g(antes).dre.cmv, g(depois).dre.cmv], ['Perdas', g(antes).dre.perdas, g(depois).dre.perdas], ['Despesas operacionais', g(antes).dre.despesasOperacionais, g(depois).dre.despesasOperacionais],
    ['Resultado (DRE)', g(antes).dre.resultado, g(depois).dre.resultado], ['Caixa: entradas', g(antes).caixa.entradas, g(depois).caixa.entradas], ['Caixa: saídas', g(antes).caixa.saidas, g(depois).caixa.saidas],
    ['Contas a pagar', antes.contas.aPagar, depois.contas.aPagar], ['Contas a receber', antes.contas.aReceber, depois.contas.aReceber], ['Valor em estoque', antes.estoque.valor, depois.estoque.valor],
  ].map(([nome, a, d]) => ({ nome, antes: a, depois: d, ok: Object.is(a, d) }));
  return {
    em: agora(), aprovada: registrosOk && !financeiro.length && !rejeitados.length && !logAusente && configOk,
    registros, indicadores, diferencasFinanceiras: financeiro, rejeitados, logAusente, configOk, meses: Object.keys(antes.meses).length,
  };
}

// Versão curta do relatório para guardar no banco (sem listas longas).
export const resumirRelatorio = (r) => ({
  em: r.em, aprovada: r.aprovada, meses: r.meses, indicadores: r.indicadores, logAusente: r.logAusente, configOk: r.configOk,
  registros: Object.fromEntries(Object.entries(r.registros).map(([c, s]) => [c, { origem: s.origem, banco: s.banco, iguais: s.iguais, diferentes: s.diferentes.length, ausentes: s.ausentes.length, sobrando: s.sobrando.length }])),
  rejeitados: r.rejeitados.slice(0, 200), diferencasFinanceiras: r.diferencasFinanceiras.slice(0, 200),
});
