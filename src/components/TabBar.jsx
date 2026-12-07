// Barra de abas flutuante (cliente e administradora). items: [id, rotulo, Icone][]
export default function TabBar({ tab, setTab, items }) {
  const dense = items.length > 5; // 6+ abas: rótulo menor para caber em celular estreito
  return (
    <nav aria-label="Navegação principal" className="shrink-0 px-3 pb-2 pt-1">
      <div className="grid gap-1 rounded-3xl border border-brand-100 bg-white p-1.5 shadow-lift" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(([id, label, Icon]) => {
          const on = tab === id;
          return (
            <button key={id} onClick={() => setTab(id)} aria-current={on ? 'page' : undefined}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-2xl font-semibold transition duration-200 ${dense ? 'min-w-0 text-[10px] tracking-tight' : 'text-xs'} ${on ? 'bg-gradient-to-br from-brand-900 to-brand-500 text-white shadow-glow' : 'text-brand-800/70 hover:bg-brand-50'}`}>
              <Icon size={20} aria-hidden="true" />{dense ? <span className="max-w-full truncate">{label}</span> : label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
