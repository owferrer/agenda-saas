import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';

const MIN = 1;
const MAX = 4;
const STEP = 1.5; // quanto cada toque em + ou − amplia/reduz
const DOUBLE = 2.5; // zoom do duplo toque / duplo clique
const MARGIN = 16; // margem da foto até a borda da tela
const NORMAL = { s: 1, x: 0, y: 0, anim: false };

const srcOf = (p) => (typeof p === 'string' ? p : p?.url);

// Visualizador de fotos em tela cheia, dentro do próprio app (nunca abre outra aba).
// Zoom: botões + e −, roda do mouse e pinça com dois dedos. Ampliada, a foto pode ser arrastada.
// Duplo toque / duplo clique alterna entre tamanho normal e ampliado. Setas (ou deslizar para o lado) trocam de foto.
// Fecha no X, na tecla Esc ou tocando fora da foto.
// photos: lista de URLs (texto) ou de objetos com { url }. index: foto aberta. onClose: fecha o visualizador.
export default function Lightbox({ photos, index = 0, onClose }) {
  const count = photos?.length || 0;
  const [current, setCurrent] = useState(index);
  const [view, setView] = useState(NORMAL);
  const [fit, setFit] = useState(null);
  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const closeRef = useRef(null);
  const viewRef = useRef(NORMAL);
  const closeCb = useRef(onClose);
  closeCb.current = onClose;
  const gesture = useRef({ pointers: new Map() });

  const at = count ? Math.min(Math.max(current, 0), count - 1) : 0;
  const src = count ? srcOf(photos[at]) : '';
  const many = count > 1;

  const apply = (v) => {
    viewRef.current = v;
    setView(v);
  };

  // limita o zoom e o arraste para a foto não sumir da tela
  const clamp = (s, x, y) => {
    const stage = stageRef.current;
    const img = imgRef.current;
    const scale = Math.min(MAX, Math.max(MIN, s));
    if (!stage || !img || scale <= MIN) return { s: MIN, x: 0, y: 0 };
    const mx = Math.max(0, (img.offsetWidth * scale - stage.clientWidth) / 2);
    const my = Math.max(0, (img.offsetHeight * scale - stage.clientHeight) / 2);
    return { s: scale, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };

  // distância de um ponto da tela até o centro da área da foto (sem ponto: o próprio centro)
  const fromCenter = (cx, cy) => {
    if (cx == null || !stageRef.current) return { dx: 0, dy: 0 };
    const r = stageRef.current.getBoundingClientRect();
    return { dx: cx - (r.left + r.width / 2), dy: cy - (r.top + r.height / 2) };
  };

  // amplia/reduz mantendo parado o ponto que está sob o cursor ou entre os dedos
  const zoomTo = (next, cx, cy, anim) => {
    const v = viewRef.current;
    const s = Math.min(MAX, Math.max(MIN, next));
    const { dx, dy } = fromCenter(cx, cy);
    const k = s / v.s;
    apply({ ...clamp(s, dx - k * (dx - v.x), dy - k * (dy - v.y)), anim });
  };

  const toggleZoom = (cx, cy) => (viewRef.current.s > MIN ? apply({ ...NORMAL, anim: true }) : zoomTo(DOUBLE, cx, cy, true));
  const go = (dir) => setCurrent((i) => (Math.min(i, count - 1) + dir + count) % count);

  // tamanho da foto para ocupar a tela com 16px de margem, sem distorcer
  const measure = () => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage || !img.naturalWidth) return;
    const k = Math.min((stage.clientWidth - 2 * MARGIN) / img.naturalWidth, (stage.clientHeight - 2 * MARGIN) / img.naturalHeight);
    setFit({ src: img.getAttribute('src'), w: Math.round(img.naturalWidth * k), h: Math.round(img.naturalHeight * k) });
  };

  useEffect(() => { setCurrent(index); }, [index]);

  // trocou de foto: volta ao tamanho normal
  useEffect(() => {
    apply(NORMAL);
    gesture.current.lastTap = null;
  }, [at]);

  // foto que já estava em cache: mede sem esperar o onLoad
  useEffect(() => {
    if (imgRef.current?.complete) measure();
  }, [src]);

  // girar o celular / redimensionar a janela
  useEffect(() => {
    const onResize = () => {
      measure();
      const v = viewRef.current;
      apply({ ...clamp(v.s, v.x, v.y), anim: false });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // foco no botão fechar ao abrir; ao fechar, devolve o foco para a miniatura
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);

  // teclado: Esc fecha, setas trocam de foto, + e − dão zoom
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCb.current?.();
      } else if (e.key === 'ArrowRight' && count > 1) go(1);
      else if (e.key === 'ArrowLeft' && count > 1) go(-1);
      else if (e.key === '+' || e.key === '=') zoomTo(viewRef.current.s * STEP, null, null, true);
      else if (e.key === '-') zoomTo(viewRef.current.s / STEP, null, null, true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [count]);

  // roda do mouse (e pinça do touchpad): precisa de listener não passivo para impedir o zoom da página
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      zoomTo(viewRef.current.s * Math.exp(-delta * 0.002), e.clientX, e.clientY, false);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [count > 0]);

  const startPinch = () => {
    const g = gesture.current;
    const [a, b] = [...g.pointers.values()];
    const v = viewRef.current;
    const { dx, dy } = fromCenter((a.x + b.x) / 2, (a.y + b.y) / 2);
    g.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: v.s, x: v.x, y: v.y, dx, dy };
    g.moved = true;
    g.pinched = true;
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const g = gesture.current;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* navegador sem captura: segue sem ela */ }
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.pointers.size === 1) {
      const v = viewRef.current;
      g.start = { x: e.clientX, y: e.clientY, onImg: e.target === imgRef.current };
      g.pan = { x: v.x, y: v.y, px: e.clientX, py: e.clientY };
      g.moved = false;
      g.pinched = false;
      g.pinch = null;
      g.closeOnClick = false;
    } else if (g.pointers.size === 2) {
      startPinch();
    }
  };

  const onPointerMove = (e) => {
    const g = gesture.current;
    if (!g.pointers.has(e.pointerId)) return;
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.pinch && g.pointers.size >= 2) {
      const [a, b] = [...g.pointers.values()];
      const p = g.pinch;
      const s = Math.min(MAX, Math.max(MIN, (p.s * Math.hypot(a.x - b.x, a.y - b.y)) / p.dist));
      const { dx, dy } = fromCenter((a.x + b.x) / 2, (a.y + b.y) / 2);
      apply({ ...clamp(s, dx - (s * (p.dx - p.x)) / p.s, dy - (s * (p.dy - p.y)) / p.s), anim: false });
      return;
    }
    if (!g.moved && Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) > 8) g.moved = true;
    const v = viewRef.current;
    if (g.moved && v.s > MIN) apply({ ...clamp(v.s, g.pan.x + e.clientX - g.pan.px, g.pan.y + e.clientY - g.pan.py), anim: false });
  };

  const onPointerUp = (e) => {
    const g = gesture.current;
    if (!g.pointers.has(e.pointerId)) return;
    g.pointers.delete(e.pointerId);
    if (g.pointers.size >= 2) {
      startPinch();
      return;
    }
    if (g.pointers.size === 1) {
      // tirou um dedo da pinça: continua arrastando com o outro, sem pulo
      const [p] = [...g.pointers.values()];
      const v = viewRef.current;
      g.pan = { x: v.x, y: v.y, px: p.x, py: p.y };
      g.pinch = null;
      return;
    }
    g.pinch = null;
    if (e.type === 'pointercancel') return;
    const dx = e.clientX - g.start.x;
    const dy = e.clientY - g.start.y;
    if (g.moved) {
      // foto no tamanho normal: deslizar para o lado troca de foto
      if (!g.pinched && many && viewRef.current.s === MIN && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
      return;
    }
    // toque fora da foto: fecha no "click" que vem logo depois (fechar já aqui deixaria
    // esse click cair na miniatura ou no botão de lixeira que fica por baixo)
    if (!g.start.onImg) {
      g.closeOnClick = true;
      return;
    }
    const now = Date.now();
    const last = g.lastTap;
    if (last && now - last.t < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) {
      g.lastTap = null;
      toggleZoom(e.clientX, e.clientY);
    } else {
      g.lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
  };

  const onStageClick = () => {
    if (!gesture.current.closeOnClick) return;
    gesture.current.closeOnClick = false;
    closeCb.current?.();
  };

  if (!count) return null;

  const size = fit && fit.src === src ? { width: fit.w, height: fit.h } : null;
  const btn = 'grid h-11 w-11 place-items-center rounded-full text-white transition';

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={many ? `Foto ${at + 1} de ${count}` : 'Foto ampliada'}
      className="fixed inset-0 z-[100] animate-fade-up touch-none select-none overflow-hidden overscroll-none bg-black/90">
      <div ref={stageRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onClick={onStageClick}
        className="absolute inset-0 flex items-center justify-center overflow-hidden p-4">
        <img ref={imgRef} key={src} src={src} alt={many ? `Foto ${at + 1} de ${count}` : 'Foto ampliada'} draggable={false}
          onLoad={measure} onDragStart={(e) => e.preventDefault()}
          className={`max-h-full max-w-full select-none rounded-lg object-contain shadow-2xl ${view.s > MIN ? 'cursor-grab' : 'cursor-zoom-in'}`}
          style={{ ...size, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, transition: view.anim ? 'transform .25s ease-out' : 'none' }} />
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-4" style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
        {many ? <span className="rounded-full bg-black/50 px-3 py-1 text-xs font-semibold text-white">{at + 1} / {count}</span> : <span />}
        <button ref={closeRef} type="button" onClick={() => closeCb.current?.()} aria-label="Fechar"
          className={`${btn} pointer-events-auto bg-white/15 hover:bg-white/25`}>
          <X size={22} aria-hidden="true" />
        </button>
      </div>

      {many && (
        <>
          <button type="button" onClick={() => go(-1)} aria-label="Foto anterior"
            className={`${btn} absolute left-2 top-1/2 -translate-y-1/2 bg-black/40 hover:bg-black/60`}>
            <ChevronLeft size={26} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => go(1)} aria-label="Próxima foto"
            className={`${btn} absolute right-2 top-1/2 -translate-y-1/2 bg-black/40 hover:bg-black/60`}>
            <ChevronRight size={26} aria-hidden="true" />
          </button>
        </>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-4" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
        <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-black/50 p-1 text-white">
          <button type="button" onClick={() => zoomTo(view.s / STEP, null, null, true)} disabled={view.s <= MIN} aria-label="Diminuir zoom"
            className={`${btn} hover:bg-white/15 disabled:opacity-40`}>
            <Minus size={20} aria-hidden="true" />
          </button>
          <span className="min-w-[3.5rem] text-center text-xs font-semibold tabular-nums">{Math.round(view.s * 100)}%</span>
          <button type="button" onClick={() => zoomTo(view.s * STEP, null, null, true)} disabled={view.s >= MAX} aria-label="Aumentar zoom"
            className={`${btn} hover:bg-white/15 disabled:opacity-40`}>
            <Plus size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
