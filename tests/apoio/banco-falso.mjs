// Simulador em memória das RPCs do banco, SÓ para testar o lado do app (fila, conflito, reenvio, importador).
// Não substitui o teste do banco de verdade: as regras do servidor são verificadas por supabase/tests/dados_teste.sql.
import { readFileSync } from 'node:fs';
import { ErroApi } from '../../js/dados/api.js';
import { UNIDADES } from '../../js/calculations/units.js';

// Colunas que podem mudar em cada tabela, lidas dos gatilhos da própria migration: se o app tentar alterar
// histórico que o banco congela, o teste falha aqui também.
const SQL = readFileSync(new URL('../../supabase/migrations/20261212000100_dados_operacionais.sql', import.meta.url), 'utf8');
const LIVRES = {};
for (const m of SQL.matchAll(/create trigger (\w+) before update on public\.(\w+)[\s\S]*?proteger_historico\(([^)]*)\)/g)) {
  LIVRES[m[1] === 'proteger' ? m[2] : m[2] + (m[1] === 'proteger_manual' ? ':manual' : ':auto')] = [...m[3].matchAll(/'(\w+)'/g)].map((x) => x[1]);
}
if (Object.keys(LIVRES).length !== 12) throw new Error('Gatilhos de proteção não encontrados na migration: ' + Object.keys(LIVRES));
const FILHOS = { vendas: { itens: 'venda_itens', pagamentos: 'venda_pagamentos' }, lancamentos: { pagamentos: 'lancamento_pagamentos', reembolsos: 'lancamento_reembolsos' }, fichas_tecnicas: { itens: null } };
const CONTROLE = ['revisao', 'ordem', 'importado'];
function conferirHistorico(tabela, velho, novo) {
  const livres = LIVRES[tabela === 'lancamentos' ? 'lancamentos:' + (velho.origem === 'manual' ? 'manual' : 'auto') : tabela];
  if (livres) for (const k of new Set([...Object.keys(velho), ...Object.keys(novo)])) {
    if (CONTROLE.includes(k) || livres.includes(k) || k in (FILHOS[tabela] || {})) continue;
    if (JSON.stringify(velho[k]) !== JSON.stringify(novo[k])) throw new ErroApi(`Registro histórico não pode ser alterado (${tabela}.${k}).`, { codigo: '42501' });
  }
  for (const [campo, filho] of Object.entries(FILHOS[tabela] || {})) {
    if (!filho) continue;
    if (novo[campo].length < velho[campo].length) throw new ErroApi(`${campo} não podem ser removidos (${tabela}).`, { codigo: '22023' });
    if (tabela === 'vendas' && novo[campo].length > velho[campo].length) throw new ErroApi('Uma venda gravada não recebe novos itens ou pagamentos.', { codigo: '22023' });
    velho[campo].forEach((x, i) => conferirHistorico(filho, x, x.id ? novo[campo].find((y) => y.id === x.id) || {} : novo[campo][i]));
  }
}

// Espelho das conferências do servidor sobre fichas, vínculos e estornos (wb_privado.conferir). Se uma operação legítima
// do app fosse recusada por elas no banco, os testes do app falhariam aqui.
const perto = (a, b) => a != null && b != null && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
export function conferirOperacao(tabelas, rev) {
  const T = (t) => [...tabelas[t].values()], de = (t, id) => tabelas[t].get(id);
  const nova = (l) => !!l && l.ordem > rev * 1e6, exigir = (ok, msg) => { if (!ok) throw new ErroApi('Operação recusada na conferência do servidor: ' + msg, { codigo: '22023' }); };
  const fator = (u, i) => (u === 'emb' ? (i.conteudo_embalagem > 0 ? i.conteudo_embalagem : -1) : UNIDADES[u]?.tipo === i.tipo ? UNIDADES[u].fator : -1);
  const somar = (pares) => { const m = new Map(); for (const [k, q] of pares) m.set(k, (m.get(k) || 0) + q); return m; };
  const iguais = (a, b) => [...new Set([...a.keys(), ...b.keys()])].every((k) => perto(a.get(k) || 0, b.get(k) || 0));
  const movs = T('movimentos_estoque');
  const mesmosIds = (lista, ids) => lista.length === ids.length && lista.every((m) => ids.includes(m.id));
  for (const m of movs.filter(nova)) {
    if (m.tipo === 'estorno') {
      const o = de('movimentos_estoque', m.estorno_de);
      exigir(m.venda_id === o.venda_id && m.producao_id === o.producao_id && (!o.venda_id || de('vendas', o.venda_id).cancelada) && (!o.producao_id || de('producoes', o.producao_id).cancelada), 'estorno isolado');
    } else {
      exigir(!m.estorno_de && !m.estornado_por, 'movimento novo estornado');
      exigir(m.tipo === 'consumo_venda' ? !m.producao_id && nova(de('vendas', m.venda_id)) : ['consumo_producao', 'producao'].includes(m.tipo) ? !m.venda_id && nova(de('producoes', m.producao_id)) : !m.venda_id && !m.producao_id, 'origem do movimento');
    }
  }
  for (const m of movs) if (m.revisao === rev && m.estornado_por) exigir(de('movimentos_estoque', m.estornado_por)?.estorno_de === m.id, 'estornado sem estorno');
  for (const p of T('producoes').filter(nova)) {
    const f = de('fichas_tecnicas', p.ficha_id), dela = movs.filter((m) => m.producao_id === p.id);
    exigir(f.tipo === 'preparo' && f.insumo_produzido_id === p.insumo_produzido_id && perto(p.quantidade, f.rendimento * UNIDADES[f.unidade_rendimento].fator * p.lotes), 'rendimento');
    exigir(iguais(somar(f.itens.map((g) => [g.insumo_id, p.lotes * g.quantidade * fator(g.unidade, de('insumos', g.insumo_id))])), somar(dela.filter((m) => m.tipo === 'consumo_producao').map((m) => [m.insumo_id, m.quantidade]))), 'insumos consumidos diferentes da ficha');
    exigir(mesmosIds(dela, p.movimentos_ids), 'movimentos da produção');
  }
  for (const v of T('vendas').filter(nova)) {
    const dela = movs.filter((m) => m.venda_id === v.id), esperado = [];
    for (const x of v.itens) {
      const pr = de('produtos', x.produto_id);
      exigir(pr?.ativo && x.quantidade > 0 && x.preco_unitario === Math.round(pr.preco_venda * 100) / 100 && x.ficha_id === pr.ficha_id && x.desconto_rateado >= 0 && x.desconto_rateado <= x.valor_bruto
        && Math.abs(x.valor_bruto - x.preco_unitario * x.quantidade) <= 0.01 && perto(x.valor_liquido, x.valor_bruto - x.desconto_rateado), 'preço ou custo de um item');
      if (!x.ficha_id) continue;
      const f = de('fichas_tecnicas', x.ficha_id);
      const cons = f.itens.map((g) => [g.insumo_id, (x.quantidade * g.quantidade / f.rendimento) * fator(g.unidade, de('insumos', g.insumo_id))]);
      esperado.push(...cons);
      exigir(perto(x.custo_total, cons.reduce((a, [k, q]) => a + q * de('insumos', k).custo_medio, 0)), 'CMV de um item');
    }
    exigir(iguais(somar(esperado), somar(dela.map((m) => [m.insumo_id, m.quantidade]))), 'baixa de estoque diferente da ficha técnica');
    exigir(mesmosIds(dela, v.movimentos_ids), 'movimentos da venda');
  }
  for (const l of T('lancamentos').filter((x) => x.revisao === rev)) {
    exigir(l.importado || !l.formato_legado, 'lançamento sem lista de pagamentos');
    const mov = de('movimentos_estoque', l.movimento_id), ven = de('vendas', l.venda_id);
    if (nova(l)) exigir(l.origem === 'manual' ? !l.venda_id && !l.movimento_id : l.origem === 'venda' ? nova(ven) : nova(mov) && mov.tipo === 'compra' && mov.lancamento_id === l.id, 'lançamento automático sem origem');
    if (l.cancelado) exigir(l.origem === 'manual' || (l.origem === 'venda' ? ven?.cancelada : mov?.estornado_por), 'lançamento automático cancelado sozinho');
    if (l.origem === 'venda' && !l.importado) exigir(perto(l.pagamentos.filter((p) => !p.estornado).reduce((a, p) => a + p.valor, 0), l.valor), 'recebimento desfeito');
  }
}

const TABELAS = ['fornecedores', 'insumos', 'fichas_tecnicas', 'produtos', 'producoes', 'vendas', 'lancamentos', 'movimentos_estoque'];
const jsonb = (x) => JSON.parse(JSON.stringify(x)); // tudo passa por JSON, como na rede

export function criarBancoFalso({ fonte = 'supabase' } = {}) {
  const b = {
    cfg: { fonte, nome: null, tema: 'auto', meta_cmv: 35, ultimo_backup: null },
    revisao: 0, ops: new Map(), tabelas: Object.fromEntries(TABELAS.map((t) => [t, new Map()])),
    chamadas: [], importacoes: [], falhas: [], foraDoAr: false,
  };
  const semRede = () => new ErroApi('Sem conexão com o servidor.', { semResposta: true });
  const gravar = (mud, rev, { importado = false, atualizar = true } = {}) => {
    const cont = {};
    for (const t of TABELAS) {
      let ins = 0, atu = 0;
      (mud[t] || []).forEach((l, i) => {
        const velho = b.tabelas[t].get(l.id);
        if (velho && !atualizar) return;
        if (velho && !importado) conferirHistorico(t, velho, l);
        if (velho) atu++; else ins++;
        b.tabelas[t].set(l.id, { ...l, revisao: rev, ordem: velho?.ordem ?? rev * 1e6 + i + 1, importado: velho?.importado ?? importado });
      });
      cont[t] = { enviados: (mud[t] || []).length, inseridos: ins, atualizados: atu };
    }
    return cont;
  };
  // Cada item de `falhas` age sobre uma chamada: 'antes' (o pedido não chega) ou 'depois' (gravou, mas a resposta se perdeu).
  const falhar = (quando) => { if (b.falhas[0] === quando) { b.falhas.shift(); throw semRede(); } };

  const api = {
    async carregar(desde = -1) {
      await null;
      if (b.foraDoAr) throw semRede();
      const cfg = { ...b.cfg, revisao: b.revisao };
      if (desde === b.revisao) return jsonb({ configuracoes: cfg, revisao: b.revisao, dados: null });
      const dados = Object.fromEntries(TABELAS.map((t) => [t, [...b.tabelas[t].values()].filter((l) => l.revisao > desde).sort((x, y) => x.ordem - y.ordem)]));
      dados.operacoes = [...b.ops.values()].filter((o) => o.revisao > desde).map(({ chave, em, descricao }) => ({ chave, em, descricao }));
      return jsonb({ configuracoes: cfg, revisao: b.revisao, dados });
    },
    async aplicar(op) {
      await null;
      const { chave, revisao, descricao, mudancas } = jsonb(op);
      if (b.foraDoAr) throw semRede();
      falhar('antes');
      b.chamadas.push({ chave, revisao, descricao, mudancas });
      if (b.ops.has(chave)) return { ok: true, repetida: true, revisao: b.ops.get(chave).revisao };
      if (b.cfg.fonte !== 'supabase') return { ok: false, motivo: 'fonte_local', revisao: b.revisao };
      if (revisao !== b.revisao) return { ok: false, motivo: 'conflito', revisao: b.revisao };
      const copia = Object.fromEntries(TABELAS.map((t) => [t, new Map(b.tabelas[t])]));
      try { gravar(mudancas, b.revisao + 1); conferirOperacao(b.tabelas, b.revisao + 1); }
      catch (e) { Object.assign(b.tabelas, copia); throw e; } // tudo ou nada, como a transação
      b.revisao++;
      Object.assign(b.cfg, mudancas.configuracoes || {});
      const em = new Date().toISOString();
      b.ops.set(chave, { chave, revisao: b.revisao, em, descricao });
      falhar('depois');
      return { ok: true, repetida: false, revisao: b.revisao, em };
    },
    async registrada(chave) {
      await null;
      if (b.foraDoAr) throw semRede();
      return b.ops.has(chave);
    },
    async importar({ dados, atualizar }) {
      const d = jsonb(dados);
      if (b.cfg.fonte !== 'local') throw new ErroApi('A empresa já opera no Supabase.', { codigo: '42501' });
      const rev = b.revisao + 1;
      const contagens = gravar(d, rev, { importado: true, atualizar: !!atualizar });
      let log = 0;
      for (const o of d.operacoes || []) if (!b.ops.has('log:' + o.id)) { b.ops.set('log:' + o.id, { chave: 'log:' + o.id, revisao: rev, em: o.em, descricao: o.descricao }); log++; }
      contagens.operacoes = { enviados: (d.operacoes || []).length, inseridos: log, atualizados: 0 };
      if (Object.values(contagens).some((c) => c.inseridos + c.atualizados)) b.revisao = rev;
      Object.assign(b.cfg, d.configuracoes || {});
      b.importacoes.push({ id: String(b.importacoes.length + 1), revisao: b.revisao, conciliada: false });
      return { importacao: b.importacoes.at(-1).id, revisao: b.revisao, contagens };
    },
    async conciliar({ importacao, aprovada }) { b.importacoes.find((i) => i.id === importacao).conciliada = aprovada; },
    async definirFonte(f, { revisao = null } = {}) {
      if (f === b.cfg.fonte) return;
      if (f === 'local' && revisao !== b.revisao) throw new ErroApi('Outro aparelho gravou enquanto o retorno era preparado. A empresa continua no Supabase: tente de novo.', { codigo: '42501' });
      const u = b.importacoes.at(-1);
      if (f === 'supabase' && !(u?.conciliada && u.revisao === b.revisao)) throw new ErroApi('A última importação ainda não foi conciliada.', { codigo: '42501' });
      b.cfg.fonte = f; b.revisao++;
    },
  };
  return { api, b };
}
