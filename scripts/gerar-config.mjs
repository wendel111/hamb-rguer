// Gera js/config.local.js a partir do .env (o projeto não usa Vite, então as variáveis VITE_* são lidas aqui).
// Uso: node scripts/gerar-config.mjs        Recusa a chave service_role / secret.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarConfig } from '../js/auth/config.js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arqEnv = path.join(raiz, '.env');
if (!fs.existsSync(arqEnv)) { console.error('Arquivo .env não encontrado. Copie .env.example para .env e preencha.'); process.exit(1); }

const env = {};
for (const linha of fs.readFileSync(arqEnv, 'utf8').split(/\r?\n/)) {
  const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const v = validarConfig({ url: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY });
if (!v.ok) { console.error('Configuração recusada: ' + v.erro); process.exit(1); }

const destino = path.join(raiz, 'js', 'config.local.js');
fs.writeFileSync(destino, `// Gerado por scripts/gerar-config.mjs a partir do .env. NÃO versionar (está no .gitignore).
// Contém só a URL e a chave PÚBLICA (anon) do Supabase; a segurança dos dados fica nas políticas RLS.
export default ${JSON.stringify({ url: v.url, anonKey: v.anonKey }, null, 2)};
`);
console.log('js/config.local.js gerado para', v.url);
