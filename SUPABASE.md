# Login do W Burger com Supabase

O login, as empresas e os usuários ficam no Supabase. Os dados de operação (vendas, estoque, cardápio, financeiro) ficam no `localStorage` de cada aparelho até o proprietário ativar o modo Supabase. Este arquivo trata do login; a migração dos dados está em [MIGRACAO-SUPABASE.md](MIGRACAO-SUPABASE.md).

## O que fica onde

| Onde | O quê |
|---|---|
| Supabase Auth | contas (e-mail e senha), confirmação de e-mail, recuperação de senha, sessões |
| Supabase PostgreSQL (com RLS) | `perfis`, `organizacoes`, `membros` (papel), `convites`, `eventos_acesso`, `configuracao_sistema` |
| Navegador | sessão do Supabase (`sb-wburger-auth`), dados do app (`wburger-data-v1`), a que empresa pertencem os dados deste aparelho (`wburger-vinculo-org`) |

O papel e a empresa de cada pessoa **sempre** vêm do banco, por relações verificadas pelo próprio Supabase. Nenhuma permissão vem do `localStorage`. O frontend esconde o que o papel não pode ver, mas **a proteção real é a do banco** (RLS e funções que conferem quem está chamando).

## Papéis

| Papel | Telas | Pode também |
|---|---|---|
| Proprietário (owner) | todas, incluindo Configurações e Usuários | convidar, mudar papéis, desativar pessoas, renomear a empresa |
| Gerente | Início, Estoque, Cardápio, Vender, Financeiro, Fornecedores, Relatórios | cancelar vendas e devolver valores |
| Estoque | Estoque (compras, perdas, inventário), Fornecedores | — |
| Caixa | Vender (e histórico) | — |

Todos têm **Mais → Minha conta** (nome, papel e sair).

---

## Passo a passo no painel do Supabase

### 1. Criar o projeto
1. Entre em <https://supabase.com/dashboard> e clique em **New project**.
2. Escolha um nome (ex.: `w-burger`), uma senha forte para o banco (guarde no seu gerenciador de senhas; o app não usa essa senha) e a região **South America (São Paulo)**.

### 2. Criar as tabelas e as regras de segurança
1. Menu **SQL Editor** → **New query**.
2. Abra o arquivo `supabase/migrations/20261211000100_auth_multiusuario.sql`, copie **todo** o conteúdo, cole e clique em **Run**.
3. Deve aparecer `Success. No rows returned`.

### 3. Conferir a segurança (RLS)
1. **SQL Editor** → **New query**.
2. Cole todo o conteúdo de `supabase/tests/rls_teste.sql` e clique em **Run**.
3. O resultado esperado é uma linha: **`OK: 45 verificações de segurança passaram`**.
   O teste cria usuários fictícios dentro de uma transação e desfaz tudo no final (`rollback`). Nada fica gravado. Se aparecer `FALHOU: ...`, copie a mensagem inteira.

### 4. Configurar o login por e-mail
Menu **Authentication**:
1. **Sign In / Providers → Email**: deixe **Enable Email provider** ligado e **Confirm email** **LIGADO**. Isso é obrigatório: convites e criação de empresa só funcionam com e-mail confirmado.
2. Se houver o campo **Minimum password length**, use **8**. O app também exige letras e números.
3. **URL Configuration**:
   - **Site URL**: o endereço onde o app vai rodar (ex.: `http://localhost:8080` para testes, ou o endereço publicado).
   - **Redirect URLs**: adicione cada endereço em que o app vai abrir, terminando com `/**`. Exemplo: `http://localhost:8080/**`. Os links de confirmação e de recuperação de senha só funcionam para endereços desta lista.

> **Limite de e-mails:** o serviço de e-mail embutido do Supabase serve só para testes: envia pouquíssimos e-mails por hora e **apenas para endereços de membros da sua conta Supabase**. Funcionários não recebem a confirmação por ele. Para uso real, configure um SMTP próprio em **Authentication → Emails → SMTP Settings**.

### 5. (Opcional, recomendado) Links que funcionam em qualquer aparelho
Por padrão, o link do e-mail só funciona **no mesmo navegador** em que a pessoa se cadastrou ou pediu a nova senha (fluxo PKCE). Para abrir o link no celular depois de se cadastrar no computador, troque os modelos em **Authentication → Emails → Templates**:
- **Confirm signup**: troque o link `{{ .ConfirmationURL }}` por
  `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email`
- **Reset Password**: troque o link `{{ .ConfirmationURL }}` por
  `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery`

O app aceita os dois formatos.

### 6. Copiar a URL e a chave pública
Menu **Project Settings → API Keys** (ou **Data API**):
- **Project URL**, algo como `https://abcdefghijkl.supabase.co`;
- a chave **anon** (aba *Legacy API keys*) ou a **publishable** (`sb_publishable_...`).

> ⚠️ **Nunca** copie a `service_role` nem uma chave `sb_secret_...`. Elas ignoram todas as regras de segurança. O app e o script recusam essas chaves.

---

## Configurar o app (no seu computador)

O projeto não usa Vite. As variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` ficam no `.env` e viram o arquivo `js/config.local.js`. Os dois arquivos estão no `.gitignore` e nunca vão para o Git.

1. Copie `.env.example` para `.env` e preencha:
   ```
   VITE_SUPABASE_URL=https://abcdefghijkl.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJhbGciOi...   (ou sb_publishable_...)
   ```
2. Gere a configuração:
   ```
   node scripts/gerar-config.mjs
   ```
   Sem Node instalado, dá para usar o Node embutido no VS Code (PowerShell):
   ```
   $env:ELECTRON_RUN_AS_NODE='1'; & "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe" scripts/gerar-config.mjs
   ```
3. Sirva a pasta (ex.: `python -m http.server 8080`) e abra `http://localhost:8080`.

Para publicar no GitHub Pages, siga o `PUBLICACAO.md`. Em outro servidor, envie também o `js/config.local.js` gerado. Ele contém só a URL e a chave **pública**. Isso é seguro **porque** o banco está protegido por RLS: a chave anon sozinha não lê nada sem login e sem ser membro da empresa.

---

## Primeiro usuário e primeira empresa
1. Abra o app → **Criar conta** → nome, e-mail e senha.
2. Abra o e-mail de confirmação e clique no link.
3. Volte ao app e **Entre**.
4. Na tela **Primeiro acesso**, digite o nome da hamburgueria → **Criar empresa**. Você vira o **Proprietário**.
5. Se este navegador já tinha dados do W Burger, o app pergunta se eles pertencem a esta empresa. Nada é apagado nem enviado.

Depois da primeira empresa, **o cadastro de novas empresas fica fechado**: quem criar conta não vira proprietário de nada e só entra por convite. Para liberar outra empresa (ex.: uma segunda loja com outro dono), rode no SQL Editor:
```sql
update public.configuracao_sistema set permitir_novas_organizacoes = true;
-- depois que a nova empresa for criada, feche de novo:
update public.configuracao_sistema set permitir_novas_organizacoes = false;
```

## Adicionar funcionários
1. Proprietário: **Mais → Usuários → Convidar** → e-mail e papel (Gerente, Estoque ou Caixa) → **Criar convite**.
2. O funcionário abre o app, **cria a conta com o mesmo e-mail**, confirma o e-mail e entra.
3. Na primeira tela aparece o convite. Ele toca em **Aceitar** e entra com o papel definido.

O convite vale 7 dias e pode ser cancelado. Um convite nunca dá o papel de Proprietário. Só o proprietário muda papéis ou desativa alguém, e a empresa nunca fica sem um proprietário ativo.

---

## Roteiro de teste do login
| # | Teste | Como fazer | Esperado |
|---|---|---|---|
| 1 | Cadastro | Criar conta | mensagem pedindo para confirmar o e-mail |
| 2 | Login válido | entrar após confirmar | tela de primeiro acesso ou o app |
| 3 | Senha errada | entrar com senha errada | “E-mail ou senha incorretos.” |
| 4 | Logout | Mais → Minha conta → Sair | volta ao login |
| 5 | Sessão após recarregar | F5 depois de entrar | continua logado |
| 6 | Recuperar senha | Esqueci minha senha → link do e-mail | tela “Criar nova senha” e depois o app |
| 7 | Sem login | abrir `#/financeiro` deslogado | tela de login |
| 8 | Sem empresa | conta nova sem convite (cadastro de empresas fechado) | “Você ainda não faz parte de nenhuma empresa” |
| 9 | Papéis | convidar Caixa e Estoque e entrar com cada um | só as telas do papel |
| 10 | Outra empresa | `rls_teste.sql` | 45 verificações OK |
| 11 | Mudança indevida de permissão | `rls_teste.sql` (caixa tentando virar owner, editar `membros`, aceitar convite alheio) | recusado |
| 12 | Celular e computador | abrir nos dois | telas ajustadas |

## Se algo der errado
- **“Login ainda não configurado”**: falta `js/config.local.js`. Refaça o passo *Configurar o app*.
- **“Confirme seu e-mail antes de entrar”**: abra o link de confirmação (veja também o spam).
- **Link do e-mail abre e diz que expirou**: peça outro. Se abriu em outro navegador, faça o passo 5.
- **“Sem conexão com o servidor”**: o login precisa de internet. Os dados do aparelho continuam guardados.
- **“Dados de outra empresa”**: este navegador guarda dados de outra empresa. Eles não são abertos nem apagados. Entre com uma conta daquela empresa ou use outro navegador.
