// Telas de acesso: login, cadastro, recuperação e redefinição de senha, primeiro acesso (empresa/convite),
// escolha de empresa e vínculo dos dados deste aparelho. Cada tela devolve uma Promise que resolve
// quando a pessoa conclui a etapa. Nenhuma tela decide permissões: isso vem do banco (servico.js).
import { esc } from '../utils.js';
import * as S from './servico.js';
import { rotuloPapel, PAPEIS } from './permissoes.js';

const logo = `<div class="auth-marca"><img src="assets/icons/icon.svg" alt="" width="56" height="56"><div><b>W Burger</b><span>Gestão da hamburgueria</span></div></div>`;

function moldura(el, corpo) {
  document.body.classList.add('modo-auth');
  el.innerHTML = `<section class="auth">${logo}<div class="card auth-card">${corpo}</div></section>`;
  return el.querySelector('.auth-card');
}

export function telaCarregando(el, texto = 'Verificando seu acesso…') {
  moldura(el, `<div class="auth-carregando" role="status"><span class="giro" aria-hidden="true"></span><span>${esc(texto)}</span></div>`);
}

const campoSenha = (id, rotulo, auto) => `<label for="${id}">${rotulo}</label>
  <div class="senha"><input id="${id}" type="password" autocomplete="${auto}" minlength="8" maxlength="72" required>
  <button type="button" class="ver-senha" data-alvo="${id}" aria-label="Mostrar senha" aria-pressed="false">Mostrar</button></div>`;

function ligarSenhas(box) {
  box.querySelectorAll('.ver-senha').forEach((b) => b.addEventListener('click', () => {
    const i = box.querySelector('#' + b.dataset.alvo);
    const ver = i.type === 'password';
    i.type = ver ? 'text' : 'password';
    b.textContent = ver ? 'Ocultar' : 'Mostrar';
    b.setAttribute('aria-pressed', String(ver));
    b.setAttribute('aria-label', ver ? 'Ocultar senha' : 'Mostrar senha');
  }));
}

const msg = (box, texto, tipo = 'erro') => {
  const m = box.querySelector('.auth-msg');
  m.className = `auth-msg ${tipo}`;
  m.textContent = texto || '';
  m.hidden = !texto;
  if (texto) m.focus?.();
};

// Executa uma operação mostrando carregamento no botão e travando o formulário (evita envio duplo).
async function comCarregamento(form, botao, texto, fn) {
  const original = botao.textContent;
  const campos = [...form.querySelectorAll('input, button, select')];
  campos.forEach((c) => { c.disabled = true; });
  botao.innerHTML = `<span class="giro" aria-hidden="true"></span> ${esc(texto)}`;
  botao.setAttribute('aria-busy', 'true');
  try { return await fn(); }
  finally {
    campos.forEach((c) => { c.disabled = false; });
    botao.textContent = original;
    botao.removeAttribute('aria-busy');
  }
}

// ---------------------------------------------------------------- configuração ausente
export function telaConfigAusente(el, cfg) {
  moldura(el, `<h1>Login ainda não configurado</h1>
    <p>O W Burger agora pede login, mas este endereço ainda não sabe qual projeto do Supabase usar.</p>
    <p class="auth-msg erro">${esc(cfg.erro || 'Configuração ausente.')}</p>
    <ol class="mut"><li>Crie o arquivo <code>.env</code> a partir de <code>.env.example</code>.</li>
    <li>Gere <code>js/config.local.js</code> com <code>node scripts/gerar-config.mjs</code>.</li>
    <li>Recarregue esta página.</li></ol>
    <p class="mut">Os dados guardados neste aparelho não foram alterados.</p>`);
  return new Promise(() => {});
}

// ---------------------------------------------------------------- entrar / cadastrar / recuperar
export function telaEntrada(el, { aviso = null, erro = null, modo = 'entrar' } = {}) {
  return new Promise((resolver) => {
    let estado = modo;
    const desenhar = (avisoAtual = null, erroAtual = null) => {
      const box = moldura(el, estado === 'entrar' ? formEntrar() : estado === 'cadastrar' ? formCadastrar() : formRecuperar());
      ligarSenhas(box);
      box.querySelectorAll('[data-modo]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); estado = a.dataset.modo; desenhar(); }));
      if (avisoAtual) msg(box, avisoAtual, 'ok');
      if (erroAtual) msg(box, erroAtual, 'erro');
      box.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); enviar(box); });
      box.querySelector('input')?.focus();
    };

    const formEntrar = () => `<h1>Entrar</h1>
      <form novalidate><p class="auth-msg" hidden tabindex="-1" role="alert"></p>
      <label for="ae">E-mail</label><input id="ae" type="email" autocomplete="username" inputmode="email" required>
      ${campoSenha('as', 'Senha', 'current-password')}
      <button type="submit" id="aok">Entrar</button></form>
      <div class="auth-links"><a href="#" data-modo="recuperar">Esqueci minha senha</a><a href="#" data-modo="cadastrar">Criar conta</a></div>`;

    const formCadastrar = () => `<h1>Criar conta</h1>
      <form novalidate><p class="auth-msg" hidden tabindex="-1" role="alert"></p>
      <label for="cn">Seu nome</label><input id="cn" autocomplete="name" maxlength="120" required>
      <label for="ce">E-mail</label><input id="ce" type="email" autocomplete="email" inputmode="email" required>
      ${campoSenha('cs', 'Senha (mínimo 8 caracteres, com letras e números)', 'new-password')}
      ${campoSenha('cs2', 'Repita a senha', 'new-password')}
      <button type="submit" id="aok">Criar conta</button></form>
      <p class="mut">Depois de criar a conta, confirme o e-mail pelo link que vamos enviar. Quem foi convidado por um proprietário deve usar o mesmo e-mail do convite.</p>
      <div class="auth-links"><a href="#" data-modo="entrar">Já tenho conta</a></div>`;

    const formRecuperar = () => `<h1>Recuperar senha</h1>
      <form novalidate><p class="auth-msg" hidden tabindex="-1" role="alert"></p>
      <label for="re">E-mail da conta</label><input id="re" type="email" autocomplete="email" inputmode="email" required>
      <button type="submit" id="aok">Enviar link de recuperação</button></form>
      <p class="mut">Você vai receber um link para criar uma nova senha.</p>
      <div class="auth-links"><a href="#" data-modo="entrar">Voltar para o login</a></div>`;

    async function enviar(box) {
      const form = box.querySelector('form'), botao = box.querySelector('#aok');
      msg(box, '');
      if (estado === 'entrar') {
        const e = S.validarEmail(box.querySelector('#ae').value);
        const s = box.querySelector('#as').value;
        if (!e.ok) return msg(box, e.erro);
        if (!s) return msg(box, 'Digite a senha.');
        try { await comCarregamento(form, botao, 'Entrando…', () => S.entrar(e.valor, s)); resolver(); }
        catch (err) { msg(box, err.message); box.querySelector('#as').select(); }
      } else if (estado === 'cadastrar') {
        const nome = box.querySelector('#cn').value.trim();
        const e = S.validarEmail(box.querySelector('#ce').value);
        const s = S.validarSenha(box.querySelector('#cs').value);
        if (nome.length < 2) return msg(box, 'Digite seu nome.');
        if (!e.ok) return msg(box, e.erro);
        if (!s.ok) return msg(box, s.erro);
        if (box.querySelector('#cs2').value !== s.valor) return msg(box, 'As senhas não são iguais.');
        try {
          const r = await comCarregamento(form, botao, 'Criando conta…', () => S.cadastrar({ nome, email: e.valor, senha: s.valor }));
          if (r.sessao) return resolver();
          estado = 'entrar';
          desenhar(`Enviamos um link de confirmação para ${e.valor}. Abra o e-mail, confirme e depois entre aqui. Se não chegar em alguns minutos, confira o spam. (Se este e-mail já tinha conta, use "Esqueci minha senha".)`);
        } catch (err) { msg(box, err.message); }
      } else {
        const e = S.validarEmail(box.querySelector('#re').value);
        if (!e.ok) return msg(box, e.erro);
        try {
          await comCarregamento(form, botao, 'Enviando…', () => S.recuperarSenha(e.valor));
          estado = 'entrar';
          desenhar(`Se existir uma conta com ${e.valor}, enviamos um link para criar uma nova senha. Abra o link neste mesmo navegador.`);
        } catch (err) { msg(box, err.message); }
      }
    }
    desenhar(aviso, erro);
  });
}

// ---------------------------------------------------------------- nova senha (link de recuperação)
export function telaRedefinir(el) {
  return new Promise((resolver) => {
    const box = moldura(el, `<h1>Criar nova senha</h1>
      <form novalidate><p class="auth-msg" hidden tabindex="-1" role="alert"></p>
      ${campoSenha('ns', 'Nova senha (mínimo 8 caracteres, com letras e números)', 'new-password')}
      ${campoSenha('ns2', 'Repita a nova senha', 'new-password')}
      <button type="submit" id="aok">Salvar nova senha</button></form>`);
    ligarSenhas(box);
    box.querySelector('#ns').focus();
    box.querySelector('form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      msg(box, '');
      const s = S.validarSenha(box.querySelector('#ns').value);
      if (!s.ok) return msg(box, s.erro);
      if (box.querySelector('#ns2').value !== s.valor) return msg(box, 'As senhas não são iguais.');
      try { await comCarregamento(box.querySelector('form'), box.querySelector('#aok'), 'Salvando…', () => S.redefinirSenha(s.valor)); resolver(); }
      catch (err) { msg(box, err.message); }
    });
  });
}

// ---------------------------------------------------------------- sem organização ativa
// Resolve com 'recarregar' (algo mudou: entrou numa empresa) ou 'sair'.
export function telaSemOrganizacao(el, ctx) {
  return new Promise((resolver) => {
    const desativado = ctx.vinculos.some((v) => !v.ativo);
    const box = moldura(el, `<h1>Olá${ctx.perfil?.nome ? ', ' + esc(ctx.perfil.nome.split(' ')[0]) : ''}!</h1>
      <p class="auth-msg" hidden tabindex="-1" role="alert"></p>
      <p class="mut">Conta: ${esc(ctx.usuario.email)}</p>
      ${desativado ? '<p class="auth-msg erro">Seu acesso à empresa foi desativado pelo proprietário. Fale com ele para reativar.</p>' : ''}
      ${ctx.convites.length ? `<h2>Convites para você</h2>${ctx.convites.map((c) => `<div class="item"><div><b>${esc(c.organizacao_nome)}</b><div class="mut">Papel: ${esc(rotuloPapel(c.papel))}</div></div>
        <button class="mini" data-aceitar="${esc(c.id)}">Aceitar</button></div>`).join('')}` : ''}
      ${ctx.podeCriarOrg ? `<h2>Primeiro acesso: cadastre sua empresa</h2>
        <form novalidate><label for="on">Nome da hamburgueria</label><input id="on" maxlength="120" required>
        <p class="mut">Você será o <b>proprietário</b>: poderá convidar gerentes, estoque e caixa.</p>
        <button type="submit" id="ook">Criar empresa</button></form>`
        : (!ctx.convites.length ? `<p>Você ainda não faz parte de nenhuma empresa. Peça ao proprietário um convite para <b>${esc(ctx.usuario.email)}</b> e depois toque em "Verificar de novo".</p>` : '')}
      <div class="acoes-auth"><button class="sec" id="ver">Verificar de novo</button><button class="sec" id="sair">Sair</button></div>`);
    box.querySelector('#ver').addEventListener('click', () => resolver('recarregar'));
    box.querySelector('#sair').addEventListener('click', () => resolver('sair'));
    box.querySelectorAll('[data-aceitar]').forEach((b) => b.addEventListener('click', async () => {
      try { await comCarregamento(box, b, 'Aceitando…', () => S.aceitarConvite(b.dataset.aceitar)); resolver('recarregar'); }
      catch (err) { msg(box, err.message); }
    }));
    box.querySelector('form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const nome = box.querySelector('#on').value.trim();
      if (nome.length < 2) return msg(box, 'Digite o nome da empresa (mínimo 2 letras).');
      try { await comCarregamento(box.querySelector('form'), box.querySelector('#ook'), 'Criando…', () => S.criarOrganizacao(nome)); resolver('recarregar'); }
      catch (err) { msg(box, err.message); }
    });
  });
}

// ---------------------------------------------------------------- várias empresas
export function telaEscolherEmpresa(el, ativos) {
  return new Promise((resolver) => {
    const box = moldura(el, `<h1>Escolha a empresa</h1>
      ${ativos.map((v) => `<button class="sec" data-org="${esc(v.orgId)}">${esc(v.orgNome)} · ${esc(rotuloPapel(v.papel))}</button>`).join('')}
      <button class="sec" id="sair">Sair</button>`);
    box.querySelectorAll('[data-org]').forEach((b) => b.addEventListener('click', () => resolver(ativos.find((v) => v.orgId === b.dataset.org))));
    box.querySelector('#sair').addEventListener('click', () => resolver(null));
  });
}

// ---------------------------------------------------------------- dados deste aparelho
// Resolve com true (usar os dados com esta empresa) ou false (sair).
export function telaVinculo(el, decisao, { org, vinculo }) {
  return new Promise((resolver) => {
    const textos = {
      pedir_confirmacao: `<h1>Dados deste aparelho</h1>
        <p>Este navegador já tem dados do W Burger (vendas, estoque, financeiro…).</p>
        <p>Eles passarão a ser usados com a empresa <b>${esc(org.orgNome)}</b> neste aparelho. Nada é apagado nem enviado ao servidor.</p>
        <p class="mut">Se esses dados forem de outra empresa, toque em Sair e entre com a conta certa.</p>
        <button id="usar">Usar estes dados com ${esc(org.orgNome)}</button>`,
      aguardar_responsavel: `<h1>Dados deste aparelho</h1>
        <p>Este navegador tem dados do W Burger que ainda não foram associados a uma empresa.</p>
        <p>Peça ao proprietário ou ao gerente de <b>${esc(org.orgNome)}</b> para entrar neste aparelho primeiro e confirmar.</p>`,
      outra_organizacao: `<h1>Dados de outra empresa</h1>
        <p>Os dados guardados neste navegador pertencem à empresa <b>${esc(vinculo?.orgNome || 'outra empresa')}</b>.</p>
        <p>Para protegê-los, eles não serão abertos com a sua empresa (<b>${esc(org.orgNome)}</b>). Nada foi apagado.</p>
        <p class="mut">Entre com uma conta daquela empresa ou use outro navegador/aparelho.</p>`,
    };
    const box = moldura(el, `${textos[decisao]}<button class="sec" id="sair">Sair</button>`);
    box.querySelector('#usar')?.addEventListener('click', () => resolver(true));
    box.querySelector('#sair').addEventListener('click', () => resolver(false));
  });
}

export function telaErroAcesso(el, texto) {
  return new Promise((resolver) => {
    const box = moldura(el, `<h1>Não foi possível verificar seu acesso</h1>
      <p class="auth-msg erro">${esc(texto)}</p>
      <p class="mut">Por segurança, o sistema só abre depois de confirmar sua conta e suas permissões no servidor. Os dados deste aparelho continuam guardados.</p>
      <div class="acoes-auth"><button id="tentar">Tentar de novo</button><button class="sec" id="sair">Sair</button></div>`);
    box.querySelector('#tentar').addEventListener('click', () => resolver('tentar'));
    box.querySelector('#sair').addEventListener('click', () => resolver('sair'));
  });
}

export { PAPEIS };
