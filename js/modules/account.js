// "Minha conta" (todos) e "Usuários" (só owner). Toda alteração passa pelas funções do banco,
// que conferem de novo se quem chama é owner; esconder botões aqui é só conveniência.
import { esc, toast, fmtDia } from '../utils.js';
import * as S from '../auth/servico.js';
import { PAPEIS, rotuloPapel, pode } from '../auth/permissoes.js';
import { sairDoApp } from '../auth/fluxo.js';

export function conta(ctx, el) {
  const a = ctx.acesso;
  el.innerHTML = `<h1>Minha conta</h1>
    <section class="card"><h2>${esc(a.perfil?.nome || 'Sem nome')}</h2>
      <p class="mut">${esc(a.usuario.email)}</p>
      <div class="item"><span>Empresa</span><b>${esc(a.org.nome)}</b></div>
      <div class="item"><span>Seu papel</span><b>${esc(rotuloPapel(a.papel))}</b></div>
      <p class="mut">${esc(PAPEIS[a.papel]?.descricao || '')}</p>
      <label for="mn">Seu nome</label><input id="mn" maxlength="120" value="${esc(a.perfil?.nome || '')}">
      <button class="sec" id="mns">Salvar nome</button>
    </section>
    <section class="card"><h2>Sessão</h2>
      <p class="mut">Sair encerra a sessão neste aparelho. Os dados locais do W Burger continuam guardados.</p>
      <button class="perigo" id="sair">Sair da conta</button>
    </section>`;
  el.querySelector('#mns').addEventListener('click', async (e) => {
    const nome = el.querySelector('#mn').value.trim();
    if (nome.length < 2) return toast('Digite seu nome.', 'erro');
    e.target.disabled = true;
    try { await S.atualizarMeuNome(a.usuario.id, nome); a.perfil = { ...(a.perfil || {}), nome }; toast('Nome salvo.'); conta(ctx, el); }
    catch (err) { toast(err.message, 'erro'); e.target.disabled = false; }
  });
  el.querySelector('#sair').addEventListener('click', async (e) => { e.target.disabled = true; e.target.textContent = 'Saindo…'; await sairDoApp(); });
}

export async function usuarios(ctx, el) {
  const a = ctx.acesso;
  if (!pode(a.papel, 'usuarios.gerenciar')) { el.innerHTML = '<h1>Usuários</h1><p class="card erro">Só o proprietário gerencia usuários.</p>'; return; }
  el.innerHTML = `<h1>Usuários</h1><section class="card"><p class="mut" role="status">Carregando…</p></section>`;
  let membros, convites;
  try { [membros, convites] = await Promise.all([S.listarMembros(a.org.id), S.listarConvites(a.org.id)]); }
  catch (err) { el.innerHTML = `<h1>Usuários</h1><p class="card erro">${esc(err.message)}</p>`; return; }
  if (!el.isConnected) return;
  const opcoes = (sel, semOwner = false) => Object.entries(PAPEIS).filter(([k]) => !(semOwner && k === 'owner'))
    .map(([k, p]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(p.rotulo)}</option>`).join('');
  el.innerHTML = `<h1>Usuários</h1>
    <section class="card"><h2>Empresa</h2>
      <label for="en">Nome</label><input id="en" maxlength="120" value="${esc(a.org.nome)}"><button class="sec" id="ens">Renomear</button></section>
    <section class="card"><h2>Convidar</h2>
      <p class="mut">A pessoa cria a conta com este e-mail (ou entra, se já tiver) e aceita o convite na primeira tela. O convite vale 7 dias.</p>
      <label for="ce">E-mail</label><input id="ce" type="email" inputmode="email" autocomplete="off">
      <label for="cp">Papel</label><select id="cp">${opcoes('caixa', true)}</select>
      <button id="cok">Criar convite</button></section>
    ${convites.length ? `<section class="card"><h2>Convites pendentes</h2>${convites.map((c) => `<div class="item"><div><b>${esc(c.email)}</b><div class="mut">${esc(rotuloPapel(c.papel))} · vence ${fmtDia(c.expira_em)}</div></div>
      <button class="sec mini" data-rev="${esc(c.id)}">Cancelar</button></div>`).join('')}</section>` : ''}
    <section class="card"><h2>Equipe</h2>${membros.map((m) => {
      const eu = m.usuario_id === a.usuario.id;
      return `<div class="item"><div><b>${esc(m.perfil?.nome || 'Sem nome')}${eu ? ' (você)' : ''}</b>${m.ativo ? '' : ' <span class="badge cinza">desativado</span>'}
        <div class="mut">${esc(m.perfil?.email || '')}</div>
        <label for="p-${esc(m.usuario_id)}">Papel</label><select id="p-${esc(m.usuario_id)}" data-papel="${esc(m.usuario_id)}">${opcoes(m.papel)}</select></div>
        <div class="dir">${eu ? '' : `<button class="sec mini" data-ativo="${esc(m.usuario_id)}" data-v="${m.ativo ? '0' : '1'}">${m.ativo ? 'Desativar' : 'Reativar'}</button>`}</div></div>`;
    }).join('')}</section>`;

  const acao = async (botao, fn, ok) => {
    if (botao) botao.disabled = true;
    let deuCerto = false;
    try { await fn(); toast(ok); deuCerto = true; } catch (err) { toast(err.message, 'erro'); }
    usuarios(ctx, el);
    return deuCerto;
  };
  el.querySelector('#ens').addEventListener('click', (e) => acao(e.target, () => S.renomearEmpresa(a.org.id, el.querySelector('#en').value), 'Nome da empresa salvo. Ele aparece para todos ao entrar de novo.'));
  el.querySelector('#cok').addEventListener('click', (e) => {
    const v = S.validarEmail(el.querySelector('#ce').value);
    if (!v.ok) return toast(v.erro, 'erro');
    acao(e.target, () => S.convidar(a.org.id, v.valor, el.querySelector('#cp').value), `Convite criado para ${v.valor}.`);
  });
  el.querySelectorAll('[data-rev]').forEach((b) => b.addEventListener('click', () => acao(b, () => S.revogarConvite(b.dataset.rev), 'Convite cancelado.')));
  el.querySelectorAll('[data-papel]').forEach((s) => s.addEventListener('change', () => {
    const eu = s.dataset.papel === a.usuario.id;
    acao(null, () => S.alterarPapel(a.org.id, s.dataset.papel, s.value), eu ? 'Seu papel foi alterado. O app vai recarregar.' : 'Papel alterado.')
      .then((certo) => { if (eu && certo) setTimeout(() => location.reload(), 1200); });
  }));
  el.querySelectorAll('[data-ativo]').forEach((b) => b.addEventListener('click', () => acao(b, () => S.definirAtivo(a.org.id, b.dataset.ativo, b.dataset.v === '1'), b.dataset.v === '1' ? 'Usuário reativado.' : 'Usuário desativado.')));
}
