// Store dos dados operacionais no Supabase. Mesma interface da store local (storage.js), mas `atualizar` é assíncrona.
//
// Os cálculos da P1 (js/calculations) não mudam: rodam sobre uma cópia em memória dos dados da empresa. O que muda
// é a gravação: só os registros alterados vão para o banco, em UMA transação (RPC aplicar_operacao), que refaz as
// contas críticas. A memória só é atualizada depois que o banco confirma.
//
// Consistência:
//  * revisão: se outro aparelho gravou antes, o banco recusa; a store busca o que mudou e refaz a operação.
//  * chave da operação: repetir o envio depois de uma queda de conexão não grava duas vezes.
//  * uma operação por vez: clique repetido durante a gravação é recusado.
import { uid, agora } from '../utils.js';
import { VERSAO_ESQUEMA, COLECOES, validar, criarStore, criarMemoria } from '../storage.js';
import { MAPA, COLECOES_BANCO, paraLinha, paraRegistro, paraLinhaConfig, paraSettings } from './mapa.js';

const TENTATIVAS_CONFLITO = 5;
const ESPERAS_ENVIO = [0, 700, 2000]; // reenvio da MESMA chave quando não há resposta
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// Só o que mudou, por coleção. Histórico não é apagado no app: sumir um registro é erro, não exclusão.
export function diferencas(antes, depois) {
  const mud = {}, registros = {};
  for (const c of COLECOES_BANCO) {
    const velhos = new Map(antes[c].map((x) => [x.id, x]));
    const alterados = depois[c].filter((x) => {
      const v = velhos.get(x.id);
      velhos.delete(x.id);
      return !v || JSON.stringify(v) !== JSON.stringify(x);
    });
    if (velhos.size) throw new Error(`A operação removeria registros de "${c}". Nada foi gravado.`);
    if (alterados.length) { registros[c] = alterados; mud[MAPA[c].tabela] = alterados.map((x) => paraLinha(c, x)); }
  }
  const a = paraLinhaConfig(antes.settings), d = paraLinhaConfig(depois.settings);
  const cfg = Object.fromEntries(Object.keys(d).filter((k) => d[k] !== a[k]).map((k) => [k, d[k]]));
  if (Object.keys(cfg).length) mud.configuracoes = cfg;
  return { mudancas: mud, registros };
}

export function montarDados(resposta, nomeEmpresa) {
  const d = {
    schemaVersion: VERSAO_ESQUEMA, revision: resposta.revisao,
    criadoEm: resposta.configuracoes?.criado_em || agora(), atualizadoEm: resposta.configuracoes?.atualizado_em || agora(),
    settings: paraSettings(resposta.configuracoes, nomeEmpresa),
    ...Object.fromEntries(COLECOES.map((c) => [c, []])),
  };
  for (const c of COLECOES_BANCO) d[c] = (resposta.dados?.[MAPA[c].tabela] || []).map((x) => paraRegistro(c, x));
  d.log = (resposta.dados?.operacoes || []).map((o) => ({ id: o.chave, em: new Date(o.em).toISOString(), descricao: o.descricao }));
  return d;
}

export function criarStoreRemota({ api, nomeEmpresa = 'W Burger', aoOcupar = () => {}, aoMudar = () => {}, aoMudarFonte = () => {}, esperas = ESPERAS_ENVIO }) {
  let dados = null, status = 'novo', erroCarga = null;
  let ocupado = false;
  let incerta = null;       // operação enviada sem resposta: precisa ser conferida antes da próxima
  let fila = Promise.resolve(); // leitura e gravação nunca se cruzam
  const emFila = (fn) => { const p = fila.then(fn, fn); fila = p.catch(() => {}); return p; };

  async function carregar() {
    return emFila(async () => {
      try {
        const r = await api.carregar(-1);
        dados = montarDados(r, nomeEmpresa);
        const erros = validar(dados);
        if (erros.length) throw new Error('Os dados recebidos estão inválidos: ' + erros.slice(0, 3).join(' '));
        status = 'ok'; erroCarga = null;
      } catch (e) { dados = null; status = 'erro'; erroCarga = e.message; }
      return { status, erro: erroCarga };
    });
  }

  // Aplica o que mudou no servidor. Devolve true se algo mudou.
  async function buscarMudancas() {
    const r = await api.carregar(dados.revision);
    if (r.configuracoes && r.configuracoes.fonte !== 'supabase') { aoMudarFonte(r.configuracoes.fonte); return false; }
    if (!r.dados) return false;
    const novo = montarDados(r, nomeEmpresa);
    const proximo = { ...dados, revision: novo.revision, settings: novo.settings, atualizadoEm: novo.atualizadoEm };
    for (const c of [...COLECOES_BANCO, 'log']) {
      if (!novo[c].length) continue;
      const pos = new Map(dados[c].map((x, i) => [x.id, i]));
      const lista = [...dados[c]];
      for (const x of novo[c]) if (pos.has(x.id)) lista[pos.get(x.id)] = x; else lista.push(x);
      proximo[c] = lista;
    }
    dados = proximo;
    return true;
  }

  // Busca mudanças de outros aparelhos. Não interrompe uma gravação em andamento; falha de rede não derruba a tela.
  async function sincronizar() {
    if (ocupado || !dados) return { ok: false, mudou: false };
    return emFila(async () => {
      try {
        const mudou = await buscarMudancas();
        if (mudou) aoMudar();
        return { ok: true, mudou };
      } catch (e) { return { ok: false, mudou: false, erro: e.message }; }
    });
  }

  async function enviar(op) {
    let ultimo;
    for (const ms of esperas) {
      if (ms) await dormir(ms);
      try { return await api.aplicar(op); }
      catch (e) { if (!e.semResposta) throw e; ultimo = e; }
    }
    throw ultimo;
  }

  // A operação anterior ficou sem resposta. Descobre se ela foi gravada antes de aceitar outra.
  async function resolverIncerta() {
    if (!incerta) return null;
    const { chave, descricao } = incerta;
    let gravada;
    try { gravada = await api.registrada(chave); if (gravada) await buscarMudancas(); }
    catch { return { ok: false, codigo: 'SEM_CONEXAO', erro: 'Ainda sem conexão com o servidor para conferir a operação anterior. Nada novo foi gravado. Verifique a internet e tente de novo.' }; }
    incerta = null;
    if (!gravada) return null;
    aoMudar();
    return { ok: false, codigo: 'ANTERIOR_GRAVADA', erro: `A operação anterior${descricao ? ` (${descricao})` : ''} tinha sido gravada. A tela foi atualizada: confira antes de repetir.` };
  }

  async function executar(fn, descricao) {
    const pendente = await resolverIncerta();
    if (pendente) return pendente;
    let jaAtualizou = false;
    for (let t = 0; t < TENTATIVAS_CONFLITO; t++) {
      const copia = structuredClone(dados);
      try { fn(copia); } catch (e) {
        // Pode ser que esta tela esteja desatualizada (ex.: outro aparelho deu entrada no estoque): confere uma vez.
        if (!jaAtualizou) {
          jaAtualizou = true;
          try { if (await buscarMudancas()) { aoMudar(); continue; } } catch { /* sem conexão: vale o erro da regra */ }
        }
        return { ok: false, erro: e.message, codigo: e.code };
      }
      const erros = validar(copia);
      if (erros.length) return { ok: false, erro: 'Dados inválidos, nada foi salvo: ' + erros.slice(0, 3).join(' ') };
      let dif;
      try { dif = diferencas(dados, copia); } catch (e) { return { ok: false, erro: e.message }; }
      if (!Object.keys(dif.mudancas).length) return { ok: true, dados };

      const op = { chave: uid(), revisao: dados.revision, descricao: descricao || '', mudancas: dif.mudancas };
      let r;
      try { r = await enviar(op); } catch (e) {
        if (e.semResposta) {
          incerta = { chave: op.chave, descricao };
          return { ok: false, codigo: 'SEM_CONFIRMACAO', erro: 'Sem resposta do servidor: não foi possível confirmar a gravação. Não repita ainda; o app confere sozinho assim que a conexão voltar.' };
        }
        return { ok: false, codigo: e.code, erro: e.message };
      }
      if (!r.ok && r.motivo === 'conflito') {
        try { await buscarMudancas(); aoMudar(); } catch (e) { return { ok: false, codigo: 'SEM_CONEXAO', erro: 'Outro aparelho gravou ao mesmo tempo e não foi possível atualizar os dados. Nada foi gravado. ' + e.message }; }
        if (t) await dormir(Math.random() * 150 * t);
        continue;
      }
      if (!r.ok) { aoMudarFonte('local'); return { ok: false, codigo: 'FONTE', erro: 'A empresa não está operando no Supabase neste momento. Nada foi gravado. O app será recarregado.' }; }

      // Confirmado pelo banco. Os registros gravados passam pela mesma ida e volta que teriam ao recarregar a página.
      const gravados = {};
      for (const [c, lista] of Object.entries(dif.registros)) gravados[c] = new Map(lista.map((x) => [x.id, paraRegistro(c, paraLinha(c, x))]));
      for (const c of Object.keys(gravados)) copia[c] = copia[c].map((x) => gravados[c].get(x.id) || x);
      if (descricao) copia.log.push({ id: op.chave, em: r.em ? new Date(r.em).toISOString() : agora(), descricao });
      copia.revision = r.revisao;
      copia.atualizadoEm = agora();
      dados = copia;
      return { ok: true, dados };
    }
    return { ok: false, codigo: 'CONFLITO', erro: 'Outros aparelhos estão gravando ao mesmo tempo. Nada foi gravado: tente de novo.' };
  }

  async function atualizar(fn, descricao) {
    if (status !== 'ok') return { ok: false, codigo: 'RECUPERACAO', erro: 'Os dados da empresa não foram carregados. Recarregue a página.' };
    if (ocupado) return { ok: false, codigo: 'OCUPADO', erro: 'Aguarde: a operação anterior ainda está sendo gravada.' };
    ocupado = true; aoOcupar(true);
    try { return await emFila(() => executar(fn, descricao)); }
    catch (e) { return { ok: false, erro: 'Falha inesperada: ' + e.message }; }
    finally { ocupado = false; aoOcupar(false); }
  }

  // Confere a operação sem resposta assim que houver conexão (chamada pelo app ao voltar a rede e periodicamente).
  async function conferirPendencia() {
    if (!incerta || ocupado) return null;
    return emFila(async () => {
      const { descricao } = incerta || {};
      const r = await resolverIncerta();
      if (r?.codigo === 'SEM_CONEXAO') return null;
      return r ? { gravada: true, descricao } : { gravada: false, descricao };
    });
  }

  const exportar = () => JSON.stringify({ app: 'wburger', formato: 1, exportadoEm: agora(), origem: 'supabase', dados }, null, 2);
  const capacidade = () => ({ uso: 0, limite: null, pct: null, nivel: 'ok', fonte: 'supabase' });
  const naoSeAplica = () => ({ ok: false, codigo: 'MODO_REMOTO', erro: 'Com os dados no Supabase, restaurar um arquivo substituiria os dados de todos os aparelhos. Use Configurações → Migração.' });
  return {
    modo: 'supabase',
    carregar, atualizar, sincronizar, conferirPendencia, exportar,
    analisarBackup: (texto) => criarStore(criarMemoria()).analisarBackup(texto),
    restaurar: naoSeAplica, iniciarVazio: naoSeAplica,
    diagnostico: () => ({ chaves: [], total: 0, limiteEstimado: 1, copiasCorrompidas: 0, copiasRestauracao: 0, copiasMigracao: 0, schemaVersion: VERSAO_ESQUEMA, revision: dados?.revision, status, capacidade: capacidade() }),
    capacidade, medirCapacidade: capacidade, capacidadeDesatualizada: () => false,
    obter: () => dados, status: () => status, erro: () => erroCarga, aviso: () => null,
    versaoFutura: () => false, memoriaValida: () => false, brutoCorrompido: () => null,
    pendente: () => incerta, ocupada: () => ocupado,
    marcarBackup: () => atualizar((d) => { d.settings.ultimoBackup = agora(); }, 'Backup exportado'),
  };
}
