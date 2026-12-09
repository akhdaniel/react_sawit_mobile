import { faceCheck, faceColumns, withLiveness } from '@/features/face/verify';
import type { FaceAnalysis, FaceInfo } from '../../../../modules/xsm-face';

const RULE = { threshold: 0.5, margin: 0.05 };
const pt = (x: number, y: number) => ({ x, y });
const face: FaceInfo = {
  left: 100, top: 100, width: 300, height: 360, yaw: 0, pitch: 0, roll: 0, leftEyeOpen: 0.9, rightEyeOpen: 0.9,
  leftEye: pt(320, 220), rightEye: pt(180, 220), noseBase: pt(250, 300), mouthLeft: pt(300, 380), mouthRight: pt(200, 380),
  brightness: 120, sharpness: 150,
};
const analysis = (embedding: number[] | null, faces: FaceInfo[] = [face]): FaceAnalysis => ({
  imageWidth: 960, imageHeight: 1280, faces, embeddedFace: embedding ? 0 : -1, embedding, detectMs: 40, embedMs: 90,
});

describe('faceCheck (absen 1:1)', () => {
  it('cocok bila skor ≥ ambang', () => {
    const r = faceCheck(analysis([1, 0.1, 0]), [[1, 0, 0]], RULE, 'm1');
    expect(r.status).toBe('match');
    expect(r.score).toBeGreaterThan(0.9);
  });

  it('tidak cocok bila skor di bawah ambang atau wajah tidak terbaca', () => {
    expect(faceCheck(analysis([0, 1, 0]), [[1, 0, 0]], RULE, 'm1').status).toBe('no_match');
    const unreadable = faceCheck(analysis(null, []), [[1, 0, 0]], RULE, 'm1');
    expect(unreadable).toMatchObject({ status: 'no_match', score: null, issues: ['no_face'] });
  });

  it('belum terdaftar bila pekerja tanpa data wajah', () => {
    expect(faceCheck(analysis([1, 0, 0]), undefined, RULE, 'm1').status).toBe('no_template');
  });
});

describe('faceColumns', () => {
  it('alasan mandor hanya disimpan bila tidak cocok', () => {
    const match = faceCheck(analysis([1, 0, 0]), [[1, 0, 0]], RULE, 'm1');
    expect(faceColumns(match, 'diabaikan')).toMatchObject({ faceStatus: 'match', faceOverrideReason: null, faceModelVersion: 'm1' });
    const miss = faceCheck(analysis([0, 1, 0]), [[1, 0, 0]], RULE, 'm1');
    expect(faceColumns(miss, ' Masker/helm ')).toMatchObject({ faceStatus: 'no_match', faceOverrideReason: 'Masker/helm', livenessPassed: null });
    expect(faceColumns(null, 'x')).toEqual({});
  });
});

describe('withLiveness', () => {
  it('cocok tanpa menoleh menjadi Gagal Cek Hidup; skor tetap dicatat', () => {
    const match = faceCheck(analysis([1, 0, 0]), [[1, 0, 0]], RULE, 'm1');
    const failed = withLiveness(match, false);
    expect(failed).toMatchObject({ status: 'liveness_failed', livenessPassed: false });
    expect(failed.score).toBeCloseTo(1);
    expect(faceColumns(failed, 'Pekerja sakit leher')).toMatchObject({ faceStatus: 'liveness_failed', livenessPassed: false, faceOverrideReason: 'Pekerja sakit leher' });
  });

  it('lolos atau tidak diperiksa tidak mengubah hasil', () => {
    const match = faceCheck(analysis([1, 0, 0]), [[1, 0, 0]], RULE, 'm1');
    expect(withLiveness(match, true)).toMatchObject({ status: 'match', livenessPassed: true });
    expect(withLiveness(match, null).status).toBe('match');
    const miss = faceCheck(analysis([0, 1, 0]), [[1, 0, 0]], RULE, 'm1');
    expect(withLiveness(miss, false).status).toBe('no_match');
  });
});
