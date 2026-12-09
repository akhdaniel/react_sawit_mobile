/**
 * Uji coba teknis verifikasi wajah (F1): peserta sukarela didaftarkan dan diuji di HP saja, tanpa sinkron.
 * Hasilnya diekspor CSV untuk menghitung tingkat salah terima/salah tolak dan menentukan ambang skor.
 */
import { matchFace, rankCandidates, type MatchRule } from './match';

/** Ambang awal SFace (cosine 0,363 seperti OpenCV FaceRecognizerSF); ambang final dari hasil uji coba. */
export const TRIAL_RULE: MatchRule = { threshold: 0.363, margin: 0.05 };
/** Peserta yang difoto tidak terdaftar (uji salah terima). */
export const UNKNOWN_PERSON = '__unknown__';

export interface TrialParticipant {
  code: string;
  name: string;
  embeddings: number[][];
  createdAt: string;
}

export interface TrialCondition {
  time: 'pagi' | 'siang' | 'sore';
  helmet: boolean;
  note: string;
}

export interface TrialLog {
  at: string;
  device: string;
  modelVersion: string;
  condition: TrialCondition;
  /** Kode peserta yang sebenarnya difoto, atau UNKNOWN_PERSON. */
  actualCode: string;
  predictedCode: string | null;
  verdict: string;
  topScore: number | null;
  secondScore: number | null;
  /** Skor terhadap peserta sebenarnya (null bila tidak terdaftar). */
  actualScore: number | null;
  detectMs: number;
  embedMs: number;
  issues: string[];
}

export interface TrialData {
  participants: TrialParticipant[];
  logs: TrialLog[];
}

export const emptyTrial = (): TrialData => ({ participants: [], logs: [] });

export function parseTrial(json: string | null): TrialData {
  if (!json) return emptyTrial();
  try {
    const data = JSON.parse(json) as Partial<TrialData>;
    return { participants: data.participants ?? [], logs: data.logs ?? [] };
  } catch {
    return emptyTrial();
  }
}

export function addParticipant(data: TrialData, participant: TrialParticipant): TrialData {
  const code = participant.code.trim();
  if (!code) throw new Error('kode peserta wajib diisi');
  if (participant.embeddings.length === 0) throw new Error('belum ada foto wajah yang layak');
  return { ...data, participants: [...data.participants.filter((p) => p.code !== code), { ...participant, code }] };
}

export function evaluateProbe(
  data: TrialData,
  probe: number[],
  base: Omit<TrialLog, 'predictedCode' | 'verdict' | 'topScore' | 'secondScore' | 'actualScore'>,
  rule: MatchRule = TRIAL_RULE,
): TrialLog {
  const candidates = data.participants.map((p) => ({ key: p.code, embeddings: p.embeddings }));
  const result = matchFace(probe, candidates, rule);
  const actual = rankCandidates(probe, candidates).find((r) => r.key === base.actualCode);
  return {
    ...base,
    predictedCode: result.key,
    verdict: result.verdict,
    topScore: result.score,
    secondScore: result.secondScore,
    actualScore: actual?.score ?? null,
  };
}

const CSV_COLUMNS = [
  'at', 'device', 'model_version', 'time', 'helmet', 'note', 'actual', 'predicted', 'verdict',
  'top_score', 'second_score', 'actual_score', 'detect_ms', 'embed_ms', 'issues',
] as const;

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const fmt = (n: number | null) => (n === null ? null : n.toFixed(4));

export function toCsv(logs: readonly TrialLog[]): string {
  const rows = logs.map((l) =>
    [
      l.at, l.device, l.modelVersion, l.condition.time, l.condition.helmet ? 1 : 0, l.condition.note,
      l.actualCode, l.predictedCode, l.verdict, fmt(l.topScore), fmt(l.secondScore), fmt(l.actualScore),
      l.detectMs, l.embedMs, l.issues.join('|'),
    ].map(csvCell).join(','),
  );
  return [CSV_COLUMNS.join(','), ...rows].join('\n');
}
