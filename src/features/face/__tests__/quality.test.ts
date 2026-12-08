import { faceIssues, photoIssues } from '@/features/face/quality';
import type { FaceAnalysis, FaceInfo } from '../../../../modules/xsm-face';

const pt = (x: number, y: number) => ({ x, y });
const face = (over: Partial<FaceInfo> = {}): FaceInfo => ({
  left: 100, top: 100, width: 300, height: 360, yaw: 2, pitch: -3, roll: 1,
  leftEyeOpen: 0.9, rightEyeOpen: 0.95,
  leftEye: pt(320, 220), rightEye: pt(180, 220), noseBase: pt(250, 300), mouthLeft: pt(300, 380), mouthRight: pt(200, 380),
  brightness: 120, sharpness: 150,
  ...over,
});
const analysis = (faces: FaceInfo[]): FaceAnalysis => ({
  imageWidth: 960, imageHeight: 1280, faces, embeddedFace: faces.length ? 0 : -1, embedding: null, detectMs: 40, embedMs: 0,
});

describe('faceIssues', () => {
  it('wajah layak tanpa masalah', () => {
    expect(faceIssues(face())).toEqual([]);
  });

  it('mendeteksi kecil, menoleh, mata terpejam, gelap, buram, titik tidak lengkap', () => {
    expect(faceIssues(face({ width: 80 }))).toContain('too_small');
    expect(faceIssues(face({ yaw: 35 }))).toContain('turned');
    expect(faceIssues(face({ leftEyeOpen: 0.1, rightEyeOpen: 0.05 }))).toContain('eyes_closed');
    expect(faceIssues(face({ brightness: 30 }))).toContain('too_dark');
    expect(faceIssues(face({ brightness: 240 }))).toContain('too_bright');
    expect(faceIssues(face({ sharpness: 5 }))).toContain('blurry');
    expect(faceIssues(face({ mouthLeft: null }))).toContain('no_landmarks');
  });

  it('peluang mata tidak terdeteksi (-1) tidak dianggap terpejam', () => {
    expect(faceIssues(face({ leftEyeOpen: -1, rightEyeOpen: -1 }))).toEqual([]);
  });
});

describe('photoIssues', () => {
  it('tanpa wajah', () => {
    expect(photoIssues(analysis([]))).toEqual(['no_face']);
  });

  it('dua wajah besar ditolak; wajah kecil di latar diabaikan', () => {
    expect(photoIssues(analysis([face(), face({ width: 250 })]))).toContain('multiple_faces');
    expect(photoIssues(analysis([face(), face({ width: 100 })]))).toEqual([]);
  });
});
