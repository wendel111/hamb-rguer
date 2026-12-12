// Monta a pasta _site com SÓ o que o navegador precisa, mais a configuração pública do Supabase.
// Testes, SQL, documentos e o .env ficam de fora. Usado pela publicação automática (.github/workflows/publicar.yml).
// Uso: VITE_SUPABASE_URL=... VITE_SUPABASE_ANON_KEY=... node scripts/montar-site.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarConfig } from '../js/auth/config.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ITENS = ['index.html', 'manifest.json', 'sw.js', 'css', 'js', 'assets', 'vendor'];

export function montarSite({ url, anonKey, raiz = RAIZ, destino = path.join(RAIZ, '_site') }) {
  // Valida antes de mexer em qualquer arquivo: sem configuração boa, o site atual continua como está.
  const v = validarConfig({ url, anonKey });
  if (!v.ok) throw new Error('Configuração recusada: ' + v.erro);

  fs.rmSync(destino, { recursive: true, force: true });
  fs.mkdirSync(destino, { recursive: true });
  for (const item of ITENS) {
    fs.cpSync(path.join(raiz, item), path.join(destino, item), {
      recursive: true,
      filter: (origem) => path.basename(origem) !== 'config.local.js', // nunca leva a configuração de um computador
    });
  }
  fs.writeFileSync(path.join(destino, 'js', 'config.local.js'),
    `// Gerado na publicação. Contém só a URL e a chave PÚBLICA; a segurança dos dados fica nas políticas RLS.\nexport default ${JSON.stringify({ url: v.url, anonKey: v.anonKey }, null, 2)};\n`);

  // Um arquivo faltando na lista do service worker impediria a atualização do app nos aparelhos.
  const sw = fs.readFileSync(path.join(destino, 'sw.js'), 'utf8');
  const lista = [...sw.matchAll(/'(\.\/[^']+)'/g)].map((m) => m[1]);
  const faltando = lista.filter((f) => !fs.existsSync(path.join(destino, f)));
  if (!lista.length || faltando.length) throw new Error('Arquivos do sw.js ausentes no site: ' + (faltando.join(', ') || 'lista vazia'));
  return { destino, arquivosDoSw: lista.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = montarSite({ url: process.env.VITE_SUPABASE_URL, anonKey: process.env.VITE_SUPABASE_ANON_KEY });
    console.log(`Site montado em _site (${r.arquivosDoSw} arquivos do app conferidos).`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
