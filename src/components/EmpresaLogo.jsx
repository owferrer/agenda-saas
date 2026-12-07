import { useState } from 'react';
import { empresa } from '../lib/empresa';

// Logo da empresa, controlado por src/config/empresa.js:
// com logoUrl mostra a imagem; sem logoUrl (ou se a imagem não carregar) mostra o nome em texto.
export default function EmpresaLogo({ light = false, big = false }) {
  const [falhou, setFalhou] = useState(false);

  if (empresa.logoUrl && !falhou) {
    return (
      <img src={empresa.logoUrl} alt={empresa.nome} onError={() => setFalhou(true)}
        className={`inline-block w-auto object-contain ${big ? 'mx-auto max-h-24 max-w-[16rem]' : 'max-h-10 max-w-[10rem]'}`} />
    );
  }

  return (
    <span className={`inline-block font-display italic leading-tight ${big ? 'text-4xl' : 'max-w-[14rem] truncate text-xl'} ${light ? 'text-white' : 'text-brand-900'}`}>
      {empresa.nome}
    </span>
  );
}
