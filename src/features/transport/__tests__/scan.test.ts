import { scanDecision } from '@/features/transport/scan';

describe('pindai tiket ke SPB (QR/NFC)', () => {
  it('tolak tiket yang sudah masuk SPB kecuali tiket induk langsir; duplikat dikenali', () => {
    const moved = new Set(['a', 'b']);
    expect(scanDecision('c', [], moved)).toBe('ok');
    expect(scanDecision('a', [], moved)).toBe('transported');
    expect(scanDecision('b', [], moved, new Set(['b']))).toBe('ok');
    expect(scanDecision('c', [{ uuid: 'c' }], moved)).toBe('duplicate');
  });
});
