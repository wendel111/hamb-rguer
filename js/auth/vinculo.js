// No modo local, os dados operacionais (vendas, estoque, financeiro) ficam no localStorage deste aparelho.
// Para não misturar empresas no mesmo navegador, o aparelho guarda a qual organização os dados locais pertencem.
// Isto é uma TRAVA de interface (nunca concede permissão): o papel e a organização vêm do banco.
// Nada é apagado: se os dados forem de outra empresa, o acesso a eles é recusado e eles continuam intactos.
import { CHAVE } from '../storage.js';
import { pode } from './permissoes.js';

export const CHAVE_VINCULO = 'wburger-vinculo-org';

export function lerVinculo(storage) {
  try {
    const v = JSON.parse(storage.getItem(CHAVE_VINCULO) || 'null');
    return v && typeof v.orgId === 'string' ? v : null;
  } catch { return null; }
}

export function gravarVinculo(storage, { orgId, orgNome, usuarioId }) {
  storage.setItem(CHAVE_VINCULO, JSON.stringify({ orgId, orgNome, vinculadoPor: usuarioId, em: new Date().toISOString() }));
}

// Há dados do W Burger neste aparelho? Arquivo danificado conta como "tem dados" (nunca é tratado como vazio).
export function temDadosLocais(storage) {
  const bruto = storage.getItem(CHAVE);
  if (bruto == null) return false;
  try {
    const d = JSON.parse(bruto);
    return ['insumos', 'fichas', 'produtos', 'producoes', 'movimentos', 'vendas', 'fornecedores', 'financeiro'].some((c) => Array.isArray(d?.[c]) && d[c].length > 0);
  } catch { return true; }
}

// ok | vincular_automatico | pedir_confirmacao | aguardar_responsavel | outra_organizacao
export function decidirVinculo({ vinculo, orgId, papel, haDados }) {
  if (vinculo) return vinculo.orgId === orgId ? 'ok' : 'outra_organizacao';
  if (!haDados) return 'vincular_automatico';
  return pode(papel, 'dados.vincular') ? 'pedir_confirmacao' : 'aguardar_responsavel';
}
