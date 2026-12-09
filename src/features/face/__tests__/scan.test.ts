import { pickedCheck, scanDecision } from '@/features/face/scan';
import type { FaceAnalysis, FaceInfo } from '../../../../modules/xsm-face';

const RULE = { threshold: 0.5, margin: 0.05 };
const pt = (x: number, y: number) => ({ x, y });
const face = (over: Partial<FaceInfo> = {}): FaceInfo => ({
  left: 100, top: 100, width: 300, height: 360, yaw: 0, pitch: 0, roll: 0, leftEyeOpen: 0.9, rightEyeOpen: 0.9,
  leftEye: pt(320, 220), rightEye: pt(180, 220), noseBase: pt(250, 300), mouthLeft: pt(300, 380), mouthRight: pt(200, 380),
  brightness: 120, sharpness: 150, ...over,
});
const shot = (embedding: number[] | null, faces: FaceInfo[] = [face()]): FaceAnalysis => ({
  imageWidth: 960, imageHeight: 1280, faces, embeddedFace: 0, embedding, detectMs: 40, embedMs: 90,
});
const templates = new Map<number, number[][]>([
  [10, [[1, 0, 0]]],
  [11, [[0, 1, 0]]],
  [12, [[0.98, 0.2, 0]]],
]);

describe('scanDecision (pindai 1:N)', () => {
  it('cocok dengan pekerja yang belum absen', () => {
    const d = scanDecision(shot([0, 1, 0.05]), templates, [10, 11], RULE, 'm1');
    expect(d).toMatchObject({ kind: 'match', employeeId: 11, check: { status: 'match', modelVersion: 'm1' } });
  });

  it('pekerja yang sudah absen tidak dicocokkan lagi', () => {
    expect(scanDecision(shot([0, 1, 0]), templates, [10], RULE, 'm1').kind).toBe('unknown');
  });

  it('dua pekerja mirip: mandor memilih', () => {
    const d = scanDecision(shot([1, 0.1, 0]), templates, [10, 12], RULE, 'm1');
    expect(d.kind).toBe('ambiguous');
    if (d.kind === 'ambiguous') expect(d.options.map((o) => o.employeeId).sort()).toEqual([10, 12]);
  });

  it('foto tanpa wajah atau dengan dua wajah ditolak', () => {
    expect(scanDecision(shot(null, []), templates, [10], RULE, 'm1')).toMatchObject({ kind: 'bad_photo', issues: ['no_face'] });
    expect(scanDecision(shot([1, 0, 0], [face(), face({ width: 280 })]), templates, [10], RULE, 'm1').kind).toBe('bad_photo');
  });

  it('pilihan mandor tetap mencatat skor', () => {
    expect(pickedCheck({ score: 0.7 }, RULE, 'm1').status).toBe('match');
    expect(pickedCheck({ score: 0.3 }, RULE, 'm1').status).toBe('no_match');
  });
});
