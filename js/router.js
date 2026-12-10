// Navegação por hash (#/inicio, #/config). Para adicionar uma tela, inclua uma rota em app.js.
export function iniciarRouter({ rotas, ctx, elApp, elNav }) {
  const atual = () => location.hash.replace(/^#\/?/, '') || rotas[0].id;
  const visiveis = rotas.filter((x) => x.nav !== false);
  function desenhar() {
    const r = rotas.find((x) => x.id === atual()) || rotas[0];
    elNav.innerHTML = visiveis.map((x) => {
      const ativo = x.id === r.id || (x.grupo && r.grupo && x.grupo === r.grupo);
      return `<a href="#/${x.id}" class="${ativo ? 'on' : ''}"${ativo ? ' aria-current="page"' : ''}>${x.icone || ''}<span>${x.titulo}</span></a>`;
    }).join('');
    elApp.replaceChildren();
    try { r.render(ctx, elApp); }
    catch (e) {
      console.error(e);
      const box = document.createElement('div');
      box.className = 'card erro';
      box.textContent = 'Esta tela não pôde ser aberta: ' + e.message + '. Seus dados não foram alterados.';
      elApp.append(box);
    }
    document.title = r.titulo + ' · W Burger';
    window.scrollTo(0, 0);
  }
  addEventListener('hashchange', desenhar);
  desenhar();
  return { desenhar };
}
