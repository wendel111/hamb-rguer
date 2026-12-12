// Migração dos dados deste aparelho para o Supabase (só o proprietário).
// Ordem obrigatória: backup → análise → importação → conciliação → ativação. Os dados locais nunca são apagados.
import { esc, toast, fmtMoeda, fmtData, baixarArquivo, baixarCSV } from '../utils.js';
import { criarStore } from '../storage.js';
import { criarApi, semMigracao } from '../dados/api.js';
import { montarDados } from '../dados/store-remota.js';
import { copiaCompleta, validarBackup, analisar, compararRegistros, conciliar, resumirRelatorio, NOMES_COLECAO } from '../dados/importador.js';
import { gravarVinculo, lerVinculo } from '../auth/vinculo.js';

let est = null; // andamento desta tela (some ao recarregar; o que vale fica no banco)
const inicial = () => ({ fonte: null, backup: false, analise: null, previa: null, importacao: null, conciliacao: null, atualizar: false, ocupado: null });
const hojeArq = () => new Date().toISOString().slice(0, 10);

const passo = (n, titulo, feito, corpo) => `<section class="card"><h2 class="passo${feito ? ' feito' : ''}"><b>${feito ? '✓' : n}</b> ${titulo}</h2>${corpo}</section>`;
const botao = (id, texto, { classe = '', desligado = false } = {}) => `<button id="${id}" class="${classe}" ${desligado || est.ocupado ? 'disabled' : ''}>${est.ocupado === id ? '<span class="giro" aria-hidden="true"></span> ' : ''}${texto}</button>`;

export async function migracao(ctx, el) {
  est = est || inicial();
  const a = ctx.acesso, api = criarApi(a.org.id);
  if (ctx.store.modo === 'supabase') return telaRemota(ctx, el, api);
  const desenhar = () => { if (el.isConnected) telaLocal(ctx, el, api, desenhar); };
  desenhar();
}

// Executa uma etapa com carregamento no botão e sem envio duplo.
async function etapa(id, desenhar, fn) {
  if (est.ocupado) return;
  est.ocupado = id; desenhar();
  try { await fn(); }
  catch (e) { toast(semMigracao(e) ? 'O banco ainda não tem as tabelas dos dados. Rode as migrations no SQL Editor (veja MIGRACAO-SUPABASE.md).' : e.message, 'erro'); }
  finally { est.ocupado = null; desenhar(); }
}

function telaLocal(ctx, el, api, desenhar) {
  const a = ctx.acesso;
  const local = ctx.store.obter();
  const origem = est.fonte?.dados || local;
  const an = est.analise, pv = est.previa, imp = est.importacao, co = est.conciliacao;
  const dif = pv ? Object.values(pv).reduce((s, x) => s + x.diferentes.length, 0) : 0;
  const sobra = pv ? Object.values(pv).reduce((s, x) => s + x.sobrando.length, 0) : 0;

  el.innerHTML = `<h1>Migração para o Supabase</h1>
    ${a.bancoPronto === false ? '<div class="card erro"><b>O banco ainda não está pronto.</b> Rode as duas migrations de dados no SQL Editor do Supabase (arquivo MIGRACAO-SUPABASE.md, passo 1) e recarregue esta página.</div>' : ''}
    <p class="mut">Empresa: <b>${esc(a.org.nome)}</b>. Enquanto você não ativar no passo 5, o app continua gravando só neste aparelho. Nada do que está aqui é apagado, em nenhum passo.</p>

    ${passo(1, 'Backup', est.backup, `<p class="mut">Baixa dois arquivos: o backup restaurável e uma cópia literal de tudo o que o W Burger guardou neste navegador. O app testa a restauração antes de seguir.</p>
      ${botao('m-bk', est.backup ? 'Baixar de novo' : 'Baixar e testar backup', { classe: est.backup ? 'sec' : '' })}`)}

    ${passo(2, 'Análise', !!an, `<p class="mut">Origem: <b>${est.fonte ? `arquivo ${esc(est.fonte.nome)}` : 'dados deste aparelho'}</b>. Só leitura.</p>
      <details><summary class="mut">Usar um arquivo de backup como origem</summary><label for="m-arq">Arquivo de backup (.json)</label><input type="file" id="m-arq" accept=".json,application/json">${est.fonte ? '<button class="sec mini" id="m-local">Voltar aos dados deste aparelho</button>' : ''}</details>
      ${botao('m-an', an ? 'Analisar de novo' : 'Analisar dados', { classe: an ? 'sec' : '', desligado: !est.backup || a.bancoPronto === false })}
      ${an ? tabelaAnalise(an, pv) : ''}`)}

    ${passo(3, 'Importação', !!imp, `<p class="mut">Envia tudo em uma única transação: ou entra tudo, ou nada. Repetir não duplica.</p>
      ${an && an.rejeitados.length ? `<div class="card erro"><b>${an.rejeitados.length} registro(s) não podem ser importados.</b> Eles ficam de fora e a ativação fica bloqueada até serem resolvidos.</div>` : ''}
      ${dif ? `<div class="card aviso"><b>${dif} registro(s) já estão no banco com conteúdo diferente.</b> Por padrão o banco é mantido. Marque abaixo só se este aparelho tem a versão correta (por exemplo, depois de voltar ao modo local).
        <label class="chk"><input type="checkbox" id="m-at" ${est.atualizar ? 'checked' : ''}> Substituir no banco pela versão deste aparelho</label></div>` : ''}
      ${sobra ? `<div class="card aviso"><b>${sobra} registro(s) existem no banco e não existem aqui.</b> A conciliação não vai fechar: confira se este é o aparelho certo.</div>` : ''}
      ${botao('m-imp', imp ? 'Importar de novo' : 'Importar para o Supabase', { classe: imp ? 'sec' : '', desligado: !an })}
      ${imp ? tabelaImportacao(imp, an) : ''}`)}

    ${passo(4, 'Conciliação', !!co?.aprovada, `<p class="mut">Lê de volta tudo o que está no banco e compara com a origem: cada registro, DRE, caixa, CMV, estoque e contas, no total e mês a mês.</p>
      ${botao('m-co', co ? 'Conciliar de novo' : 'Conciliar', { classe: co ? 'sec' : '', desligado: !imp })}
      ${co ? tabelaConciliacao(co) : ''}`)}

    ${passo(5, 'Ativação', false, `<p class="mut">A partir daqui a empresa inteira passa a gravar no Supabase, em todos os aparelhos. Dados de <b>outros</b> aparelhos que ainda estejam só neles não são trazidos: importe primeiro o aparelho que tem os dados verdadeiros. Você pode voltar ao modo local depois.</p>
      ${est.fonte && co?.aprovada ? '<p class="mut">A origem foi um arquivo: confira se ele é o mais recente.</p>' : ''}
      ${botao('m-on', 'Ativar o Supabase para a empresa', { classe: 'perigo', desligado: !co?.aprovada })}`)}`;

  const q = (s) => el.querySelector(s);
  const limparDepoisDe = (k) => { const ordem = ['analise', 'importacao', 'conciliacao']; ordem.slice(ordem.indexOf(k) + 1).forEach((x) => { est[x] = null; }); if (k === 'analise') est.atualizar = false; };

  q('#m-bk').addEventListener('click', () => etapa('m-bk', desenhar, async () => {
    const texto = ctx.store.exportar();
    const v = validarBackup(texto, ctx.store.obter());
    if (!v.ok) throw new Error('O backup não passou no teste de restauração: ' + v.erro);
    baixarArquivo(`wburger-backup-${hojeArq()}.json`, texto);
    if (ctx.backendReal) baixarArquivo(`wburger-copia-completa-${hojeArq()}.json`, copiaCompleta(window.localStorage));
    est.backup = true;
    toast('Backup baixado e testado. Guarde os dois arquivos fora deste aparelho.');
  }));
  q('#m-arq')?.addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = ctx.store.analisarBackup(await f.text());
    if (!r.ok) return toast('Arquivo recusado: ' + r.erros.join(' '), 'erro');
    est = { ...inicial(), backup: est.backup, fonte: { nome: f.name, dados: r.dados } };
    desenhar();
  });
  q('#m-local')?.addEventListener('click', () => { est = { ...inicial(), backup: est.backup }; desenhar(); });
  q('#m-an').addEventListener('click', () => etapa('m-an', desenhar, async () => {
    limparDepoisDe('analise');
    est.analise = analisar(origem);
    est.previa = compararRegistros(origem, montarDados(await api.carregar(-1), a.org.nome));
  }));
  q('#m-at')?.addEventListener('change', (e) => { est.atualizar = e.target.checked; });
  q('#m-imp').addEventListener('click', () => etapa('m-imp', desenhar, async () => {
    limparDepoisDe('importacao');
    const agoraAn = analisar(origem); // os dados locais podem ter mudado desde a análise
    est.analise = agoraAn;
    est.importacao = await api.importar({ origem: est.fonte ? 'arquivo ' + est.fonte.nome : 'localStorage', dados: agoraAn.carga, atualizar: est.atualizar });
    toast('Importação concluída. Agora concilie.');
  }));
  q('#m-co').addEventListener('click', () => etapa('m-co', desenhar, async () => {
    const banco = montarDados(await api.carregar(-1), a.org.nome);
    const r = conciliar(est.fonte?.dados || ctx.store.obter(), banco, est.analise.rejeitados);
    await api.conciliar({ importacao: est.importacao.importacao, aprovada: r.aprovada, relatorio: resumirRelatorio(r) });
    est.conciliacao = r;
    toast(r.aprovada ? 'Conciliação aprovada: banco e origem são iguais.' : 'A conciliação encontrou diferenças. Veja a lista.', r.aprovada ? 'ok' : 'erro');
  }));
  q('#m-rel')?.addEventListener('click', () => baixarRelatorio(est.conciliacao, est.importacao));
  q('#m-rel-json')?.addEventListener('click', () => baixarArquivo(`wburger-conciliacao-${hojeArq()}.json`, JSON.stringify({ importacao: est.importacao, conciliacao: est.conciliacao, avisos: est.analise.avisos }, null, 2)));
  const on = q('#m-on');
  let confirmado = false;
  on.addEventListener('click', () => {
    if (!confirmado) { confirmado = true; on.textContent = 'Toque de novo para confirmar a ativação'; return; }
    etapa('m-on', desenhar, async () => {
      // Última conferência: se algo foi gravado aqui depois da conciliação, o corte não acontece.
      if (!est.fonte) {
        const banco = montarDados(await api.carregar(-1), a.org.nome);
        ctx.store.carregar();
        if (!conciliar(ctx.store.obter(), banco, []).aprovada) { limparDepoisDe('analise'); throw new Error('Os dados deste aparelho mudaram depois da conciliação. Importe e concilie de novo.'); }
      }
      await api.definirFonte('supabase');
      toast('Supabase ativado. Abrindo os dados da empresa…');
      setTimeout(() => location.reload(), 1200);
    });
  });
}

const tabelaAnalise = (an, pv) => `<div class="rolagem"><table><tr><th>Coleção</th><th>Aqui</th><th>Importáveis</th><th>Rejeitados</th><th>Já no banco</th></tr>
  ${Object.entries(an.contagens).map(([c, n]) => `<tr><td>${NOMES_COLECAO[c]}</td><td>${n.origem}</td><td>${n.aceitos}</td><td class="${n.rejeitados ? 'neg' : ''}">${n.rejeitados}</td><td>${pv?.[c] ? pv[c].iguais + pv[c].diferentes.length : '—'}</td></tr>`).join('')}</table></div>
  ${an.rejeitados.length ? `<details open><summary><b class="neg">Registros rejeitados (${an.rejeitados.length})</b></summary><ul>${an.rejeitados.slice(0, 50).map((r) => `<li>${esc(NOMES_COLECAO[r.colecao])}: ${esc(r.rotulo)} — ${esc(r.motivo)}</li>`).join('')}</ul></details>` : ''}
  ${an.avisos.length ? `<details open><summary><b>Para conferir (${an.avisos.length})</b></summary><ul>${an.avisos.map((x) => `<li>${esc(x.texto)}</li>`).join('')}</ul></details>` : '<p class="mut">Nenhuma inconsistência encontrada.</p>'}`;

const NOME_TABELA = { fornecedores: 'Fornecedores', insumos: 'Insumos', fichas_tecnicas: 'Fichas técnicas', ficha_ingredientes: 'Ingredientes das fichas', produtos: 'Produtos', producoes: 'Produções', vendas: 'Vendas', venda_itens: 'Itens de venda', venda_pagamentos: 'Pagamentos de venda', lancamentos: 'Lançamentos', lancamento_pagamentos: 'Pagamentos', lancamento_reembolsos: 'Reembolsos', movimentos_estoque: 'Movimentações', operacoes: 'Histórico' };
const tabelaImportacao = (imp, an) => `<div class="rolagem"><table><tr><th>Tabela</th><th>Importados</th><th>Regravados</th><th>Ignorados</th></tr>
  ${Object.entries(imp.contagens).filter(([, n]) => n.enviados).map(([t, n]) => `<tr><td>${esc(NOME_TABELA[t] || t)}</td><td>${n.inseridos}</td><td>${n.atualizados}</td><td>${n.enviados - n.inseridos - n.atualizados}</td></tr>`).join('')}</table></div>
  <p class="mut">Ignorados = já estavam no banco. Rejeitados nesta importação: ${an.rejeitados.length}.</p>`;

function tabelaConciliacao(r) {
  const casos = (lista, txt) => (lista.length ? `<li>${lista.length} ${txt}: ${lista.slice(0, 8).map((x) => esc(x.rotulo)).join(', ')}${lista.length > 8 ? '…' : ''}</li>` : '');
  return `<div class="card ${r.aprovada ? '' : 'erro'}"><b>${r.aprovada ? 'Aprovada: nenhuma diferença.' : 'Reprovada: há diferenças.'}</b> <span class="mut">${fmtData(r.em)} · ${r.meses} mês(es) comparado(s)</span></div>
    <div class="rolagem"><table><tr><th>Coleção</th><th>Origem</th><th>Banco</th><th>Iguais</th></tr>
    ${Object.entries(r.registros).map(([c, s]) => `<tr><td>${NOMES_COLECAO[c]}</td><td>${s.origem}</td><td>${s.banco}</td><td class="${s.iguais === s.origem && s.banco === s.origem ? 'pos' : 'neg'}">${s.iguais}</td></tr>`).join('')}</table></div>
    <div class="rolagem"><table><tr><th>Indicador (todo o período)</th><th>Antes</th><th>Depois</th></tr>
    ${r.indicadores.map((i) => `<tr><td>${esc(i.nome)}</td><td>${fmtMoeda(i.antes)}</td><td class="${i.ok ? 'pos' : 'neg'}">${fmtMoeda(i.depois)}</td></tr>`).join('')}</table></div>
    ${r.aprovada ? '' : `<ul>${Object.entries(r.registros).map(([c, s]) => casos(s.diferentes, `diferente(s) em ${NOMES_COLECAO[c]}`) + casos(s.ausentes, `ausente(s) no banco em ${NOMES_COLECAO[c]}`) + casos(s.sobrando, `só no banco em ${NOMES_COLECAO[c]}`)).join('')}
      ${r.diferencasFinanceiras.length ? `<li>${r.diferencasFinanceiras.length} diferença(s) em relatórios, a primeira em ${esc(r.diferencasFinanceiras[0].caminho)}</li>` : ''}
      ${r.rejeitados.length ? `<li>${r.rejeitados.length} registro(s) rejeitado(s) na análise</li>` : ''}${r.logAusente ? `<li>${r.logAusente} item(ns) do histórico de alterações ausentes</li>` : ''}${r.configOk ? '' : '<li>Configurações diferentes</li>'}</ul>`}
    <button class="sec" id="m-rel">Baixar relatório (planilha CSV)</button><button class="sec" id="m-rel-json">Baixar relatório completo (JSON)</button>`;
}

function baixarRelatorio(r, imp) {
  const linhas = [['Conciliação W Burger', fmtData(r.em), r.aprovada ? 'APROVADA' : 'REPROVADA'], [], ['Coleção', 'Origem', 'Banco', 'Iguais', 'Diferentes', 'Ausentes', 'Só no banco']];
  for (const [c, s] of Object.entries(r.registros)) linhas.push([NOMES_COLECAO[c], s.origem, s.banco, s.iguais, s.diferentes.length, s.ausentes.length, s.sobrando.length]);
  linhas.push([], ['Tabela', 'Enviados', 'Importados', 'Regravados', 'Ignorados']);
  for (const [t, n] of Object.entries(imp?.contagens || {})) linhas.push([NOME_TABELA[t] || t, n.enviados, n.inseridos, n.atualizados, n.enviados - n.inseridos - n.atualizados]);
  linhas.push([], ['Indicador', 'Antes', 'Depois', 'Situação']);
  for (const i of r.indicadores) linhas.push([i.nome, String(i.antes).replace('.', ','), String(i.depois).replace('.', ','), i.ok ? 'igual' : 'DIFERENTE']);
  if (r.diferencasFinanceiras.length) { linhas.push([], ['Diferença em relatório', 'Antes', 'Depois']); for (const x of r.diferencasFinanceiras) linhas.push([x.caminho, x.antes, x.depois]); }
  if (r.rejeitados.length) { linhas.push([], ['Rejeitado', 'Registro', 'Motivo']); for (const x of r.rejeitados) linhas.push([NOMES_COLECAO[x.colecao], x.rotulo, x.motivo]); }
  baixarCSV(`wburger-conciliacao-${hojeArq()}.csv`, linhas);
}

// ---------- Empresa já no Supabase: situação e retorno ao modo local ----------
function telaRemota(ctx, el, api) {
  const a = ctx.acesso;
  el.innerHTML = `<h1>Migração para o Supabase</h1>
    <section class="card"><b>A empresa opera no Supabase.</b><p class="mut">Todos os aparelhos veem os mesmos dados. Os dados que estavam neste navegador antes da ativação continuam guardados, sem uso.</p></section>
    <section class="card"><h2>Voltar ao modo local</h2>
      <p class="mut">Use só se precisar desfazer a ativação. O app baixa um backup com tudo o que está no Supabase hoje, coloca esses dados <b>neste aparelho</b> (a cópia anterior também é guardada) e a empresa volta a gravar só aqui. O Supabase fica parado, sem perder nada.</p>
      <p class="mut">Depois do retorno, use apenas este aparelho: os outros ainda têm dados antigos.</p>
      <button class="perigo" id="r-volta">Voltar ao modo local neste aparelho</button></section>`;
  const b = el.querySelector('#r-volta');
  let confirmado = false;
  b.addEventListener('click', async () => {
    if (!confirmado) { confirmado = true; b.textContent = 'Toque de novo para confirmar o retorno'; return; }
    b.disabled = true; b.innerHTML = '<span class="giro" aria-hidden="true"></span> Preparando retorno…';
    try {
      const s = await ctx.store.sincronizar();
      if (!s.ok) throw new Error('Sem conexão para buscar os dados mais recentes. Nada foi alterado.');
      if (!ctx.backendReal) throw new Error('Este navegador não permite guardar dados (aba privada?). Use outro navegador.');
      const v = lerVinculo(window.localStorage);
      if (v && v.orgId !== a.org.id) throw new Error('Este navegador guarda dados de outra empresa. Faça o retorno em outro navegador.');
      await voltarAoLocal({ store: ctx.store, api, storage: window.localStorage, baixar: (t) => baixarArquivo(`wburger-backup-supabase-${hojeArq()}.json`, t) });
      gravarVinculo(window.localStorage, { orgId: a.org.id, orgNome: a.org.nome, usuarioId: a.usuario.id });
      toast('Modo local ativado com os dados mais recentes. Recarregando…');
      setTimeout(() => location.reload(), 1200);
    } catch (e) { toast(e.message, 'erro'); b.disabled = false; confirmado = false; b.textContent = 'Voltar ao modo local neste aparelho'; }
  });
}

// Primeiro garante os dados neste aparelho; só depois muda o modo da empresa. Falha em qualquer ponto mantém o Supabase.
export async function voltarAoLocal({ store, api, storage, baixar }) {
  const copiados = store.obter(), texto = store.exportar();
  const v = validarBackup(texto, copiados);
  if (!v.ok) throw new Error('O backup do Supabase não passou no teste de restauração: ' + v.erro);
  baixar(texto);
  const local = criarStore(storage);
  local.carregar();
  const r = local.restaurar(local.analisarBackup(texto));
  if (!r.ok) throw new Error(r.erro);
  await api.definirFonte('local', { revisao: copiados.revision });
  return local;
}
