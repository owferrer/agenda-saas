import { useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';
import { empresa } from '../lib/empresa';
import { pixCopiaECola } from '../lib/brcode';

// Aba Pagamento: só aparece quando a empresa tem pixChave em src/config/empresa.js.
export default function Pix() {
  const [copied, setCopied] = useState(null); // 'chave' | 'codigo'
  if (!empresa.temPix) return null;
  const { pixChave: PIX_CHAVE, pixTitular: PIX_TITULAR, pixCidade } = empresa;
  const codigo = pixCopiaECola({ chave: PIX_CHAVE, nome: PIX_TITULAR, cidade: pixCidade });

  const copy = async (qual, texto, rotulo) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopied(qual);
      setTimeout(() => setCopied(null), 2500);
    } catch {
      window.prompt(`Copie ${rotulo}:`, texto);
    }
  };

  return (
    <div className="flex flex-col items-center text-center">
      <p className="text-sm text-texto-800">Pague direto para <strong>{PIX_TITULAR}</strong></p>

      <div className="card mt-4 w-full !p-5">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-brand-900 to-brand-500 text-white shadow-glow"><KeyRound size={24} aria-hidden="true" /></span>
        <p className="label mt-3 !mb-1">Chave Pix</p>
        <p className="break-all text-base font-semibold text-texto-900">{PIX_CHAVE}</p>
      </div>

      <button className="btn-primary mt-5 w-full" onClick={() => copy('chave', PIX_CHAVE, 'a chave Pix')}>
        {copied === 'chave' ? <><Check size={16} /> Chave copiada!</> : <><Copy size={16} /> Copiar chave Pix</>}
      </button>
      {codigo && (
        <button className="btn-ghost mt-3 w-full" onClick={() => copy('codigo', codigo, 'o código Pix')}>
          {copied === 'codigo' ? <><Check size={16} /> Código copiado!</> : <><Copy size={16} /> Copiar Pix copia e cola</>}
        </button>
      )}
      <p className="mt-3 text-sm text-texto-800/80">No app do seu banco, escolha Pix, cole a chave ou o código e digite o valor. Depois de pagar, é só mostrar o comprovante no atendimento.</p>
    </div>
  );
}
