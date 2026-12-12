-- W Burger — autenticação, organizações, membros, papéis e convites.
-- Executar uma vez no projeto Supabase (SQL Editor ou `supabase db push`).
-- Segurança:
--  * RLS ligado em todas as tabelas; nenhuma tabela aceita escrita direta que mude organização ou papel.
--  * Organização e papel vêm SEMPRE da tabela `membros`, verificada no banco a partir de auth.uid().
--  * Mudanças de membros e papéis só por funções SECURITY DEFINER que conferem se quem chama é owner.
--  * Senhas ficam só no Supabase Auth (auth.users); nenhuma senha é guardada aqui.

begin;

-- ---------------------------------------------------------------- tipos
create type public.papel_membro as enum ('owner', 'gerente', 'estoque', 'caixa');

-- ---------------------------------------------------------------- tabelas
create table public.perfis (
  id uuid primary key references auth.users (id) on delete cascade,
  nome text not null default '' check (char_length(nome) <= 120),
  email text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.perfis is 'Um perfil por usuário do Supabase Auth (criado por gatilho). Sem senha.';

create table public.organizacoes (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  criado_por uuid not null references auth.users (id),
  criado_em timestamptz not null default now()
);

create table public.membros (
  organizacao_id uuid not null references public.organizacoes (id) on delete cascade,
  usuario_id uuid not null references auth.users (id) on delete cascade,
  papel public.papel_membro not null,
  ativo boolean not null default true,
  adicionado_por uuid references auth.users (id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  primary key (organizacao_id, usuario_id)
);
create index membros_usuario_idx on public.membros (usuario_id);

create table public.convites (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  papel public.papel_membro not null check (papel <> 'owner'),
  criado_por uuid not null default auth.uid() references auth.users (id),
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null default now() + interval '7 days',
  aceito_em timestamptz,
  aceito_por uuid references auth.users (id),
  revogado_em timestamptz
);
create unique index convites_pendente_unico on public.convites (organizacao_id, email)
  where aceito_em is null and revogado_em is null;

-- Histórico de mudanças de acesso (quem fez, em quem, o quê). Só leitura para o owner.
create table public.eventos_acesso (
  id bigint generated always as identity primary key,
  organizacao_id uuid not null references public.organizacoes (id) on delete cascade,
  ator uuid references auth.users (id),
  alvo uuid references auth.users (id),
  acao text not null,
  detalhe jsonb not null default '{}'::jsonb,
  em timestamptz not null default now()
);
create index eventos_acesso_org_idx on public.eventos_acesso (organizacao_id, em desc);

-- Configuração do sistema. Sem acesso pelo app; alterada só pelo painel (SQL) pelo administrador.
create table public.configuracao_sistema (
  id boolean primary key default true check (id),
  permitir_novas_organizacoes boolean not null default false
);
insert into public.configuracao_sistema (id) values (true);

-- ---------------------------------------------------------------- funções auxiliares (usadas nas políticas)
-- SECURITY DEFINER: leem `membros` sem passar pelo RLS (evita recursão), sempre a partir de auth.uid().
create function public.papel_na_organizacao(org uuid)
returns public.papel_membro
language sql stable security definer set search_path = ''
as $$
  select m.papel from public.membros m
  where m.organizacao_id = org and m.usuario_id = (select auth.uid()) and m.ativo
$$;

create function public.eh_membro(org uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.membros m
    where m.organizacao_id = org and m.usuario_id = (select auth.uid()) and m.ativo
  )
$$;

create function public.eh_owner(org uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.papel_na_organizacao(org) = 'owner', false)
$$;

-- Dois usuários compartilham alguma organização ativa? (para ver o nome de colegas)
create function public.compartilha_organizacao(outro uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.membros a
    join public.membros b on b.organizacao_id = a.organizacao_id and b.ativo
    where a.usuario_id = (select auth.uid()) and a.ativo and b.usuario_id = outro
  )
$$;

-- ---------------------------------------------------------------- perfil automático
create function public.criar_perfil()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.perfis (id, nome, email)
  values (new.id, left(coalesce(btrim(new.raw_user_meta_data ->> 'nome'), ''), 120), lower(coalesce(new.email, '')))
  on conflict (id) do nothing;
  return new;
end
$$;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.criar_perfil();

create function public.sincronizar_email_perfil()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.perfis set email = lower(coalesce(new.email, '')), atualizado_em = now() where id = new.id;
  return new;
end
$$;
create trigger ao_mudar_email after update of email on auth.users
  for each row when (old.email is distinct from new.email) execute function public.sincronizar_email_perfil();

-- ---------------------------------------------------------------- operações (RPC)
create function public.usuario_confirmado()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from auth.users u where u.id = (select auth.uid()) and u.email_confirmed_at is not null)
$$;

-- Primeiro acesso: cria a organização e torna quem chama o owner.
-- Permitido quando ainda não existe nenhuma organização, ou quando o administrador liberou novas organizações.
-- Ninguém vira owner de uma organização que já existe por aqui.
create function public.criar_organizacao(p_nome text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
begin
  if v_uid is null then raise exception 'Entre na sua conta.' using errcode = '28000'; end if;
  if not public.usuario_confirmado() then raise exception 'Confirme seu e-mail antes de criar a empresa.' using errcode = '28000'; end if;
  if char_length(btrim(coalesce(p_nome, ''))) not between 2 and 120 then
    raise exception 'O nome da empresa deve ter entre 2 e 120 caracteres.' using errcode = '22023';
  end if;
  -- Serializa o primeiro acesso: dois cadastros simultâneos não criam duas "primeiras" organizações.
  perform pg_advisory_xact_lock(hashtext('wburger_criar_organizacao'));
  if exists (select 1 from public.organizacoes)
     and not (select c.permitir_novas_organizacoes from public.configuracao_sistema c where c.id) then
    raise exception 'Este sistema já tem uma empresa cadastrada. Peça um convite ao proprietário.' using errcode = '42501';
  end if;
  if exists (select 1 from public.membros m where m.usuario_id = v_uid and m.ativo) then
    raise exception 'Você já participa de uma empresa.' using errcode = '42501';
  end if;
  insert into public.organizacoes (nome, criado_por) values (btrim(p_nome), v_uid) returning id into v_org;
  insert into public.membros (organizacao_id, usuario_id, papel, adicionado_por) values (v_org, v_uid, 'owner', v_uid);
  insert into public.eventos_acesso (organizacao_id, ator, alvo, acao, detalhe)
  values (v_org, v_uid, v_uid, 'organizacao_criada', jsonb_build_object('papel', 'owner'));
  return v_org;
end
$$;

-- Diz ao app se o primeiro acesso ainda está aberto (sem revelar dados de nenhuma organização).
create function public.pode_criar_organizacao()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
     and not exists (select 1 from public.membros m where m.usuario_id = auth.uid() and m.ativo)
     and (not exists (select 1 from public.organizacoes)
          or (select c.permitir_novas_organizacoes from public.configuracao_sistema c where c.id))
$$;

-- Aceita um convite feito para o e-mail CONFIRMADO de quem chama.
create function public.aceitar_convite(p_convite uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_conv public.convites%rowtype;
begin
  if v_uid is null then raise exception 'Entre na sua conta.' using errcode = '28000'; end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirme seu e-mail antes de aceitar o convite.' using errcode = '28000'; end if;
  select * into v_conv from public.convites c where c.id = p_convite for update;
  if not found or v_conv.email <> v_email then raise exception 'Convite não encontrado.' using errcode = '42501'; end if;
  if v_conv.revogado_em is not null then raise exception 'Este convite foi cancelado.' using errcode = '42501'; end if;
  if v_conv.aceito_em is not null then raise exception 'Este convite já foi usado.' using errcode = '42501'; end if;
  if v_conv.expira_em < now() then raise exception 'Este convite expirou. Peça um novo ao proprietário.' using errcode = '42501'; end if;
  if exists (select 1 from public.membros m where m.organizacao_id = v_conv.organizacao_id and m.usuario_id = v_uid) then
    raise exception 'Você já faz parte desta empresa.' using errcode = '42501';
  end if;
  insert into public.membros (organizacao_id, usuario_id, papel, adicionado_por)
  values (v_conv.organizacao_id, v_uid, v_conv.papel, v_conv.criado_por);
  update public.convites set aceito_em = now(), aceito_por = v_uid where id = v_conv.id;
  insert into public.eventos_acesso (organizacao_id, ator, alvo, acao, detalhe)
  values (v_conv.organizacao_id, v_uid, v_uid, 'convite_aceito', jsonb_build_object('papel', v_conv.papel, 'convite', v_conv.id));
  return v_conv.organizacao_id;
end
$$;

-- Convites pendentes para o e-mail CONFIRMADO de quem chama, com o nome da empresa (que ele ainda não pode ler).
create function public.meus_convites()
returns table (id uuid, organizacao_nome text, papel public.papel_membro, expira_em timestamptz)
language sql stable security definer set search_path = ''
as $$
  select c.id, o.nome, c.papel, c.expira_em
  from public.convites c
  join public.organizacoes o on o.id = c.organizacao_id
  join auth.users u on u.id = (select auth.uid()) and u.email_confirmed_at is not null and lower(u.email) = c.email
  where c.aceito_em is null and c.revogado_em is null and c.expira_em > now()
  order by c.criado_em desc
$$;

-- Owner cria convite para um e-mail com um papel (nunca owner).
create function public.convidar_membro(p_org uuid, p_email text, p_papel public.papel_membro)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
begin
  if not public.eh_owner(p_org) then raise exception 'Só o proprietário convida usuários.' using errcode = '42501'; end if;
  if p_papel = 'owner' then raise exception 'Não é possível convidar alguém já como proprietário.' using errcode = '42501'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido.' using errcode = '22023'; end if;
  if exists (select 1 from public.membros m join public.perfis p on p.id = m.usuario_id
             where m.organizacao_id = p_org and p.email = v_email) then
    raise exception 'Esta pessoa já faz parte da empresa.' using errcode = '23505';
  end if;
  if exists (select 1 from public.convites c where c.organizacao_id = p_org and c.email = v_email
             and c.aceito_em is null and c.revogado_em is null and c.expira_em > now()) then
    raise exception 'Já existe um convite pendente para este e-mail.' using errcode = '23505';
  end if;
  -- Convite vencido e não usado é encerrado para liberar um novo.
  update public.convites set revogado_em = now()
  where organizacao_id = p_org and email = v_email and aceito_em is null and revogado_em is null and expira_em <= now();
  insert into public.convites (organizacao_id, email, papel, criado_por) values (p_org, v_email, p_papel, v_uid) returning id into v_id;
  insert into public.eventos_acesso (organizacao_id, ator, acao, detalhe)
  values (p_org, v_uid, 'convite_criado', jsonb_build_object('email', v_email, 'papel', p_papel, 'convite', v_id));
  return v_id;
end
$$;

create function public.revogar_convite(p_convite uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_conv public.convites%rowtype;
begin
  select * into v_conv from public.convites where id = p_convite for update;
  if not found or not public.eh_owner(v_conv.organizacao_id) then raise exception 'Convite não encontrado.' using errcode = '42501'; end if;
  if v_conv.aceito_em is not null or v_conv.revogado_em is not null then raise exception 'Este convite não está mais pendente.' using errcode = '42501'; end if;
  update public.convites set revogado_em = now() where id = p_convite;
  insert into public.eventos_acesso (organizacao_id, ator, acao, detalhe)
  values (v_conv.organizacao_id, auth.uid(), 'convite_revogado', jsonb_build_object('email', v_conv.email, 'convite', v_conv.id));
end
$$;

-- Owner muda o papel de um membro. A empresa nunca fica sem owner ativo.
create function public.alterar_papel(p_org uuid, p_usuario uuid, p_papel public.papel_membro)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_antes public.papel_membro;
begin
  if not public.eh_owner(p_org) then raise exception 'Só o proprietário altera papéis.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('wburger_membros_' || p_org::text));
  select papel into v_antes from public.membros where organizacao_id = p_org and usuario_id = p_usuario for update;
  if not found then raise exception 'Usuário não encontrado nesta empresa.' using errcode = '42501'; end if;
  if v_antes = p_papel then return; end if;
  if v_antes = 'owner' and (select count(*) from public.membros where organizacao_id = p_org and papel = 'owner' and ativo) <= 1 then
    raise exception 'A empresa precisa de pelo menos um proprietário ativo.' using errcode = '42501';
  end if;
  update public.membros set papel = p_papel, atualizado_em = now() where organizacao_id = p_org and usuario_id = p_usuario;
  insert into public.eventos_acesso (organizacao_id, ator, alvo, acao, detalhe)
  values (p_org, auth.uid(), p_usuario, 'papel_alterado', jsonb_build_object('antes', v_antes, 'depois', p_papel));
end
$$;

-- Owner desativa ou reativa um membro (sem apagar histórico). A empresa nunca fica sem owner ativo.
create function public.definir_membro_ativo(p_org uuid, p_usuario uuid, p_ativo boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_m public.membros%rowtype;
begin
  if not public.eh_owner(p_org) then raise exception 'Só o proprietário ativa ou desativa usuários.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('wburger_membros_' || p_org::text));
  select * into v_m from public.membros where organizacao_id = p_org and usuario_id = p_usuario for update;
  if not found then raise exception 'Usuário não encontrado nesta empresa.' using errcode = '42501'; end if;
  if v_m.ativo = p_ativo then return; end if;
  if not p_ativo and v_m.papel = 'owner'
     and (select count(*) from public.membros where organizacao_id = p_org and papel = 'owner' and ativo) <= 1 then
    raise exception 'A empresa precisa de pelo menos um proprietário ativo.' using errcode = '42501';
  end if;
  update public.membros set ativo = p_ativo, atualizado_em = now() where organizacao_id = p_org and usuario_id = p_usuario;
  insert into public.eventos_acesso (organizacao_id, ator, alvo, acao, detalhe)
  values (p_org, auth.uid(), p_usuario, case when p_ativo then 'membro_reativado' else 'membro_desativado' end, '{}'::jsonb);
end
$$;

-- ---------------------------------------------------------------- RLS
alter table public.perfis enable row level security;
alter table public.organizacoes enable row level security;
alter table public.membros enable row level security;
alter table public.convites enable row level security;
alter table public.eventos_acesso enable row level security;
alter table public.configuracao_sistema enable row level security;

-- Privilégios mínimos (o Supabase concede tudo por padrão a anon/authenticated em tabelas novas).
revoke all on public.perfis, public.organizacoes, public.membros, public.convites, public.eventos_acesso, public.configuracao_sistema from anon, authenticated;
grant select on public.perfis, public.organizacoes, public.membros, public.convites, public.eventos_acesso to authenticated;
grant update (nome) on public.perfis to authenticated;
grant update (nome) on public.organizacoes to authenticated;
-- Sem INSERT/UPDATE/DELETE em membros, convites e eventos: só pelas funções acima.

-- perfis: o próprio usuário e colegas da mesma organização; edição só do próprio nome.
create policy perfis_ler on public.perfis for select to authenticated
  using (id = (select auth.uid()) or public.compartilha_organizacao(id));
create policy perfis_editar_proprio on public.perfis for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- organizacoes: só membros ativos leem; só o owner renomeia.
create policy organizacoes_ler on public.organizacoes for select to authenticated
  using (public.eh_membro(id));
create policy organizacoes_renomear on public.organizacoes for update to authenticated
  using (public.eh_owner(id)) with check (public.eh_owner(id));

-- membros: cada um vê a própria linha (mesmo desativado, para o app explicar) e os colegas das organizações em que está ativo.
create policy membros_ler on public.membros for select to authenticated
  using (usuario_id = (select auth.uid()) or public.eh_membro(organizacao_id));

-- convites: o owner vê os da sua organização; o convidado vê os pendentes do próprio e-mail.
create policy convites_ler on public.convites for select to authenticated
  using (
    public.eh_owner(organizacao_id)
    or (email = lower((select auth.jwt()) ->> 'email') and aceito_em is null and revogado_em is null and expira_em > now())
  );

-- eventos: só o owner.
create policy eventos_ler on public.eventos_acesso for select to authenticated
  using (public.eh_owner(organizacao_id));

-- configuracao_sistema: nenhuma política = nenhum acesso pelo app.

-- ---------------------------------------------------------------- execução das funções
revoke execute on function
  public.papel_na_organizacao(uuid), public.eh_membro(uuid), public.eh_owner(uuid), public.compartilha_organizacao(uuid),
  public.criar_perfil(), public.sincronizar_email_perfil(), public.usuario_confirmado(),
  public.criar_organizacao(text), public.pode_criar_organizacao(), public.meus_convites(), public.aceitar_convite(uuid),
  public.convidar_membro(uuid, text, public.papel_membro), public.revogar_convite(uuid),
  public.alterar_papel(uuid, uuid, public.papel_membro), public.definir_membro_ativo(uuid, uuid, boolean)
from public, anon;
grant execute on function
  public.papel_na_organizacao(uuid), public.eh_membro(uuid), public.eh_owner(uuid), public.compartilha_organizacao(uuid),
  public.criar_organizacao(text), public.pode_criar_organizacao(), public.meus_convites(), public.aceitar_convite(uuid),
  public.convidar_membro(uuid, text, public.papel_membro), public.revogar_convite(uuid),
  public.alterar_papel(uuid, uuid, public.papel_membro), public.definir_membro_ativo(uuid, uuid, boolean)
to authenticated;
revoke execute on function public.criar_perfil(), public.sincronizar_email_perfil(), public.usuario_confirmado() from authenticated;

commit;
