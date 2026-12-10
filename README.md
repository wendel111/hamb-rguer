# W Burger v2 – Fase 2 (insumos e estoque)

Sistema de gestão da hamburgueria que roda no navegador, sem servidor e sem internet (depois da primeira abertura).
Os dados ficam no `localStorage` do navegador. **Não há sincronização entre aparelhos.**

## O que a Fase 2 acrescenta
Aba **Estoque** com: cadastro e edição de insumos (categoria, medida em g/ml/un, unidade de compra incluindo embalagem, estoque mínimo, arquivar sem perder histórico),
compras com custo médio ponderado, perdas e desperdícios, inventário físico com conferência antes de aplicar e histórico de movimentações com estorno.
Regras: todo estoque muda por uma movimentação rastreável; nada é apagado (erros viram estorno); estoque negativo só com autorização e justificativa registradas;
conversões antes dos cálculos; arredondamento só na tela. Os cálculos ficam em `js/calculations/` e são testados.
Ainda **não** há fornecedores, fichas técnicas, produção, vendas ou financeiro.

## O que a Fase 1 entrega
Estrutura de arquivos, tema azul e dourado (claro/escuro/automático), navegação, armazenamento central com validação e migração,
backup e restauração em JSON (com prévia e cópia automática), modo de recuperação para dados danificados, diagnóstico de armazenamento e PWA.
**Não inclui** insumos, estoque, fichas, vendas, financeiro ou relatórios (Fases 2 a 5).

## Como abrir
O app precisa ser servido por um endereço web (não funciona clicando duas vezes no `index.html`).
- **Teste no computador:** na pasta do projeto, rode `python3 -m http.server 8080` e abra `http://localhost:8080`.
- **Uso no celular (recomendado):** publique a pasta num serviço gratuito com HTTPS (GitHub Pages, Netlify ou Cloudflare Pages), abra o endereço no celular e use "Adicionar à tela inicial". A instalação como app exige HTTPS.

## Testes
Precisa do Node.js 20 ou mais novo. Na pasta do projeto: `node --test`
Os 36 testes cobrem armazenamento (persistência, dado corrompido, migração, backup, duas abas, armazenamento cheio) e estoque (conversões, custo médio, perdas, estoque insuficiente, estorno, duplicação, inventário, arquivar).

## Importante
- Limpar os dados do navegador apaga os dados do app. Baixe um backup toda semana e guarde o arquivo fora do celular.
- Ao mudar qualquer arquivo do app, aumente `VERSAO` em `sw.js`, senão o celular continua usando a versão antiga.
- Os dados ficam presos ao endereço onde o app foi aberto. Mudar de endereço = começar vazio (restaure um backup).
- Os dois apps de teste que você já abriu pelo Claude (financeiro e estoque) são independentes e não são alterados.

## Estrutura
`index.html`, `manifest.json`, `sw.js`, `css/styles.css`, `js/` (`app.js`, `router.js`, `storage.js`, `utils.js`, `modules/`, `calculations/`), `tests/`, `assets/icons/`.
