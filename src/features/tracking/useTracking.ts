import { randomUUID } from 'expo-crypto';
import { useCallback } from 'react';

import { useTableQuery } from '@/db/provider';
import { consentState, localStopIso, sessionViews } from '@/db/repositories/tracking';
import { useSession } from '@/features/auth/session-store';
import { useServices } from '@/lib/services';
import type { Role } from '@/sync/contract';

import { flushTracks } from './actions';
import { startRecording, stopRecording, type StartFailure } from './recorder';

/** Peran yang merekam jejak: kerani transport selama SPB, mandor bila mengaktifkan. */
export const TRACKING_ROLES: readonly Role[] = ['kerani_transport', 'mandor_panen', 'mandor_rawat'];
export const MANDOR_TRACK_ROLES: readonly Role[] = ['mandor_panen', 'mandor_rawat'];

export function canTrack(roles: readonly Role[]): boolean {
  return roles.some((r) => TRACKING_ROLES.includes(r));
}

export function useTracking() {
  const services = useServices();
  const { db, clock } = services;
  const user = useSession((s) => s.user);
  const userId = user?.id ?? 0;
  const consent = useTableQuery(['tracking_consent', `user:${userId}`], () => consentState(db, userId));
  const sessions = useTableQuery(['track_session', 'track_point', 'track_batch', `user:${userId}`], () => sessionViews(db, userId));
  const active = sessions.find((s) => !s.endedAt) ?? null;

  const start = useCallback(
    (kind: 'spb' | 'mandor', opts: { vehicleId?: number | null; spbUuid?: string | null } = {}): Promise<StartFailure | null> =>
      startRecording(db, {
        uuid: randomUUID(),
        userId,
        kind,
        vehicleId: opts.vehicleId ?? null,
        spbUuid: opts.spbUuid ?? null,
        nowIso: clock.now().iso,
        localStopIso: localStopIso(clock.workDate(), clock.utcOffsetMinutes),
      }),
    [db, clock, userId],
  );

  const stop = useCallback(async () => {
    await stopRecording(db, 'manual', clock.now().iso);
    // Titik terakhir langsung dibungkus agar terkirim pada sinkron berikutnya.
    const ctx = await services.txContext();
    flushTracks(db, ctx);
  }, [db, clock, services]);

  return { consent, sessions, active, start, stop };
}
