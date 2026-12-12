import { esc, fmtData, fmtBytes, toast, baixarArquivo, parseNum, fmtNum, fmtDia, fmtMoeda, fmtQtd, baixarCSV } from '../utils.js';
import { diagnosticoRendimento } from '../calculations/diagnostics.js';

export const APP_VERSAO = '1.0.0';
const NOMES = { insumos: 'Insumos', fichas: 'Fichas técnicas', produtos: 'Produtos', producoes: 'Produções', movimentos: 'Movimentações', vendas: 'Vendas', fornecedores: 'Fornecedores', financeiro: 'Lançamentos financeiros' };

export async function fazerBackup(ctx) {
  const m = await ctx.store.marcarBackup();
  if (!m.ok) toast('Atenção: ' + m.erro, 'erro');
  baixarArquivo(`wburger-backup-${new Date().toISOString().slice(0, 10)}.json`, ctx.store.exportar());
  if (m.ok) toast('Backup baixado. Guarde o arquivo em um lugar seguro.');
}

function secaoRestaurar(ctx, box, depois) {
  box.innerHTML = '<label for="arq">Arquivo de backup (.json)</label><input type="file" id="arq" accept=".json,application/json"><div id="prev"></div>';
  box.querySelector('#arq').addEventListener('change', async (e) => {
    const prev = box.querySelector('#prev');
    prev.innerHTML = '';
    const f = e.target.files[0];
    if (!f) return;
    let texto;
    try { texto = await f.text(); } catch (err) { prev.innerHTML = `<div class="card erro">Não foi possível ler o arquivo: ${esc(err.message)}</div>`; return; }
    const a = ctx.store.analisarBackup(texto);
    if (!a.ok) { prev.innerHTML = `<div class="card erro"><b>Backup recusado.</b> Nada foi alterado.<ul>${a.erros.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`; return; }
    prev.innerHTML = `<div class="card"><b>${esc(a.nome)}</b><p class="mut">Exportado em ${fmtData(a.exportadoEm)}</p>
      <ul>${Object.entries(a.resumo).map(([k, n]) => `<li>${NOMES[k]}: ${n}</li>`).join('')}</ul>
      <p>Restaurar substitui os dados deste aparelho. Uma cópia dos dados atuais é guardada automaticamente antes.</p>
      <button id="baixar-atuais" class="sec">Baixar backup dos dados atuais primeiro</button>
      <button id="ok" class="perigo">Substituir meus dados por este backup</button></div>`;
    prev.querySelector('#baixar-atuais').addEventListener('click', () => fazerBackup(ctx));
    const ok = prev.querySelector('#ok');
    let confirmado = false;
    ok.addEventListener('click', () => {
      if (!confirmado) {
        confirmado = true;
        ok.textContent = 'Toque de novo para confirmar a substituição';
        return;
      }
      const r = ctx.store.restaurar(a);
      if (!r.ok) { toast(r.erro, 'erro'); return; }
      ctx.aplicarTema(ctx.store.obter().settings.tema);
      toast('Backup restaurado.');
      depois();
    });
  });
}

export function telaRecuperacao(ctx, el) {
  if (ctx.store.versaoFutura()) {
    // Dados válidos de uma versão mais nova: nada de restaurar ou recomeçar aqui, só recarregar.
    el.innerHTML = `<h1>Nova versão detectada</h1>
      <div class="card aviso"><b>Esta aba está com uma versão antiga do app.</b><p>${esc(ctx.store.erro() || '')}</p>
      <p>Seus dados estão intactos. Recarregue a página para abrir a versão nova. Se continuar aparecendo, feche todas as abas do W Burger e abra de novo.</p>
      <button id="recarregar">Recarregar agora</button></div>`;
    el.querySelector('#recarregar').addEventListener('click', () => location.reload());
    return;
  }
  el.innerHTML = `<h1>Modo de recuperação</h1>
    <div class="card erro"><b>Não foi possível abrir seus dados.</b><p>${esc(ctx.store.erro())}</p>
    <p>Nada foi apagado. Os dados originais continuam guardados no aparelho.</p></div>
    ${ctx.store.memoriaValida() ? `<section class="card aviso"><h2>Antes de tudo: salvar a última versão boa</h2>
      <p>Esta aba ainda tem na memória a última versão válida dos seus dados. Baixe esse backup agora; depois você pode restaurá-lo no passo 2.</p>
      <button id="mem">Baixar backup da última versão válida</button></section>` : ''}
    <section class="card"><h2>1. Guardar uma cópia do arquivo com problema</h2>
      <button id="raw" class="sec">Baixar dados com problema</button></section>
    <section class="card"><h2>2. Restaurar de um backup</h2><div id="rest"></div></section>
    <section class="card"><h2>3. Começar do zero</h2><p class="mut">Cria um cadastro vazio. Os dados com problema continuam guardados em uma cópia.</p>
      <button id="zero" class="perigo">Começar do zero</button></section>`;
  el.querySelector('#mem')?.addEventListener('click', () => {
    baixarArquivo(`wburger-backup-recuperacao-${new Date().toISOString().slice(0, 10)}.json`, ctx.store.exportar());
    toast('Backup da última versão válida baixado. Guarde o arquivo.');
  });
  el.querySelector('#raw').addEventListener('click', () => baixarArquivo('wburger-dados-com-problema.txt', ctx.store.brutoCorrompido() ?? '', 'text/plain'));
  secaoRestaurar(ctx, el.querySelector('#rest'), () => ctx.rerender());
  const z = el.querySelector('#zero');
  let pronto = false;
  z.addEventListener('click', () => {
    if (!pronto) { pronto = true; z.textContent = 'Toque de novo para confirmar'; return; }
    const r = ctx.store.iniciarVazio();
    if (!r.ok) { toast(r.erro, 'erro'); return; }
    toast('Cadastro vazio criado.'); ctx.rerender();
  });
}

export function configuracoes(ctx, el) {
  const d = ctx.store.obter();
  const dg = ctx.store.diagnostico();
  const cap = dg.capacidade;
  const pct = cap.limite ? Math.min(100, Math.round(cap.pct * 100)) : Math.min(100, Math.round((dg.total / dg.limiteEstimado) * 100));
  const textoCap = cap.limite
    ? `${fmtNum(cap.uso)} de ${cap.minimo ? 'pelo menos ' : ''}${fmtNum(cap.limite)} caracteres (${pct}%). Capacidade ${cap.fonte === 'medido' ? `medida neste navegador em ${fmtData(cap.em)}` : 'estimada após uma falha de gravação'}. Aviso a partir de 70%; acima de 90% o app para de gravar para proteger os dados.`
    : `${fmtBytes(dg.total)} usados. A capacidade deste navegador ainda não foi medida (isso acontece automaticamente ao abrir o app).`;
  const remoto = ctx.store.modo === 'supabase';
  const diag = diagnosticoRendimento(d);
  const log = d.log.slice(-20).reverse();
  el.innerHTML = `<h1>Configurações</h1>
    <section class="card"><h2>Hamburgueria</h2><label for="nome">Nome</label><input id="nome" maxlength="60" value="${esc(d.settings.nome)}"><button id="sn">Salvar nome</button></section>
    <section class="card"><h2>Custos</h2><label for="meta">Meta de CMV (% da receita)</label><input id="meta" inputmode="decimal" value="${String(d.settings.metaCMV ?? 35).replace('.', ',')}">
      <p class="mut">Usada apenas como referência nos relatórios. O CMV real é sempre calculado pelos custos dos insumos.</p>
      <button id="sm">Salvar meta</button></section>
    <section class="card"><h2>Aparência</h2><label for="tema">Tema</label>
      <select id="tema"><option value="auto">Automático (segue o celular)</option><option value="claro">Claro</option><option value="escuro">Escuro</option></select></section>
    <section class="card"><h2>Backup</h2>
      <p class="mut">Último backup: ${fmtData(d.settings.ultimoBackup)}. ${remoto ? 'Os dados ficam no Supabase; o arquivo é uma cópia extra, no mesmo formato de sempre.' : 'Limpar os dados do navegador apaga as informações guardadas neste aparelho. Neste modo não existe sincronização entre aparelhos.'}</p>
      <button id="bk">Exportar backup completo (JSON)</button></section>
    <section class="card"><h2>Onde os dados são gravados</h2>
      <p>${remoto ? '<b>Supabase</b>: os mesmos dados em todos os aparelhos da empresa.' : '<b>Neste aparelho</b> (localStorage). Outros aparelhos não veem estes dados.'}</p>
      <button class="sec" id="ir-mig">${remoto ? 'Ver migração e retorno' : 'Migrar para o Supabase'}</button></section>
    ${remoto ? '' : `<section class="card"><h2>Restaurar backup</h2><div id="rest"></div></section>
    <section class="card"><h2>Armazenamento</h2>
      ${cap.nivel === 'alerta' || cap.nivel === 'critico' ? `<div class="card ${cap.nivel === 'critico' ? 'erro' : 'aviso'}"><b>${cap.nivel === 'critico' ? 'Sem espaço seguro: novas gravações estão bloqueadas.' : 'Armazenamento perto do limite.'}</b> Baixe um backup agora. Nenhuma venda ou movimentação é apagada para liberar espaço.</div>` : ''}
      <div class="barra"><i style="width:${pct}%"></i></div>
      <p class="mut">${textoCap}</p>
      <button class="sec" id="medir">Medir capacidade agora</button>
      <table>${dg.chaves.map((c) => `<tr><td>${esc(c.chave)}</td><td>${fmtBytes(c.bytes)}</td></tr>`).join('')}</table>
      <p class="mut">Cópias de segurança: ${dg.copiasRestauracao} antes de restaurar, ${dg.copiasMigracao} antes de atualizar, ${dg.copiasCorrompidas} de dados com problema.</p>
      <p class="mut" id="pers">Proteção contra limpeza automática: verificando…</p></section>`}
    <section class="card"><h2>Diagnóstico de rendimento das fichas</h2>
      <p class="mut">Versões anteriores baixavam a receita inteira da ficha a cada unidade vendida, ignorando o rendimento. Este diagnóstico só lê os dados: nenhum ajuste é feito automaticamente.</p>
      ${diag.vendas.length ? `<p><b>${diag.vendas.length} venda${diag.vendas.length === 1 ? '' : 's'} antiga${diag.vendas.length === 1 ? '' : 's'}</b> ${diag.vendas.length === 1 ? 'baixou' : 'baixaram'} estoque a mais (${diag.totalMovimentos} ${diag.totalMovimentos === 1 ? 'movimentação' : 'movimentações'}), de ${fmtDia(diag.periodo.de)} a ${fmtDia(diag.periodo.ate)}. Valor estimado baixado a mais: <b>${fmtMoeda(diag.valorTotalExcesso)}</b>.</p>
        <table>${diag.porInsumo.map((x) => `<tr><td>${esc(x.insumoNome)} (${x.vendas} venda${x.vendas === 1 ? '' : 's'})</td><td>${fmtQtd(x.excesso, x.tipo)} · ${fmtMoeda(x.valorExcesso)}</td></tr>`).join('')}</table>
        <p class="mut">Correção sugerida: conte fisicamente esses insumos e registre a contagem em Estoque → Inventário. O saldo atual do sistema provavelmente está abaixo do real nessas quantidades.</p>
        ${diag.avisos.length ? `<p class="mut">${diag.avisos.map(esc).join('<br>')}</p>` : ''}
        <button class="sec" id="diag-csv">Baixar diagnóstico detalhado (CSV)</button>`
      : `<p>${diag.fichasAfetadas.length ? `Fichas com rendimento diferente de 1: ${diag.fichasAfetadas.length}. ` : ''}Nenhuma venda antiga com baixa a mais foi encontrada.</p>`}
      ${diag.canceladasIgnoradas ? `<p class="mut">${diag.canceladasIgnoradas} venda(s) afetada(s) já foram canceladas e devolveram o estoque.</p>` : ''}</section>
    <section class="card"><h2>Sobre</h2>
      <table><tr><td>Versão do aplicativo</td><td>${APP_VERSAO}</td></tr><tr><td>Versão dos dados</td><td>${dg.schemaVersion}</td></tr><tr><td>Alterações salvas</td><td>${dg.revision}</td></tr></table></section>
    <section class="card"><h2>Histórico de alterações</h2>
      ${log.length ? `<table>${log.map((l) => `<tr><td>${esc(l.descricao)}</td><td>${fmtData(l.em)}</td></tr>`).join('')}</table>` : '<p class="mut">Nenhuma alteração relevante registrada ainda.</p>'}</section>`;
  el.querySelector('#tema').value = d.settings.tema;
  el.querySelector('#tema').addEventListener('change', async (e) => {
    const r = await ctx.store.atualizar((x) => { x.settings.tema = e.target.value; }, 'Tema alterado para ' + e.target.value);
    if (!r.ok) { toast(r.erro, 'erro'); return; }
    ctx.aplicarTema(e.target.value);
  });
  el.querySelector('#sn').addEventListener('click', async () => {
    const nome = el.querySelector('#nome').value.trim();
    if (!nome) { toast('Digite o nome da hamburgueria.', 'erro'); return; }
    const r = await ctx.store.atualizar((x) => { x.settings.nome = nome; }, 'Nome alterado para ' + nome);
    if (!r.ok) { toast(r.erro, 'erro'); return; }
    toast('Nome salvo.');
  });
  el.querySelector('#sm').addEventListener('click', async () => {
    const meta = parseNum(el.querySelector('#meta').value);
    if (!(meta >= 0 && meta <= 100)) { toast('A meta de CMV deve ficar entre 0 e 100.', 'erro'); return; }
    const r = await ctx.store.atualizar((x) => { x.settings.metaCMV = meta; }, 'Meta de CMV alterada para ' + meta + '%');
    if (!r.ok) { toast(r.erro, 'erro'); return; }
    toast('Meta de CMV salva.');
  });
  el.querySelector('#bk').addEventListener('click', async () => { await fazerBackup(ctx); ctx.rerender(); });
  el.querySelector('#ir-mig').addEventListener('click', () => { location.hash = '#/migracao'; });
  el.querySelector('#medir')?.addEventListener('click', () => {
    try { ctx.store.medirCapacidade(); toast('Capacidade medida.'); } catch (e) { toast('Não foi possível medir: ' + e.message, 'erro'); }
    ctx.rerender();
  });
  el.querySelector('#diag-csv')?.addEventListener('click', () => {
    const linhas = [['Venda', 'Data', 'Produtos', 'Insumo', 'Baixado (base)', 'Esperado (base)', 'Excesso (base)', 'Valor excesso', 'Estimativa', 'Movimentos']];
    for (const v of diag.vendas) for (const x of v.diferencas) {
      linhas.push([v.numero, fmtDia(v.em), v.produtos.join(' | '), x.insumoNome, fmtNum(x.baixado), fmtNum(x.esperado), fmtNum(x.excesso), fmtNum(x.valorExcesso), v.estimativa ? 'sim' : 'não', v.movimentosIds.join(' ')]);
    }
    baixarCSV('wburger-diagnostico-rendimento.csv', linhas);
  });
  if (!remoto) secaoRestaurar(ctx, el.querySelector('#rest'), () => ctx.rerender());
  (navigator.storage?.persisted?.() ?? Promise.resolve(null)).then((p) => {
    const t = el.querySelector('#pers');
    if (t) t.textContent = 'Proteção contra limpeza automática: ' + (p === null ? 'não disponível neste navegador.' : p ? 'ativa.' : 'não concedida pelo navegador. Faça backups com frequência.');
  });
}
