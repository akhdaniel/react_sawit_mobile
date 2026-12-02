import { randomUUID } from 'expo-crypto';

import { CONSENT_VERSION, flushTrackBatches } from '@/db/repositories/tracking';
import { trackingConsent } from '@/db/schema';
import type { AppDatabase } from '@/db/types';
import { makeTxCommon, type TxContext } from '@/features/common/tx-factory';

/** Simpan persetujuan/penolakan pelacakan untuk versi teks sekarang (dikirim saat sinkron). */
export function saveConsent(db: AppDatabase, ctx: TxContext, accepted: boolean): string {
  const common = makeTxCommon(ctx, randomUUID());
  db.insert(trackingConsent).values({ ...common, version: CONSENT_VERSION, accepted }).run();
  return common.mobileUuid;
}

/** Bungkus titik perekam menjadi transaksi track_batch; lokasi transaksi = titik terakhir batch. */
export function flushTracks(db: AppDatabase, ctx: Omit<TxContext, 'fix'>): string[] {
  return flushTrackBatches(db, randomUUID, (uuid, last, mocked) =>
    makeTxCommon({ ...ctx, fix: { lat: last.lat, lng: last.lng, accuracyM: last.acc, mocked, timestampMs: Date.parse(last.t), source: 'current' } }, uuid),
  );
}
