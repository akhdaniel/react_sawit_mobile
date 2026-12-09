import { NativeModule, requireOptionalNativeModule } from 'expo';

export interface FacePoint {
  x: number;
  y: number;
}

/** Satu wajah hasil Google ML Kit (koordinat piksel pada foto yang sudah diputar tegak). */
export interface FaceInfo {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Sudut kepala (derajat): yaw = menoleh kiri/kanan, pitch = menunduk/mendongak, roll = miring. */
  yaw: number;
  pitch: number;
  roll: number;
  /** Peluang mata terbuka 0–1; -1 bila tidak terdeteksi. */
  leftEyeOpen: number;
  rightEyeOpen: number;
  /** Titik mata, hidung, dan sudut mulut; null bila tidak terdeteksi. */
  leftEye: FacePoint | null;
  rightEye: FacePoint | null;
  noseBase: FacePoint | null;
  mouthLeft: FacePoint | null;
  mouthRight: FacePoint | null;
  /** Rata-rata kecerahan area wajah 0–255. */
  brightness: number;
  /** Variansi Laplacian area wajah (makin kecil makin buram). */
  sharpness: number;
}

export interface FaceAnalysis {
  imageWidth: number;
  imageHeight: number;
  faces: FaceInfo[];
  /** Indeks wajah (terbesar dengan titik lengkap) yang dipakai untuk data wajah; -1 bila tidak ada. */
  embeddedFace: number;
  /** Data wajah (vektor) model pengenal; null bila tidak diminta atau tidak ada wajah yang layak. */
  embedding: number[] | null;
  detectMs: number;
  embedMs: number;
}

export interface FaceModelInfo {
  /** Kode versi model, sama dengan kode di master Model Pengenal Wajah di ERP. */
  version: string;
  embeddingSize: number;
  /** File model ada di APK (build tanpa model tetap bisa mendeteksi wajah). */
  available: boolean;
}

declare class XsmFaceModule extends NativeModule<Record<string, never>> {
  modelInfo(): FaceModelInfo;
  /** Deteksi wajah pada file foto; bila ``withEmbedding`` juga hitung data wajah wajah terbesar. */
  analyze(uri: string, withEmbedding: boolean): Promise<FaceAnalysis>;
}

/** Null di platform tanpa modul native (web, iOS, Jest): fitur wajah dianggap tidak tersedia. */
export default requireOptionalNativeModule<XsmFaceModule>('XsmFace');
