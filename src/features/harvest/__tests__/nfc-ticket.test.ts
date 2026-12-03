import { encodeTicketTag, NTAG213_NDEF_BYTES, tagWriteBlock, ticketFromTag, ticketTagFits } from '@/features/harvest/nfc-ticket';
import type { TicketQr } from '@/features/harvest/qr';
import { decodeTextRecord, ndefTextMessageSize } from '@/lib/nfc-parse';

// ndef-lib memakai module.exports (encoder yang sama dengan `Ndef` di pustaka NFC).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Ndef = require('react-native-nfc-manager/ndef-lib') as typeof import('react-native-nfc-manager').Ndef;

const ticket = (over: Partial<TicketQr> = {}): TicketQr => ({
  uuid: '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b',
  ticketNo: 'AFD01-261018-K3ZQ-0012',
  blockCode: 'A12',
  tphCode: 'A12-05',
  bunches: 64,
  estKg: 1184,
  workDate: '2026-10-18',
  looseFruitKg: 12.5,
  ...over,
});

describe('tiket panen di tag NFC', () => {
  it('teks tag = teks QR; terbaca kembali utuh lewat NDEF Text Record', () => {
    const text = encodeTicketTag(ticket());
    const [record] = Ndef.decodeMessage(Ndef.encodeMessage([Ndef.textRecord(text, 'id')]));
    const decoded = decodeTextRecord({ tnf: record!.tnf, type: record!.type as number[], payload: record!.payload as number[] });
    expect(ticketFromTag(['bukan tiket', decoded!])).toEqual(ticket());
    expect(ticketFromTag(['XSM1|EMP|12|1401002'])).toBeNull();
  });

  it('ukuran pesan sama dengan encoder pustaka; tiket dengan kode panjang tetap muat NTAG213', () => {
    for (const text of ['A', encodeTicketTag(ticket()), 'é'.repeat(200)]) {
      expect(ndefTextMessageSize(text)).toBe(Ndef.encodeMessage([Ndef.textRecord(text, 'id')]).length);
    }
    const long = ticket({ blockCode: 'B123-SUB2', tphCode: 'B123-SUB2-T999', bunches: 9999, estKg: 199999.99, looseFruitKg: 999.99 });
    expect(ticketTagFits(long)).toBe(true);
    expect(ndefTextMessageSize(encodeTicketTag(long))).toBeLessThanOrEqual(NTAG213_NDEF_BYTES);
    expect(ticketTagFits(ticket(), 48)).toBe(false);
  });

  it('tag boleh ditimpa bila kosong, tiket yang sama, tiket hari sebelumnya, atau tiket yang sudah diangkut', () => {
    const today = '2026-10-18';
    const none = new Set<string>();
    const other = ticket({ uuid: '11111111-2222-4333-8444-555555555555', ticketNo: 'AFD01-261018-K3ZQ-0001' });
    const next = ticket();
    expect(tagWriteBlock([], next, { today, transported: none })).toBeNull();
    expect(tagWriteBlock([encodeTicketTag(next)], next, { today, transported: none })).toBeNull();
    expect(tagWriteBlock([encodeTicketTag({ ...other, workDate: '2026-10-17' })], next, { today, transported: none })).toBeNull();
    expect(tagWriteBlock([encodeTicketTag(other)], next, { today, transported: new Set([other.uuid]) })).toBeNull();
    // Tiket lain hari ini yang belum diangkut: tolak agar tiket itu tidak kehilangan tag.
    expect(tagWriteBlock([encodeTicketTag(other)], next, { today, transported: none })).toEqual({ code: 'tag_in_use', ticketNo: other.ticketNo });
  });
});
