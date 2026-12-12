-- W Burger — dados operacionais: tabelas, relacionamentos, índices e RLS.
-- Depende da migration de autenticação (organizações e membros). Não altera nada do que já existe.
--
-- Princípios:
--  * Toda linha pertence a uma organização. A chave primária é (organizacao_id, id) e toda referência usa o par:
--    o próprio banco impede que um registro aponte para dados de outra empresa.
--  * O app só LÊ estas tabelas (RLS por papel). Nenhuma escrita direta é concedida: tudo passa por
--    public.aplicar_operacao / public.importar_dados (arquivo 20261212000200), que gravam em uma transação só.
--  * Histórico é congelado por gatilho: venda, item, movimento e pagamento não mudam de valor; só recebem
--    cancelamento ou estorno, e uma única vez.
--  * Valores são `numeric` sem escala: guardam exatamente o número calculado pelo app. Dinheiro novo tem de ter
--    no máximo 2 casas (conferido na gravação); custo médio e quantidades mantêm a precisão total (regra da P1).
--
-- Equivalências com o modelo do app (sem tabelas redundantes):
--  * compra        = movimentos_estoque (tipo 'compra') + lancamentos (origem 'compra', a conta a pagar dela)
--  * conta a pagar = lancamentos com saldo em aberto;  pagamento parcial = lancamento_pagamentos
--  * despesa/receita = lancamentos (origem 'manual');  receita de venda = lancamentos (origem 'venda')
--  * perda/ajuste/estorno de estoque = movimentos_estoque;  reembolso = lancamento_reembolsos
--  * categorias são listas fixas do app, guardadas como texto

begin;

create schema wb_privado;
comment on schema wb_privado is 'Funções internas do W Burger. Fora da API: anon e authenticated não têm acesso.';
revoke all on schema wb_privado from public;

-- ---------------------------------------------------------------- estado e configurações da organização
create table public.configuracoes (
  organizacao_id uuid primary key references public.organizacoes (id),
  nome text,
  tema text not null default 'auto' check (tema in ('auto', 'claro', 'escuro')),
  meta_cmv numeric not null default 35 check (meta_cmv between 0 and 100),
  ultimo_backup timestamptz,
  -- Onde a operação da empresa é gravada. Só muda por public.definir_fonte_dados (owner).
  fonte text not null default 'local' check (fonte in ('local', 'supabase')),
  fonte_alterada_em timestamptz,
  fonte_alterada_por uuid references auth.users (id),
  -- Contador de mudanças da empresa: trava otimista e sincronização incremental.
  revisao bigint not null default 0,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- Cada operação gravada: idempotência (chave) e histórico de alterações (quem, quando, o quê).
create table public.operacoes (
  organizacao_id uuid not null references public.organizacoes (id),
  chave text not null check (char_length(chave) between 8 and 120),
  revisao bigint not null,
  descricao text not null default '',
  autor uuid references auth.users (id),
  em timestamptz not null default now(),
  primary key (organizacao_id, chave)
);
create index operacoes_revisao_idx on public.operacoes (organizacao_id, revisao);

create table public.importacoes (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null default gen_random_uuid(),
  origem text not null default '',
  revisao bigint not null,
  contagens jsonb not null default '{}'::jsonb,
  autor uuid references auth.users (id),
  em timestamptz not null default clock_timestamp(),
  conciliada boolean not null default false,
  conciliada_em timestamptz,
  relatorio jsonb,
  primary key (organizacao_id, id)
);

-- ---------------------------------------------------------------- cadastros
-- Colunas comuns: ordem (posição no histórico), revisao (última mudança), importado (veio do localStorage),
-- extras (campos desconhecidos do registro original, para nada se perder), autor (quem criou).
create table public.fornecedores (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  nome text not null check (btrim(nome) <> ''),
  contato text,
  telefone text,
  email text,
  cnpj text,
  observacoes text,
  ativo boolean not null default true,
  criado_em timestamptz,
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id)
);

create table public.insumos (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  nome text not null check (btrim(nome) <> ''),
  categoria text,
  tipo text not null check (tipo in ('massa', 'volume', 'contagem')),
  unidade_compra text not null check (unidade_compra in ('kg', 'g', 'L', 'ml', 'un', 'emb')),
  conteudo_embalagem numeric,
  estoque_minimo numeric not null default 0,
  estoque_atual numeric not null default 0,
  custo_medio numeric not null default 0 check (custo_medio >= 0),
  custo_conhecido boolean not null default false,
  ativo boolean not null default true,
  criado_em timestamptz,
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id)
);

create table public.fichas_tecnicas (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  nome text not null check (btrim(nome) <> ''),
  tipo text not null check (tipo in ('produto', 'preparo')),
  categoria text,
  tipo_medida text check (tipo_medida in ('massa', 'volume', 'contagem')),
  unidade_rendimento text,
  rendimento numeric,
  insumo_produzido_id uuid,
  modo_preparo text,
  observacoes text,
  ativo boolean not null default true,
  criado_em timestamptz,
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id),
  foreign key (organizacao_id, insumo_produzido_id) references public.insumos (organizacao_id, id) deferrable initially deferred
);

create table public.ficha_ingredientes (
  organizacao_id uuid not null,
  ficha_id uuid not null,
  posicao integer not null,
  insumo_id uuid not null,
  quantidade numeric not null check (quantidade > 0),
  unidade text not null check (unidade in ('kg', 'g', 'L', 'ml', 'un', 'emb')),
  extras jsonb not null default '{}'::jsonb,
  primary key (organizacao_id, ficha_id, posicao),
  foreign key (organizacao_id, ficha_id) references public.fichas_tecnicas (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, insumo_id) references public.insumos (organizacao_id, id) deferrable initially deferred
);
create index ficha_ingredientes_insumo_idx on public.ficha_ingredientes (organizacao_id, insumo_id);

create table public.produtos (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  nome text not null check (btrim(nome) <> ''),
  categoria text,
  preco_venda numeric not null check (preco_venda >= 0),
  ficha_id uuid,
  custo_manual numeric check (custo_manual >= 0),
  ativo boolean not null default true,
  criado_em timestamptz,
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id),
  foreign key (organizacao_id, ficha_id) references public.fichas_tecnicas (organizacao_id, id) deferrable initially deferred
);

-- ---------------------------------------------------------------- operação
create table public.producoes (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  ficha_id uuid not null,
  ficha_nome text,
  insumo_produzido_id uuid not null,
  insumo_nome text,
  lotes numeric not null,
  quantidade numeric not null,
  unidade_rendimento text,
  custo_total numeric,
  custo_unitario_base numeric,
  custo_incompleto boolean not null default false,
  observacao text,
  em timestamptz not null,
  movimentos_ids uuid[] not null default '{}',
  estornos_ids uuid[],
  cancelada boolean not null default false,
  cancelada_em timestamptz,
  motivo_cancelamento text,
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id),
  foreign key (organizacao_id, ficha_id) references public.fichas_tecnicas (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, insumo_produzido_id) references public.insumos (organizacao_id, id) deferrable initially deferred
);

create table public.vendas (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  numero integer not null,
  em timestamptz not null,
  subtotal numeric,
  desconto numeric,
  desconto_tipo text,
  desconto_percentual numeric,
  total numeric not null check (total >= 0),
  custo_total numeric,
  custo_incompleto boolean not null default false,
  lucro numeric,
  forma_pagamento text,
  troco numeric,
  chave text,
  versao_calculo integer,
  observacao text,
  movimentos_ids uuid[] not null default '{}',
  -- Venda anterior à P1: não tinha lista de pagamentos, só a forma. Continua sendo lida assim.
  formato_legado boolean not null default false,
  cancelada boolean not null default false,
  cancelada_em timestamptz,
  motivo_cancelamento text,
  tipo_cancelamento text check (tipo_cancelamento in ('anulacao', 'reembolso')),
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id)
);
create index vendas_em_idx on public.vendas (organizacao_id, em);
create unique index vendas_numero_unico on public.vendas (organizacao_id, numero) where not importado;
create unique index vendas_chave_unica on public.vendas (organizacao_id, chave) where chave is not null;

create table public.venda_itens (
  organizacao_id uuid not null,
  venda_id uuid not null,
  posicao integer not null,
  produto_id uuid,
  produto_nome text,
  quantidade numeric not null,
  preco_unitario numeric,
  valor_bruto numeric,
  desconto_rateado numeric,
  valor_liquido numeric,
  custo_unitario numeric,
  custo_total numeric,
  custo_incompleto boolean not null default false,
  ficha_id uuid,
  rendimento_ficha numeric,
  extras jsonb not null default '{}'::jsonb,
  primary key (organizacao_id, venda_id, posicao),
  foreign key (organizacao_id, venda_id) references public.vendas (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, produto_id) references public.produtos (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, ficha_id) references public.fichas_tecnicas (organizacao_id, id) deferrable initially deferred
);
create index venda_itens_produto_idx on public.venda_itens (organizacao_id, produto_id);

create table public.venda_pagamentos (
  organizacao_id uuid not null,
  venda_id uuid not null,
  posicao integer not null,
  forma text not null,
  valor numeric not null check (valor > 0),
  recebido numeric,
  troco numeric,
  extras jsonb not null default '{}'::jsonb,
  primary key (organizacao_id, venda_id, posicao),
  foreign key (organizacao_id, venda_id) references public.vendas (organizacao_id, id) deferrable initially deferred
);

-- Receitas, despesas, contas a pagar/receber e obrigações de compra.
create table public.lancamentos (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  tipo text not null check (tipo in ('receita', 'despesa')),
  categoria text,
  descricao text,
  valor numeric not null,
  -- Competência: `dia` é a data no calendário da loja; `instante` só existe quando o app gravou a hora (vendas).
  dia date not null,
  instante timestamptz,
  vencimento date,
  forma_pagamento text,
  fornecedor_id uuid,
  origem text not null default 'manual' check (origem in ('manual', 'venda', 'compra')),
  venda_id uuid,
  movimento_id uuid,
  pago boolean not null default false,
  pago_em timestamptz,
  -- Lançamento anterior à P1: só tem pago/pago_em, sem lista de pagamentos. Nenhum pagamento é inventado.
  formato_legado boolean not null default false,
  cancelado boolean not null default false,
  cancelado_em timestamptz,
  motivo_cancelamento text,
  tipo_cancelamento text check (tipo_cancelamento in ('anulacao', 'reembolso')),
  criado_em timestamptz,
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id),
  foreign key (organizacao_id, fornecedor_id) references public.fornecedores (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, venda_id) references public.vendas (organizacao_id, id) deferrable initially deferred
);
create index lancamentos_dia_idx on public.lancamentos (organizacao_id, dia);
create unique index lancamentos_venda_unico on public.lancamentos (organizacao_id, venda_id) where origem = 'venda' and not importado;
create unique index lancamentos_compra_unico on public.lancamentos (organizacao_id, movimento_id) where origem = 'compra' and not importado;

create table public.lancamento_pagamentos (
  organizacao_id uuid not null,
  id uuid not null,
  lancamento_id uuid not null,
  posicao integer not null,
  valor numeric not null check (valor > 0),
  dia date not null,
  instante timestamptz,
  forma text,
  chave text,
  registrado_em timestamptz,
  estornado boolean not null default false,
  estornado_em timestamptz,
  motivo_estorno text,
  extras jsonb not null default '{}'::jsonb,
  primary key (organizacao_id, id),
  foreign key (organizacao_id, lancamento_id) references public.lancamentos (organizacao_id, id) deferrable initially deferred
);
create index lancamento_pagamentos_lanc_idx on public.lancamento_pagamentos (organizacao_id, lancamento_id);
create index lancamento_pagamentos_dia_idx on public.lancamento_pagamentos (organizacao_id, dia);

create table public.lancamento_reembolsos (
  organizacao_id uuid not null,
  id uuid not null,
  lancamento_id uuid not null,
  posicao integer not null,
  valor numeric not null check (valor > 0),
  dia date not null,
  instante timestamptz,
  forma text,
  motivo text,
  chave text,
  registrado_em timestamptz,
  estornado boolean not null default false,
  estornado_em timestamptz,
  motivo_estorno text,
  extras jsonb not null default '{}'::jsonb,
  primary key (organizacao_id, id),
  foreign key (organizacao_id, lancamento_id) references public.lancamentos (organizacao_id, id) deferrable initially deferred
);
create index lancamento_reembolsos_lanc_idx on public.lancamento_reembolsos (organizacao_id, lancamento_id);

create table public.movimentos_estoque (
  organizacao_id uuid not null references public.organizacoes (id),
  id uuid not null,
  insumo_id uuid not null,
  insumo_nome text,
  tipo text not null check (tipo in ('estoque_inicial', 'compra', 'producao', 'consumo_producao', 'consumo_venda', 'perda', 'ajuste_positivo', 'ajuste_negativo', 'estorno')),
  quantidade numeric not null,
  delta numeric not null,
  custo_total numeric,
  custo_medio_apos numeric,
  estoque_apos numeric,
  em timestamptz not null,
  descricao text,
  origem_id uuid,
  estorno_de uuid,
  estornado_por uuid,
  fornecedor_id uuid,
  venda_id uuid,
  producao_id uuid,
  lancamento_id uuid,
  negativo_autorizado boolean not null default false,
  justificativa_negativo text,
  custo_incompleto boolean not null default false,
  custo_medio_mantido boolean not null default false,
  diferenca_valor numeric,
  motivo_perda text,
  classificacao_perda text,
  data_compra date,
  chave text,
  ordem bigint not null,
  revisao bigint not null,
  importado boolean not null default false,
  extras jsonb not null default '{}'::jsonb,
  autor uuid,
  primary key (organizacao_id, id),
  foreign key (organizacao_id, insumo_id) references public.insumos (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, estorno_de) references public.movimentos_estoque (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, estornado_por) references public.movimentos_estoque (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, fornecedor_id) references public.fornecedores (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, venda_id) references public.vendas (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, producao_id) references public.producoes (organizacao_id, id) deferrable initially deferred,
  foreign key (organizacao_id, lancamento_id) references public.lancamentos (organizacao_id, id) deferrable initially deferred
);
create index movimentos_insumo_idx on public.movimentos_estoque (organizacao_id, insumo_id, ordem);
create index movimentos_venda_idx on public.movimentos_estoque (organizacao_id, venda_id) where venda_id is not null;
create index movimentos_producao_idx on public.movimentos_estoque (organizacao_id, producao_id) where producao_id is not null;
create index movimentos_em_idx on public.movimentos_estoque (organizacao_id, em);
create unique index movimentos_chave_unica on public.movimentos_estoque (organizacao_id, chave) where chave is not null;
create unique index movimentos_estorno_unico on public.movimentos_estoque (organizacao_id, estorno_de) where estorno_de is not null and not importado;

alter table public.lancamentos add foreign key (organizacao_id, movimento_id)
  references public.movimentos_estoque (organizacao_id, id) deferrable initially deferred;

-- Sincronização incremental: "o que mudou depois da revisão N".
create index fornecedores_rev_idx on public.fornecedores (organizacao_id, revisao);
create index insumos_rev_idx on public.insumos (organizacao_id, revisao);
create index fichas_rev_idx on public.fichas_tecnicas (organizacao_id, revisao);
create index produtos_rev_idx on public.produtos (organizacao_id, revisao);
create index producoes_rev_idx on public.producoes (organizacao_id, revisao);
create index vendas_rev_idx on public.vendas (organizacao_id, revisao);
create index lancamentos_rev_idx on public.lancamentos (organizacao_id, revisao);
create index movimentos_rev_idx on public.movimentos_estoque (organizacao_id, revisao);

-- ---------------------------------------------------------------- histórico congelado
-- Argumentos do gatilho = colunas que PODEM mudar. Qualquer outra diferença é recusada.
-- A única exceção é a importação do dono com "atualizar" ligado, antes do corte (ver importar_dados).
create function wb_privado.proteger_historico()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_antes jsonb := to_jsonb(old);
  v_depois jsonb := to_jsonb(new);
  v_livres text[] := array['revisao'] || coalesce(tg_argv::text[], '{}'::text[]);
begin
  if coalesce(current_setting('wburger.importando', true), '') = 'sim' then return new; end if;
  if (v_antes - v_livres) is distinct from (v_depois - v_livres) then
    raise exception 'Registro histórico não pode ser alterado (%).', tg_table_name using errcode = '42501';
  end if;
  -- Cancelamentos e estornos são definitivos.
  if (v_antes ->> 'cancelada' = 'true' and v_depois ->> 'cancelada' = 'false')
     or (v_antes ->> 'cancelado' = 'true' and v_depois ->> 'cancelado' = 'false')
     or (v_antes ->> 'estornado' = 'true' and v_depois ->> 'estornado' = 'false')
     or (v_antes ->> 'estornado_por' is not null and v_antes ->> 'estornado_por' is distinct from v_depois ->> 'estornado_por') then
    raise exception 'Cancelamento ou estorno não pode ser desfeito (%).', tg_table_name using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger proteger before update on public.insumos for each row execute function wb_privado.proteger_historico(
  'nome', 'categoria', 'unidade_compra', 'conteudo_embalagem', 'estoque_minimo', 'estoque_atual', 'custo_medio', 'custo_conhecido', 'ativo');
create trigger proteger before update on public.fichas_tecnicas for each row execute function wb_privado.proteger_historico(
  'nome', 'categoria', 'rendimento', 'modo_preparo', 'observacoes', 'ativo');
create trigger proteger before update on public.produtos for each row execute function wb_privado.proteger_historico(
  'nome', 'categoria', 'preco_venda', 'ficha_id', 'custo_manual', 'ativo');
create trigger proteger before update on public.producoes for each row execute function wb_privado.proteger_historico(
  'cancelada', 'cancelada_em', 'motivo_cancelamento', 'estornos_ids');
create trigger proteger before update on public.vendas for each row execute function wb_privado.proteger_historico(
  'cancelada', 'cancelada_em', 'motivo_cancelamento', 'tipo_cancelamento');
create trigger proteger before update on public.venda_itens for each row execute function wb_privado.proteger_historico();
create trigger proteger before update on public.venda_pagamentos for each row execute function wb_privado.proteger_historico();
create trigger proteger before update on public.movimentos_estoque for each row execute function wb_privado.proteger_historico('estornado_por');
create trigger proteger before update on public.lancamento_pagamentos for each row execute function wb_privado.proteger_historico(
  'estornado', 'estornado_em', 'motivo_estorno');
create trigger proteger before update on public.lancamento_reembolsos for each row execute function wb_privado.proteger_historico(
  'estornado', 'estornado_em', 'motivo_estorno');
-- Lançamento manual pode ser editado; o que veio de venda ou compra só muda de situação.
create trigger proteger_manual before update on public.lancamentos for each row when (old.origem = 'manual')
  execute function wb_privado.proteger_historico('tipo', 'categoria', 'descricao', 'valor', 'dia', 'instante', 'vencimento', 'forma_pagamento',
    'fornecedor_id', 'pago', 'pago_em', 'formato_legado', 'cancelado', 'cancelado_em', 'motivo_cancelamento', 'tipo_cancelamento');
create trigger proteger_automatico before update on public.lancamentos for each row when (old.origem <> 'manual')
  execute function wb_privado.proteger_historico('pago', 'pago_em', 'formato_legado', 'cancelado', 'cancelado_em', 'motivo_cancelamento', 'tipo_cancelamento');

-- ---------------------------------------------------------------- RLS
-- Empresas em que o usuário logado está ativo com um dos papéis pedidos (avaliada uma vez por consulta).
create function public.organizacoes_com_papel(p_papeis public.papel_membro[])
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select m.organizacao_id from public.membros m
  where m.usuario_id = (select auth.uid()) and m.ativo and m.papel = any (p_papeis)
$$;

alter table public.configuracoes enable row level security;
alter table public.operacoes enable row level security;
alter table public.importacoes enable row level security;
alter table public.fornecedores enable row level security;
alter table public.insumos enable row level security;
alter table public.fichas_tecnicas enable row level security;
alter table public.ficha_ingredientes enable row level security;
alter table public.produtos enable row level security;
alter table public.producoes enable row level security;
alter table public.vendas enable row level security;
alter table public.venda_itens enable row level security;
alter table public.venda_pagamentos enable row level security;
alter table public.lancamentos enable row level security;
alter table public.lancamento_pagamentos enable row level security;
alter table public.lancamento_reembolsos enable row level security;
alter table public.movimentos_estoque enable row level security;

-- O Supabase concede tudo por padrão em tabelas novas: aqui fica só a leitura, filtrada pelas políticas.
revoke all on public.configuracoes, public.operacoes, public.importacoes, public.fornecedores, public.insumos, public.fichas_tecnicas,
  public.ficha_ingredientes, public.produtos, public.producoes, public.vendas, public.venda_itens, public.venda_pagamentos,
  public.lancamentos, public.lancamento_pagamentos, public.lancamento_reembolsos, public.movimentos_estoque from anon, authenticated;
grant select on public.configuracoes, public.operacoes, public.importacoes, public.fornecedores, public.insumos, public.fichas_tecnicas,
  public.ficha_ingredientes, public.produtos, public.producoes, public.vendas, public.venda_itens, public.venda_pagamentos,
  public.lancamentos, public.lancamento_pagamentos, public.lancamento_reembolsos, public.movimentos_estoque to authenticated;

-- Quem lê o quê (o mesmo que as telas de cada papel usam):
create policy ler on public.configuracoes for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,estoque,caixa}'::public.papel_membro[])));
create policy ler on public.operacoes for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente}'::public.papel_membro[])));
create policy ler on public.importacoes for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner}'::public.papel_membro[])));
create policy ler on public.fornecedores for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,estoque}'::public.papel_membro[])));
create policy ler on public.insumos for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,estoque,caixa}'::public.papel_membro[])));
create policy ler on public.fichas_tecnicas for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,caixa}'::public.papel_membro[])));
create policy ler on public.ficha_ingredientes for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,caixa}'::public.papel_membro[])));
create policy ler on public.produtos for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,caixa}'::public.papel_membro[])));
create policy ler on public.producoes for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente}'::public.papel_membro[])));
create policy ler on public.vendas for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,caixa}'::public.papel_membro[])));
create policy ler on public.venda_itens for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,caixa}'::public.papel_membro[])));
create policy ler on public.venda_pagamentos for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,caixa}'::public.papel_membro[])));
create policy ler on public.movimentos_estoque for select to authenticated
  using (organizacao_id in (select public.organizacoes_com_papel('{owner,gerente,estoque}'::public.papel_membro[])));
-- Financeiro: completo para owner e gerente; o estoque vê só as obrigações de compra; o caixa, só os recebimentos de venda.
create policy ler on public.lancamentos for select to authenticated
  using (
    organizacao_id in (select public.organizacoes_com_papel('{owner,gerente}'::public.papel_membro[]))
    or (origem = 'compra' and organizacao_id in (select public.organizacoes_com_papel('{estoque}'::public.papel_membro[])))
    or (origem = 'venda' and organizacao_id in (select public.organizacoes_com_papel('{caixa}'::public.papel_membro[])))
  );
create policy ler on public.lancamento_pagamentos for select to authenticated
  using (
    organizacao_id in (select public.organizacoes_com_papel('{owner,gerente}'::public.papel_membro[]))
    or exists (select 1 from public.lancamentos l where l.organizacao_id = lancamento_pagamentos.organizacao_id and l.id = lancamento_pagamentos.lancamento_id)
  );
create policy ler on public.lancamento_reembolsos for select to authenticated
  using (
    organizacao_id in (select public.organizacoes_com_papel('{owner,gerente}'::public.papel_membro[]))
    or exists (select 1 from public.lancamentos l where l.organizacao_id = lancamento_reembolsos.organizacao_id and l.id = lancamento_reembolsos.lancamento_id)
  );

revoke execute on function public.organizacoes_com_papel(public.papel_membro[]) from public, anon;
grant execute on function public.organizacoes_com_papel(public.papel_membro[]) to authenticated;
revoke execute on all functions in schema wb_privado from public;

commit;
