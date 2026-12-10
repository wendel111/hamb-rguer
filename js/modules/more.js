// Menu "Mais": telas que não cabem na barra inferior.
import { esc, fmtMoeda } from '../utils.js';
import { valorEstoque } from '../calculations/inventory.js';

export function mais(ctx, el) {
  const d = ctx.store.obter();
  const itens = [
    ['financeiro', 'Financeiro', 'Receitas, despesas, contas a pagar e receber.'],
    ['fornecedores', 'Fornecedores', 'Contatos e histórico de compras por fornecedor.'],
    ['relatorios', 'Relatórios', 'DRE, CMV, produtos mais vendidos e exportação.'],
    ['config', 'Configurações', 'Nome, tema, meta de CMV, backup e restauração.'],
  ];
  el.innerHTML = `<h1>Mais</h1>
    <section class="card"><h2>Resumo</h2>
      <div class="item"><span>Valor em estoque</span><b>${fmtMoeda(valorEstoque(d.insumos))}</b></div>
      <div class="item"><span>Fornecedores ativos</span><b>${d.fornecedores.filter((f) => f.ativo).length}</b></div>
      <div class="item"><span>Lançamentos financeiros</span><b>${d.financeiro.filter((l) => !l.cancelado).length}</b></div>
      <div class="item"><span>Vendas registradas</span><b>${d.vendas.filter((v) => !v.cancelada).length}</b></div>
    </section>
    <section class="card menu">${itens.map(([id, titulo, texto]) => `<a class="menu-item" href="#/${id}"><div><b>${esc(titulo)}</b><div class="mut">${esc(texto)}</div></div><span aria-hidden="true">›</span></a>`).join('')}</section>
    <p class="mut">Dica: faça um backup toda semana em Configurações. Os dados ficam apenas neste aparelho.</p>`;
}
