// Papéis e o que cada um vê no app. O papel vem SEMPRE do banco (tabela membros, protegida por RLS),
// nunca do localStorage. Isto aqui só decide o que a interface mostra; a proteção real dos dados da
// organização está nas políticas do Supabase.

export const PAPEIS = {
  owner: { rotulo: 'Proprietário', descricao: 'Acesso completo e gestão da empresa e dos usuários.' },
  gerente: { rotulo: 'Gerente', descricao: 'Vendas, cardápio, estoque, financeiro e relatórios.' },
  estoque: { rotulo: 'Estoque', descricao: 'Compras, estoque, perdas, inventário e fornecedores.' },
  caixa: { rotulo: 'Caixa', descricao: 'Registrar vendas e consultar o histórico do caixa.' },
};

const ROTAS = {
  owner: ['inicio', 'estoque', 'cardapio', 'vender', 'mais', 'financeiro', 'fornecedores', 'relatorios', 'config', 'migracao', 'conta', 'usuarios'],
  gerente: ['inicio', 'estoque', 'cardapio', 'vender', 'mais', 'financeiro', 'fornecedores', 'relatorios', 'conta'],
  estoque: ['estoque', 'mais', 'fornecedores', 'conta'],
  caixa: ['vender', 'mais', 'conta'],
};

const ACOES = {
  'vendas.cancelar': ['owner', 'gerente'],
  'vendas.devolver': ['owner', 'gerente'],
  'usuarios.gerenciar': ['owner'],
  'empresa.renomear': ['owner'],
  'dados.migrar': ['owner'],
  'dados.vincular': ['owner', 'gerente'],
  'resumo.financeiro': ['owner', 'gerente'],
};

export const papelValido = (papel) => Object.prototype.hasOwnProperty.call(PAPEIS, papel);
export const podeAcessar = (papel, rota) => papelValido(papel) && ROTAS[papel].includes(rota);
export const pode = (papel, acao) => papelValido(papel) && (ACOES[acao] || []).includes(papel);
export const rotuloPapel = (papel) => PAPEIS[papel]?.rotulo || 'Sem acesso';
export const rotasDoPapel = (papel) => (papelValido(papel) ? [...ROTAS[papel]] : []);
