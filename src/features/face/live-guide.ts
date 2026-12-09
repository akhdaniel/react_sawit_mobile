/**
 * Petunjuk wajah langsung di layar kamera dari snapshot preview (beberapa kali per detik).
 * Hanya bantuan membidik: rana tetap aktif, keputusan akhir tetap dari foto yang diambil.
 */
import { t } from '@/i18n/id';

import type { FaceAnalysis } from '../../../modules/xsm-face';
import type { LivenessState } from './liveness';

export type LiveGuideState = 'no_face' | 'multiple' | 'small' | 'turned' | 'dark' | 'bright' | 'ok';

export interface LiveGuide {
  state: LiveGuideState;
  /** Kotak wajah terbesar, relatif terhadap snapshot (0–1). */
  box: { x: number; y: number; width: number; height: number } | null;
  /** Sudut menoleh wajah terbesar (derajat); null bila tidak ada wajah. */
  yaw: number | null;
}

export interface LiveGuideLimits {
  /** Lebar wajah minimal relatif terhadap lebar gambar. */
  minWidthRatio: number;
  maxAngle: number;
  minBrightness: number;
  maxBrightness: number;
}

export const DEFAULT_LIVE_LIMITS: LiveGuideLimits = { minWidthRatio: 0.2, maxAngle: 20, minBrightness: 50, maxBrightness: 220 };

export function liveGuide(analysis: FaceAnalysis, limits: LiveGuideLimits = DEFAULT_LIVE_LIMITS): LiveGuide {
  if (analysis.faces.length === 0 || analysis.imageWidth <= 0 || analysis.imageHeight <= 0) return { state: 'no_face', box: null, yaw: null };
  const largest = analysis.faces.reduce((a, b) => (b.width > a.width ? b : a));
  const box = {
    x: largest.left / analysis.imageWidth,
    y: largest.top / analysis.imageHeight,
    width: largest.width / analysis.imageWidth,
    height: largest.height / analysis.imageHeight,
  };
  // Wajah kecil di latar (kurang dari separuh wajah terbesar) diabaikan, sama seperti pemeriksaan foto.
  if (analysis.faces.some((f) => f !== largest && f.width >= largest.width / 2)) return { state: 'multiple', box, yaw: largest.yaw };
  if (box.width < limits.minWidthRatio) return { state: 'small', box, yaw: largest.yaw };
  if (Math.abs(largest.yaw) > limits.maxAngle || Math.abs(largest.pitch) > limits.maxAngle) return { state: 'turned', box, yaw: largest.yaw };
  if (largest.brightness < limits.minBrightness) return { state: 'dark', box, yaw: largest.yaw };
  if (largest.brightness > limits.maxBrightness) return { state: 'bright', box, yaw: largest.yaw };
  return { state: 'ok', box, yaw: largest.yaw };
}

/** Petunjuk satu baris: masalah wajah dulu (tidak ada, kecil, gelap), lalu langkah tantangan menoleh. */
export function faceHint(guide: LiveGuide | null, live: LivenessState | null): string {
  const state = guide?.state ?? 'no_face';
  if (!live || ['no_face', 'multiple', 'small', 'dark', 'bright'].includes(state)) return t(`camera.face.${state}`);
  return t(`camera.live.${live.step}`);
}
