// Portão de entrada do app: só resolve quando há sessão válida no Supabase, uma empresa ATIVA verificada
// no banco e os dados deste aparelho podem ser usados com ela. Até lá o app (e a store local) não abre.
import { carregarConfig } from './config.js';
import { criarCliente } from './cliente.js';
import * as S from './servico.js';
import * as T from './telas.js';
import { lerFonte } from '../dados/api.js';
import { lerVinculo, gravarVinculo, temDadosLocais, decidirVinculo } from './vinculo.js';

const CHAVE_PREFERIDA = 'wburger-org-preferida'; // só preferência entre empresas JÁ verificadas no banco

export async function exigirAcesso({ el, storage }) {
  T.telaCarregando(el);
  const cfg = await carregarConfig();
  if (!cfg.ok) return T.telaConfigAusente(el, cfg);
  criarCliente(cfg);

  const link = await S.processarLinkDaUrl();
  let aviso = link.confirmado ? 'E-mail confirmado. Agora é só entrar.' : null;
  let erro = link.erro;

  for (;;) {
    let sessao = null;
    try { sessao = await S.sessaoAtual(); } catch (e) { erro = e.message; }

    if (sessao && link.fluxo === 'redefinir' && !link.erro && !link.redefinida) {
      await T.telaRedefinir(el);
      link.redefinida = true;
      aviso = 'Senha alterada.';
    }
    if (!sessao) {
      await T.telaEntrada(el, { aviso, erro, modo: link.fluxo === 'redefinir' && erro ? 'recuperar' : 'entrar' });
      aviso = null; erro = null;
      continue;
    }

    T.telaCarregando(el);
    let ctx;
    try { ctx = await S.carregarContexto(); }
    catch (e) {
      if (/sessão expirou|Entre de novo/i.test(e.message)) { await S.sair(); erro = e.message; continue; }
      const r = await T.telaErroAcesso(el, e.message);
      if (r === 'sair') await S.sair();
      continue;
    }

    if (!ctx.ativos.length) {
      const r = await T.telaSemOrganizacao(el, ctx);
      if (r === 'sair') await S.sair();
      continue;
    }

    let escolhida = ctx.ativos.length === 1 ? ctx.ativos[0] : ctx.ativos.find((v) => v.orgId === storage.getItem(CHAVE_PREFERIDA));
    if (!escolhida) {
      escolhida = await T.telaEscolherEmpresa(el, ctx.ativos);
      if (!escolhida) { await S.sair(); continue; }
      storage.setItem(CHAVE_PREFERIDA, escolhida.orgId);
    }

    // Onde a empresa grava os dados: decidido no banco. Sem resposta, o app não abre (abrir no modo local
    // com a empresa já operando no Supabase criaria dois históricos diferentes).
    let fonte;
    try { fonte = await lerFonte(escolhida.orgId); }
    catch (e) {
      const r = await T.telaErroAcesso(el, e.message);
      if (r === 'sair') await S.sair();
      continue;
    }

    // O vínculo protege os dados LOCAIS deste aparelho; com a empresa no Supabase eles não são abertos.
    const vinculo = lerVinculo(storage);
    const decisao = fonte.fonte === 'supabase' ? 'ok' : decidirVinculo({ vinculo, orgId: escolhida.orgId, papel: escolhida.papel, haDados: temDadosLocais(storage) });
    if (decisao === 'vincular_automatico') gravarVinculo(storage, { orgId: escolhida.orgId, orgNome: escolhida.orgNome, usuarioId: ctx.usuario.id });
    else if (decisao !== 'ok') {
      const usar = await T.telaVinculo(el, decisao, { org: escolhida, vinculo });
      if (!usar) { storage.removeItem(CHAVE_PREFERIDA); await S.sair(); continue; }
      gravarVinculo(storage, { orgId: escolhida.orgId, orgNome: escolhida.orgNome, usuarioId: ctx.usuario.id });
    }

    document.body.classList.remove('modo-auth');
    return { usuario: ctx.usuario, perfil: ctx.perfil, org: { id: escolhida.orgId, nome: escolhida.orgNome }, papel: escolhida.papel, multiplas: ctx.ativos.length > 1, fonte: fonte.fonte, bancoPronto: fonte.disponivel };
  }
}

// Depois que o app abriu: sessão encerrada ou expirada volta ao login; papel alterado ou acesso
// desativado no banco recarrega o app com as permissões novas. Erros de rede não derrubam a tela atual.
export function vigiarAcesso(acesso, { aviso }) {
  const recarregar = (texto) => { if (texto) aviso(texto); setTimeout(() => location.reload(), 1500); };
  S.aoMudarSessao((evento) => { if (evento === 'SIGNED_OUT') location.reload(); });
  let verificando = false;
  async function conferir() {
    if (verificando || document.visibilityState !== 'visible') return;
    verificando = true;
    try {
      const ctx = await S.carregarContexto();
      const atual = ctx.ativos.find((v) => v.orgId === acesso.org.id);
      if (!atual) recarregar('Seu acesso a esta empresa foi alterado.');
      else if (atual.papel !== acesso.papel) recarregar('Seu papel foi alterado. Atualizando as permissões…');
    } catch (e) {
      if (/sessão expirou|Entre de novo/i.test(e.message)) { await S.sair(); recarregar('Sua sessão expirou. Entre de novo.'); }
    } finally { verificando = false; }
  }
  document.addEventListener('visibilitychange', conferir);
  setInterval(conferir, 5 * 60 * 1000);
  return conferir;
}

export async function sairDoApp() {
  await S.sair();
  location.reload();
}
