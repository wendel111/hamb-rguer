// Única porta de entrada para o Supabase no app. As telas usam servico.js, nunca o cliente direto.
// O SDK oficial (vendor/supabase) é carregado por <script> em index.html e expõe window.supabase.
let cliente = null;

export function criarCliente({ url, anonKey }) {
  const sdk = globalThis.supabase;
  if (!sdk?.createClient) throw new Error('A biblioteca do Supabase não carregou. Verifique a conexão e recarregue a página.');
  cliente = sdk.createClient(url, anonKey, {
    auth: {
      persistSession: true,      // a sessão sobrevive a recarregar a página
      autoRefreshToken: true,    // renova o token antes de expirar
      detectSessionInUrl: true,  // links de confirmação e recuperação (?code=)
      flowType: 'pkce',          // usa ?code= em vez de #access_token (não conflita com as rotas #/)
      storageKey: 'sb-wburger-auth',
    },
  });
  return cliente;
}

export function obterCliente() {
  if (!cliente) throw new Error('Supabase ainda não foi iniciado.');
  return cliente;
}
