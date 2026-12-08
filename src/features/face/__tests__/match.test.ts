import { cosine, matchFace } from '@/features/face/match';

const RULE = { threshold: 0.5, margin: 0.05 };

describe('cosine', () => {
  it('1 untuk vektor searah, 0 untuk tegak lurus, -1 untuk berlawanan', () => {
    expect(cosine([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1);
  });

  it('panjang berbeda ditolak, vektor nol bernilai 0', () => {
    expect(() => cosine([1], [1, 2])).toThrow();
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});

describe('matchFace', () => {
  const ani = { key: 'ani', embeddings: [[1, 0, 0], [0.9, 0.1, 0]] };
  const budi = { key: 'budi', embeddings: [[0, 1, 0]] };

  it('1:1 cocok bila skor terbaik di atas ambang (vektor pose terbaik dipakai)', () => {
    const r = matchFace([0.95, 0.12, 0], [ani], RULE);
    expect(r.verdict).toBe('match');
    expect(r.key).toBe('ani');
    expect(r.score).toBeGreaterThan(0.99);
  });

  it('tidak cocok di bawah ambang; kandidat terbaik tetap dicatat', () => {
    const r = matchFace([0, 0, 1], [ani, budi], RULE);
    expect(r.verdict).toBe('no_match');
    expect(r.key).not.toBeNull();
  });

  it('1:N ragu bila dua kandidat terlalu dekat', () => {
    const r = matchFace([0.7, 0.7, 0], [{ key: 'ani', embeddings: [[1, 0, 0]] }, budi], RULE);
    expect(r.verdict).toBe('ambiguous');
    expect(r.secondKey).not.toBeNull();
  });

  it('tanpa kandidat terdaftar', () => {
    expect(matchFace([1, 0, 0], [{ key: 'x', embeddings: [] }], RULE).verdict).toBe('no_candidate');
  });
});
