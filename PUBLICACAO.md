# Publicar o W Burger

Endereço: `https://wendel111.github.io/hamb-rguer/`

A cada envio para a `main`, o GitHub roda os testes, monta o site só com os arquivos do app e publica. Se algum passo falhar, o site que está no ar continua como está. O processo está em `.github/workflows/publicar.yml` e a montagem em `scripts/montar-site.mjs`.

**Faça os passos 1 a 3 antes do primeiro envio para a `main`.**

## 1. Cadastrar a configuração no GitHub
No repositório: **Settings → Secrets and variables → Actions → aba Variables → New repository variable**. Crie duas, com os mesmos valores do seu arquivo `.env`:

| Nome | Valor |
|---|---|
| `VITE_SUPABASE_URL` | `https://SEU-PROJETO.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | a chave **pública** (`sb_publishable_...` ou `anon`) |

Esses dois valores ficam visíveis para quem abrir o site. Isso é esperado: quem protege os dados são o login e as regras RLS do banco.

> Nunca cadastre a `service_role` nem uma chave `sb_secret_...`. A montagem recusa as duas.

## 2. Trocar a origem do Pages
**Settings → Pages → Build and deployment → Source: GitHub Actions**.

## 3. Liberar o endereço no Supabase
**Authentication → URL Configuration**:
- **Site URL**: `https://wendel111.github.io/hamb-rguer/`
- **Redirect URLs**: adicione `https://wendel111.github.io/hamb-rguer/**` e mantenha a de `http://localhost:8080`.

Sem isso, os links de confirmação e de recuperação de senha não voltam para o app.

## 4. Publicar
Envie a versão para a `main` e acompanhe na aba **Actions**, em *Publicar o app*. Para publicar de novo sem mudar o código, use **Run workflow** nessa mesma tela.

Ao alterar qualquer arquivo do app, aumente o número de `VERSAO` em `sw.js`.

## 5. Conferir
1. Abra o endereço. Quem já usava a versão antiga ainda a verá uma vez: **feche, abra de novo e só lance dados depois que aparecer a tela de login**.
2. Entre e confira se *Mais → Migração para o Supabase* mostra "A empresa opera no Supabase".
3. Faça um cadastro verdadeiro no computador e veja se ele aparece no celular.

## Se algo der errado
- **A publicação falhou:** abra a execução em *Actions* e leia o passo em vermelho. "Configuração recusada" indica problema no passo 1.
- **O app publicado tem um defeito:** corrija e publique de novo, ou desfaça só a última mudança com `git revert`. **Não volte para a versão anterior ao Supabase:** ela grava só no aparelho e não enxerga os dados da empresa.

## Limites conhecidos
- Todos os projetos em `wendel111.github.io` dividem o mesmo armazenamento do navegador. Antes de incluir funcionários, use um domínio próprio para o W Burger.
- Funcionários só recebem e-mail de confirmação com um SMTP próprio configurado no Supabase (veja `SUPABASE.md`).
