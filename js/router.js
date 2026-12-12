// Navegação por hash (#/inicio, #/config). Para adicionar uma tela, inclua uma rota em app.js.
// `podeAcessar(id)` esconde da barra e bloqueia as rotas que o papel do usuário não pode abrir
// (proteção de interface; a proteção dos dados da organização fica nas políticas do banco).
export function iniciarRouter({ rotas, ctx, elApp, elNav, podeAcessar = () => true, aoNegar = () => {} }) {
  const permitidas = rotas.filter((x) => podeAcessar(x.id));
  const inicial = permitidas[0] || rotas[0];
  const atual = () => location.hash.replace(/^#\/?/, '') || inicial.id;
  function desenhar() {
    const pedida = rotas.find((x) => x.id === atual());
    if (pedida && !permitidas.includes(pedida)) {
      aoNegar(pedida);
      location.replace('#/' + inicial.id); // dispara hashchange → desenha a rota inicial
      return;
    }
    const r = pedida || inicial;
    const visiveis = permitidas.filter((x) => x.nav !== false);
    elNav.innerHTML = visiveis.map((x) => {
      const ativo = x.id === r.id || (x.grupo && r.grupo && x.grupo === r.grupo);
      return `<a href="#/${x.id}" class="${ativo ? 'on' : ''}"${ativo ? ' aria-current="page"' : ''}>${x.icone || ''}<span>${x.titulo}</span></a>`;
    }).join('');
    elApp.replaceChildren();
    try {
      const p = r.render(ctx, elApp);
      if (p && typeof p.catch === 'function') p.catch((e) => mostrarErro(e));
    } catch (e) { mostrarErro(e); }
    document.title = r.titulo + ' · W Burger';
    window.scrollTo(0, 0);
  }
  function mostrarErro(e) {
    console.error(e);
    const box = document.createElement('div');
    box.className = 'card erro';
    box.textContent = 'Esta tela não pôde ser aberta: ' + e.message + '. Seus dados não foram alterados.';
    elApp.append(box);
  }
  addEventListener('hashchange', desenhar);
  desenhar();
  return { desenhar };
}
