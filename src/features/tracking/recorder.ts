/**
 * Pengendali perekam jejak: izin lokasi (foreground lalu latar belakang), mulai/berhenti update lokasi, dan
 * pemulihan saat aplikasi dibuka (Android menghentikan task bila aplikasi ditutup paksa).
 */
import * as Location from 'expo-location';

import { activeSession, endSession, startSession, stopAtFor, type EndReason } from '@/db/repositories/tracking';
import type { AppDatabase } from '@/db/types';
import { t } from '@/i18n/id';

import { TRACK_TASK } from './task';

/** Titik tiap ±60 detik dengan akurasi seimbang (hemat baterai); saringan 50 m/5 menit ada di repository. */
const UPDATE_OPTIONS: Location.LocationTaskOptions = {
  accuracy: Location.Accuracy.Balanced,
  timeInterval: 60_000,
  distanceInterval: 0,
  foregroundService: {
    notificationTitle: t('tracking.notifTitle'),
    notificationBody: t('tracking.notifBody'),
    killServiceOnDestroy: false,
  },
};

export type StartFailure = 'permission_denied' | 'background_denied' | 'app_update_required' | 'start_failed';

/**
 * Minta izin lokasi foreground lalu latar belakang (Android 11+: membuka pengaturan, beri penjelasan dulu).
 * APK lama yang dibangun sebelum izin latar belakang ada di manifest menolak permintaan dengan error: perlu APK baru.
 */
export async function ensurePermissions(): Promise<StartFailure | null> {
  try {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') return 'permission_denied';
    const bg = await Location.requestBackgroundPermissionsAsync();
    return bg.status === 'granted' ? null : 'background_denied';
  } catch (err) {
    return /ACCESS_BACKGROUND_LOCATION|FOREGROUND_SERVICE/.test(String(err)) ? 'app_update_required' : 'start_failed';
  }
}

async function startUpdates(): Promise<boolean> {
  try {
    if (!(await Location.hasStartedLocationUpdatesAsync(TRACK_TASK))) await Location.startLocationUpdatesAsync(TRACK_TASK, UPDATE_OPTIONS);
    return true;
  } catch {
    return false;
  }
}

export interface StartInput {
  uuid: string;
  userId: number;
  kind: 'spb' | 'mandor';
  vehicleId: number | null;
  spbUuid: string | null;
  nowIso: string;
  /** Pukul 18.00 lokal hari ini (ISO), batas sesi mandor. */
  localStopIso: string;
}

export async function startRecording(db: AppDatabase, input: StartInput): Promise<StartFailure | null> {
  const denied = await ensurePermissions();
  if (denied) return denied;
  const { nowIso, localStopIso, ...session } = input;
  startSession(db, { ...session, startedAt: nowIso, stopAt: stopAtFor(input.kind, nowIso, localStopIso) });
  if (await startUpdates()) return null;
  endSession(db, input.uuid, 'manual', nowIso);
  return 'start_failed';
}

export async function stopRecording(db: AppDatabase, reason: EndReason, nowIso: string): Promise<void> {
  const session = activeSession(db);
  if (session) endSession(db, session.uuid, reason, nowIso);
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TRACK_TASK)) await Location.stopLocationUpdatesAsync(TRACK_TASK);
  } catch {
    // Task sudah berhenti.
  }
}

/** Saat aplikasi dibuka: sesi aktif yang lewat batas diakhiri, yang masih berlaku dilanjutkan bila task mati. */
export async function resumeRecording(db: AppDatabase, nowIso: string): Promise<void> {
  const session = activeSession(db);
  if (!session) return;
  if (nowIso >= session.stopAt) {
    await stopRecording(db, session.kind === 'spb' ? 'max_duration' : 'end_of_day', session.stopAt);
    return;
  }
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status === 'granted') await startUpdates();
}

/** Mandor absen pulang: rekam jejak kerjanya berhenti (sesi SPB tidak terpengaruh). */
export async function stopMandorRecording(db: AppDatabase, nowIso: string): Promise<void> {
  if (activeSession(db)?.kind === 'mandor') await stopRecording(db, 'end_of_day', nowIso);
}
