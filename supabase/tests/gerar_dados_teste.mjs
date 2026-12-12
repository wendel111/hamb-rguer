// Gera supabase/tests/dados_teste.sql: o teste dos dados operacionais no PostgreSQL de verdade.
// Os pacotes enviados ao banco são os MESMOS que o app produz (capturados da store remota durante o roteiro de
// tests/apoio/roteiro.mjs). Rodar de novo só quando o formato dos registros ou as migrations mudarem:
//   node supabase/tests/gerar_dados_teste.mjs
import { writeFileSync } from 'node:fs';
import { criarStoreRemota } from '../../js/dados/store-remota.js';
import { analisar, fotografia } from '../../js/dados/importador.js';
import { criarVenda, cancelarVenda } from '../../js/calculations/sales.js';
import { produzir } from '../../js/calculations/recipes.js';
import { registrarCompra } from '../../js/calculations/purchases.js';
import { registrarPerda } from '../../js/calculations/inventory.js';
import { registrarPagamento, marcarPago } from '../../js/calculations/finance.js';
import { criarBancoFalso } from '../../tests/apoio/banco-falso.mjs';
import { roteiro } from '../../tests/apoio/roteiro.mjs';
import { dadosAntigos } from '../../tests/apoio/antigos.mjs';

// Cada pacote JSON aparece uma vez só no arquivo (tabela wb_teste.pacotes); os comandos citam pelo número.
const pacotes = new Map();
const json = (x) => {
  const s = JSON.stringify(x);
  if (s.length < 200) return `$wb$${s}$wb$::jsonb`;
  if (!pacotes.has(s)) pacotes.set(s, pacotes.size + 1);
  return `wb_teste.pacote(${pacotes.get(s)})`;
};
const txt = (x) => `'${String(x).replaceAll("'", "''")}'`;
const A = '00000000-0000-4000-a000-00000000000a', B = '00000000-0000-4000-a000-00000000000b', D = '00000000-0000-4000-a000-00000000000d';
const GERENTE = '00000000-0000-4000-a000-000000000001', ESTOQUE = '00000000-0000-4000-a000-000000000002', CAIXA = '00000000-0000-4000-a000-000000000003';
const EMAIL = { [A]: 'dono.a', [B]: 'dono.b', [D]: 'dono.d', [GERENTE]: 'gerente', [ESTOQUE]: 'estoque', [CAIXA]: 'caixa' };
const como = (u) => `select wb_teste.como('${u}', '${EMAIL[u]}@teste.wburger');`;
const org = (n) => `wb_teste.org('${n}')`;

async function abrir(banco) {
  const s = criarStoreRemota({ api: banco.api, esperas: [0] });
  const c = await s.carregar();
  if (c.status !== 'ok') throw new Error(c.erro);
  const fazer = async (desc, fn) => {
    let res;
    const r = await s.atualizar((d) => { res = fn(d); }, desc);
    if (!r.ok) throw new Error(desc + ': ' + r.erro);
    return res;
  };
  return { s, fazer };
}

// Estado final de cada tabela como linhas planas (filhos com o id do pai e a posição).
const PAIS = { ficha_ingredientes: ['fichas_tecnicas', 'itens', 'ficha_id'], venda_itens: ['vendas', 'itens', 'venda_id'], venda_pagamentos: ['vendas', 'pagamentos', 'venda_id'], lancamento_pagamentos: ['lancamentos', 'pagamentos', 'lancamento_id'], lancamento_reembolsos: ['lancamentos', 'reembolsos', 'lancamento_id'] };
function estado(banco) {
  const e = Object.fromEntries(Object.entries(banco.b.tabelas).map(([t, m]) => [t, [...m.values()]]));
  for (const [t, [pai, campo, coluna]] of Object.entries(PAIS)) e[t] = e[pai].flatMap((p) => p[campo].map((x, i) => ({ ...x, [coluna]: p.id, posicao: i + 1 })));
  return e;
}
const conferirEstado = (nome, banco) => conferirLinhas(nome, estado(banco));
const conferirLinhas = (nome, e) => Object.entries(e).map(([t, linhas]) =>
  `select wb_teste.ok(wb_teste.diferencas('${t}', ${org(nome)}, ${json(linhas)}) = 0, '${nome}: ${t} igual ao que o app calculou (${linhas.length})');`).join('\n');

// Mesmos totais que o app mostra, somados direto das tabelas do banco.
function conferirTotais(nome, dados) {
  const f = fotografia(dados), g = f.geral;
  return `select wb_teste.ok((select round(sum(p.valor), 2) from public.lancamento_pagamentos p join public.lancamentos l on l.organizacao_id = p.organizacao_id and l.id = p.lancamento_id
  where l.organizacao_id = ${org(nome)} and l.tipo = 'receita' and not p.estornado and coalesce(l.tipo_cancelamento, '') <> 'anulacao' and not (l.cancelado and l.tipo_cancelamento is null)) = ${g.caixa.entradas}, '${nome}: entradas de caixa = ${g.caixa.entradas}');
select wb_teste.ok((select round(sum(i.estoque_atual * i.custo_medio), 2) from public.insumos i where i.organizacao_id = ${org(nome)} and i.estoque_atual > 0) = ${Math.round(f.estoque.valor * 100) / 100}, '${nome}: valor do estoque = ${Math.round(f.estoque.valor * 100) / 100}');
select wb_teste.ok((select sum(v.total) from public.vendas v where v.organizacao_id = ${org(nome)} and not v.cancelada) = ${dados.vendas.filter((v) => !v.cancelada).reduce((a, v) => a + Math.round(v.total * 100), 0) / 100}, '${nome}: total das vendas ativas');`;
}

// ---------- empresa A: começa vazia no Supabase e vive a semana do roteiro
const bancoA = criarBancoFalso(), a = await abrir(bancoA);
const r = await roteiro(a.fazer);
const opsRoteiro = bancoA.b.chamadas.splice(0);
const linhasA = structuredClone(estado(bancoA)), estadoA = conferirLinhas('A', linhasA), totaisA = conferirTotais('A', a.s.obter());
const dadosA = structuredClone(a.s.obter());
const capturar = async (desc, fn) => { const res = await a.fazer(desc, fn); return { res, mud: bancoA.b.chamadas.splice(0)[0].mudancas }; };

// ---------- operações por papel, na sequência em que serão aplicadas
const vCaixa = await capturar('Venda do caixa', (d) => criarVenda(d, { itens: [{ produtoId: r.pX.id, quantidade: 1 }, { produtoId: r.pR.id, quantidade: 2 }], formaPagamento: 'Pix', chave: 'venda-caixa-1' }));
const cEstoque = await capturar('Compra do estoque', (d) => registrarCompra(d, { insumoId: r.blend.id, quantidade: 1000, valorTotal: 41.5, em: '2026-12-10', situacao: 'pendente', chave: 'compra-estoque-1' }));
const pEstoque = await capturar('Perda do estoque', (d) => registrarPerda(d, { insumoId: r.blend.id, quantidade: 50, motivo: 'outro' }));
const cancelGer = await capturar('Gerente cancela a venda', (d) => cancelarVenda(d, vCaixa.res.id, 'erro no caixa'));
const ultima = await capturar('Venda para testes de adulteração', (d) => criarVenda(d, { itens: [{ produtoId: r.pX.id, quantidade: 2 }], desconto: 3, formaPagamento: 'Pix', chave: 'venda-adult-1' }));
const pagarCompra = await capturar('Paga compra do estoque', (d) => registrarPagamento(d, cEstoque.res.lancamento.id, { valor: 41.5, em: '2026-12-11', forma: 'Pix' }));
const lote = await capturar('Produção para testes de adulteração', (d) => produzir(d, { fichaId: r.fMolho.id, lotes: 0.5 }));

const muda = (mud, fn) => { const x = structuredClone(mud); fn(x); return x; };
const V = ultima.mud;
// A mesma venda (mesma chave de envio) com identificadores novos: seria uma duplicidade.
const outraVez = JSON.parse([V.vendas[0].id, V.lancamentos[0].id, V.lancamentos[0].pagamentos[0].id, ...V.movimentos_estoque.map((m) => m.id)]
  .reduce((s, id, i) => s.replaceAll(id, `00000000-0000-4000-c000-${String(i).padStart(12, '0')}`), JSON.stringify(V)));
const ADULTERADOS = [
  ['preço diferente do cardápio', (x) => { const i = x.vendas[0].itens[0]; i.preco_unitario = 1; }],
  ['total um centavo menor', (x) => { x.vendas[0].total -= 0.01; }],
  ['desconto sem rateio nos itens', (x) => { x.vendas[0].desconto += 1; x.vendas[0].total -= 1; }],
  ['pagamento menor que o total', (x) => { x.vendas[0].pagamentos[0].valor -= 1; }],
  ['recebimento com outro valor', (x) => { x.lancamentos[0].valor += 1; }],
  ['CMV menor que o dos insumos', (x) => { x.vendas[0].custo_total -= 1; x.vendas[0].lucro += 1; x.vendas[0].itens[0].custo_total -= 1; }],
  ['custo da baixa diferente do custo médio', (x) => { x.movimentos_estoque[0].custo_total /= 2; }],
  ['saldo do insumo sem movimentação correspondente', (x) => { x.insumos[0].estoque_atual += 10; }],
  ['custo médio alterado na venda', (x) => { x.insumos[0].custo_medio *= 2; }],
  ['venda sem baixa de estoque', (x) => { delete x.movimentos_estoque; delete x.insumos; x.vendas[0].movimentos_ids = []; }],
  ['número de venda fora da sequência', (x) => { x.vendas[0].numero += 5; }],
  ['fração de centavo', (x) => { x.lancamentos[0].valor += 0.001; }],
].map(([nome, fn]) => [nome, muda(V, fn)]);
// Pacotes coerentes entre si, que só a regra indicada percebe. O texto é o motivo que o banco tem de dar.
const reduzirConsumo = (x, tipo) => {
  let tirado = 0;
  for (const m of x.movimentos_estoque.filter((y) => y.tipo === tipo)) {
    const meia = m.quantidade / 2, ins = x.insumos.find((i) => i.id === m.insumo_id);
    m.quantidade -= meia; m.delta += meia; m.estoque_apos += meia; ins.estoque_atual += meia;
    tirado += m.custo_total / 2; m.custo_total /= 2;
  }
  return tirado;
};
const ADULTERADOS2 = [
  ['preço em branco e venda de um centavo', 'preço ou custo de um item', (x) => {
    const v = x.vendas[0], l = x.lancamentos[0];
    Object.assign(v.itens[0], { preco_unitario: null, valor_bruto: 0.01, desconto_rateado: 0, valor_liquido: 0.01 });
    Object.assign(v, { subtotal: 0.01, desconto: 0, total: 0.01, lucro: 0.01 - v.custo_total });
    v.pagamentos[0].valor = 0.01; l.valor = 0.01; l.pagamentos[0].valor = 0.01;
  }],
  ['metade dos insumos da ficha', 'baixa de estoque diferente da ficha', (x) => {
    const c = reduzirConsumo(x, 'consumo_venda'), v = x.vendas[0];
    v.custo_total -= c; v.lucro += c; v.itens[0].custo_total -= c;
  }],
  ['movimentos que a venda não lista', 'CMV e baixa de estoque', (x) => { x.vendas[0].movimentos_ids = x.vendas[0].movimentos_ids.map((_, i) => `00000000-0000-4000-d000-${String(i).padStart(12, '0')}`); }],
].map(([nome, motivo, fn]) => [nome, motivo, muda(V, fn)]);
const LOTE_RUIM = muda(lote.mud, (x) => {
  // Metade do insumo consumido, com o custo da entrada e o custo médio do preparo recalculados: só a ficha denuncia.
  const c = reduzirConsumo(x, 'consumo_producao'), p = x.producoes[0], e = x.movimentos_estoque.find((m) => m.tipo === 'producao'), ins = x.insumos.find((i) => i.id === e.insumo_id);
  const antes = e.estoque_apos - e.quantidade, medioAntes = antes > 0 ? (e.custo_medio_apos * e.estoque_apos - e.custo_total) / antes : 0;
  e.custo_total -= c; p.custo_total -= c; p.custo_unitario_base = p.custo_total / p.quantidade;
  e.custo_medio_apos = (antes * medioAntes + e.custo_total) / e.estoque_apos; ins.custo_medio = e.custo_medio_apos;
});

// ---------- histórico: tentativas de mudar o que já foi gravado
const linhaDe = (tabela, id) => structuredClone(bancoA.b.tabelas[tabela].get(id));
const limpa = (l) => { const x = { ...l }; delete x.revisao; delete x.ordem; delete x.importado; return x; };
const v1 = limpa(linhaDe('vendas', r.v1.id)), c2 = limpa(linhaDe('lancamentos', r.c2.lancamento.id)), aluguel = limpa(linhaDe('lancamentos', r.alu.id));
const movV1 = limpa(linhaDe('movimentos_estoque', r.v1.movimentosIds[0])), v3 = limpa(linhaDe('vendas', r.v3.id));
const gas = limpa(linhaDe('lancamentos', r.gas.id));
const HISTORICO = [
  ['mudar o total de uma venda gravada', { vendas: [{ ...v1, total: v1.total + 1 }] }],
  ['mudar o custo congelado (CMV) de um item', { vendas: [{ ...v1, itens: v1.itens.map((i, n) => (n ? i : { ...i, custo_total: 0 })) }] }],
  ['remover um item de venda', { vendas: [{ ...v1, itens: v1.itens.slice(1) }] }],
  ['descancelar uma venda', { vendas: [{ ...v3, cancelada: false }] }],
  ['mudar o custo de um movimento', { movimentos_estoque: [{ ...movV1, custo_total: 0 }] }],
  ['mudar o valor de uma conta de compra', { lancamentos: [{ ...c2, valor: 1 }] }],
  ['apagar um pagamento', { lancamentos: [{ ...aluguel, pagamentos: [] }] }],
  ['mudar o valor de um pagamento', { lancamentos: [{ ...aluguel, pagamentos: aluguel.pagamentos.map((p) => ({ ...p, valor: 1 })) }] }],
  ['pagar mais do que o valor', { lancamentos: [{ ...aluguel, pagamentos: [...aluguel.pagamentos, { ...aluguel.pagamentos[0], id: '00000000-0000-4000-b000-000000000001', chave: null, valor: 5000 }] }] }],
  ['marcar como pago sem pagamento', { lancamentos: [{ ...aluguel, pago: true }] }],
  ['reembolso em despesa', { lancamentos: [{ ...gas, reembolsos: [{ id: '00000000-0000-4000-b000-000000000002', valor: 1, dia: '2026-12-10', forma: 'Pix', motivo: 'x', estornado: false, extras: {} }] }] }],
  ['apontar para um registro inexistente', { produtos: [{ id: '00000000-0000-4000-b000-000000000003', nome: 'Fantasma', preco_venda: 1, ficha_id: '00000000-0000-4000-b000-000000000004', ativo: true, extras: {} }] }],
  ['coleção desconhecida', { membros: [{ usuario_id: CAIXA, papel: 'owner' }] }],
];
const recebV1 = limpa([...bancoA.b.tabelas.lancamentos.values()].find((l) => l.venda_id === r.v1.id));
if (movV1.estornado_por || v1.cancelada) throw new Error('a venda v1 do roteiro precisa estar ativa');
const novoId = (n) => `00000000-0000-4000-b000-0000000001${String(n).padStart(2, '0')}`;
const HISTORICO2 = [
  ['item a mais em uma venda gravada', 'não recebe novos itens', { vendas: [{ ...v1, itens: [...v1.itens, v1.itens[0]] }] }],
  ['marcar baixa como estornada sem devolver o estoque', 'sem o estorno', { movimentos_estoque: [{ ...movV1, estornado_por: r.v1.movimentosIds[1] }] }],
  ['cancelar o recebimento sem cancelar a venda', 'só é cancelado junto', { lancamentos: [{ ...recebV1, cancelado: true, cancelado_em: '2026-12-12T10:00:00Z', motivo_cancelamento: 'x' }] }],
  ['estornar o recebimento de uma venda ativa', 'não pode ser desfeito', { lancamentos: [{ ...recebV1, pago: false, pago_em: null, pagamentos: recebV1.pagamentos.map((p) => ({ ...p, estornado: true, estornado_em: '2026-12-12T10:00:00Z', motivo_estorno: 'x' })) }] }],
  ['conta de compra sem compra', 'sem a venda ou compra', { lancamentos: [{ ...aluguel, id: novoId(1), origem: 'compra', movimento_id: movV1.id, pago: false, pagamentos: [] }] }],
  ['valor NaN', 'número ou data inválida', { lancamentos: [{ ...aluguel, id: novoId(2), valor: 'NaN', pago: false, pagamentos: [] }] }],
  ['valor infinito', 'número ou data inválida', { lancamentos: [{ ...aluguel, id: novoId(3), valor: 'Infinity', pago: false, pagamentos: [] }] }],
  ['data infinita', 'número ou data inválida', { lancamentos: [{ ...aluguel, id: novoId(4), dia: 'infinity', pago: false, pagamentos: [] }] }],
];

// ---------- empresa B: importa a semana da A. Empresa D: importa registros antigos e continua operando.
const cargaB = analisar(dadosA);
if (cargaB.rejeitados.length) throw new Error('carga B com rejeitados');
const bancoB = criarBancoFalso({ fonte: 'local' });
await bancoB.api.importar({ dados: cargaB.carga });
const antigos = dadosAntigos(), cargaD = analisar(antigos);
if (cargaD.rejeitados.length) throw new Error('carga D com rejeitados');
const bancoD = criarBancoFalso({ fonte: 'local' });
const impD = await bancoD.api.importar({ dados: cargaD.carga });
await bancoD.api.conciliar({ importacao: impD.importacao, aprovada: true });
const estadoDImport = conferirEstado('D', bancoD);
await bancoD.api.definirFonte('supabase');
const d = await abrir(bancoD);
const dados0 = d.s.obter();
await d.fazer('Venda depois do corte', (x) => criarVenda(x, { itens: [{ produtoId: dados0.produtos[0].id, quantidade: 2 }], formaPagamento: 'Pix', chave: 'venda-pos-1' }));
await d.fazer('Cancela venda antiga com reembolso', (x) => cancelarVenda(x, dados0.vendas[0].id, 'cliente devolveu', { modo: 'reembolso', em: '2026-09-12', forma: 'Pix' }));
await d.fazer('Volta conta antiga para pendente', (x) => marcarPago(x, dados0.financeiro.find((l) => l.descricao === 'Luz').id, false));
const opsD = bancoD.b.chamadas.splice(0);

const aplicar = (n, chave, desc, mud) => `select wb_teste.ok(wb_teste.aplicar(${org(n)}, ${txt(chave)}, ${txt(desc)}, ${json(mud)}) ->> 'ok' = 'true', ${txt(`${n}: ${desc}`)});`;
const recusaAplicar = (n, desc, mud, estado1, motivo = null) => `select wb_teste.recusa(format('select wb_teste.aplicar(%L, %L, %L, %L)', ${org(n)}, 'recusada-' || gen_random_uuid(), 'x', ${json(mud)}), ${txt(desc)}, '${estado1}'${motivo ? `, ${txt(motivo)}` : ''});`;

const corpo = `-- Teste dos dados operacionais do W Burger (tabelas, RLS, gravação transacional, importação e corte).
-- ARQUIVO GERADO por supabase/tests/gerar_dados_teste.mjs — os pacotes são os mesmos que o app envia.
-- Rodar no SQL Editor DEPOIS das migrations 20261212000100 e 20261212000200.
-- Tudo acontece dentro de uma transação que termina em ROLLBACK: usuários, empresas e dados de teste não ficam no banco.
-- Resultado esperado na última linha: "OK: N verificações dos dados operacionais passaram".
-- Se alguma falhar, o script para com "FALHOU: ..." e nada fica gravado.

begin;

create schema wb_teste;
grant usage on schema wb_teste to authenticated, anon;

create function wb_teste.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FALHOU: %', msg; end if;
  perform set_config('wb.testes', (coalesce(nullif(current_setting('wb.testes', true), ''), '0')::int + 1)::text, true);
end $$;

-- O comando tem de ser recusado com o código esperado. Qualquer outro erro interrompe o teste.
-- Com p_motivo, o texto do erro também tem de ser o esperado (senão a recusa poderia vir de outra regra).
create function wb_teste.recusa(cmd text, msg text, codigos text, p_motivo text default null) returns void language plpgsql as $$
begin
  begin
    execute cmd;
  exception when others then
    if not (sqlstate = any (string_to_array(codigos, ','))) then raise exception 'FALHOU (erro inesperado % em "%"): %', sqlstate, msg, sqlerrm; end if;
    if p_motivo is not null and position(p_motivo in sqlerrm) = 0 then raise exception 'FALHOU (recusado por outro motivo em "%"): %', msg, sqlerrm; end if;
    perform wb_teste.ok(true, msg);
    return;
  end;
  raise exception 'FALHOU (deveria ter sido recusado): %', msg;
end $$;

create function wb_teste.conta(cmd text) returns int language plpgsql as $$
declare n int;
begin
  execute format('select count(*) from (%s) x', cmd) into n;
  return n;
end $$;

create function wb_teste.como(uid uuid, email text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', email, 'role', 'authenticated')::text, true);
end $$;

create function wb_teste.org(nome text) returns uuid language sql as $$ select current_setting('wb.org_' || lower(nome))::uuid $$;

-- Como o app faz: envia a operação com a revisão que conhece.
create function wb_teste.aplicar(p_org uuid, p_chave text, p_desc text, p_mud jsonb) returns jsonb language plpgsql as $$
declare v_rev bigint;
begin
  select revisao into v_rev from public.configuracoes where organizacao_id = p_org;
  return public.aplicar_operacao(p_org, p_chave, coalesce(v_rev, 0), p_desc, p_mud);
end $$;

-- Linhas que diferem entre a tabela e o esperado (a mais, a menos ou com qualquer coluna diferente).
create function wb_teste.diferencas(p_tabela text, p_org uuid, p_esperado jsonb) returns int language plpgsql as $$
declare
  n int;
  fora constant text[] := array['organizacao_id', 'ordem', 'revisao', 'importado', 'autor'];
begin
  execute format($f$
    with esperado as (select to_jsonb(r) - $2 as l from jsonb_populate_recordset(null::public.%1$I, $1) r),
         banco as (select to_jsonb(t) - $2 as l from public.%1$I t where t.organizacao_id = $3)
    select (select count(*) from (select l from esperado except all select l from banco) x)
         + (select count(*) from (select l from banco except all select l from esperado) y)
  $f$, p_tabela) into n using p_esperado, fora, p_org;
  return n;
end $$;

create table wb_teste.pacotes (n int primary key, v jsonb not null);
create function wb_teste.pacote(p int) returns jsonb language sql stable security definer as $$ select v from wb_teste.pacotes where n = p $$;
grant execute on all functions in schema wb_teste to authenticated, anon;
insert into wb_teste.pacotes values
@@PACOTES@@;

-- ---------------------------------------------------------------- usuários e empresas de teste (somem no rollback)
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
select x.id::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', x.email || '@teste.wburger', now(), '{}'::jsonb, now(), now()
from (values ${Object.entries(EMAIL).map(([id, e]) => `('${id}', '${e}')`).join(', ')}) x (id, email);
update public.configuracao_sistema set permitir_novas_organizacoes = true;
${[['a', A], ['b', B], ['d', D]].map(([n, u]) => `${como(u)}
select set_config('wb.org_${n}', public.criar_organizacao('Burger ${n.toUpperCase()} (teste)')::text, true);`).join('\n')}
reset role;
insert into public.membros (organizacao_id, usuario_id, papel) values
  (${org('A')}, '${GERENTE}', 'gerente'), (${org('A')}, '${ESTOQUE}', 'estoque'), (${org('A')}, '${CAIXA}', 'caixa');
select wb_teste.ok((select count(*) from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity) = 0, 'todas as tabelas públicas têm RLS ligado');

-- ---------------------------------------------------------------- antes do corte
${como(A)}
select wb_teste.ok(public.aplicar_operacao(${org('A')}, 'antes-do-corte', 0, 'x', '{}') ->> 'motivo' = 'fonte_local', 'modo local: o servidor não aceita operações');
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L)', ${org('A')}, 'supabase'), 'não ativa sem importação conciliada', '42501');
select public.definir_fonte_dados(${org('A')}, 'supabase', true);
select wb_teste.ok((select fonte from public.configuracoes) = 'supabase', 'empresa vazia pode começar direto no Supabase');

-- ---------------------------------------------------------------- a semana do roteiro (${opsRoteiro.length} operações reais do app)
${opsRoteiro.map((o, i) => aplicar('A', `roteiro-${String(i + 1).padStart(3, '0')}`, o.descricao, o.mudancas)).join('\n')}
${estadoA}
${totaisA}
select wb_teste.ok((select count(*) from public.operacoes where chave like 'roteiro-%') = ${opsRoteiro.length}, 'cada operação ficou no histórico com autor');

-- ---------------------------------------------------------------- idempotência e conflito entre aparelhos
select wb_teste.ok(wb_teste.aplicar(${org('A')}, 'roteiro-001', 'repetida', ${json(opsRoteiro[0].mudancas)}) ->> 'repetida' = 'true', 'mesma chave não grava duas vezes');
select wb_teste.ok(public.aplicar_operacao(${org('A')}, 'aparelho-atrasado', 3, 'x', ${json(vCaixa.mud)}) ->> 'motivo' = 'conflito', 'aparelho com dados antigos recebe conflito, não sobrescreve');
select wb_teste.ok((select count(*) from public.vendas) = ${dadosA.vendas.length}, 'repetição e conflito não criaram vendas');
select wb_teste.ok(public.operacao_registrada(${org('A')}, 'roteiro-001') and not public.operacao_registrada(${org('A')}, 'aparelho-atrasado'), 'o app consegue saber se uma operação foi gravada');
select wb_teste.ok(jsonb_array_length(public.carregar_dados(${org('A')}, -1) #> '{dados,vendas}') = ${dadosA.vendas.length}, 'leitura completa');
select wb_teste.ok(public.carregar_dados(${org('A')}, (select revisao from public.configuracoes)) -> 'dados' = 'null'::jsonb, 'leitura incremental sem novidades');
select wb_teste.ok(jsonb_array_length(public.carregar_dados(${org('A')}, (select revisao - 1 from public.configuracoes)) #> '{dados,vendas}') = 0, 'leitura incremental traz só o que mudou');

-- ---------------------------------------------------------------- histórico congelado
${HISTORICO.map(([n, m]) => recusaAplicar('A', 'recusa: ' + n, m, '42501,22023,23503')).join('\n')}
${HISTORICO2.map(([n, motivo, m]) => recusaAplicar('A', 'recusa: ' + n, m, '22023', motivo)).join('\n')}

-- ---------------------------------------------------------------- isolamento entre empresas
${como(B)}
select wb_teste.ok(wb_teste.conta('select organizacao_id from public.${['vendas', 'venda_itens', 'venda_pagamentos', 'insumos', 'produtos', 'fichas_tecnicas', 'ficha_ingredientes', 'producoes', 'fornecedores', 'lancamentos', 'lancamento_pagamentos', 'lancamento_reembolsos', 'movimentos_estoque', 'operacoes', 'configuracoes', 'importacoes'].join(' union all select organizacao_id from public.')}') = 0, 'B não lê nenhum dado de A, em nenhuma tabela');
select wb_teste.recusa(format('select public.carregar_dados(%L)', ${org('A')}), 'B não carrega os dados de A', '42501');
select wb_teste.recusa(format('select public.aplicar_operacao(%L, %L, 1, %L, %L)', ${org('A')}, 'invasao-0001', 'x', ${json({ fornecedores: [{ id: '00000000-0000-4000-b000-0000000000aa', nome: 'Invasor', ativo: true }] })}), 'B não grava em A', '42501');
select wb_teste.recusa(format('select public.importar_dados(%L, %L, %L)', ${org('A')}, 'x', '{}'), 'B não importa em A', '42501');
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L)', ${org('A')}, 'local'), 'B não muda o modo de A', '42501');
select wb_teste.ok(public.operacao_registrada(${org('A')}, 'roteiro-001') = false, 'B não descobre operações de A');
${como(A)}
${aplicar('A', 'org-forjada', 'organizacao_id enviado pelo app é ignorado', { fornecedores: [{ id: '00000000-0000-4000-b000-0000000000ab', nome: 'Forjado', ativo: true, organizacao_id: B, autor: B, revisao: 99999 }] })}
select wb_teste.ok((select organizacao_id = ${org('A')} and autor = '${A}' and revisao < 99999 from public.fornecedores where nome = 'Forjado'), 'empresa, autor e revisão são definidos pelo banco');

-- ---------------------------------------------------------------- escrita direta nunca é permitida (nem ao owner)
${['vendas', 'insumos', 'lancamentos', 'movimentos_estoque', 'configuracoes'].map((t) => `select wb_teste.recusa('delete from public.${t}', 'escrita direta recusada: apagar ${t}', '42501');`).join('\n')}
select wb_teste.recusa('update public.insumos set custo_medio = 0', 'escrita direta recusada: alterar custo', '42501');
select wb_teste.recusa('update public.configuracoes set fonte = ''local''', 'escrita direta recusada: mudar o modo', '42501');
select wb_teste.recusa(format('insert into public.fornecedores (organizacao_id, id, nome, ordem, revisao) values (%L, gen_random_uuid(), %L, 1, 1)', ${org('A')}, 'x'), 'escrita direta recusada: inserir', '42501');
select wb_teste.recusa('select wb_privado.gravar(null, 1, ''{}'', false, true)', 'funções internas não são acessíveis', '42501');

-- ---------------------------------------------------------------- papéis
${como(CAIXA)}
select wb_teste.ok(wb_teste.conta('select * from public.vendas') = ${dadosA.vendas.length} and wb_teste.conta('select * from public.produtos') = ${dadosA.produtos.length}, 'caixa vê vendas e cardápio');
select wb_teste.ok(wb_teste.conta('select * from public.lancamentos where origem <> ''venda''') = 0, 'caixa não vê despesas nem contas');
select wb_teste.ok(wb_teste.conta('select * from public.fornecedores') = 0 and wb_teste.conta('select * from public.movimentos_estoque') = 0 and wb_teste.conta('select * from public.operacoes') = 0, 'caixa não vê fornecedores, movimentações nem histórico');
${recusaAplicar('A', 'caixa não registra compra', cEstoque.mud, '42501')}
${recusaAplicar('A', 'caixa não edita despesas', { lancamentos: [gas] }, '42501')}
${recusaAplicar('A', 'caixa não muda o cardápio', { produtos: [limpa(linhaDe('produtos', r.pX.id))] }, '42501')}
${recusaAplicar('A', 'caixa não muda configurações', { configuracoes: { meta_cmv: 1 } }, '42501')}
${recusaAplicar('A', 'caixa não muda custo de insumo numa venda', muda(vCaixa.mud, (x) => { x.insumos[0].nome = 'Outro'; }), '42501')}
${aplicar('A', 'papel-caixa-1', 'caixa registra venda', vCaixa.mud)}
${recusaAplicar('A', 'caixa não cancela venda', cancelGer.mud, '42501')}
select wb_teste.recusa(format('select public.importar_dados(%L, %L, %L)', ${org('A')}, 'x', '{}'), 'caixa não importa', '42501');

${como(ESTOQUE)}
select wb_teste.ok(wb_teste.conta('select * from public.vendas') = 0 and wb_teste.conta('select * from public.venda_itens') = 0 and wb_teste.conta('select * from public.produtos') = 0, 'estoque não vê vendas nem cardápio');
select wb_teste.ok(wb_teste.conta('select * from public.lancamentos where origem <> ''compra''') = 0 and wb_teste.conta('select * from public.lancamentos') > 0, 'estoque vê só as contas de compra');
${recusaAplicar('A', 'estoque não vende', V, '42501')}
${aplicar('A', 'papel-estoque-1', 'estoque registra compra', cEstoque.mud)}
${aplicar('A', 'papel-estoque-2', 'estoque registra perda', pEstoque.mud)}
${recusaAplicar('A', 'estoque não paga contas', pagarCompra.mud, '42501')}

${como(GERENTE)}
select wb_teste.ok(wb_teste.conta('select * from public.lancamentos') > 10 and wb_teste.conta('select * from public.operacoes') > 10, 'gerente vê financeiro e histórico');
${aplicar('A', 'papel-gerente-1', 'gerente cancela venda', cancelGer.mud)}
${recusaAplicar('A', 'gerente não muda configurações', { configuracoes: { nome: 'Outro' } }, '42501')}
${aplicar('A', 'papel-gerente-2', 'gerente registra o backup', { configuracoes: { ultimo_backup: '2026-12-12T10:00:00.000Z' } })}
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L)', ${org('A')}, 'local'), 'gerente não muda o modo', '42501');
select wb_teste.recusa(format('select public.importar_dados(%L, %L, %L)', ${org('A')}, 'x', '{}'), 'gerente não importa', '42501');

-- ---------------------------------------------------------------- servidor refaz as contas: pacotes adulterados são recusados
${como(A)}
${ADULTERADOS.map(([n, m]) => recusaAplicar('A', 'recusa venda com ' + n, m, '22023,23505')).join('\n')}
${ADULTERADOS2.map(([n, motivo, m]) => recusaAplicar('A', 'recusa venda com ' + n, m, '22023', motivo)).join('\n')}
${aplicar('A', 'adulterada-ok', 'a mesma venda sem adulteração é aceita', V)}
${aplicar('A', 'paga-compra', 'owner paga a compra do estoque', pagarCompra.mud)}
${recusaAplicar('A', 'recusa: a mesma venda enviada como se fosse outra', outraVez, '22023,23505')}
${recusaAplicar('A', 'recusa produção com metade dos insumos da ficha', LOTE_RUIM, '22023', 'insumos consumidos diferentes da ficha')}
${aplicar('A', 'producao-ok', 'a mesma produção sem adulteração é aceita', lote.mud)}

-- Membro desativado perde leitura e escrita na hora.
reset role;
update public.membros set ativo = false where usuario_id = '${CAIXA}';
${como(CAIXA)}
select wb_teste.ok(wb_teste.conta('select * from public.vendas') = 0, 'membro desativado não lê vendas');
select wb_teste.recusa(format('select public.carregar_dados(%L)', ${org('A')}), 'membro desativado não carrega dados', '42501');
reset role;
select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true);
select wb_teste.recusa('select * from public.vendas', 'sem login não lê vendas', '42501');
select wb_teste.recusa(format('select public.carregar_dados(%L)', ${org('A')}), 'sem login não carrega dados', '42501');
reset role;

-- ---------------------------------------------------------------- importação, reimportação e corte (empresa B)
${como(B)}
select set_config('wb.imp1', public.importar_dados(${org('B')}, 'teste', ${json(cargaB.carga)})::text, true);
${conferirLinhas('B', linhasA)}
${conferirTotais('B', dadosA)}
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L)', ${org('B')}, 'supabase'), 'não ativa sem conciliar', '42501');
select set_config('wb.imp2', public.importar_dados(${org('B')}, 'teste', ${json(cargaB.carga)})::text, true);
select wb_teste.ok((select sum((value ->> 'inseridos')::int + (value ->> 'atualizados')::int) from jsonb_each(current_setting('wb.imp2')::jsonb -> 'contagens')) = 0, 'reimportar não insere nem altera nada');
select wb_teste.ok(current_setting('wb.imp1')::jsonb ->> 'revisao' = current_setting('wb.imp2')::jsonb ->> 'revisao', 'reimportar não muda a revisão');
select public.registrar_conciliacao(${org('B')}, (current_setting('wb.imp2')::jsonb ->> 'importacao')::uuid, false, '{}');
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L)', ${org('B')}, 'supabase'), 'conciliação reprovada bloqueia o corte', '42501');
select public.registrar_conciliacao(${org('B')}, (current_setting('wb.imp2')::jsonb ->> 'importacao')::uuid, true, '{}');
select public.definir_fonte_dados(${org('B')}, 'supabase');
select wb_teste.recusa(format('select public.importar_dados(%L, %L, %L)', ${org('B')}, 'x', '{}'), 'depois do corte não se importa por cima', '42501');
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L)', ${org('B')}, 'local'), 'retorno sem informar a revisão copiada', '42501', 'Outro aparelho gravou');
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L, false, %s)', ${org('B')}, 'local', (select revisao - 1 from public.configuracoes)), 'retorno recusado se outro aparelho gravou depois da cópia', '42501', 'Outro aparelho gravou');
select wb_teste.ok((select fonte from public.configuracoes) = 'supabase', 'retorno recusado mantém a empresa no Supabase');
select public.definir_fonte_dados(${org('B')}, 'local', p_revisao => (select revisao from public.configuracoes));
select wb_teste.ok(wb_teste.aplicar(${org('B')}, 'apos-retorno', 'x', '{}') ->> 'motivo' = 'fonte_local', 'retorno ao modo local bloqueia gravação remota');
select wb_teste.recusa(format('select public.definir_fonte_dados(%L, %L)', ${org('B')}, 'supabase'), 'depois do retorno é preciso importar e conciliar de novo', '42501');
select set_config('wb.imp3', public.importar_dados(${org('B')}, 'teste', ${json(cargaB.carga)}, true)::text, true);
${conferirLinhas('B', linhasA)}

-- ---------------------------------------------------------------- registros antigos: entram como são e continuam operando (empresa D)
${como(D)}
select set_config('wb.imp4', public.importar_dados(${org('D')}, 'teste', ${json(cargaD.carga)})::text, true);
${estadoDImport}
select wb_teste.ok((select count(*) from public.lancamento_pagamentos) = 0 and (select bool_and(formato_legado) from public.lancamentos), 'nenhum pagamento foi inventado');
select public.registrar_conciliacao(${org('D')}, (current_setting('wb.imp4')::jsonb ->> 'importacao')::uuid, true, '{}');
select public.definir_fonte_dados(${org('D')}, 'supabase');
${opsD.map((o, i) => aplicar('D', `antigos-${i + 1}`, o.descricao, o.mudancas)).join('\n')}
${conferirEstado('D', bancoD)}

reset role;
select 'OK: ' || current_setting('wb.testes') || ' verificações dos dados operacionais passaram' as resultado;

rollback;
`;
const sql = corpo.replace('@@PACOTES@@', () => [...pacotes].map(([s, n]) => `(${n}, $wb$${s}$wb$)`).join(',\n'));
writeFileSync(new URL('./dados_teste.sql', import.meta.url), sql);
console.log(`dados_teste.sql: ${(sql.length / 1024).toFixed(0)} KB, ${opsRoteiro.length} operações do roteiro, ${(sql.match(/wb_teste\.(ok|recusa)\(/g) || []).length} chamadas de verificação`);
