/**
 * Cek wajah hidup (H5) dengan tantangan menoleh: hadap depan → menoleh ke satu sisi → menoleh ke sisi lain →
 * hadap depan lagi. Foto atau layar yang diarahkan ke kamera tidak bisa mengubah sudut kepala ke dua arah.
 * Dihitung dari snapshot preview (beberapa kali per detik); tidak bergantung pada tanda sudut tiap HP.
 */

export type LivenessStep = 'front' | 'turn_first' | 'turn_second' | 'back_front' | 'passed';

export interface LivenessState {
  step: LivenessStep;
  /** Tanda sudut menoleh pertama (+1/-1); sisi kedua harus berlawanan. */
  firstSign: number;
  /** Waktu tantangan dimulai (ms); tantangan diulang bila terlalu lama. */
  startedAt: number;
  /** Waktu terakhir wajah terlihat. */
  lastSeenAt: number;
  /** Waktu lolos; hasil berlaku sebentar untuk foto berikutnya. */
  passedAt: number;
}

export interface LivenessSample {
  at: number;
  /** null bila tidak ada wajah di snapshot. */
  yaw: number | null;
}

export const LIVENESS_LIMITS = {
  /** Batas "hadap depan". */
  frontMax: 10,
  /** Sudut minimal dianggap menoleh. */
  turnMin: 15,
  /** Wajah hilang lebih lama dari ini: tantangan diulang (orang lain bisa masuk bingkai). */
  lostMs: 1500,
  /** Batas waktu menyelesaikan tantangan. */
  timeoutMs: 15000,
  /** Lama hasil lolos berlaku untuk foto. */
  validMs: 8000,
};

export const initialLiveness = (at: number): LivenessState => ({ step: 'front', firstSign: 0, startedAt: at, lastSeenAt: at, passedAt: 0 });

export function advanceLiveness(state: LivenessState, sample: LivenessSample, limits = LIVENESS_LIMITS): LivenessState {
  if (sample.yaw === null) {
    return sample.at - state.lastSeenAt > limits.lostMs ? initialLiveness(sample.at) : state;
  }
  const seen = { ...state, lastSeenAt: sample.at };
  if (state.step === 'passed') {
    return sample.at - state.passedAt > limits.validMs ? initialLiveness(sample.at) : seen;
  }
  if (sample.at - state.startedAt > limits.timeoutMs) return initialLiveness(sample.at);
  const yaw = sample.yaw;
  const sign = Math.sign(yaw);
  switch (state.step) {
    case 'front':
      return Math.abs(yaw) <= limits.frontMax ? { ...seen, step: 'turn_first', startedAt: sample.at } : seen;
    case 'turn_first':
      return Math.abs(yaw) >= limits.turnMin ? { ...seen, step: 'turn_second', firstSign: sign } : seen;
    case 'turn_second':
      return Math.abs(yaw) >= limits.turnMin && sign === -state.firstSign ? { ...seen, step: 'back_front' } : seen;
    case 'back_front':
      return Math.abs(yaw) <= limits.frontMax ? { ...seen, step: 'passed', passedAt: sample.at } : seen;
  }
}

/** Lolos dan masih berlaku pada waktu ``at``. */
export function livenessPassed(state: LivenessState, at: number, limits = LIVENESS_LIMITS): boolean {
  return state.step === 'passed' && at - state.passedAt <= limits.validMs;
}
