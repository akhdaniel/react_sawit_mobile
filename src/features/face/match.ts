/**
 * Pencocokan data wajah (vektor dari model pengenal) — logika murni, sama untuk uji coba dan absensi.
 * Skor = kemiripan cosine (-1…1). Satu pekerja bisa punya beberapa vektor pendaftaran (pose); skornya
 * adalah yang tertinggi di antara vektor tersebut.
 */

export interface FaceCandidate {
  /** id pekerja (atau kode peserta pada uji coba). */
  key: string;
  embeddings: readonly (readonly number[])[];
}

export interface MatchRule {
  /** Skor minimal untuk dianggap cocok (dari master Model Pengenal Wajah). */
  threshold: number;
  /** Mode pindai 1:N: skor terbaik harus mengungguli skor terbaik kedua minimal sebesar ini. */
  margin: number;
}

export interface MatchResult {
  verdict: 'match' | 'no_match' | 'ambiguous' | 'no_candidate';
  /** Kandidat dengan skor tertinggi (tetap diisi walau tidak cocok, untuk catatan uji coba). */
  key: string | null;
  score: number | null;
  secondKey: string | null;
  secondScore: number | null;
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) throw new Error('panjang data wajah berbeda');
  let dot = 0;
  let na = 0;
  let nb = 0;
  a.forEach((x, i) => {
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  });
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/** Skor satu kandidat = kemiripan tertinggi terhadap vektor-vektor pendaftarannya. */
export function candidateScore(probe: readonly number[], candidate: FaceCandidate): number {
  let best = -1;
  for (const e of candidate.embeddings) best = Math.max(best, cosine(probe, e));
  return best;
}

/** Peringkat semua kandidat, skor tertinggi dulu. */
export function rankCandidates(probe: readonly number[], candidates: readonly FaceCandidate[]): { key: string; score: number }[] {
  return candidates
    .filter((c) => c.embeddings.length > 0)
    .map((c) => ({ key: c.key, score: candidateScore(probe, c) }))
    .sort((x, y) => y.score - x.score);
}

/**
 * Cocokkan wajah terhadap daftar kandidat. 1:1 = satu kandidat (pekerja yang sedang diabsen);
 * 1:N = seluruh pekerja kemandoran yang belum absen. Syarat selisih hanya berlaku bila ada kandidat kedua.
 */
export function matchFace(probe: readonly number[], candidates: readonly FaceCandidate[], rule: MatchRule): MatchResult {
  const [best, second] = rankCandidates(probe, candidates);
  if (!best) {
    return { verdict: 'no_candidate', key: null, score: null, secondKey: null, secondScore: null };
  }
  const base = { key: best.key, score: best.score, secondKey: second?.key ?? null, secondScore: second?.score ?? null };
  if (best.score < rule.threshold) return { verdict: 'no_match', ...base };
  if (second && best.score - second.score < rule.margin) return { verdict: 'ambiguous', ...base };
  return { verdict: 'match', ...base };
}
