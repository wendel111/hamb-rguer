// Cadastro de fornecedores. Compras podem ser vinculadas a um fornecedor no módulo Estoque.
import { uid, agora } from '../utils.js';

const erro = (msg) => new Error(msg);
export const acharFornecedor = (dados, id) => {
  const f = dados.fornecedores.find((x) => x.id === id);
  if (!f) throw erro('Fornecedor não encontrado.');
  return f;
};

function normalizar(f) {
  const nome = String(f.nome || '').trim();
  if (!nome) throw erro('Digite o nome do fornecedor.');
  const email = String(f.email || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw erro('O e-mail do fornecedor não parece válido.');
  return {
    nome, contato: String(f.contato || '').trim(), telefone: String(f.telefone || '').trim(),
    email, cnpj: String(f.cnpj || '').trim(), observacoes: String(f.observacoes || '').trim(),
  };
}

export function criarFornecedor(dados, f) {
  const v = normalizar(f);
  if (dados.fornecedores.some((x) => x.ativo && x.nome.toLowerCase() === v.nome.toLowerCase())) throw erro(`Já existe um fornecedor ativo chamado "${v.nome}".`);
  const fornecedor = { id: uid(), ...v, ativo: true, criadoEm: agora() };
  dados.fornecedores.push(fornecedor);
  return fornecedor;
}

export function editarFornecedor(dados, id, f) {
  const fornecedor = acharFornecedor(dados, id);
  const v = normalizar(f);
  if (dados.fornecedores.some((x) => x.id !== id && x.ativo && x.nome.toLowerCase() === v.nome.toLowerCase())) throw erro(`Já existe um fornecedor ativo chamado "${v.nome}".`);
  Object.assign(fornecedor, v);
  return fornecedor;
}

export function definirFornecedorAtivo(dados, id, ativo) {
  const fornecedor = acharFornecedor(dados, id);
  if (ativo && dados.fornecedores.some((x) => x.id !== id && x.ativo && x.nome.toLowerCase() === fornecedor.nome.toLowerCase())) throw erro('Já existe outro fornecedor ativo com este nome.');
  fornecedor.ativo = ativo;
  return fornecedor;
}

export const comprasDoFornecedor = (dados, fornecedorId) =>
  dados.movimentos.filter((m) => m.tipo === 'compra' && m.fornecedorId === fornecedorId && !m.estornadoPor);
