/** Penyimpanan uji coba wajah: satu file JSON di folder privat aplikasi (tidak ikut sinkron). */
import { File, Paths } from 'expo-file-system';

import { parseTrial, type TrialData } from './trial';

const TRIAL_FILE = 'face-trial.json';

export function loadTrial(): TrialData {
  const file = new File(Paths.document, TRIAL_FILE);
  return parseTrial(file.exists ? file.textSync() : null);
}

export async function saveTrial(data: TrialData): Promise<void> {
  const file = new File(Paths.document, TRIAL_FILE);
  if (!file.exists) file.create();
  await file.write(JSON.stringify(data));
}

/** Hapus semua data uji coba (data wajah peserta dan catatan) dari HP. */
export function clearTrial(): void {
  const file = new File(Paths.document, TRIAL_FILE);
  if (file.exists) file.delete();
}
