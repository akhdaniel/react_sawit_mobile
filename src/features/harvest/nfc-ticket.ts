/**
 * Tiket panen di tag NFC (paperless): isi tag = teks QR tiket (XSM1|HT|…) sebagai NDEF Text Record, sehingga
 * kerani transport bisa menyusun SPB dari tag sama seperti dari QR, walau tiket belum ada di DB HP-nya.
 * Tag dipakai ulang: tag berisi tiket hari sebelumnya boleh ditimpa; tag berisi tiket lain hari ini yang belum
 * diangkut ditolak agar tiket itu tidak kehilangan tag-nya.
 */
import { ndefTextMessageSize } from '../../lib/nfc-parse';
import { encodeTicketQr, parseTicketQr, type TicketQr } from './qr';

/** Kapasitas NDEF NTAG213 menurut Android (tag termurah yang umum dipakai). */
export const NTAG213_NDEF_BYTES = 137;

export function encodeTicketTag(t: TicketQr): string {
  return encodeTicketQr(t);
}

/** Tiket pertama yang terbaca dari teks NDEF tag; null bila tag bukan tiket panen Xerpium. */
export function ticketFromTag(texts: readonly string[]): TicketQr | null {
  for (const s of texts) {
    const tk = parseTicketQr(s.trim());
    if (tk) return tk;
  }
  return null;
}

export function ticketTagFits(t: TicketQr, capacity = NTAG213_NDEF_BYTES): boolean {
  return ndefTextMessageSize(encodeTicketTag(t)) <= capacity;
}

export interface TagInUse {
  code: 'tag_in_use';
  ticketNo: string;
}

/** Boleh menimpa tag ini dengan `ticket`? null = boleh. */
export function tagWriteBlock(
  existingTexts: readonly string[],
  ticket: Pick<TicketQr, 'uuid'>,
  opts: { today: string; transported: ReadonlySet<string> },
): TagInUse | null {
  const cur = ticketFromTag(existingTexts);
  if (!cur || cur.uuid === ticket.uuid || cur.workDate < opts.today || opts.transported.has(cur.uuid)) return null;
  return { code: 'tag_in_use', ticketNo: cur.ticketNo };
}
