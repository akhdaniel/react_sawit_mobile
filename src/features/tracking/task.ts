/**
 * Task lokasi latar belakang (expo-location + TaskManager, foreground service Android). Hanya menyimpan titik ke
 * DB lokal dan memeriksa aturan berhenti; pembungkusan ke transaksi dilakukan saat sinkron.
 * defineTask WAJIB dipanggil di scope global saat bundle dimuat (diimpor dari app/_layout).
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { getAppDatabase } from '../../db/client';
import { recordLocations, type RawLocation } from '../../db/repositories/tracking';

export const TRACK_TASK = 'xsm-track-location';

export function toRawLocation(l: Location.LocationObject): RawLocation {
  return {
    t: new Date(l.timestamp).toISOString(),
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    acc: l.coords.accuracy ?? null,
    // Android memberi -1/null bila tidak tahu.
    speed: l.coords.speed != null && l.coords.speed >= 0 ? l.coords.speed : null,
    mocked: !!l.mocked,
  };
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TRACK_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  try {
    const { db } = await getAppDatabase();
    const result = recordLocations(db, data.locations.map(toRawLocation));
    if (result.ended) await Location.stopLocationUpdatesAsync(TRACK_TASK);
  } catch {
    // Best effort: titik berikutnya dicoba lagi.
  }
});
