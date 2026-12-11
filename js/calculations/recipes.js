// Fichas técnicas, produtos e produção de preparos.
// Funções puras: recebem o objeto `dados` e o alteram. Use sempre dentro de store.atualizar.
import { uid, agora } from '../utils.js';
import { paraBase, BASE_POR_TIPO, UNIDADES } from './units.js';
import { criarInsumo, registrarMovimento, estornar } from './inventory.js';

const erro = (msg, codigo) => { const e = new Error(msg); if (codigo) e.code = codigo; return e; };

export const TIPOS_FICHA = { produto: 'Item do cardápio', preparo: 'Preparo (vira insumo)' };
export const TIPOS_MEDIDA = { massa: 'Peso (g)', volume: 'Volume (ml)', contagem: 'Unidade (un)' };

const acharInsumo = (dados, id) => dados.insumos.find((i) => i.id === id) || null;
export const acharFicha = (dados, id) => {
  const f = dados.fichas.find((x) => x.id === id);
  if (!f) throw erro('Ficha técnica não encontrada.');
  return f;
};
export const acharProduto = (dados, id) => {
  const p = dados.produtos.find((x) => x.id === id);
  if (!p) throw erro('Produto não encontrado.');
  return p;
};

function nomeInsumoUnico(dados, nome) {
  const usados = new Set(dados.insumos.map((i) => i.nome.toLowerCase()));
  if (!usados.has(nome.toLowerCase())) return nome;
  let n = 2;
  while (usados.has(`${nome} (${n})`.toLowerCase())) n++;
  return `${nome} (${n})`;
}

// Rendimento em unidades-base (g, ml ou un), sem embalagem.
export function rendimentoBase(ficha) {
  const u = UNIDADES[ficha.unidadeRendimento];
  if (!u || u.tipo !== ficha.tipoMedida) throw erro('A unidade do rendimento não combina com o tipo de medida da ficha.');
  if (!(ficha.rendimento > 0)) throw erro('O rendimento deve ser maior que zero.');
  return ficha.rendimento * u.fator;
}

function validarItens(dados, itens, insumoProduzidoId = null) {
  if (!Array.isArray(itens) || !itens.length) throw erro('Inclua pelo menos um insumo na ficha.');
  const vistos = new Set();
  return itens.map((item) => {
    const insumo = acharInsumo(dados, item.insumoId);
    if (!insumo) throw erro('Um dos insumos da ficha não existe mais.');
    if (insumoProduzidoId && insumo.id === insumoProduzidoId) throw erro('A ficha não pode consumir o próprio preparo que produz.');
    if (vistos.has(insumo.id)) throw erro(`O insumo "${insumo.nome}" aparece mais de uma vez. Junte as quantidades em uma linha só.`);
    vistos.add(insumo.id);
    if (!(item.quantidade > 0)) throw erro(`Informe a quantidade usada de "${insumo.nome}".`);
    paraBase(item.quantidade, item.unidade, insumo); // valida a unidade
    return { insumoId: insumo.id, quantidade: item.quantidade, unidade: item.unidade };
  });
}

// Custo atual da ficha. Itens sem insumo são mostrados com aviso, sem quebrar a tela.
export function custoFicha(dados, ficha) {
  let total = 0;
  const itens = (ficha.itens || []).map((item) => {
    const insumo = acharInsumo(dados, item.insumoId);
    if (!insumo) return { ...item, insumo: null, base: 0, custo: 0, erro: 'Insumo removido' };
    let base = 0;
    try { base = paraBase(item.quantidade, item.unidade, insumo); } catch { return { ...item, insumo, base: 0, custo: 0, erro: 'Unidade inválida' }; }
    const custo = base * (insumo.custoConhecido ? insumo.custoMedio : 0);
    total += custo;
    return { ...item, insumo, base, custo };
  });
  const rendimento = Number(ficha.rendimento) || 0;
  const custoPorcao = rendimento > 0 ? total / rendimento : 0;
  let custoPorUnidadeBase = null;
  if (ficha.tipo === 'preparo') {
    try { custoPorUnidadeBase = total / rendimentoBase(ficha); } catch { custoPorUnidadeBase = null; }
  }
  return { total, custoPorcao, custoPorUnidadeBase, itens, rendimento, semCusto: itens.some((i) => i.insumo && !i.insumo.custoConhecido) };
}

export function criarFicha(dados, f) {
  const nome = String(f.nome || '').trim();
  if (!nome) throw erro('Digite o nome da ficha.');
  if (dados.fichas.some((x) => x.ativo && x.nome.toLowerCase() === nome.toLowerCase())) throw erro(`Já existe uma ficha ativa chamada "${nome}".`);
  if (!TIPOS_FICHA[f.tipo]) throw erro('Escolha o tipo da ficha.');
  if (!(f.rendimento > 0)) throw erro('O rendimento deve ser maior que zero.');

  let tipoMedida = 'contagem', unidadeRendimento = 'un';
  if (f.tipo === 'preparo') {
    if (!BASE_POR_TIPO[f.tipoMedida]) throw erro('Escolha como o preparo é medido.');
    tipoMedida = f.tipoMedida;
    unidadeRendimento = f.unidadeRendimento;
    const u = UNIDADES[unidadeRendimento];
    if (!u || u.tipo !== tipoMedida) throw erro('A unidade do rendimento não combina com o tipo de medida.');
  }

  const insumoProduzidoId = f.tipo === 'preparo' ? (f.insumoProduzidoId || null) : null;
  if (insumoProduzidoId) {
    const ins = acharInsumo(dados, insumoProduzidoId);
    if (!ins) throw erro('O insumo de saída do preparo não foi encontrado.');
    if (ins.tipo !== tipoMedida) throw erro('O insumo de saída precisa ser medido na mesma unidade do preparo.');
  }

  const itens = validarItens(dados, f.itens, insumoProduzidoId);
  const ficha = {
    id: uid(), nome, tipo: f.tipo, categoria: f.categoria || 'Lanches', tipoMedida, unidadeRendimento,
    rendimento: f.rendimento, itens, insumoProduzidoId, modoPreparo: String(f.modoPreparo || '').trim(),
    observacoes: String(f.observacoes || '').trim(), ativo: true, criadoEm: agora(),
  };

  if (f.tipo === 'preparo' && !ficha.insumoProduzidoId) {
    ficha.insumoProduzidoId = criarInsumo(dados, {
      nome: nomeInsumoUnico(dados, nome), categoria: 'Preparos', tipo: tipoMedida,
      unidadeCompra: BASE_POR_TIPO[tipoMedida], conteudoEmbalagem: null, estoqueMinimo: 0,
    }).id;
  }

  dados.fichas.push(ficha);
  return ficha;
}

export function editarFicha(dados, id, f) {
  const ficha = acharFicha(dados, id);
  const nome = String(f.nome || '').trim();
  if (!nome) throw erro('Digite o nome da ficha.');
  if (dados.fichas.some((x) => x.id !== id && x.ativo && x.nome.toLowerCase() === nome.toLowerCase())) throw erro(`Já existe uma ficha ativa chamada "${nome}".`);
  if (!(f.rendimento > 0)) throw erro('O rendimento deve ser maior que zero.');
  const itens = validarItens(dados, f.itens, ficha.insumoProduzidoId);
  Object.assign(ficha, {
    nome, categoria: f.categoria || ficha.categoria, rendimento: f.rendimento, itens,
    modoPreparo: String(f.modoPreparo || '').trim(), observacoes: String(f.observacoes || '').trim(),
  });
  return ficha;
}

export function definirFichaAtiva(dados, id, ativo) {
  const ficha = acharFicha(dados, id);
  if (ativo && dados.fichas.some((x) => x.id !== id && x.ativo && x.nome.toLowerCase() === ficha.nome.toLowerCase())) throw erro('Já existe outra ficha ativa com este nome.');
  ficha.ativo = ativo;
  return ficha;
}

export function criarProduto(dados, f) {
  const nome = String(f.nome || '').trim();
  if (!nome) throw erro('Digite o nome do produto.');
  if (dados.produtos.some((x) => x.ativo && x.nome.toLowerCase() === nome.toLowerCase())) throw erro(`Já existe um produto ativo chamado "${nome}".`);
  if (!Number.isFinite(f.precoVenda) || f.precoVenda < 0) throw erro('O preço de venda não pode ser negativo.');
  const custoManual = Number.isFinite(f.custoManual) ? f.custoManual : 0;
  if (custoManual < 0) throw erro('O custo não pode ser negativo.');
  let fichaId = f.fichaId || null;
  if (fichaId) {
    const ficha = acharFicha(dados, fichaId);
    if (ficha.tipo !== 'produto') throw erro('Só fichas do tipo "Item do cardápio" podem ser vendidas como produto.');
  }
  const produto = {
    id: uid(), nome, categoria: f.categoria || 'Lanches', precoVenda: f.precoVenda,
    fichaId, custoManual: fichaId ? 0 : custoManual, ativo: true, criadoEm: agora(),
  };
  dados.produtos.push(produto);
  return produto;
}

export function editarProduto(dados, id, f) {
  const produto = acharProduto(dados, id);
  const nome = String(f.nome || '').trim();
  if (!nome) throw erro('Digite o nome do produto.');
  if (dados.produtos.some((x) => x.id !== id && x.ativo && x.nome.toLowerCase() === nome.toLowerCase())) throw erro(`Já existe um produto ativo chamado "${nome}".`);
  if (!Number.isFinite(f.precoVenda) || f.precoVenda < 0) throw erro('O preço de venda não pode ser negativo.');
  const custoManual = Number.isFinite(f.custoManual) ? f.custoManual : 0;
  if (custoManual < 0) throw erro('O custo não pode ser negativo.');
  let fichaId = f.fichaId || null;
  if (fichaId) {
    const ficha = acharFicha(dados, fichaId);
    if (ficha.tipo !== 'produto') throw erro('Só fichas do tipo "Item do cardápio" podem ser vinculadas a um produto.');
  }
  Object.assign(produto, {
    nome, categoria: f.categoria || produto.categoria, precoVenda: f.precoVenda,
    fichaId, custoManual: fichaId ? 0 : custoManual,
  });
  return produto;
}

export function definirProdutoAtivo(dados, id, ativo) {
  const produto = acharProduto(dados, id);
  if (ativo && dados.produtos.some((x) => x.id !== id && x.ativo && x.nome.toLowerCase() === produto.nome.toLowerCase())) throw erro('Já existe outro produto ativo com este nome.');
  produto.ativo = ativo;
  return produto;
}

export function custoProduto(dados, produto) {
  if (produto.fichaId) {
    const ficha = dados.fichas.find((x) => x.id === produto.fichaId);
    if (!ficha) return { custo: 0, origem: 'Ficha removida', ficha: null };
    const c = custoFicha(dados, ficha);
    return { custo: c.custoPorcao, origem: 'Ficha técnica', ficha, semCusto: c.semCusto };
  }
  return { custo: produto.custoManual || 0, origem: produto.custoManual > 0 ? 'Custo informado' : 'Sem ficha nem custo', ficha: null };
}

export function margemProduto(dados, produto) {
  const { custo, origem, semCusto } = custoProduto(dados, produto);
  const lucro = produto.precoVenda - custo;
  const margemPct = produto.precoVenda > 0 ? (lucro / produto.precoVenda) * 100 : 0;
  return { custo, lucro, margemPct, origem, semCusto };
}

// Produz lotes de uma ficha de preparo: consome os insumos e dá entrada no insumo de saída.
export function produzir(dados, { fichaId, lotes, observacao = '', permitirNegativo = false, justificativaNegativo = '' }) {
  const ficha = acharFicha(dados, fichaId);
  if (!ficha.ativo) throw erro('Esta ficha está arquivada. Reative antes de produzir.');
  if (ficha.tipo !== 'preparo') throw erro('Só fichas do tipo "Preparo" podem ser produzidas. Itens do cardápio consomem insumos na venda.');
  if (!(lotes > 0)) throw erro('Informe quantos lotes foram produzidos.');
  const insumo = acharInsumo(dados, ficha.insumoProduzidoId);
  if (!insumo) throw erro('O insumo de saída deste preparo não existe mais.');
  if (!insumo.ativo) throw erro(`O insumo "${insumo.nome}" está arquivado. Reative-o antes de produzir.`);

  const base = rendimentoBase(ficha);
  const quantidade = base * lotes;
  const producaoId = uid();
  const movimentosIds = [];
  let custoConsumido = 0, custoIncompleto = false;

  for (const item of ficha.itens) {
    const ins = acharInsumo(dados, item.insumoId);
    if (!ins) throw erro('Um dos insumos desta ficha não existe mais.');
    const qtd = paraBase(item.quantidade, item.unidade, ins) * lotes;
    const mov = registrarMovimento(dados, {
      insumoId: ins.id, tipo: 'consumo_producao', quantidade: qtd,
      descricao: `Produção de ${ficha.nome} (${lotes} ${lotes === 1 ? 'lote' : 'lotes'})`,
      origemId: producaoId, producaoId, permitirNegativo, justificativaNegativo,
    });
    movimentosIds.push(mov.id);
    custoConsumido += mov.custoTotal;
    if (mov.custoIncompleto) custoIncompleto = true;
  }

  // A entrada do preparo vale exatamente o custo dos insumos consumidos (soma dos movimentos de consumo).
  // Produzir não é venda: não gera CMV nem receita; o CMV só aparece quando o preparo for vendido.
  const entrada = registrarMovimento(dados, {
    insumoId: insumo.id, tipo: 'producao', quantidade, custoTotal: custoConsumido,
    descricao: `Produção de ${ficha.nome} (${lotes} ${lotes === 1 ? 'lote' : 'lotes'})`,
    origemId: producaoId, producaoId, extras: custoIncompleto ? { custoIncompleto: true } : {},
  });
  movimentosIds.push(entrada.id);

  const producao = {
    id: producaoId, fichaId, fichaNome: ficha.nome, insumoProduzidoId: insumo.id, insumoNome: insumo.nome,
    lotes, quantidade, unidadeRendimento: ficha.unidadeRendimento,
    custoTotal: custoConsumido, custoUnitarioBase: quantidade > 0 ? custoConsumido / quantidade : 0,
    observacao: String(observacao || '').trim(), em: agora(), movimentosIds,
    cancelada: false, canceladaEm: null, motivoCancelamento: '',
    ...(custoIncompleto || entrada.custoIncompleto ? { custoIncompleto: true } : {}),
  };
  dados.producoes.push(producao);
  return producao;
}

// Cancela uma produção inteira: estorna a entrada do preparo e devolve os insumos consumidos.
// Use dentro de store.atualizar: se qualquer estorno falhar, nada é gravado (sem cancelamento parcial).
// Se o preparo já foi usado e a devolução deixaria o estoque dele negativo, exige autorização e justificativa.
export function cancelarProducao(dados, producaoId, motivo, { permitirNegativo = false, justificativaNegativo = '' } = {}) {
  const producao = dados.producoes.find((p) => p.id === producaoId);
  if (!producao) throw erro('Produção não encontrada.');
  if (producao.cancelada) throw erro('Esta produção já está cancelada.', 'JA_CANCELADA');
  const m = String(motivo || '').trim();
  if (!m) throw erro('Informe o motivo do cancelamento da produção.');

  // Todos os movimentos da produção: os listados nela e qualquer outro com o mesmo producaoId.
  const ids = new Set(producao.movimentosIds || []);
  for (const mov of dados.movimentos) if (mov.producaoId === producaoId && mov.tipo !== 'estorno') ids.add(mov.id);
  const movs = [...ids].map((id) => dados.movimentos.find((x) => x.id === id)).filter(Boolean);
  if (!movs.length) throw erro('Nenhum movimento desta produção foi encontrado. Nada foi alterado.');

  const descricao = `Cancelamento da produção de ${producao.fichaNome}: ${m}`;
  const estornosIds = [];
  // Primeiro a saída do preparo (é a que pode faltar), depois a devolução dos insumos.
  const ordem = [...movs.filter((x) => x.tipo === 'producao'), ...movs.filter((x) => x.tipo !== 'producao')];
  for (const mov of ordem) {
    if (mov.estornadoPor) continue; // estornado antes da correção B2: já foi desfeito
    const e = estornar(dados, mov.id, descricao, { viaCancelamento: true, permitirNegativo, justificativaNegativo });
    estornosIds.push(e.id);
  }

  producao.cancelada = true;
  producao.canceladaEm = agora();
  producao.motivoCancelamento = m;
  producao.estornosIds = estornosIds;
  return producao;
}
