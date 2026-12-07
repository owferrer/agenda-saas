// Nomes das chaves gravadas no navegador (localStorage / sessionStorage).
// Prefixo genérico "agenda-" em todo o app; use sempre estas constantes para ler e gravar.
// O cache do service worker (public/sw.js) segue o mesmo prefixo: "agenda-sw-v2".
export const CHAVES = {
  cliente: 'agenda-cliente', // cliente logada (id, nome, telefone e token de sessão)
  demoDb: 'agenda-demo-db', // banco local do modo demo
  demoAdmin: 'agenda-demo-admin', // sessão da administradora no modo demo (sessionStorage)
  demoGaleria: 'agenda-demo-galeria', // fotos da galeria no modo demo
  instalarFechado: 'agenda-install-dismissed', // convite de instalação fechado nesta visita (sessionStorage)
};
