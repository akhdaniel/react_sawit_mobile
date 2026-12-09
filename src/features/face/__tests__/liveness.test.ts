import { advanceLiveness, initialLiveness, livenessPassed, type LivenessState } from '@/features/face/liveness';

const run = (yaws: (number | null)[], start = 0, gap = 300): LivenessState =>
  yaws.reduce<LivenessState>((s, yaw, i) => advanceLiveness(s, { at: start + (i + 1) * gap, yaw }), initialLiveness(start));

describe('cek wajah hidup (menoleh)', () => {
  it('lolos: depan → satu sisi → sisi lain → depan', () => {
    const s = run([2, 20, 5, -22, 1]);
    expect(s.step).toBe('passed');
    expect(livenessPassed(s, s.passedAt + 1000)).toBe(true);
  });

  it('tanda sudut tidak penting: urutan sebaliknya juga lolos', () => {
    expect(run([0, -18, 25, 3]).step).toBe('passed');
  });

  it('menoleh ke sisi yang sama dua kali belum lolos', () => {
    expect(run([0, 20, 5, 25, 0]).step).toBe('turn_second');
  });

  it('foto diam (sudut tetap) tidak pernah lolos', () => {
    expect(run([3, 3, 4, 3, 2, 3, 4]).step).toBe('turn_first');
  });

  it('wajah hilang terlalu lama atau tantangan kelamaan: diulang', () => {
    expect(run([0, 20, null, null, null, null, null, null]).step).toBe('front');
    const slow = run([0, 20, 5, 5, 5, 5, 5, -20], 0, 3000);
    expect(slow.step).not.toBe('passed');
  });

  it('hasil lolos kedaluwarsa', () => {
    const s = run([0, 20, -20, 0]);
    expect(livenessPassed(s, s.passedAt + 60_000)).toBe(false);
  });
});
