/**
 * Mode pindai (H4): satu foto wajah dicocokkan 1:N dengan pekerja kemandoran yang belum absen dan sudah terdaftar.
 */
import type { FaceAnalysis } from '../../../modules/xsm-face';
import { matchFace, rankCandidates, type MatchRule } from './match';
import { photoIssues, type FaceIssue } from './quality';
import type { FaceCheck } from './verify';

export type ScanDecision =
  | { kind: 'match'; employeeId: number; check: FaceCheck }
  | { kind: 'ambiguous'; options: { employeeId: number; score: number }[] }
  | { kind: 'unknown'; score: number | null }
  | { kind: 'bad_photo'; issues: FaceIssue[] };

export function scanDecision(
  analysis: FaceAnalysis,
  templates: ReadonlyMap<number, number[][]>,
  remaining: readonly number[],
  rule: MatchRule,
  modelVersion: string,
): ScanDecision {
  const issues = photoIssues(analysis);
  if (!analysis.embedding || issues.includes('no_face') || issues.includes('multiple_faces')) {
    return { kind: 'bad_photo', issues: issues.length ? issues : ['no_landmarks'] };
  }
  const candidates = remaining
    .filter((id) => templates.has(id))
    .map((id) => ({ key: String(id), embeddings: templates.get(id)! }));
  const result = matchFace(analysis.embedding, candidates, rule);
  if (result.verdict === 'match') {
    return { kind: 'match', employeeId: Number(result.key), check: { status: 'match', score: result.score, modelVersion, issues } };
  }
  if (result.verdict === 'ambiguous') {
    // Dua kandidat teratas yang sama-sama di atas ambang: mandor yang memilih.
    const options = rankCandidates(analysis.embedding, candidates)
      .filter((c) => c.score >= rule.threshold)
      .slice(0, 2)
      .map((c) => ({ employeeId: Number(c.key), score: c.score }));
    return { kind: 'ambiguous', options };
  }
  return { kind: 'unknown', score: result.score };
}

/** Hasil wajah untuk pekerja yang dipilih mandor saat dua kandidat terlalu mirip. */
export function pickedCheck(option: { score: number }, rule: MatchRule, modelVersion: string): FaceCheck {
  return { status: option.score >= rule.threshold ? 'match' : 'no_match', score: option.score, modelVersion, issues: [] };
}
