import { useState } from 'react';
import { ArrowRight, ImageOff, Instagram } from 'lucide-react';
import { empresa } from '../lib/empresa';
import Lightbox from './Lightbox';

// Aba Galeria da cliente: fotos dos trabalhos que a administradora sobe no painel (aba Fotos, vêm do banco).
// O bloco do Instagram só aparece quando src/config/empresa.js tem instagram configurado.
// Toque numa foto amplia em tela cheia dentro do app (zoom e arrastar).
export default function Galeria({ photos = [], onBook }) {
  const [viewer, setViewer] = useState(null); // índice da foto aberta no visualizador
  const { instagramUrl: INSTAGRAM_URL, instagramUsuario: INSTAGRAM_USUARIO } = empresa;

  return (
    <div className="space-y-6">
      {INSTAGRAM_URL && (
        <section className="hero hero-photo rounded-[2rem] p-6 text-center shadow-lift">
          <span className="orb -right-10 -top-10 h-36 w-36 bg-acento-400/30" />
          <div className="relative">
            <p className="mt-4 font-display text-2xl italic">@{INSTAGRAM_USUARIO}</p>
            <p className="mx-auto mt-2 max-w-[18rem] text-sm text-white/80">Acompanhe as novidades e inspire-se para o seu próximo horário.</p>
            <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer"
              className="mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-white px-6 py-3 text-sm font-semibold text-brand-900 shadow-soft transition hover:-translate-y-0.5">
              <Instagram size={18} aria-hidden="true" /> Seguir no Instagram
            </a>
          </div>
        </section>
      )}

      <section>
        <div className="mb-3 flex items-end justify-between">
          <h2 className="text-xl text-brand-900">Trabalhos recentes</h2>
          {INSTAGRAM_URL && <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-brand-700 underline underline-offset-2">ver todos</a>}
        </div>
        {photos.length > 0 ? (
          <div className="grid grid-cols-3 gap-1.5">
            {photos.map((src, i) => (
              <button key={src} type="button" onClick={() => setViewer(i)} aria-label={`Ampliar trabalho ${i + 1}`}
                className="group relative block aspect-[3/4] w-full cursor-zoom-in overflow-hidden rounded-2xl bg-brand-50 ring-1 ring-brand-100 transition duration-200 hover:shadow-soft">
                <img src={src} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
              </button>
            ))}
          </div>
        ) : (
          <div className="card flex flex-col items-center py-8 text-center">
            <ImageOff size={32} className="text-brand-300" aria-hidden="true" />
            <p className="mt-2 text-sm text-texto-800">Em breve, fotos dos nossos trabalhos por aqui.</p>
          </div>
        )}
      </section>

      {viewer !== null && <Lightbox photos={photos} index={viewer} onClose={() => setViewer(null)} />}

      <button onClick={onBook} className="card flex w-full items-center justify-between !p-4 text-left transition hover:-translate-y-0.5 hover:shadow-lift">
        <span>
          <span className="block text-sm font-semibold text-texto-900">Gostou de algum trabalho?</span>
          <span className="block text-xs text-brand-700">Reserve seu horário agora</span>
        </span>
        <span className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-brand-900 to-brand-500 text-white"><ArrowRight size={18} aria-hidden="true" /></span>
      </button>
    </div>
  );
}
