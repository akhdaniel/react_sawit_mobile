/**
 * Syarat kualitas foto wajah sebelum data wajahnya dipakai (pendaftaran dan absensi).
 * Nilai batas awal ini akan disetel ulang dari hasil uji coba lapangan.
 */
import type { FaceAnalysis, FaceInfo } from '../../../modules/xsm-face';

export type FaceIssue =
  | 'no_face'
  | 'multiple_faces'
  | 'too_small'
  | 'turned'
  | 'eyes_closed'
  | 'too_dark'
  | 'too_bright'
  | 'blurry'
  | 'no_landmarks';

export interface QualityLimits {
  /** Lebar wajah minimal (piksel, pada foto ≤ 1280 px). */
  minFaceWidth: number;
  /** Sudut menoleh/menunduk maksimal (derajat). */
  maxYaw: number;
  maxPitch: number;
  /** Peluang mata terbuka minimal (bila terdeteksi). */
  minEyeOpen: number;
  minBrightness: number;
  maxBrightness: number;
  /** Variansi Laplacian minimal (ketajaman). */
  minSharpness: number;
}

export const DEFAULT_QUALITY_LIMITS: QualityLimits = {
  minFaceWidth: 120,
  maxYaw: 20,
  maxPitch: 20,
  minEyeOpen: 0.3,
  minBrightness: 50,
  maxBrightness: 220,
  minSharpness: 20,
};

/** Masalah satu wajah; kosong bila layak. */
export function faceIssues(face: FaceInfo, limits: QualityLimits = DEFAULT_QUALITY_LIMITS): FaceIssue[] {
  const issues: FaceIssue[] = [];
  if (!face.leftEye || !face.rightEye || !face.mouthLeft || !face.mouthRight) issues.push('no_landmarks');
  if (face.width < limits.minFaceWidth) issues.push('too_small');
  if (Math.abs(face.yaw) > limits.maxYaw || Math.abs(face.pitch) > limits.maxPitch) issues.push('turned');
  const eyes = [face.leftEyeOpen, face.rightEyeOpen].filter((p) => p >= 0);
  if (eyes.length === 2 && Math.max(...eyes) < limits.minEyeOpen) issues.push('eyes_closed');
  if (face.brightness < limits.minBrightness) issues.push('too_dark');
  if (face.brightness > limits.maxBrightness) issues.push('too_bright');
  if (face.sharpness < limits.minSharpness) issues.push('blurry');
  return issues;
}

/**
 * Masalah foto untuk verifikasi satu orang: tepat satu wajah yang cukup besar. Wajah kecil di latar belakang
 * (lebar < separuh wajah terbesar) tidak dihitung sebagai wajah kedua.
 */
export function photoIssues(analysis: FaceAnalysis, limits: QualityLimits = DEFAULT_QUALITY_LIMITS): FaceIssue[] {
  if (analysis.faces.length === 0) return ['no_face'];
  const largest = analysis.faces.reduce((a, b) => (b.width > a.width ? b : a));
  const others = analysis.faces.filter((f) => f !== largest && f.width >= largest.width / 2);
  const issues = faceIssues(largest, limits);
  return others.length > 0 ? ['multiple_faces', ...issues] : issues;
}
