// Liga a store remota à tela: aviso de gravação, busca de mudanças feitas em outros aparelhos e troca de modo.
import { toast } from '../utils.js';
import { lerFonte } from './api.js';

const INTERVALO = 15_000;

// Há algo digitado e ainda não salvo na tela? Então não redesenhamos por cima.
export function telaEmUso(elApp, ativo = document.activeElement) {
  if (ativo && elApp.contains(ativo) && /^(INPUT|TEXTAREA|SELECT)$/.test(ativo.tagName)) return true;
  return [...elApp.querySelectorAll('input, textarea')].some((i) => (i.type === 'checkbox' || i.type === 'radio' ? i.checked !== i.defaultChecked : i.type !== 'file' && i.value !== i.defaultValue));
}

export function criarSincronia({ elApp, redesenhar }) {
  let store = null, pendenteRedesenho = false;
  const faixa = document.createElement('div');
  faixa.className = 'faixa-sinc'; faixa.hidden = true; faixa.setAttribute('role', 'status');
  document.body.append(faixa);

  function redesenharAgora() {
    pendenteRedesenho = false; faixa.hidden = true;
    const y = window.scrollY; redesenhar(); window.scrollTo(0, y);
  }
  function aoMudar() {
    if (store?.ocupada()) { pendenteRedesenho = true; return; } // quem está gravando redesenha ao terminar
    if (!telaEmUso(elApp)) { redesenharAgora(); return; }
    faixa.innerHTML = 'Outro aparelho gravou novidades. <button class="mini">Atualizar tela</button>';
    faixa.querySelector('button').addEventListener('click', redesenharAgora);
    faixa.hidden = false;
  }
  function aoOcupar(sim) {
    elApp.inert = sim;
    document.body.classList.toggle('gravando', sim);
    if (sim) { faixa.textContent = 'Salvando…'; faixa.hidden = false; return; }
    faixa.hidden = true;
    if (pendenteRedesenho) setTimeout(() => { if (pendenteRedesenho) { pendenteRedesenho = false; aoMudar(); } }, 50);
  }
  const aoMudarFonte = () => { toast('A forma de gravar os dados da empresa mudou. Recarregando…'); setTimeout(() => location.reload(), 1200); };

  function iniciar(s) {
    store = s;
    const buscar = async () => {
      if (document.visibilityState !== 'visible') return;
      const p = await store.conferirPendencia();
      if (p) toast(p.gravada ? `Conexão de volta: a operação${p.descricao ? ` "${p.descricao}"` : ''} tinha sido gravada.` : `Conexão de volta: a operação${p.descricao ? ` "${p.descricao}"` : ''} NÃO foi gravada. Pode repetir.`, p.gravada ? 'ok' : 'erro');
      await store.sincronizar();
    };
    setInterval(buscar, INTERVALO);
    document.addEventListener('visibilitychange', buscar);
    addEventListener('focus', buscar);
    addEventListener('online', buscar);
    addEventListener('beforeunload', (e) => { if (store.ocupada()) e.preventDefault(); });
  }
  return { aoMudar, aoOcupar, aoMudarFonte, iniciar };
}

// Modo local: se o dono ativar o Supabase em outro aparelho, este para de gravar no localStorage e recarrega.
export function vigiarFonteLocal(orgId) {
  const ver = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      if ((await lerFonte(orgId)).fonte === 'supabase') { toast('A empresa passou a operar no Supabase. Recarregando…'); setTimeout(() => location.reload(), 1200); }
    } catch { /* sem rede: confere na próxima */ }
  };
  setInterval(ver, 60_000);
  document.addEventListener('visibilitychange', ver);
}
