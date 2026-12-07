import { apptServices, apptTotal, fmtDay, fmtTime, brl } from './format';
import { empresa } from './empresa';

// Mensagem opcional que a cliente manda para a empresa depois de agendar (o número é empresa.whatsapp,
// de src/config/empresa.js ou do banco). Sem número configurado, o link não aparece.
export function bookingMessage({ client, appointment }) {
  const a = appointment;
  const day = fmtDay(a.starts_at);
  return [
    `Olá, ${empresa.nome}! Gostaria de confirmar meu agendamento.`,
    '',
    `✨ ${(a.extras || []).length ? 'Serviços' : 'Serviço'}: ${apptServices(a)} (a partir de ${brl(apptTotal(a))})`,
    `📅 Data: ${day.charAt(0).toUpperCase() + day.slice(1)}`,
    `⏰ Horário: ${fmtTime(a.starts_at)} às ${fmtTime(a.ends_at)}`,
    `👤 Nome: ${client.name}`,
    `📱 Telefone: ${client.phone}`,
  ].join('\n');
}

export const whatsappLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
