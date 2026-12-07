// Gera o "Pix copia e cola" (BR Code estático, padrão EMV do Banco Central) a partir da chave Pix
// configurada em src/config/empresa.js. Sem valor fixo: a cliente digita o valor no app do banco.

// tira acentos e caracteres fora do padrão; o BR Code aceita só texto simples
const limpa = (s, max) =>
  String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

// chave no formato que o Pix espera: e-mail minúsculo, CPF/CNPJ só números, telefone +55..., aleatória como está
export function normalizaChavePix(chave) {
  const k = String(chave || '').trim();
  if (k.includes('@')) return k.toLowerCase();
  if (k.startsWith('+')) return `+${k.replace(/\D/g, '')}`;
  const d = k.replace(/\D/g, '');
  if (/^[\d.\-/\s]+$/.test(k) && (d.length === 11 || d.length === 14)) return d;
  return k;
}

const campo = (id, valor) => `${id}${String(valor.length).padStart(2, '0')}${valor}`;

// CRC16-CCITT (polinômio 0x1021, início 0xFFFF), exigido no fim do BR Code
export function crc16(texto) {
  let crc = 0xffff;
  for (let i = 0; i < texto.length; i += 1) {
    crc ^= texto.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function pixCopiaECola({ chave, nome, cidade }) {
  const k = normalizaChavePix(chave);
  if (!k) return null;
  const corpo = [
    campo('00', '01'),
    campo('26', campo('00', 'BR.GOV.BCB.PIX') + campo('01', k)),
    campo('52', '0000'),
    campo('53', '986'),
    campo('58', 'BR'),
    campo('59', limpa(nome, 25) || 'RECEBEDOR'),
    campo('60', limpa(cidade, 15) || 'BRASIL'),
    campo('62', campo('05', '***')),
  ].join('');
  const semCrc = `${corpo}6304`;
  return semCrc + crc16(semCrc);
}
