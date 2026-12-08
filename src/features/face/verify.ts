/**
 * Verifikasi wajah saat absen (mode Penanda): hasilnya hanya dicatat di absensi, absen tidak pernah diblokir.
 */
import type { FaceStatus } from '../../sync/contract/transactions';
import type { FaceAnalysis } from '../../../modules/xsm-face';
import { matchFace, type MatchRule } from './match';
import { photoIssues, type FaceIssue } from './quality';

export interface FaceCheck {
  status: FaceStatus;
  /** Skor terhadap data wajah pekerja; null bila tidak bisa dihitung. */
  score: number | null;
  modelVersion: string;
  issues: FaceIssue[];
}

/** Hasil wajah dari analisis foto terhadap data wajah acuan satu pekerja (1:1). */
export function faceCheck(analysis: FaceAnalysis, templates: number[][] | undefined, rule: MatchRule, modelVersion: string): FaceCheck {
  const issues = photoIssues(analysis);
  if (!templates || templates.length === 0) return { status: 'no_template', score: null, modelVersion, issues };
  if (!analysis.embedding) return { status: 'no_match', score: null, modelVersion, issues };
  const result = matchFace(analysis.embedding, [{ key: 'self', embeddings: templates }], rule);
  return { status: result.verdict === 'match' ? 'match' : 'no_match', score: result.score, modelVersion, issues };
}

/** Kolom wajah transaksi absensi dari hasil pemeriksaan (+ alasan mandor bila tetap disimpan). */
export function faceColumns(check: FaceCheck | null, overrideReason: string | null) {
  if (!check) return {};
  return {
    faceStatus: check.status,
    faceScore: check.score,
    faceModelVersion: check.modelVersion,
    // Cek wajah hidup belum diterapkan (tahap H5).
    livenessPassed: null,
    faceOverrideReason: check.status === 'match' ? null : overrideReason?.trim() || null,
  };
}
