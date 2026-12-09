import { liveGuide } from '@/features/face/live-guide';
import type { FaceAnalysis, FaceInfo } from '../../../../modules/xsm-face';

const face = (over: Partial<FaceInfo> = {}): FaceInfo => ({
  left: 160, top: 200, width: 160, height: 190, yaw: 3, pitch: -2, roll: 0, leftEyeOpen: 0.9, rightEyeOpen: 0.9,
  leftEye: null, rightEye: null, noseBase: null, mouthLeft: null, mouthRight: null, brightness: 120, sharpness: 80,
  ...over,
});
const snap = (faces: FaceInfo[]): FaceAnalysis => ({
  imageWidth: 480, imageHeight: 640, faces, embeddedFace: -1, embedding: null, detectMs: 30, embedMs: 0,
});

describe('liveGuide', () => {
  it('wajah layak: kotak relatif terhadap snapshot', () => {
    const g = liveGuide(snap([face()]));
    expect(g.state).toBe('ok');
    expect(g.box).toEqual({ x: 160 / 480, y: 200 / 640, width: 160 / 480, height: 190 / 640 });
    expect(g.yaw).toBe(3);
  });

  it('memberi petunjuk sesuai masalah utama', () => {
    expect(liveGuide(snap([])).state).toBe('no_face');
    expect(liveGuide(snap([face(), face({ width: 120 })])).state).toBe('multiple');
    expect(liveGuide(snap([face(), face({ width: 40 })])).state).toBe('ok');
    expect(liveGuide(snap([face({ width: 60 })])).state).toBe('small');
    expect(liveGuide(snap([face({ yaw: 35 })])).state).toBe('turned');
    expect(liveGuide(snap([face({ brightness: 30 })])).state).toBe('dark');
    expect(liveGuide(snap([face({ brightness: 240 })])).state).toBe('bright');
  });
});
