import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { api, LIMITE_FOTOS, MAX_FOTOS_CLIENTE } from '../../lib/api';
import { compressImage } from '../../lib/photos';
import Lightbox from '../Lightbox';

const MSG_LIMITE_FOTOS = 'Esta cliente já tem 10 fotos. Exclua uma para enviar outra.';

// Administradora sobe fotos dos trabalhos novos. Destino padrão: "Galeria da empresa" (aparecem na aba
// Galeria das clientes). Opcionalmente a foto vai para uma cliente: até 10 por cliente (migration-20),
// e essas fotos não aparecem na aba Galeria.
// Tocar numa foto amplia em tela cheia dentro do app (zoom e arrastar), sem abrir outra aba.
export default function AdminGallery() {
  const [clients, setClients] = useState([]);
  const [target, setTarget] = useState(''); // '' = galeria da empresa; senão, id da cliente
  const [list, setList] = useState(null);
  const [viewer, setViewer] = useState(null); // índice da foto aberta no visualizador
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [err, setErr] = useState('');

  const req = useRef(0); // ignora respostas de um destino que já foi trocado
  const load = (dest = target) => {
    const n = ++req.current;
    setList(null);
    return (dest ? api.listClientPhotos(dest) : api.listGallery())
      .then((rows) => { if (n === req.current) setList(rows); })
      .catch((e) => { if (n === req.current) { setList([]); setErr(e.message); } });
  };
  useEffect(() => {
    api.adminClients()
      .then((rows) => setClients([...rows].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))))
      .catch(() => {});
  }, []);
  useEffect(() => { setErr(''); setViewer(null); load(target); }, [target]);

  const count = list ? list.length : 0;
  const full = !!target && list !== null && count >= MAX_FOTOS_CLIENTE;

  const upload = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    setErr('');
    if (target && count >= MAX_FOTOS_CLIENTE) return setErr(MSG_LIMITE_FOTOS);
    const room = target ? MAX_FOTOS_CLIENTE - count : files.length;
    const toSend = files.slice(0, room);
    setBusy(true);
    let sent = 0;
    try {
      for (const file of toSend) {
        setProgress(`Enviando ${sent + 1} de ${toSend.length}…`);
        const blob = await compressImage(file);
        await api.addGalleryPhoto(blob, target || null);
        sent += 1;
      }
      if (toSend.length < files.length) setErr(`${sent} de ${files.length} foto(s) enviadas. ${MSG_LIMITE_FOTOS}`);
    } catch (e2) {
      const msg = e2.message === LIMITE_FOTOS ? MSG_LIMITE_FOTOS : e2.message;
      setErr(`${sent} de ${files.length} foto(s) enviadas. ${msg}`);
    } finally {
      setBusy(false);
      setProgress('');
      load();
    }
  };

  const remove = async (p) => {
    if (!window.confirm(target ? 'Remover esta foto da cliente?' : 'Remover esta foto da aba Galeria?')) return;
    setErr('');
    try {
      await api.deleteGalleryPhoto(p.id, p.path);
      load();
    } catch (e) {
      setErr(e.message);
    }
  };

  const clientName = clients.find((c) => c.id === target)?.name;

  return (
    <div className="space-y-4">
      <div className="card">
        <p className="text-sm font-semibold text-texto-900">Galeria de fotos</p>
        <p className="mt-1 text-xs text-texto-800/80">A galeria da empresa aparece na aba Galeria das clientes. Você também pode enviar a foto para uma cliente (até {MAX_FOTOS_CLIENTE} por cliente); essas não aparecem na aba Galeria. Não use fotos com pessoas identificáveis sem autorização.</p>

        <label className="mt-3 block text-xs font-semibold text-brand-900" htmlFor="galeria-destino">Enviar para</label>
        <select id="galeria-destino" className="input mt-1 !py-2" value={target} disabled={busy} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Galeria da empresa</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {target && list !== null && (
          <p className={`mt-2 text-xs font-semibold ${full ? 'text-red-700' : 'text-brand-700'}`}>{count} de {MAX_FOTOS_CLIENTE} fotos</p>
        )}
        {full && <p className="mt-1 text-xs text-red-700">{MSG_LIMITE_FOTOS}</p>}

        <label className={`mt-3 flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-brand-900 via-brand-700 to-brand-500 px-5 py-3 text-sm font-semibold text-white shadow-glow ${busy || full ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
          <ImagePlus size={18} aria-hidden="true" />
          {busy ? progress : target ? 'Adicionar fotos da cliente' : 'Adicionar fotos'}
          <input type="file" accept="image/*" multiple className="sr-only" disabled={busy || full || list === null} onChange={upload} />
        </label>
        {err && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
      </div>

      {list === null && <p className="text-center text-sm text-texto-800/70">Carregando…</p>}
      {list && list.length === 0 && (
        <p className="text-center text-sm text-texto-800/70">
          {target
            ? `${clientName || 'Esta cliente'} ainda não tem fotos.`
            : 'Nenhuma foto enviada ainda. Enquanto a galeria estiver vazia, a aba Galeria fica escondida para as clientes (a menos que o Instagram esteja configurado).'}
        </p>
      )}
      {list && list.length > 0 && (
        <div className="grid grid-cols-3 gap-1.5">
          {list.map((p, i) => (
            <div key={p.id} className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-brand-50 ring-1 ring-brand-100">
              <button type="button" onClick={() => setViewer(i)} aria-label={`Ampliar foto ${i + 1}`} className="block h-full w-full cursor-zoom-in">
                <img src={p.url} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
              <button onClick={() => remove(p)} aria-label="Remover foto"
                className="absolute right-1.5 top-1.5 grid h-9 w-9 place-items-center rounded-full bg-white/90 text-red-600 shadow-soft transition hover:bg-white">
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {viewer !== null && list && list.length > 0 && (
        <Lightbox photos={list} index={viewer} onClose={() => setViewer(null)} />
      )}
    </div>
  );
}
