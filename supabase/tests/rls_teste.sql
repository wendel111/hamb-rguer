-- Teste de segurança do banco (RLS e funções) do W Burger.
-- Rodar no SQL Editor do Supabase DEPOIS da migration. Tudo acontece dentro de uma transação
-- que termina em ROLLBACK: os usuários e organizações de teste não ficam no banco.
-- Resultado esperado na última linha: "OK: 45 verificações de segurança passaram".
-- Se alguma falhar, o script para com a mensagem "FALHOU: ...".

begin;

-- Esquema provisório só para as funções de teste (some no rollback).
create schema wb_teste;
grant usage on schema wb_teste to authenticated, anon;

create function wb_teste.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FALHOU: %', msg; end if;
  perform set_config('wb.testes', (coalesce(nullif(current_setting('wb.testes', true), ''), '0')::int + 1)::text, true);
end $$;

-- Executa um comando e confirma que ele foi RECUSADO por permissão, conta não confirmada ou duplicidade.
-- Qualquer outro erro (função inexistente, sintaxe) interrompe o teste em vez de contar como recusa.
create function wb_teste.recusa(cmd text, msg text) returns void language plpgsql as $$
begin
  begin
    execute cmd;
  exception when insufficient_privilege or invalid_authorization_specification or unique_violation then
    perform wb_teste.ok(true, msg);
    return;
  end;
  raise exception 'FALHOU (deveria ter sido recusado): %', msg;
end $$;

-- Quantas linhas um comando de escrita afetou (com RLS, escrita indevida afeta 0 linhas).
create function wb_teste.afetadas(cmd text) returns int language plpgsql as $$
declare n int;
begin
  execute format('with x as (%s returning 1) select count(*) from x', cmd) into n;
  return n;
end $$;

create function wb_teste.conta(cmd text) returns int language plpgsql as $$
declare n int;
begin
  execute format('select count(*) from (%s) x', cmd) into n;
  return n;
end $$;

-- Age como um usuário logado (mesmo mecanismo que o Supabase usa nas requisições).
create function wb_teste.como(uid uuid, email text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', email, 'role', 'authenticated')::text, true);
end $$;
create function wb_teste.anonimo() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
end $$;

grant execute on all functions in schema wb_teste to authenticated, anon;

-- ---------------------------------------------------------------- usuários de teste (somem no rollback)
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dono.a@teste.wburger', now(), '{"nome":"Dono A"}', now(), now()),
  ('00000000-0000-4000-a000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'caixa.c@teste.wburger', now(), '{"nome":"Caixa C"}', now(), now()),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'estoque.e@teste.wburger', now(), '{"nome":"Estoque E"}', now(), now()),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dono.b@teste.wburger', now(), '{"nome":"Dono B"}', now(), now()),
  ('00000000-0000-4000-a000-00000000000f', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sem.org@teste.wburger', now(), '{"nome":"Sem Org"}', now(), now()),
  ('00000000-0000-4000-a000-0000000000ff', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nao.confirmado@teste.wburger', null, '{}', now(), now());

select wb_teste.ok((select count(*) from public.perfis where email like '%@teste.wburger') = 6, 'gatilho cria um perfil para cada usuário');
-- Libera novas organizações só dentro deste teste (o rollback desfaz).
update public.configuracao_sistema set permitir_novas_organizacoes = true;

-- ---------------------------------------------------------------- primeiro acesso
select wb_teste.como('00000000-0000-4000-a000-0000000000ff', 'nao.confirmado@teste.wburger');
select wb_teste.recusa($$select public.criar_organizacao('Sem confirmar')$$, 'e-mail não confirmado não cria empresa');

select wb_teste.como('00000000-0000-4000-a000-00000000000a', 'dono.a@teste.wburger');
select set_config('wb.org_a', public.criar_organizacao('Burger A (teste)')::text, true);
select wb_teste.ok(public.papel_na_organizacao(current_setting('wb.org_a')::uuid) = 'owner', 'quem cria a empresa vira owner');
select wb_teste.recusa($$select public.criar_organizacao('Segunda')$$, 'owner não cria uma segunda empresa');

select wb_teste.como('00000000-0000-4000-a000-00000000000b', 'dono.b@teste.wburger');
select set_config('wb.org_b', public.criar_organizacao('Burger B (teste)')::text, true);

-- Com novas organizações bloqueadas, quem não tem convite não cria empresa (nem vira owner de uma existente).
reset role;
update public.configuracao_sistema set permitir_novas_organizacoes = false;
select wb_teste.como('00000000-0000-4000-a000-00000000000f', 'sem.org@teste.wburger');
select wb_teste.recusa($$select public.criar_organizacao('Intrusa')$$, 'sem convite não cria empresa quando já existe uma');
select wb_teste.ok(public.pode_criar_organizacao() = false, 'app é avisado de que o cadastro de empresa está fechado');
select wb_teste.ok(wb_teste.conta('select * from public.organizacoes') = 0, 'usuário sem empresa não vê nenhuma empresa');
select wb_teste.ok(wb_teste.conta('select * from public.membros') = 0, 'usuário sem empresa não vê membros');

-- ---------------------------------------------------------------- isolamento entre organizações
select wb_teste.como('00000000-0000-4000-a000-00000000000a', 'dono.a@teste.wburger');
select wb_teste.ok(wb_teste.conta('select * from public.organizacoes') = 1, 'owner A vê só a própria empresa');
select wb_teste.ok(wb_teste.conta(format('select * from public.organizacoes where id = %L', current_setting('wb.org_b'))) = 0, 'A não lê a empresa B pelo id');
select wb_teste.ok(wb_teste.conta(format('select * from public.membros where organizacao_id = %L', current_setting('wb.org_b'))) = 0, 'A não lê os membros de B pelo id');
select wb_teste.ok(wb_teste.afetadas(format($$update public.organizacoes set nome = 'invadida' where id = %L$$, current_setting('wb.org_b'))) = 0, 'A não renomeia a empresa B');
select wb_teste.recusa(format($$select public.convidar_membro(%L, 'x@teste.wburger', 'gerente')$$, current_setting('wb.org_b')), 'A não convida para a empresa B');
select wb_teste.recusa(format($$select public.alterar_papel(%L, '00000000-0000-4000-a000-00000000000b', 'caixa')$$, current_setting('wb.org_b')), 'A não altera papéis na empresa B');
select wb_teste.recusa(format($$insert into public.membros (organizacao_id, usuario_id, papel) values (%L, '00000000-0000-4000-a000-00000000000a', 'owner')$$, current_setting('wb.org_b')), 'A não se insere como owner da empresa B');
select wb_teste.ok(wb_teste.conta($$select * from public.perfis where id = '00000000-0000-4000-a000-00000000000b'$$) = 0, 'A não vê o perfil do dono de B');

-- ---------------------------------------------------------------- convites
select wb_teste.recusa(format($$select public.convidar_membro(%L, 'caixa.c@teste.wburger', 'owner')$$, current_setting('wb.org_a')), 'convite como owner é recusado');
select set_config('wb.conv_c', public.convidar_membro(current_setting('wb.org_a')::uuid, 'Caixa.C@teste.wburger ', 'caixa')::text, true);
select set_config('wb.conv_e', public.convidar_membro(current_setting('wb.org_a')::uuid, 'estoque.e@teste.wburger', 'estoque')::text, true);
select wb_teste.recusa(format($$select public.convidar_membro(%L, 'caixa.c@teste.wburger', 'gerente')$$, current_setting('wb.org_a')), 'convite pendente duplicado é recusado');

select wb_teste.como('00000000-0000-4000-a000-00000000000f', 'sem.org@teste.wburger');
select wb_teste.ok(wb_teste.conta('select * from public.convites') = 0, 'outra pessoa não vê convites alheios');
select wb_teste.recusa(format($$select public.aceitar_convite(%L)$$, current_setting('wb.conv_c')), 'outra pessoa não aceita convite alheio');
select wb_teste.ok(wb_teste.conta('select * from public.meus_convites()') = 0, 'outra pessoa não recebe convites alheios pela função');

select wb_teste.como('00000000-0000-4000-a000-00000000000c', 'caixa.c@teste.wburger');
select wb_teste.ok(wb_teste.conta('select * from public.convites') = 1, 'convidado vê o próprio convite');
select wb_teste.ok((select organizacao_nome from public.meus_convites()) = 'Burger A (teste)', 'convidado vê o nome da empresa que convidou');
select public.aceitar_convite(current_setting('wb.conv_c')::uuid);
select wb_teste.ok(public.papel_na_organizacao(current_setting('wb.org_a')::uuid) = 'caixa', 'convidado entra com o papel do convite');
select wb_teste.recusa(format($$select public.aceitar_convite(%L)$$, current_setting('wb.conv_c')), 'convite não é usado duas vezes');

-- ---------------------------------------------------------------- escalada de privilégio
select wb_teste.recusa(format($$update public.membros set papel = 'owner' where organizacao_id = %L and usuario_id = '00000000-0000-4000-a000-00000000000c'$$, current_setting('wb.org_a')), 'caixa não se promove por UPDATE direto');
select wb_teste.recusa(format($$select public.alterar_papel(%L, '00000000-0000-4000-a000-00000000000c', 'owner')$$, current_setting('wb.org_a')), 'caixa não se promove pela função');
select wb_teste.recusa(format($$select public.convidar_membro(%L, 'amigo@teste.wburger', 'gerente')$$, current_setting('wb.org_a')), 'caixa não convida');
select wb_teste.recusa(format($$select public.definir_membro_ativo(%L, '00000000-0000-4000-a000-00000000000a', false)$$, current_setting('wb.org_a')), 'caixa não desativa o owner');
select wb_teste.recusa(format($$delete from public.membros where organizacao_id = %L$$, current_setting('wb.org_a')), 'caixa não apaga membros');
select wb_teste.ok(wb_teste.afetadas(format($$update public.organizacoes set nome = 'x' where id = %L$$, current_setting('wb.org_a'))) = 0, 'caixa não renomeia a empresa');
select wb_teste.ok(wb_teste.conta('select * from public.eventos_acesso') = 0, 'caixa não vê o histórico de acessos');
select wb_teste.ok(wb_teste.afetadas($$update public.perfis set nome = 'hack' where id = '00000000-0000-4000-a000-00000000000a'$$) = 0, 'caixa não edita o perfil de outra pessoa');
select wb_teste.ok(wb_teste.afetadas($$update public.perfis set nome = 'Caixa Carlos' where id = '00000000-0000-4000-a000-00000000000c'$$) = 1, 'cada um edita o próprio nome');
select wb_teste.recusa($$update public.perfis set email = 'outro@teste.wburger' where id = '00000000-0000-4000-a000-00000000000c'$$, 'o e-mail do perfil não é editável pelo app');
select wb_teste.ok(wb_teste.conta('select * from public.perfis') = 2, 'caixa vê só perfis da própria empresa (o seu e o do owner)');

-- ---------------------------------------------------------------- papéis pelo owner
select wb_teste.como('00000000-0000-4000-a000-00000000000a', 'dono.a@teste.wburger');
select public.alterar_papel(current_setting('wb.org_a')::uuid, '00000000-0000-4000-a000-00000000000c', 'gerente');
select wb_teste.recusa(format($$select public.alterar_papel(%L, '00000000-0000-4000-a000-00000000000a', 'gerente')$$, current_setting('wb.org_a')), 'último owner não se rebaixa');
select wb_teste.recusa(format($$select public.definir_membro_ativo(%L, '00000000-0000-4000-a000-00000000000a', false)$$, current_setting('wb.org_a')), 'último owner não se desativa');
select public.definir_membro_ativo(current_setting('wb.org_a')::uuid, '00000000-0000-4000-a000-00000000000c', false);
select wb_teste.ok(wb_teste.conta('select * from public.eventos_acesso') >= 4, 'owner vê o histórico de acessos');

select wb_teste.como('00000000-0000-4000-a000-00000000000c', 'caixa.c@teste.wburger');
select wb_teste.ok(wb_teste.conta('select * from public.organizacoes') = 0, 'membro desativado perde o acesso à empresa');
select wb_teste.ok(wb_teste.conta('select * from public.membros where ativo = false') = 1, 'membro desativado ainda vê a própria situação');

-- Convite vencido não é aceito.
reset role;
update public.convites set expira_em = now() - interval '1 minute' where id = current_setting('wb.conv_e')::uuid;
select wb_teste.como('00000000-0000-4000-a000-00000000000e', 'estoque.e@teste.wburger');
select wb_teste.recusa(format($$select public.aceitar_convite(%L)$$, current_setting('wb.conv_e')), 'convite vencido é recusado');

-- ---------------------------------------------------------------- visitante sem login
select wb_teste.anonimo();
select wb_teste.recusa('select * from public.organizacoes', 'sem login não lê empresas');
select wb_teste.recusa('select * from public.perfis', 'sem login não lê perfis');
select wb_teste.recusa($$select public.criar_organizacao('Anônima')$$, 'sem login não cria empresa');

reset role;
select 'OK: ' || current_setting('wb.testes') || ' verificações de segurança passaram' as resultado;

rollback;
