// Menu "Mais": telas que não cabem na barra inferior.
import { esc, fmtMoeda } from '../utils.js';
import { valorEstoque } from '../calculations/inventory.js';
import { rotuloPapel } from '../auth/permissoes.js';

export function mais(ctx, el) {
  const d = ctx.store.obter();
  const itens = [
    ['financeiro', 'Financeiro', 'Receitas, despesas, contas a pagar e receber.'],
    ['fornecedores', 'Fornecedores', 'Contatos e histórico de compras por fornecedor.'],
    ['relatorios', 'Relatórios', 'DRE, CMV, produtos mais vendidos e exportação.'],
    ['config', 'Configurações', 'Nome, tema, meta de CMV, backup e restauração.'],
    ['migracao', 'Migração para o Supabase', 'Levar os dados deste aparelho para o banco, conferir e ativar.'],
    ['usuarios', 'Usuários', 'Convidar pessoas, papéis e acessos da empresa.'],
    ['conta', 'Minha conta', 'Seu nome, seu papel e sair da conta.'],
  ].filter(([id]) => !ctx.podeAcessar || ctx.podeAcessar(id));
  const a = ctx.acesso;
  const verResumo = !ctx.pode || ctx.pode('resumo.financeiro');
  el.innerHTML = `<h1>Mais</h1>
    ${a ? `<p class="mut">${esc(a.perfil?.nome || a.usuario.email)} · ${esc(rotuloPapel(a.papel))} em ${esc(a.org.nome)}</p>` : ''}
    ${verResumo ? `<section class="card"><h2>Resumo</h2>
      <div class="item"><span>Valor em estoque</span><b>${fmtMoeda(valorEstoque(d.insumos))}</b></div>
      <div class="item"><span>Fornecedores ativos</span><b>${d.fornecedores.filter((f) => f.ativo).length}</b></div>
      <div class="item"><span>Lançamentos financeiros</span><b>${d.financeiro.filter((l) => !l.cancelado).length}</b></div>
      <div class="item"><span>Vendas registradas</span><b>${d.vendas.filter((v) => !v.cancelada).length}</b></div>
    </section>` : ''}
    <section class="card menu">${itens.map(([id, titulo, texto]) => `<a class="menu-item" href="#/${id}"><div><b>${esc(titulo)}</b><div class="mut">${esc(texto)}</div></div><span aria-hidden="true">›</span></a>`).join('')}</section>
    <p class="mut">${ctx.store.modo === 'supabase' ? 'Os dados da empresa ficam no Supabase e são os mesmos em todos os aparelhos.' : 'Dica: faça um backup toda semana em Configurações. Os dados de vendas, estoque e financeiro ainda ficam apenas neste aparelho; o login e os usuários ficam no Supabase.'}</p>`;
}
