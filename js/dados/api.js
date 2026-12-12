// Chamadas ao banco dos dados operacionais. Separa "o servidor recusou" (nada foi gravado) de
// "não houve resposta" (não dá para saber se gravou): a store trata cada caso de um jeito.
import { obterCliente } from '../auth/cliente.js';
import { traduzirErro } from '../auth/servico.js';

export class ErroApi extends Error {
  constructor(msg, { codigo = null, semResposta = false } = {}) { super(msg); this.code = codigo; this.semResposta = semResposta; }
}

// Códigos do PostgREST (PGRST…) e do PostgreSQL (5 caracteres) são respostas definitivas: a transação foi desfeita.
export const respostaDefinitiva = (erro) => /^(PGRST\w+|[0-9A-Z]{5})$/.test(String(erro?.code || ''));

async function rpc(nome, args) {
  let r;
  try { r = await obterCliente().rpc(nome, args); }
  catch (e) { throw new ErroApi(traduzirErro(e), { semResposta: true }); }
  if (r.error) throw new ErroApi(traduzirErro(r.error), { codigo: r.error.code || null, semResposta: !respostaDefinitiva(r.error) });
  return r.data;
}

// A migration dos dados operacionais ainda não foi aplicada neste projeto Supabase.
export const semMigracao = (e) => e?.code === 'PGRST202' || e?.code === '42883';

export const criarApi = (orgId) => ({
  carregar: (desde = -1) => rpc('carregar_dados', { p_org: orgId, p_desde: desde }),
  aplicar: ({ chave, revisao, descricao, mudancas }) => rpc('aplicar_operacao', { p_org: orgId, p_chave: chave, p_revisao: revisao, p_descricao: descricao, p_mudancas: mudancas }),
  registrada: (chave) => rpc('operacao_registrada', { p_org: orgId, p_chave: chave }),
  importar: ({ origem, dados, atualizar }) => rpc('importar_dados', { p_org: orgId, p_origem: origem, p_dados: dados, p_atualizar: !!atualizar }),
  conciliar: ({ importacao, aprovada, relatorio }) => rpc('registrar_conciliacao', { p_org: orgId, p_importacao: importacao, p_aprovada: aprovada, p_relatorio: relatorio }),
  // Voltar ao local exige a revisão copiada: o banco recusa se outro aparelho gravou depois da cópia.
  definirFonte: (fonte, { inicioVazio = false, revisao = null } = {}) => rpc('definir_fonte_dados', { p_org: orgId, p_fonte: fonte, p_inicio_vazio: inicioVazio, p_revisao: revisao }),
});

// Onde esta empresa opera: 'local' (cada aparelho) ou 'supabase'. Decidido no banco, nunca no aparelho.
// Sem resposta do servidor o app NÃO abre no modo local: gravar nos dois lugares faria os dados divergirem.
export async function lerFonte(orgId) {
  const r = await obterCliente().from('configuracoes').select('fonte, revisao').eq('organizacao_id', orgId).maybeSingle();
  if (r.error) {
    if (r.error.code === 'PGRST205' || r.error.code === '42P01') return { fonte: 'local', disponivel: false, revisao: 0 };
    throw new ErroApi(traduzirErro(r.error), { codigo: r.error.code || null, semResposta: !respostaDefinitiva(r.error) });
  }
  return { fonte: r.data?.fonte || 'local', disponivel: true, revisao: r.data?.revisao || 0 };
}
