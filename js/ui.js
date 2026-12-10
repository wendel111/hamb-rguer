// Pequenos componentes de interface reutilizados pelos módulos.
import { esc } from './utils.js';

export const vazio = (titulo, texto) =>
  `<section class="card vazio"><h2>${esc(titulo)}</h2><p class="mut">${esc(texto)}</p></section>`;

export const kpi = (rotulo, valor, detalhe = '', classe = '') =>
  `<div class="kpi ${classe}"><span>${esc(rotulo)}</span><b>${valor}</b>${detalhe ? `<small>${detalhe}</small>` : ''}</div>`;

export const opcoes = (lista, atual, vazioTexto = '') =>
  (lista.length ? lista.map((x) => {
    const valor = Array.isArray(x) ? x[0] : x;
    const texto = Array.isArray(x) ? x[1] : x;
    return `<option value="${esc(valor)}" ${String(valor) === String(atual) ? 'selected' : ''}>${esc(texto)}</option>`;
  }).join('') : `<option value="">${esc(vazioTexto)}</option>`);

export const badge = (texto, classe = '') => `<span class="badge ${classe}">${esc(texto)}</span>`;

export const secao = (titulo, conteudo, extra = '') =>
  `<section class="card"><h2>${esc(titulo)}</h2>${extra}${conteudo}</section>`;

export const campo = (id, rotulo, valor = '', attrs = '') =>
  `<label for="${id}">${esc(rotulo)}</label><input id="${id}" value="${esc(valor)}" ${attrs}>`;

// Pede dois toques para ações destrutivas, sem usar window.confirm (que é feio no celular).
export function confirmarDuplo(botao, textoConfirmacao, aoConfirmar) {
  let pronto = false;
  let timer = null;
  botao.addEventListener('click', () => {
    if (!pronto) {
      pronto = true;
      botao.dataset.original = botao.textContent;
      botao.textContent = textoConfirmacao;
      botao.classList.add('perigo');
      timer = setTimeout(() => {
        pronto = false;
        botao.textContent = botao.dataset.original;
        botao.classList.remove('perigo');
      }, 5000);
      return;
    }
    clearTimeout(timer);
    aoConfirmar();
  });
}

// Cabeçalho de período usado em relatórios. Devolve { de, ate } a partir dos campos.
export const periodos = () => [
  ['mes', 'Este mês'], ['30', 'Últimos 30 dias'], ['7', 'Últimos 7 dias'], ['hoje', 'Hoje'], ['tudo', 'Tudo'], ['custom', 'Escolher datas'],
];
