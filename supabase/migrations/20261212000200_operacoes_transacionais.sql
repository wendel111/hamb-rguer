-- W Burger — gravação transacional, leitura sincronizada, importação e corte.
-- Depende de 20261212000100_dados_operacionais.sql.
--
-- Como uma operação é gravada (venda, compra, produção, pagamento…):
--  1. O app calcula a operação com as regras da P1 (js/calculations) e envia só os registros que mudaram.
--  2. aplicar_operacao confere papel, organização, revisão (outro aparelho gravou antes?) e repetição (chave).
--  3. Grava tudo em uma transação e REFAZ as contas críticas no banco: saldo e custo médio de cada movimento,
--     totais, rateio e pagamentos da venda, obrigação da compra, limites de pagamento e reembolso.
--  4. Qualquer diferença desfaz tudo. Não existe gravação pela metade.

begin;

create function wb_privado.exigir(p_ok boolean, p_msg text)
returns void
language plpgsql set search_path = ''
as $$
begin
  if p_ok is not true then
    raise exception 'Operação recusada na conferência do servidor: %. Nada foi gravado.', p_msg using errcode = '22023';
  end if;
end
$$;

-- Comparação de custos (valores de avaliação, com precisão total): tolera só ruído de ponto flutuante.
create function wb_privado.perto(a double precision, b double precision)
returns boolean
language sql immutable set search_path = ''
as $$
  select a is not null and b is not null and abs(a - b) <= 1e-6 * greatest(1, abs(a), abs(b))
$$;

-- Duas casas decimais, no máximo (dinheiro).
create function wb_privado.centavos_exatos(v numeric)
returns boolean
language sql immutable set search_path = ''
as $$
  select v is not null and v = round(v, 2)
$$;

-- Unidade da ficha → unidade-base (g, ml, un), como js/calculations/units.js. Nulo quando não combina com o insumo.
create function wb_privado.fator(p_unidade text, p_tipo text, p_embalagem numeric)
returns double precision
language sql immutable set search_path = ''
as $$
  select case
    when p_unidade = 'emb' and p_embalagem > 0 then p_embalagem::double precision
    when p_tipo = 'massa' and p_unidade = 'kg' then 1000
    when p_tipo = 'massa' and p_unidade = 'g' then 1
    when p_tipo = 'volume' and p_unidade = 'L' then 1000
    when p_tipo = 'volume' and p_unidade = 'ml' then 1
    when p_tipo = 'contagem' and p_unidade = 'un' then 1
  end
$$;

-- ---------------------------------------------------------------- gravação genérica de uma tabela
-- `p_linhas` = array JSON com nomes de coluna. Organização, revisão, ordem, origem e autor são definidos AQUI,
-- nunca aceitos do app. Linhas existentes são atualizadas (os gatilhos barram mudança de histórico) ou ignoradas.
create function wb_privado.gravar_tabela(p_tabela text, p_org uuid, p_rev bigint, p_linhas jsonb, p_importando boolean, p_atualizar boolean)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_rel regclass := format('public.%I', p_tabela)::regclass;
  v_pk text[];
  v_colunas text;
  v_valores text;
  v_mudancas text;
  v_junta text;
  v_finitos text;
  v_invalido boolean;
  v_linhas jsonb;
  v_enviadas integer := coalesce(jsonb_array_length(p_linhas), 0);
  v_atualizadas integer := 0;
  v_inseridas integer := 0;
begin
  if v_enviadas = 0 then
    return jsonb_build_object('enviados', 0, 'inseridos', 0, 'atualizados', 0);
  end if;

  select array_agg(a.attname::text) into v_pk
  from pg_catalog.pg_index i
  join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
  where i.indrelid = v_rel and i.indisprimary;

  select string_agg(format('%I', a.attname), ', ' order by a.attnum),
         string_agg(format('r.%I', a.attname), ', ' order by a.attnum),
         string_agg(format('%1$I = r.%1$I', a.attname), ', ' order by a.attnum)
           filter (where not (a.attname::text = any (v_pk)) and a.attname::text not in ('ordem', 'importado', 'autor')),
         string_agg(format('t.%1$I = r.%1$I', a.attname), ' and ' order by a.attnum) filter (where a.attname::text = any (v_pk)),
         string_agg(case when a.atttypid = 'pg_catalog.numeric'::regtype then format('(r.%1$I is null or (r.%1$I > -1000000000000000 and r.%1$I < 1000000000000000))', a.attname)
                         else format('(r.%1$I is null or isfinite(r.%1$I))', a.attname) end, ' and ')
           filter (where a.atttypid in ('pg_catalog.numeric'::regtype, 'pg_catalog.date'::regtype, 'pg_catalog.timestamptz'::regtype))
    into v_colunas, v_valores, v_mudancas, v_junta, v_finitos
  from pg_catalog.pg_attribute a
  where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped;

  select jsonb_agg(x.linha || jsonb_build_object(
           'organizacao_id', p_org, 'revisao', p_rev, 'ordem', p_rev * 1000000 + x.n,
           'importado', p_importando, 'autor', auth.uid(),
           'extras', case when jsonb_typeof(x.linha -> 'extras') = 'object' then x.linha -> 'extras' else '{}'::jsonb end)
         order by x.n)
    into v_linhas
  from jsonb_array_elements(p_linhas) with ordinality as x (linha, n);

  -- O PostgreSQL aceita "NaN" e "Infinity" como número e "infinity" como data, e NaN passa em toda comparação
  -- (NaN > 0, NaN = NaN). Um valor desses ficaria preso no histórico e estragaria saldos e relatórios.
  if v_finitos is not null then
    execute format('select exists (select 1 from jsonb_populate_recordset(null::public.%1$I, $1) r where (%2$s) is not true)', p_tabela, v_finitos)
      into v_invalido using v_linhas;
    perform wb_privado.exigir(not v_invalido, 'número ou data inválida em ' || p_tabela);
  end if;

  if p_atualizar then
    execute format('update public.%1$I t set %2$s from jsonb_populate_recordset(null::public.%1$I, $1) r where %3$s', p_tabela, v_mudancas, v_junta)
      using v_linhas;
    get diagnostics v_atualizadas = row_count;
  end if;

  execute format('insert into public.%1$I (%2$s) select %3$s from jsonb_populate_recordset(null::public.%1$I, $1) r where not exists (select 1 from public.%1$I t where %4$s)',
                 p_tabela, v_colunas, v_valores, v_junta)
    using v_linhas;
  get diagnostics v_inseridas = row_count;

  return jsonb_build_object('enviados', v_enviadas, 'inseridos', v_inseridas, 'atualizados', v_atualizadas);
end
$$;

-- Listas internas (itens, pagamentos…) dos registros que foram de fato gravados nesta revisão.
create function wb_privado.filhos(p_tabela_pai text, p_org uuid, p_rev bigint, p_pais jsonb, p_campo text, p_coluna_pai text)
returns jsonb
language plpgsql set search_path = ''
as $$
declare v jsonb;
begin
  execute format($q$
    select jsonb_agg(f.linha || jsonb_build_object(%1$L, p.linha -> 'id', 'posicao', f.n))
    from jsonb_array_elements($1) as p (linha)
    join public.%2$I t on t.organizacao_id = $2 and t.id = (p.linha ->> 'id')::uuid and t.revisao = $3
    cross join lateral jsonb_array_elements(case when jsonb_typeof(p.linha -> %3$L) = 'array' then p.linha -> %3$L else '[]'::jsonb end) with ordinality as f (linha, n)
  $q$, p_coluna_pai, p_tabela_pai, p_campo)
  into v using coalesce(p_pais, '[]'::jsonb), p_org, p_rev;
  return coalesce(v, '[]'::jsonb);
end
$$;

-- Grava todas as tabelas de uma operação (ou importação). Chaves estrangeiras são conferidas no fim.
create function wb_privado.gravar(p_org uuid, p_rev bigint, p_mud jsonb, p_importando boolean, p_atualizar boolean)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_tab text;
  v_filhos jsonb;
  v_res jsonb := '{}'::jsonb;
  v_desconhecida text;
begin
  select k into v_desconhecida from jsonb_object_keys(p_mud) k
  where k not in ('configuracoes', 'fornecedores', 'insumos', 'fichas_tecnicas', 'produtos', 'producoes', 'vendas', 'lancamentos', 'movimentos_estoque')
  limit 1;
  perform wb_privado.exigir(v_desconhecida is null, 'coleção desconhecida ' || coalesce(v_desconhecida, ''));

  foreach v_tab in array array['fornecedores', 'insumos', 'fichas_tecnicas', 'produtos', 'producoes', 'vendas', 'lancamentos', 'movimentos_estoque'] loop
    if jsonb_typeof(p_mud -> v_tab) = 'array' then
      v_res := v_res || jsonb_build_object(v_tab, wb_privado.gravar_tabela(v_tab, p_org, p_rev, p_mud -> v_tab, p_importando, p_atualizar));
    end if;
  end loop;

  -- Ingredientes: a ficha gravada traz a lista inteira.
  v_filhos := wb_privado.filhos('fichas_tecnicas', p_org, p_rev, p_mud -> 'fichas_tecnicas', 'itens', 'ficha_id');
  delete from public.ficha_ingredientes i using public.fichas_tecnicas f
  where f.organizacao_id = p_org and f.revisao = p_rev and i.organizacao_id = p_org and i.ficha_id = f.id;
  v_res := v_res || jsonb_build_object('ficha_ingredientes', wb_privado.gravar_tabela('ficha_ingredientes', p_org, p_rev, v_filhos, p_importando, true));

  v_filhos := wb_privado.filhos('vendas', p_org, p_rev, p_mud -> 'vendas', 'itens', 'venda_id');
  v_res := v_res || jsonb_build_object('venda_itens', wb_privado.gravar_tabela('venda_itens', p_org, p_rev, v_filhos, p_importando, true));
  perform wb_privado.exigir(
    (select count(*) from public.venda_itens i join public.vendas v on v.organizacao_id = i.organizacao_id and v.id = i.venda_id
     where v.organizacao_id = p_org and v.revisao = p_rev) = jsonb_array_length(v_filhos), 'itens de venda não podem ser removidos');

  v_filhos := wb_privado.filhos('vendas', p_org, p_rev, p_mud -> 'vendas', 'pagamentos', 'venda_id');
  v_res := v_res || jsonb_build_object('venda_pagamentos', wb_privado.gravar_tabela('venda_pagamentos', p_org, p_rev, v_filhos, p_importando, true));
  perform wb_privado.exigir(
    (select count(*) from public.venda_pagamentos i join public.vendas v on v.organizacao_id = i.organizacao_id and v.id = i.venda_id
     where v.organizacao_id = p_org and v.revisao = p_rev) = jsonb_array_length(v_filhos), 'pagamentos de venda não podem ser removidos');
  -- Venda já gravada não ganha item nem pagamento: só entram linhas das vendas criadas nesta operação.
  if not p_importando then
    perform wb_privado.exigir(
      (v_res #>> '{venda_itens,inseridos}')::bigint = (
        select count(*) from public.venda_itens i join public.vendas v on v.organizacao_id = i.organizacao_id and v.id = i.venda_id
        where v.organizacao_id = p_org and v.ordem > p_rev * 1000000)
      and (v_res #>> '{venda_pagamentos,inseridos}')::bigint = (
        select count(*) from public.venda_pagamentos i join public.vendas v on v.organizacao_id = i.organizacao_id and v.id = i.venda_id
        where v.organizacao_id = p_org and v.ordem > p_rev * 1000000), 'uma venda gravada não recebe novos itens ou pagamentos');
  end if;

  v_filhos := wb_privado.filhos('lancamentos', p_org, p_rev, p_mud -> 'lancamentos', 'pagamentos', 'lancamento_id');
  v_res := v_res || jsonb_build_object('lancamento_pagamentos', wb_privado.gravar_tabela('lancamento_pagamentos', p_org, p_rev, v_filhos, p_importando, true));
  perform wb_privado.exigir(
    (select count(*) from public.lancamento_pagamentos i join public.lancamentos l on l.organizacao_id = i.organizacao_id and l.id = i.lancamento_id
     where l.organizacao_id = p_org and l.revisao = p_rev) = jsonb_array_length(v_filhos), 'pagamentos não podem ser removidos, só estornados');

  v_filhos := wb_privado.filhos('lancamentos', p_org, p_rev, p_mud -> 'lancamentos', 'reembolsos', 'lancamento_id');
  v_res := v_res || jsonb_build_object('lancamento_reembolsos', wb_privado.gravar_tabela('lancamento_reembolsos', p_org, p_rev, v_filhos, p_importando, true));
  perform wb_privado.exigir(
    (select count(*) from public.lancamento_reembolsos i join public.lancamentos l on l.organizacao_id = i.organizacao_id and l.id = i.lancamento_id
     where l.organizacao_id = p_org and l.revisao = p_rev) = jsonb_array_length(v_filhos), 'reembolsos não podem ser removidos, só estornados');

  -- Confere agora todas as chaves estrangeiras (inclusive as circulares), antes de responder "gravado".
  set constraints all immediate;
  set constraints all deferred;
  return v_res;
end
$$;

-- ---------------------------------------------------------------- o que cada papel pode gravar
create function wb_privado.autorizar(p_org uuid, p_papel public.papel_membro, p_mud jsonb)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_negado boolean;
  v_venda uuid;
  v_movs jsonb := coalesce(p_mud -> 'movimentos_estoque', '[]'::jsonb);
  v_lancs jsonb := coalesce(p_mud -> 'lancamentos', '[]'::jsonb);
  v_msg constant text := 'Seu papel não tem permissão para esta operação.';
begin
  if p_papel = 'owner' then return; end if;

  -- Configurações da empresa: só o owner. O gerente registra apenas a data do backup.
  if p_mud ? 'configuracoes' then
    if p_papel <> 'gerente' or exists (select 1 from jsonb_object_keys(p_mud -> 'configuracoes') k where k <> 'ultimo_backup') then
      raise exception '%', v_msg using errcode = '42501';
    end if;
  end if;
  if p_papel = 'gerente' then return; end if;

  if p_papel = 'estoque' then
    if exists (select 1 from jsonb_object_keys(p_mud) k where k not in ('insumos', 'movimentos_estoque', 'fornecedores', 'lancamentos')) then
      raise exception '%', v_msg using errcode = '42501';
    end if;
    -- Movimentos de venda e de produção não são criados nem estornados pelo estoque.
    select exists (
      select 1 from jsonb_populate_recordset(null::public.movimentos_estoque, v_movs) m
      left join public.movimentos_estoque e on e.organizacao_id = p_org and e.id = m.id
      where m.venda_id is not null or m.producao_id is not null or e.venda_id is not null or e.producao_id is not null
         or m.tipo not in ('estoque_inicial', 'compra', 'perda', 'ajuste_positivo', 'ajuste_negativo', 'estorno')
    ) into v_negado;
    if v_negado then raise exception '%', v_msg using errcode = '42501'; end if;
    -- Financeiro: só a obrigação da compra que está registrando, ou o cancelamento dela ao estornar a compra.
    select exists (
      select 1 from jsonb_populate_recordset(null::public.lancamentos, v_lancs) l
      left join public.lancamentos e on e.organizacao_id = p_org and e.id = l.id
      where l.origem is distinct from 'compra' or (e.id is not null and (e.origem <> 'compra' or l.cancelado is not true))
    ) into v_negado;
    if v_negado then raise exception '%', v_msg using errcode = '42501'; end if;
    select exists (
      select 1 from jsonb_array_elements(v_lancs) l (linha)
      join public.lancamentos e on e.organizacao_id = p_org and e.id = (l.linha ->> 'id')::uuid
      cross join lateral jsonb_array_elements(case when jsonb_typeof(l.linha -> 'pagamentos') = 'array' then l.linha -> 'pagamentos' else '[]'::jsonb end) g (linha)
      left join public.lancamento_pagamentos p on p.organizacao_id = p_org and p.id = (g.linha ->> 'id')::uuid
      where p.id is null or p.estornado is distinct from coalesce((g.linha ->> 'estornado')::boolean, false)
    ) into v_negado;
    if v_negado then raise exception '%', v_msg using errcode = '42501'; end if;
    return;
  end if;

  if p_papel = 'caixa' then
    if exists (select 1 from jsonb_object_keys(p_mud) k where k not in ('insumos', 'movimentos_estoque', 'vendas', 'lancamentos'))
       or coalesce(jsonb_array_length(p_mud -> 'vendas'), 0) <> 1 then
      raise exception '%', v_msg using errcode = '42501';
    end if;
    v_venda := (p_mud #>> '{vendas,0,id}')::uuid;
    if exists (select 1 from public.vendas v where v.organizacao_id = p_org and v.id = v_venda)
       or (p_mud #>> '{vendas,0,cancelada}')::boolean is true then
      raise exception '%', v_msg using errcode = '42501';
    end if;
    select exists (
      select 1 from jsonb_populate_recordset(null::public.movimentos_estoque, v_movs) m
      where m.tipo <> 'consumo_venda' or m.venda_id is distinct from v_venda
         or exists (select 1 from public.movimentos_estoque e where e.organizacao_id = p_org and e.id = m.id)
    ) or exists (
      select 1 from jsonb_populate_recordset(null::public.lancamentos, v_lancs) l
      where l.origem is distinct from 'venda' or l.venda_id is distinct from v_venda or l.cancelado is true
         or exists (select 1 from public.lancamentos e where e.organizacao_id = p_org and e.id = l.id)
    ) or exists (
      select 1 from jsonb_array_elements(v_lancs) l (linha) where jsonb_typeof(l.linha -> 'reembolsos') = 'array' and jsonb_array_length(l.linha -> 'reembolsos') > 0
    ) into v_negado;
    if v_negado then raise exception '%', v_msg using errcode = '42501'; end if;
    -- Insumo: a venda só muda o saldo. Nome, custo, mínimo e situação ficam como estão.
    select exists (
      select 1 from jsonb_populate_recordset(null::public.insumos, coalesce(p_mud -> 'insumos', '[]'::jsonb)) i
      left join public.insumos e on e.organizacao_id = p_org and e.id = i.id
      where e.id is null or
        (i.nome, i.categoria, i.tipo, i.unidade_compra, i.conteudo_embalagem, i.estoque_minimo, i.custo_medio, i.custo_conhecido, i.ativo)
        is distinct from
        (e.nome, e.categoria, e.tipo, e.unidade_compra, e.conteudo_embalagem, e.estoque_minimo, e.custo_medio, e.custo_conhecido, e.ativo)
    ) into v_negado;
    if v_negado then raise exception '%', v_msg using errcode = '42501'; end if;
    return;
  end if;

  raise exception '%', v_msg using errcode = '42501';
end
$$;

-- ---------------------------------------------------------------- conferência das regras da P1
-- `p_antes` = {insumo: {e: saldo, c: custo médio, k: custo conhecido}} antes da operação.
create function wb_privado.conferir(p_org uuid, p_rev bigint, p_antes jsonb)
returns void
language plpgsql set search_path = ''
as $$
declare
  eps constant double precision := 1e-9;
  v_de bigint := p_rev * 1000000;
  v_ate bigint := (p_rev + 1) * 1000000;
  i record; m record; o record; v record; l record; p record;
  e double precision; c double precision; k boolean;
  q double precision; d double precision; ct double precision; rest double precision; val double precision;
  n1 numeric; n2 numeric; n3 numeric; n4 numeric; n5 numeric;
  f1 double precision; f2 double precision;
  q1 bigint;
  v_conhecido boolean;
begin
  -- ===== Estoque e custo médio: refaz, movimento a movimento, a conta que o app fez.
  for i in
    select x.* from public.insumos x
    where x.organizacao_id = p_org
      and (x.revisao = p_rev or exists (select 1 from public.movimentos_estoque y
                                        where y.organizacao_id = p_org and y.insumo_id = x.id and y.ordem > v_de and y.ordem < v_ate))
  loop
    e := coalesce((p_antes #>> array[i.id::text, 'e'])::double precision, 0);
    c := coalesce((p_antes #>> array[i.id::text, 'c'])::double precision, 0);
    k := coalesce((p_antes #>> array[i.id::text, 'k'])::boolean, false);
    for m in
      select y.* from public.movimentos_estoque y
      where y.organizacao_id = p_org and y.insumo_id = i.id and y.ordem > v_de and y.ordem < v_ate
      order by y.ordem
    loop
      q := m.quantidade; d := m.delta; ct := coalesce(m.custo_total, 0);
      perform wb_privado.exigir(q > 0 and q = abs(d), 'quantidade do movimento de ' || i.nome);
      perform wb_privado.exigir(ct >= 0, 'custo do movimento de ' || i.nome);
      if m.tipo = 'estorno' then
        select y.* into o from public.movimentos_estoque y where y.organizacao_id = p_org and y.id = m.estorno_de;
        perform wb_privado.exigir(found and o.insumo_id = m.insumo_id and o.tipo <> 'estorno' and o.estornado_por = m.id
                                  and o.delta = -m.delta and o.ordem < m.ordem, 'estorno não corresponde ao movimento original de ' || i.nome);
        perform wb_privado.exigir(m.venda_id is not distinct from o.venda_id and m.producao_id is not distinct from o.producao_id
          and (o.venda_id is null or exists (select 1 from public.vendas x where x.organizacao_id = p_org and x.id = o.venda_id and x.cancelada))
          and (o.producao_id is null or exists (select 1 from public.producoes x where x.organizacao_id = p_org and x.id = o.producao_id and x.cancelada)),
          'movimento de venda ou produção só é estornado pelo cancelamento da operação');
        v_conhecido := o.custo_total is not null and o.custo_total >= 0;
        perform wb_privado.exigir(wb_privado.perto(ct, case when v_conhecido then o.custo_total else 0 end), 'o estorno deve usar o valor histórico de ' || i.nome);
        rest := e + d;
        val := e * c + sign(d) * ct;
        if rest > eps and k and v_conhecido and val >= -eps then
          c := greatest(0, val) / rest;
        end if;
      elsif m.tipo in ('compra', 'estoque_inicial', 'producao') then
        perform wb_privado.exigir(d > 0, 'sentido da entrada de ' || i.nome);
        if m.tipo = 'compra' then perform wb_privado.exigir(ct > 0, 'valor da compra de ' || i.nome); end if;
        if ct > 0 then
          c := case when not k or e <= 0 then ct / q else (e * c + ct) / (e + q) end;
          k := true;
        elsif k and e > eps then
          c := (e * c) / (e + q);
        elsif k then
          c := 0; k := false;
        end if;
      else
        perform wb_privado.exigir(case when m.tipo = 'ajuste_positivo' then d > 0 else d < 0 end, 'sentido do movimento de ' || i.nome);
        perform wb_privado.exigir(wb_privado.perto(ct, q * c), 'a saída de ' || i.nome || ' deve valer o custo médio do momento');
        if m.tipo = 'perda' then
          perform wb_privado.exigir(coalesce(m.motivo_perda, '') <> '' and m.classificacao_perda = 'despesa_operacional', 'classificação da perda de ' || i.nome);
        end if;
      end if;
      if m.tipo <> 'estorno' then
        perform wb_privado.exigir(m.estorno_de is null and m.estornado_por is null, 'movimento novo de ' || i.nome || ' não pode nascer estornado');
        perform wb_privado.exigir(
          case when m.tipo = 'consumo_venda' then m.producao_id is null and exists (
                 select 1 from public.vendas x where x.organizacao_id = p_org and x.id = m.venda_id and x.ordem > v_de and x.ordem < v_ate)
               when m.tipo in ('consumo_producao', 'producao') then m.venda_id is null and exists (
                 select 1 from public.producoes x where x.organizacao_id = p_org and x.id = m.producao_id and x.ordem > v_de and x.ordem < v_ate)
               else m.venda_id is null and m.producao_id is null end, 'origem do movimento de ' || i.nome);
      end if;
      e := e + d;
      if abs(e) < eps then e := 0; end if;
      if e < -eps then
        perform wb_privado.exigir(m.negativo_autorizado and btrim(coalesce(m.justificativa_negativo, '')) <> '', 'estoque insuficiente de ' || i.nome);
      end if;
      perform wb_privado.exigir(wb_privado.perto(m.estoque_apos, e), 'saldo de ' || i.nome || ' após o movimento');
      perform wb_privado.exigir(wb_privado.perto(m.custo_medio_apos, c), 'custo médio de ' || i.nome || ' após o movimento');
    end loop;
    perform wb_privado.exigir(wb_privado.perto(i.estoque_atual, e), 'saldo de ' || i.nome || ' só muda por movimentação');
    perform wb_privado.exigir(wb_privado.perto(i.custo_medio, c) and i.custo_conhecido = k, 'custo médio de ' || i.nome || ' só muda por movimentação');
  end loop;

  -- Ninguém marca um movimento como estornado sem o estorno existir (o estoque não seria devolvido).
  perform wb_privado.exigir(not exists (
    select 1 from public.movimentos_estoque y
    where y.organizacao_id = p_org and y.revisao = p_rev and y.estornado_por is not null
      and not exists (select 1 from public.movimentos_estoque z
                      where z.organizacao_id = p_org and z.id = y.estornado_por and z.tipo = 'estorno' and z.estorno_de = y.id)
  ), 'movimento marcado como estornado sem o estorno');

  -- ===== Compras novas: obrigação financeira do mesmo valor.
  for m in
    select y.* from public.movimentos_estoque y
    where y.organizacao_id = p_org and y.tipo = 'compra' and y.ordem > v_de and y.ordem < v_ate
  loop
    select x.* into l from public.lancamentos x where x.organizacao_id = p_org and x.id = m.lancamento_id;
    perform wb_privado.exigir(found and l.origem = 'compra' and l.tipo = 'despesa' and l.movimento_id = m.id
                              and l.valor = m.custo_total and wb_privado.centavos_exatos(l.valor), 'a compra precisa da conta a pagar do mesmo valor');
  end loop;
  -- Compra estornada: a obrigação dela é cancelada junto e não pode ter pagamento ativo.
  perform wb_privado.exigir(not exists (
    select 1 from public.movimentos_estoque y
    join public.lancamentos x on x.organizacao_id = p_org and x.origem = 'compra' and x.movimento_id = y.id
    where y.organizacao_id = p_org and y.revisao = p_rev and y.tipo = 'compra' and y.estornado_por is not null
      and (not x.cancelado or exists (select 1 from public.lancamento_pagamentos g where g.organizacao_id = p_org and g.lancamento_id = x.id and not g.estornado))
  ), 'compra estornada com conta a pagar ativa ou paga');

  -- ===== Produções novas: a entrada do preparo vale exatamente os insumos consumidos.
  for p in select x.* from public.producoes x where x.organizacao_id = p_org and x.ordem > v_de and x.ordem < v_ate loop
    select coalesce(sum(y.custo_total) filter (where y.tipo = 'consumo_producao'), 0), coalesce(sum(y.custo_total) filter (where y.tipo = 'producao'), 0),
           count(*) filter (where y.tipo = 'producao' and y.insumo_id = p.insumo_produzido_id and y.quantidade = p.quantidade)
      into f1, f2, q1
    from public.movimentos_estoque y where y.organizacao_id = p_org and y.producao_id = p.id;
    perform wb_privado.exigir(q1 = 1 and wb_privado.perto(f1, f2) and wb_privado.perto(f1, p.custo_total), 'custo da produção de ' || coalesce(p.ficha_nome, ''));
    perform wb_privado.exigir(not p.cancelada and p.lotes > 0 and exists (
      select 1 from public.fichas_tecnicas f
      where f.organizacao_id = p_org and f.id = p.ficha_id and f.tipo = 'preparo' and f.insumo_produzido_id = p.insumo_produzido_id
        and wb_privado.perto(p.quantidade, f.rendimento * wb_privado.fator(f.unidade_rendimento, f.tipo_medida, null) * p.lotes)
    ), 'quantidade produzida diferente do rendimento da ficha ' || coalesce(p.ficha_nome, ''));
    perform wb_privado.exigir(not exists (
      select 1
      from (select g.insumo_id, sum(p.lotes * g.quantidade * coalesce(wb_privado.fator(g.unidade, n.tipo, n.conteudo_embalagem), -1)) as q
            from public.ficha_ingredientes g join public.insumos n on n.organizacao_id = p_org and n.id = g.insumo_id
            where g.organizacao_id = p_org and g.ficha_id = p.ficha_id group by g.insumo_id) a
      full join (select y.insumo_id, sum(y.quantidade) as q from public.movimentos_estoque y
                 where y.organizacao_id = p_org and y.producao_id = p.id and y.tipo = 'consumo_producao' group by y.insumo_id) b on b.insumo_id = a.insumo_id
      where not wb_privado.perto(coalesce(a.q, 0), coalesce(b.q, 0))
    ), 'insumos consumidos diferentes da ficha ' || coalesce(p.ficha_nome, ''));
    perform wb_privado.exigir(
      (select count(*) from public.movimentos_estoque y where y.organizacao_id = p_org and y.producao_id = p.id) = cardinality(p.movimentos_ids)
      and not exists (select 1 from public.movimentos_estoque y where y.organizacao_id = p_org and y.producao_id = p.id and not (y.id = any (p.movimentos_ids))),
      'movimentos da produção de ' || coalesce(p.ficha_nome, ''));
  end loop;
  -- Cancelamento de produção e de venda: todos os movimentos da operação são estornados juntos.
  perform wb_privado.exigir(not exists (
    select 1 from public.producoes x join public.movimentos_estoque y on y.organizacao_id = p_org and y.producao_id = x.id
    where x.organizacao_id = p_org and x.revisao = p_rev and x.cancelada and y.tipo <> 'estorno' and y.estornado_por is null
  ), 'produção cancelada sem estornar todos os movimentos');
  perform wb_privado.exigir(not exists (
    select 1 from public.vendas x join public.movimentos_estoque y on y.organizacao_id = p_org and y.id = any (x.movimentos_ids)
    where x.organizacao_id = p_org and x.revisao = p_rev and x.cancelada and y.tipo <> 'estorno' and y.estornado_por is null
  ), 'venda cancelada sem devolver o estoque');
  perform wb_privado.exigir(not exists (
    select 1 from public.vendas x join public.lancamentos y on y.organizacao_id = p_org and y.venda_id = x.id
    where x.organizacao_id = p_org and x.revisao = p_rev and x.cancelada and not y.cancelado
  ), 'venda cancelada com recebimento ativo');

  -- ===== Vendas novas: preço do cardápio, desconto rateado, pagamentos exatos e CMV congelado.
  for v in select x.* from public.vendas x where x.organizacao_id = p_org and x.ordem > v_de and x.ordem < v_ate loop
    perform wb_privado.exigir(not v.formato_legado and not v.cancelada, 'formato da venda');
    perform wb_privado.exigir(v.numero = 1 + coalesce((select max(x.numero) from public.vendas x where x.organizacao_id = p_org and x.id <> v.id), 0), 'número da venda');
    perform wb_privado.exigir(wb_privado.centavos_exatos(v.total) and wb_privado.centavos_exatos(v.subtotal) and wb_privado.centavos_exatos(v.desconto)
                              and v.desconto >= 0 and v.total = v.subtotal - v.desconto, 'total da venda');
    select count(*), sum(x.valor_bruto), sum(x.desconto_rateado), sum(x.valor_liquido), sum(x.custo_total)
      into q1, n1, n2, n3, f1
    from public.venda_itens x where x.organizacao_id = p_org and x.venda_id = v.id;
    perform wb_privado.exigir(q1 > 0 and n1 = v.subtotal and n2 = v.desconto and n3 = v.total, 'a soma dos itens não fecha com a venda');
    perform wb_privado.exigir(wb_privado.perto(f1, v.custo_total) and wb_privado.perto(v.lucro, v.total - v.custo_total), 'CMV da venda');
    perform wb_privado.exigir(not exists (
      -- "is not true": campo nulo conta como falha. Um preço em branco não escapa da comparação com o cardápio.
      select 1 from public.venda_itens x left join public.produtos y on y.organizacao_id = p_org and y.id = x.produto_id
      where x.organizacao_id = p_org and x.venda_id = v.id
        and (y.id is not null and y.ativo and x.quantidade > 0 and x.preco_unitario = round(y.preco_venda, 2) and x.ficha_id is not distinct from y.ficha_id
             and wb_privado.centavos_exatos(x.valor_bruto) and abs(x.valor_bruto - x.preco_unitario * x.quantidade) <= 0.01
             and x.desconto_rateado >= 0 and x.desconto_rateado <= x.valor_bruto and x.valor_liquido = x.valor_bruto - x.desconto_rateado
             and (y.ficha_id is not null or wb_privado.perto(x.custo_total, coalesce(y.custo_manual, 0) * x.quantidade))) is not true
    ), 'preço ou custo de um item');
    -- CMV dos itens com ficha = soma dos movimentos que a venda gerou.
    select coalesce(sum(x.custo_total), 0) into f1 from public.venda_itens x where x.organizacao_id = p_org and x.venda_id = v.id and x.ficha_id is not null;
    select coalesce(sum(y.custo_total), 0), count(*) into f2, q1 from public.movimentos_estoque y where y.organizacao_id = p_org and y.venda_id = v.id;
    perform wb_privado.exigir(wb_privado.perto(f1, f2) and q1 = cardinality(v.movimentos_ids) and not exists (
      select 1 from public.movimentos_estoque y where y.organizacao_id = p_org and y.venda_id = v.id and not (y.id = any (v.movimentos_ids))
    ), 'CMV e baixa de estoque da venda');
    -- Baixa = ficha técnica: (quantidade na receita ÷ rendimento) × unidades vendidas, somada por insumo.
    perform wb_privado.exigir(not exists (
      select 1
      from (select g.insumo_id, sum(case when f.rendimento > 0 then x.quantidade * g.quantidade / f.rendimento * coalesce(wb_privado.fator(g.unidade, n.tipo, n.conteudo_embalagem), -1) else -1 end) as q
            from public.venda_itens x
            join public.fichas_tecnicas f on f.organizacao_id = p_org and f.id = x.ficha_id
            join public.ficha_ingredientes g on g.organizacao_id = p_org and g.ficha_id = f.id
            join public.insumos n on n.organizacao_id = p_org and n.id = g.insumo_id
            where x.organizacao_id = p_org and x.venda_id = v.id group by g.insumo_id) a
      full join (select y.insumo_id, sum(y.quantidade) as q from public.movimentos_estoque y
                 where y.organizacao_id = p_org and y.venda_id = v.id group by y.insumo_id) b on b.insumo_id = a.insumo_id
      where not wb_privado.perto(coalesce(a.q, 0), coalesce(b.q, 0))
    ), 'baixa de estoque diferente da ficha técnica');
    -- CMV de cada item = os insumos da porção dele pelo custo médio do momento (a venda não muda o custo médio).
    perform wb_privado.exigir(not exists (
      select 1 from public.venda_itens x
      where x.organizacao_id = p_org and x.venda_id = v.id and x.ficha_id is not null and not wb_privado.perto(x.custo_total, (
        select coalesce(sum(x.quantidade * g.quantidade / nullif(f.rendimento, 0) * wb_privado.fator(g.unidade, n.tipo, n.conteudo_embalagem) * n.custo_medio), 0)
        from public.fichas_tecnicas f
        join public.ficha_ingredientes g on g.organizacao_id = p_org and g.ficha_id = f.id
        join public.insumos n on n.organizacao_id = p_org and n.id = g.insumo_id
        where f.organizacao_id = p_org and f.id = x.ficha_id))
    ), 'CMV de um item');
    -- Pagamentos: somam exatamente o total; troco só em dinheiro.
    select coalesce(sum(x.valor), 0), coalesce(sum(x.troco), 0) into n4, n5 from public.venda_pagamentos x where x.organizacao_id = p_org and x.venda_id = v.id;
    perform wb_privado.exigir(n4 = v.total and n5 = coalesce(v.troco, 0), 'a soma dos pagamentos deve ser igual ao total');
    perform wb_privado.exigir(not exists (
      select 1 from public.venda_pagamentos x where x.organizacao_id = p_org and x.venda_id = v.id
        and (not wb_privado.centavos_exatos(x.valor) or (x.recebido is not null and (x.forma <> 'Dinheiro' or x.recebido - x.valor <> coalesce(x.troco, 0))))), 'troco ou forma de pagamento');
    -- Receita financeira: um lançamento, do mesmo valor, totalmente recebido.
    select count(*), coalesce(sum(x.valor), 0) into q1, n4 from public.lancamentos x
    where x.organizacao_id = p_org and x.venda_id = v.id and x.origem = 'venda' and x.tipo = 'receita' and not x.cancelado;
    perform wb_privado.exigir(q1 = (case when v.total > 0 then 1 else 0 end) and n4 = v.total, 'recebimento da venda');
    select coalesce(sum(g.valor), 0) into n4 from public.lancamento_pagamentos g join public.lancamentos x on x.organizacao_id = p_org and x.id = g.lancamento_id
    where g.organizacao_id = p_org and x.venda_id = v.id and not g.estornado;
    perform wb_privado.exigir(n4 = v.total, 'pagamentos do recebimento da venda');
  end loop;

  -- ===== Lançamentos tocados: pagamentos nunca passam do valor; reembolsos nunca passam do recebido.
  for l in select x.* from public.lancamentos x where x.organizacao_id = p_org and x.revisao = p_rev loop
    perform wb_privado.exigir(l.valor > 0 and (l.importado or wb_privado.centavos_exatos(l.valor)), 'valor do lançamento');
    perform wb_privado.exigir(l.origem <> 'compra' or l.movimento_id is not null, 'conta a pagar sem compra');
    perform wb_privado.exigir(l.origem <> 'venda' or l.venda_id is not null, 'recebimento sem venda');
    perform wb_privado.exigir(l.importado or not l.formato_legado, 'lançamento novo sem lista de pagamentos');
    if l.ordem > v_de and l.ordem < v_ate then
      perform wb_privado.exigir(case l.origem
        when 'manual' then l.venda_id is null and l.movimento_id is null
        when 'venda' then exists (select 1 from public.vendas x where x.organizacao_id = p_org and x.id = l.venda_id and x.ordem > v_de and x.ordem < v_ate)
        else exists (select 1 from public.movimentos_estoque y where y.organizacao_id = p_org and y.id = l.movimento_id and y.tipo = 'compra'
                       and y.lancamento_id = l.id and y.ordem > v_de and y.ordem < v_ate) end, 'lançamento automático sem a venda ou compra que o criou');
    end if;
    perform wb_privado.exigir(not l.cancelado or case l.origem
      when 'manual' then true
      when 'venda' then exists (select 1 from public.vendas x where x.organizacao_id = p_org and x.id = l.venda_id and x.cancelada)
      else exists (select 1 from public.movimentos_estoque y where y.organizacao_id = p_org and y.id = l.movimento_id and y.estornado_por is not null) end,
      'lançamento automático só é cancelado junto com a venda ou a compra');
    select coalesce(sum(g.valor) filter (where not g.estornado), 0) into n1 from public.lancamento_pagamentos g where g.organizacao_id = p_org and g.lancamento_id = l.id;
    if l.formato_legado then
      select count(*) into q1 from public.lancamento_pagamentos g where g.organizacao_id = p_org and g.lancamento_id = l.id;
      perform wb_privado.exigir(q1 = 0, 'lançamento antigo com lista de pagamentos');
      n1 := case when l.pago then l.valor else 0 end;
    else
      perform wb_privado.exigir(round(n1, 2) <= round(l.valor, 2), 'pagamentos maiores que o valor do lançamento');
      perform wb_privado.exigir(l.cancelado or l.pago = (round(n1, 2) >= round(l.valor, 2)), 'situação do pagamento');
    end if;
    perform wb_privado.exigir(l.origem <> 'venda' or l.importado or n1 = l.valor, 'o recebimento de uma venda não pode ser desfeito sem cancelar a venda');
    select coalesce(sum(g.valor) filter (where not g.estornado), 0) into n2 from public.lancamento_reembolsos g where g.organizacao_id = p_org and g.lancamento_id = l.id;
    perform wb_privado.exigir(round(n2, 2) <= round(n1, 2), 'reembolso maior que o valor recebido');
    perform wb_privado.exigir(n2 = 0 or l.origem = 'venda', 'reembolso fora de uma venda');
    perform wb_privado.exigir(not (l.cancelado and l.tipo_cancelamento = 'anulacao' and n2 > 0), 'venda com devolução não pode ser anulada');
  end loop;
end
$$;

-- ---------------------------------------------------------------- operação do app
-- Devolve {ok: true, revisao, repetida} ou {ok: false, motivo: 'conflito' | 'fonte_local', revisao}.
-- 'conflito' = outro aparelho gravou antes: o app atualiza os dados e refaz a operação.
create function public.aplicar_operacao(p_org uuid, p_chave text, p_revisao bigint, p_descricao text, p_mudancas jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_papel public.papel_membro;
  v_cfg public.configuracoes%rowtype;
  v_antes jsonb;
  v_rev bigint;
  v_existente bigint;
  v_em timestamptz;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '28000'; end if;
  if public.papel_na_organizacao(p_org) is null then raise exception 'Você não tem acesso a esta empresa.' using errcode = '42501'; end if;
  perform wb_privado.exigir(char_length(coalesce(p_chave, '')) between 8 and 120, 'chave da operação');
  perform wb_privado.exigir(jsonb_typeof(p_mudancas) = 'object', 'formato da operação');

  insert into public.configuracoes (organizacao_id) values (p_org) on conflict do nothing;
  -- Uma operação por vez em cada empresa. Quem chega depois espera e vê a revisão nova.
  select * into v_cfg from public.configuracoes where organizacao_id = p_org for update;
  -- Papel lido de novo depois da espera: pode ter mudado.
  v_papel := public.papel_na_organizacao(p_org);
  if v_papel is null then raise exception 'Você não tem acesso a esta empresa.' using errcode = '42501'; end if;

  select o.revisao, o.em into v_existente, v_em from public.operacoes o where o.organizacao_id = p_org and o.chave = p_chave;
  if found then
    return jsonb_build_object('ok', true, 'repetida', true, 'revisao', v_existente, 'em', v_em);
  end if;
  if v_cfg.fonte <> 'supabase' then
    return jsonb_build_object('ok', false, 'motivo', 'fonte_local', 'revisao', v_cfg.revisao);
  end if;
  if p_revisao is distinct from v_cfg.revisao then
    return jsonb_build_object('ok', false, 'motivo', 'conflito', 'revisao', v_cfg.revisao);
  end if;

  perform wb_privado.autorizar(p_org, v_papel, p_mudancas);
  select coalesce(jsonb_object_agg(i.id, jsonb_build_object('e', i.estoque_atual, 'c', i.custo_medio, 'k', i.custo_conhecido)), '{}'::jsonb)
    into v_antes from public.insumos i where i.organizacao_id = p_org;

  v_rev := v_cfg.revisao + 1;
  perform wb_privado.gravar(p_org, v_rev, p_mudancas, false, true);
  perform wb_privado.conferir(p_org, v_rev, v_antes);

  update public.configuracoes c set
    revisao = v_rev, atualizado_em = now(),
    nome = case when p_mudancas #> '{configuracoes}' ? 'nome' then p_mudancas #>> '{configuracoes,nome}' else c.nome end,
    tema = case when p_mudancas #> '{configuracoes}' ? 'tema' then p_mudancas #>> '{configuracoes,tema}' else c.tema end,
    meta_cmv = case when p_mudancas #> '{configuracoes}' ? 'meta_cmv' then (p_mudancas #>> '{configuracoes,meta_cmv}')::numeric else c.meta_cmv end,
    ultimo_backup = case when p_mudancas #> '{configuracoes}' ? 'ultimo_backup' then (p_mudancas #>> '{configuracoes,ultimo_backup}')::timestamptz else c.ultimo_backup end
  where c.organizacao_id = p_org;
  insert into public.operacoes (organizacao_id, chave, revisao, descricao, autor)
  values (p_org, p_chave, v_rev, left(coalesce(p_descricao, ''), 300), auth.uid());
  return jsonb_build_object('ok', true, 'repetida', false, 'revisao', v_rev, 'em', now());
end
$$;

-- Depois de uma queda de conexão, o app pergunta se a operação chegou a ser gravada.
create function public.operacao_registrada(p_org uuid, p_chave text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.eh_membro(p_org) and exists (select 1 from public.operacoes o where o.organizacao_id = p_org and o.chave = p_chave)
$$;

-- ---------------------------------------------------------------- leitura
-- SECURITY INVOKER: quem filtra é o RLS de cada tabela. Uma chamada = uma fotografia consistente da empresa.
-- p_desde = última revisão conhecida pelo aparelho: devolve só o que mudou depois dela.
create function public.carregar_dados(p_org uuid, p_desde bigint default -1)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_cfg jsonb;
  v_rev bigint := 0;
  v_fora constant text[] := array['organizacao_id', 'autor'];
  v_dados jsonb;
begin
  if not public.eh_membro(p_org) then raise exception 'Você não tem acesso a esta empresa.' using errcode = '42501'; end if;
  select to_jsonb(c) - v_fora, c.revisao into v_cfg, v_rev from public.configuracoes c where c.organizacao_id = p_org;
  v_rev := coalesce(v_rev, 0);
  if p_desde is not null and p_desde = v_rev then
    return jsonb_build_object('configuracoes', v_cfg, 'revisao', v_rev, 'dados', null);
  end if;

  v_dados := jsonb_build_object(
    'fornecedores', (select coalesce(jsonb_agg(to_jsonb(t) - v_fora order by t.ordem), '[]'::jsonb)
                     from public.fornecedores t where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'insumos', (select coalesce(jsonb_agg(to_jsonb(t) - v_fora order by t.ordem), '[]'::jsonb)
                from public.insumos t where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'fichas_tecnicas', (
      select coalesce(jsonb_agg((to_jsonb(t) - v_fora) || jsonb_build_object('itens', coalesce(i.l, '[]'::jsonb)) order by t.ordem), '[]'::jsonb)
      from public.fichas_tecnicas t
      left join (select x.ficha_id, jsonb_agg(to_jsonb(x) - v_fora order by x.posicao) l from public.ficha_ingredientes x where x.organizacao_id = p_org group by x.ficha_id) i on i.ficha_id = t.id
      where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'produtos', (select coalesce(jsonb_agg(to_jsonb(t) - v_fora order by t.ordem), '[]'::jsonb)
                 from public.produtos t where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'producoes', (select coalesce(jsonb_agg(to_jsonb(t) - v_fora order by t.ordem), '[]'::jsonb)
                  from public.producoes t where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'vendas', (
      select coalesce(jsonb_agg((to_jsonb(t) - v_fora) || jsonb_build_object('itens', coalesce(i.l, '[]'::jsonb), 'pagamentos', coalesce(g.l, '[]'::jsonb)) order by t.ordem), '[]'::jsonb)
      from public.vendas t
      left join (select x.venda_id, jsonb_agg(to_jsonb(x) - v_fora order by x.posicao) l from public.venda_itens x where x.organizacao_id = p_org group by x.venda_id) i on i.venda_id = t.id
      left join (select x.venda_id, jsonb_agg(to_jsonb(x) - v_fora order by x.posicao) l from public.venda_pagamentos x where x.organizacao_id = p_org group by x.venda_id) g on g.venda_id = t.id
      where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'lancamentos', (
      select coalesce(jsonb_agg((to_jsonb(t) - v_fora) || jsonb_build_object('pagamentos', coalesce(g.l, '[]'::jsonb), 'reembolsos', coalesce(r.l, '[]'::jsonb)) order by t.ordem), '[]'::jsonb)
      from public.lancamentos t
      left join (select x.lancamento_id, jsonb_agg(to_jsonb(x) - v_fora order by x.posicao) l from public.lancamento_pagamentos x where x.organizacao_id = p_org group by x.lancamento_id) g on g.lancamento_id = t.id
      left join (select x.lancamento_id, jsonb_agg(to_jsonb(x) - v_fora order by x.posicao) l from public.lancamento_reembolsos x where x.organizacao_id = p_org group by x.lancamento_id) r on r.lancamento_id = t.id
      where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'movimentos_estoque', (select coalesce(jsonb_agg(to_jsonb(t) - v_fora order by t.ordem), '[]'::jsonb)
                           from public.movimentos_estoque t where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1)),
    'operacoes', (select coalesce(jsonb_agg(jsonb_build_object('chave', t.chave, 'em', t.em, 'descricao', t.descricao) order by t.em, t.revisao), '[]'::jsonb)
                  from public.operacoes t where t.organizacao_id = p_org and t.revisao > coalesce(p_desde, -1))
  );
  return jsonb_build_object('configuracoes', v_cfg, 'revisao', v_rev, 'dados', v_dados);
end
$$;

-- ---------------------------------------------------------------- importação do localStorage (owner, antes do corte)
-- Tudo em uma transação. Repetir a importação não duplica: o que já existe é ignorado, ou regravado se
-- p_atualizar = true (usado quando a empresa voltou ao modo local e vai migrar de novo).
create function public.importar_dados(p_org uuid, p_origem text, p_dados jsonb, p_atualizar boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '120s'
as $$
declare
  v_cfg public.configuracoes%rowtype;
  v_rev bigint;
  v_contagens jsonb;
  v_gravados bigint;
  v_id uuid;
  v_log integer;
begin
  if not public.eh_owner(p_org) then raise exception 'Só o proprietário importa dados.' using errcode = '42501'; end if;
  perform wb_privado.exigir(jsonb_typeof(p_dados) = 'object', 'formato da importação');
  insert into public.configuracoes (organizacao_id) values (p_org) on conflict do nothing;
  select * into v_cfg from public.configuracoes where organizacao_id = p_org for update;
  if v_cfg.fonte <> 'local' then
    raise exception 'A empresa já opera no Supabase. A importação só é permitida antes do corte.' using errcode = '42501';
  end if;

  v_rev := v_cfg.revisao + 1;
  -- Libera os gatilhos de histórico só nesta transação e só para esta função (ninguém mais tem escrita nas tabelas).
  perform set_config('wburger.importando', 'sim', true);
  v_contagens := wb_privado.gravar(p_org, v_rev, p_dados - 'operacoes' - 'configuracoes', true, coalesce(p_atualizar, false));
  perform set_config('wburger.importando', '', true);

  insert into public.operacoes (organizacao_id, chave, revisao, descricao, autor, em)
  select p_org, 'log:' || (x.linha ->> 'id'), v_rev, left(coalesce(x.linha ->> 'descricao', ''), 300), null, (x.linha ->> 'em')::timestamptz
  from jsonb_array_elements(coalesce(p_dados -> 'operacoes', '[]'::jsonb)) x (linha)
  on conflict do nothing;
  get diagnostics v_log = row_count;
  v_contagens := v_contagens || jsonb_build_object('operacoes',
    jsonb_build_object('enviados', coalesce(jsonb_array_length(p_dados -> 'operacoes'), 0), 'inseridos', v_log, 'atualizados', 0));

  select coalesce(sum((value ->> 'inseridos')::bigint + (value ->> 'atualizados')::bigint), 0) into v_gravados from jsonb_each(v_contagens);
  if v_gravados = 0 then v_rev := v_cfg.revisao; end if;

  update public.configuracoes c set
    revisao = v_rev, atualizado_em = now(),
    nome = coalesce(p_dados #>> '{configuracoes,nome}', c.nome),
    tema = coalesce(p_dados #>> '{configuracoes,tema}', c.tema),
    meta_cmv = coalesce((p_dados #>> '{configuracoes,meta_cmv}')::numeric, c.meta_cmv),
    ultimo_backup = coalesce((p_dados #>> '{configuracoes,ultimo_backup}')::timestamptz, c.ultimo_backup)
  where c.organizacao_id = p_org;
  insert into public.importacoes (organizacao_id, origem, revisao, contagens, autor)
  values (p_org, left(coalesce(p_origem, ''), 200), v_rev, v_contagens, auth.uid()) returning id into v_id;
  return jsonb_build_object('importacao', v_id, 'revisao', v_rev, 'contagens', v_contagens);
end
$$;

-- Guarda o resultado da conciliação (feita pelo app comparando registro a registro e os relatórios).
create function public.registrar_conciliacao(p_org uuid, p_importacao uuid, p_aprovada boolean, p_relatorio jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.eh_owner(p_org) then raise exception 'Só o proprietário registra a conciliação.' using errcode = '42501'; end if;
  update public.importacoes set conciliada = coalesce(p_aprovada, false), conciliada_em = now(), relatorio = p_relatorio
  where organizacao_id = p_org and id = p_importacao;
  if not found then raise exception 'Importação não encontrada.' using errcode = '42501'; end if;
end
$$;

-- Corte e retorno. 'supabase' exige a última importação conciliada e sem mudanças depois dela
-- (ou p_inicio_vazio = true em uma empresa sem nenhum dado operacional). 'local' exige em p_revisao a revisão que o
-- aparelho acabou de copiar: se outro aparelho gravou depois da cópia, o retorno é recusado e nenhuma venda fica para trás.
create function public.definir_fonte_dados(p_org uuid, p_fonte text, p_inicio_vazio boolean default false, p_revisao bigint default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_cfg public.configuracoes%rowtype;
  v_imp public.importacoes%rowtype;
  v_vazio boolean;
begin
  if not public.eh_owner(p_org) then raise exception 'Só o proprietário muda onde os dados são gravados.' using errcode = '42501'; end if;
  perform wb_privado.exigir(p_fonte in ('local', 'supabase'), 'destino dos dados');
  insert into public.configuracoes (organizacao_id) values (p_org) on conflict do nothing;
  select * into v_cfg from public.configuracoes where organizacao_id = p_org for update;
  if v_cfg.fonte = p_fonte then return; end if;
  if p_fonte = 'local' and p_revisao is distinct from v_cfg.revisao then
    raise exception 'Outro aparelho gravou enquanto o retorno era preparado. A empresa continua no Supabase: tente de novo.' using errcode = '42501';
  end if;

  if p_fonte = 'supabase' then
    select * into v_imp from public.importacoes i where i.organizacao_id = p_org order by i.em desc, i.revisao desc limit 1;
    if found then
      if not v_imp.conciliada or v_imp.revisao <> v_cfg.revisao then
        raise exception 'A última importação ainda não foi conciliada. Concilie antes de ativar.' using errcode = '42501';
      end if;
    else
      v_vazio := not exists (select 1 from public.insumos x where x.organizacao_id = p_org)
        and not exists (select 1 from public.produtos x where x.organizacao_id = p_org)
        and not exists (select 1 from public.vendas x where x.organizacao_id = p_org)
        and not exists (select 1 from public.lancamentos x where x.organizacao_id = p_org);
      if not (coalesce(p_inicio_vazio, false) and v_vazio) then
        raise exception 'Nenhuma importação foi feita. Importe e concilie os dados antes de ativar.' using errcode = '42501';
      end if;
    end if;
  end if;

  update public.configuracoes set fonte = p_fonte, fonte_alterada_em = now(), fonte_alterada_por = auth.uid(), revisao = revisao + 1
  where organizacao_id = p_org;
  insert into public.operacoes (organizacao_id, chave, revisao, descricao, autor)
  values (p_org, 'fonte:' || gen_random_uuid(), v_cfg.revisao + 1,
          case when p_fonte = 'supabase' then 'Empresa passou a operar no Supabase' else 'Empresa voltou a operar no modo local' end, auth.uid());
end
$$;

-- ---------------------------------------------------------------- execução
revoke execute on all functions in schema wb_privado from public;
revoke execute on function
  public.aplicar_operacao(uuid, text, bigint, text, jsonb), public.operacao_registrada(uuid, text), public.carregar_dados(uuid, bigint),
  public.importar_dados(uuid, text, jsonb, boolean), public.registrar_conciliacao(uuid, uuid, boolean, jsonb),
  public.definir_fonte_dados(uuid, text, boolean, bigint)
from public, anon;
grant execute on function
  public.aplicar_operacao(uuid, text, bigint, text, jsonb), public.operacao_registrada(uuid, text), public.carregar_dados(uuid, bigint),
  public.importar_dados(uuid, text, jsonb, boolean), public.registrar_conciliacao(uuid, uuid, boolean, jsonb),
  public.definir_fonte_dados(uuid, text, boolean, bigint)
to authenticated;

commit;
