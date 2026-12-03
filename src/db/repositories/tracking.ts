/**
 * Rekam jejak (F-4): persetujuan privasi, sesi rekam, titik dari task lokasi latar belakang, dan pembungkusan titik
 * menjadi transaksi track_batch saat sinkron.
 *
 * - Task latar belakang hanya menyimpan titik (tanpa konteks transaksi); pembungkusan butuh user/perangkat/waktu
 *   terpercaya sehingga dilakukan di foreground (sinkron, berhenti manual).
 * - Saring titik: HP mengirim titik tiap ±60 detik; disimpan bila sudah pindah ≥ 50 m atau ≥ 5 menit sejak titik
 *   terakhir. Titik 5-menitan saat diam membedakan "berhenti" dari "jejak terputus" di server.
 * - Sesi berhenti otomatis: kerani transport masuk area PKS atau 6 jam; mandor pukul 18.00.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne } from 'drizzle-orm';

import { distanceM } from '../../lib/geo';
import { MAX_TRACK_POINTS } from '../../sync/contract';
import { pks, trackBatch, trackingConsent, trackPoint, trackSession, type TrackPointRow } from '../schema';
import type { AppDatabase } from '../types';

/** Versi teks persetujuan yang ditampilkan HP (naikkan bila teks berubah: pekerja diminta setuju ulang). */
export const CONSENT_VERSION = '2026-12';
export const MIN_MOVE_M = 50;
export const HEARTBEAT_MS = 5 * 60_000;
export const SPB_MAX_MS = 6 * 3600_000;
/** Jam (lokal) sesi mandor berhenti otomatis. */
export const MANDOR_STOP_HOUR = 18;

export type TrackSessionRow = typeof trackSession.$inferSelect;
export type EndReason = NonNullable<TrackSessionRow['endReason']>;
export type ConsentState = 'none' | 'accepted' | 'declined';

export interface RawLocation {
  t: string;
  lat: number;
  lng: number;
  acc: number | null;
  speed: number | null;
  mocked: boolean;
}

// ---- Persetujuan -------------------------------------------------------------------------------------------
/** Persetujuan terakhir user (yang tidak ditolak server) untuk versi teks sekarang. */
export function consentState(db: AppDatabase, userId: number): ConsentState {
  const row = db
    .select({ accepted: trackingConsent.accepted, version: trackingConsent.version })
    .from(trackingConsent)
    .where(and(eq(trackingConsent.userId, userId), ne(trackingConsent.status, 'rejected')))
    .orderBy(desc(trackingConsent.createdTrustedAt))
    .get();
  if (!row || row.version !== CONSENT_VERSION) return 'none';
  return row.accepted ? 'accepted' : 'declined';
}

// ---- Sesi ----------------------------------------------------------------------------------------------------
export function activeSession(db: AppDatabase, userId?: number): TrackSessionRow | null {
  const conds = [isNull(trackSession.endedAt)];
  if (userId != null) conds.push(eq(trackSession.userId, userId));
  return db.select().from(trackSession).where(and(...conds)).orderBy(desc(trackSession.startedAt)).get() ?? null;
}

/** Pukul ``hour`` lokal tanggal kerja ``workDate`` (zona estate, offset tetap) dalam ISO UTC. */
export function localStopIso(workDate: string, utcOffsetMinutes: number, hour = MANDOR_STOP_HOUR): string {
  return new Date(Date.parse(`${workDate}T${String(hour).padStart(2, '0')}:00:00Z`) - utcOffsetMinutes * 60_000).toISOString();
}

/** Batas berhenti otomatis sesi yang dimulai ``startedAt`` (ISO); ``localStopIso`` = pukul 18.00 lokal hari itu. */
export function stopAtFor(kind: TrackSessionRow['kind'], startedAt: string, localStopIso: string): string {
  if (kind === 'spb') return new Date(Date.parse(startedAt) + SPB_MAX_MS).toISOString();
  return localStopIso;
}

/** Mulai sesi baru; sesi aktif lain milik HP ini diakhiri (satu perekam per HP). */
export function startSession(db: AppDatabase, session: Omit<TrackSessionRow, 'endedAt' | 'endReason' | 'endBatchUuid'>): void {
  db.transaction((tx) => {
    tx.update(trackSession).set({ endedAt: session.startedAt, endReason: 'replaced' }).where(isNull(trackSession.endedAt)).run();
    tx.insert(trackSession).values(session).run();
  });
}

export function endSession(db: AppDatabase, uuid: string, reason: EndReason, at: string): void {
  db.update(trackSession).set({ endedAt: at, endReason: reason }).where(and(eq(trackSession.uuid, uuid), isNull(trackSession.endedAt))).run();
}

// ---- Titik dari task lokasi -----------------------------------------------------------------------------------
function lastPoint(db: AppDatabase, sessionUuid: string) {
  return db.select().from(trackPoint).where(eq(trackPoint.sessionUuid, sessionUuid)).orderBy(desc(trackPoint.t)).get();
}

/** PKS berkoordinat yang memuat titik (di dalam radius areanya). */
function arrivedPks(db: AppDatabase, p: { lat: number; lng: number }): boolean {
  return db
    .select()
    .from(pks)
    .where(and(isNotNull(pks.lat), isNotNull(pks.lng), isNotNull(pks.radiusM)))
    .all()
    .some((x) => distanceM(p, { lat: x.lat!, lng: x.lng! }) <= x.radiusM!);
}

export interface RecordResult {
  stored: number;
  /** Alasan sesi berhenti otomatis pada titik ini (task lalu menghentikan update lokasi). */
  ended: EndReason | null;
}

/**
 * Simpan titik untuk sesi aktif (urut waktu, lolos saring) dan periksa aturan berhenti otomatis.
 * Tanpa sesi aktif: tidak menyimpan apa pun dan memberi tahu task untuk berhenti.
 */
export function recordLocations(db: AppDatabase, locations: readonly RawLocation[]): RecordResult {
  const session = activeSession(db);
  if (!session) return { stored: 0, ended: 'manual' };
  let stored = 0;
  let ended: EndReason | null = null;
  let last = lastPoint(db, session.uuid);
  for (const loc of [...locations].sort((a, b) => a.t.localeCompare(b.t))) {
    if (loc.t < session.startedAt) continue;
    if (loc.t >= session.stopAt) {
      ended = session.kind === 'spb' ? 'max_duration' : 'end_of_day';
      break;
    }
    const keep =
      !last || loc.t > last.t && (distanceM(last, loc) >= MIN_MOVE_M || Date.parse(loc.t) - Date.parse(last.t) >= HEARTBEAT_MS);
    if (keep) {
      db.insert(trackPoint).values({ sessionUuid: session.uuid, ...loc }).run();
      last = { ...loc, id: 0, sessionUuid: session.uuid, batchUuid: null };
      stored++;
    }
    if (session.kind === 'spb' && arrivedPks(db, loc)) {
      if (!keep) {
        // Titik kedatangan selalu disimpan sebagai akhir jejak.
        db.insert(trackPoint).values({ sessionUuid: session.uuid, ...loc }).run();
        stored++;
      }
      ended = 'arrived_pks';
      break;
    }
  }
  if (ended) endSession(db, session.uuid, ended, last?.t ?? session.stopAt);
  return { stored, ended };
}

// ---- Pembungkusan ke transaksi ------------------------------------------------------------------------------
/** Kolom umum transaksi untuk satu batch; lokasi = titik terakhir, mocked bila ada titik GPS palsu. */
export type BatchCommonFactory = (mobileUuid: string, last: TrackPointRow, mocked: boolean) => Omit<typeof trackBatch.$inferInsert, 'sessionUuid' | 'vehicleId' | 'spbUuid' | 'points'>;

/**
 * Bungkus semua titik yang belum dibungkus menjadi transaksi track_batch (≤ 500 titik per batch), per sesi.
 * Dipanggil di foreground (sinkron, berhenti manual). Titik yang batch-nya sudah diterima server dihapus.
 */
export function flushTrackBatches(db: AppDatabase, newUuid: () => string, common: BatchCommonFactory): string[] {
  const created: string[] = [];
  db.transaction((tx) => {
    const pending = tx.select().from(trackPoint).where(isNull(trackPoint.batchUuid)).orderBy(asc(trackPoint.sessionUuid), asc(trackPoint.t)).all();
    const bySession = new Map<string, typeof pending>();
    for (const p of pending) bySession.set(p.sessionUuid, [...(bySession.get(p.sessionUuid) ?? []), p]);
    // Sesi yang sudah berakhir tetapi alasannya belum terkirim ke ERP (perlu batch akhir walau tanpa titik baru).
    const endedUnsent = tx
      .select({ uuid: trackSession.uuid })
      .from(trackSession)
      .where(and(isNotNull(trackSession.endedAt), isNull(trackSession.endBatchUuid)))
      .all();
    for (const sessionUuid of new Set([...bySession.keys(), ...endedUnsent.map((s) => s.uuid)])) {
      const session = tx.select().from(trackSession).where(eq(trackSession.uuid, sessionUuid)).get();
      if (!session) continue;
      const ending = session.endedAt && !session.endBatchUuid ? session.endReason : null;
      const rows = bySession.get(sessionUuid) ?? [];
      const insert = (points: TrackPointRow[], mocked: boolean, endReason: typeof ending) => {
        const uuid = newUuid();
        tx.insert(trackBatch)
          .values({ ...common(uuid, points.at(-1)!, mocked), sessionUuid, vehicleId: session.vehicleId, spbUuid: session.spbUuid, points, endReason })
          .run();
        created.push(uuid);
        return uuid;
      };
      let endBatch: string | null = null;
      for (let i = 0; i < rows.length; i += MAX_TRACK_POINTS) {
        const chunk = rows.slice(i, i + MAX_TRACK_POINTS);
        const isLast = i + MAX_TRACK_POINTS >= rows.length;
        const uuid = insert(
          chunk.map(({ t, lat, lng, acc, speed }) => ({ t, lat, lng, acc, speed })),
          chunk.some((c) => c.mocked),
          isLast ? ending : null,
        );
        tx.update(trackPoint).set({ batchUuid: uuid }).where(inArray(trackPoint.id, chunk.map((c) => c.id))).run();
        if (isLast && ending) endBatch = uuid;
      }
      if (ending && !endBatch) {
        // Semua titik sudah terkirim sebelum sesi berakhir: kirim ulang titik terakhir sebagai penanda akhir
        // (ERP tidak menggandakan titik yang sama). Sesi tanpa titik sama sekali tidak punya trip di ERP.
        const last = lastKnownPoint(tx as unknown as AppDatabase, sessionUuid);
        endBatch = last ? insert([last], false, ending) : 'none';
      }
      if (ending) tx.update(trackSession).set({ endBatchUuid: endBatch }).where(eq(trackSession.uuid, sessionUuid)).run();
    }
    // Titik sudah tersimpan di batch yang diterima server: salinan perekam tidak diperlukan lagi.
    const done = tx
      .select({ u: trackBatch.mobileUuid })
      .from(trackBatch)
      .where(inArray(trackBatch.status, ['accepted', 'posted']))
      .all()
      .map((r) => r.u);
    if (done.length) tx.delete(trackPoint).where(inArray(trackPoint.batchUuid, done)).run();
  });
  return created;
}

/** Titik terakhir sesi: dari perekam lokal atau dari batch yang sudah dibuat (titik lokal bisa sudah dibersihkan). */
function lastKnownPoint(db: AppDatabase, sessionUuid: string): TrackPointRow | null {
  const local = db.select().from(trackPoint).where(eq(trackPoint.sessionUuid, sessionUuid)).orderBy(desc(trackPoint.t)).get();
  const sent = db
    .select({ points: trackBatch.points })
    .from(trackBatch)
    .where(and(eq(trackBatch.sessionUuid, sessionUuid), ne(trackBatch.status, 'rejected')))
    .all()
    .flatMap((b) => b.points)
    .sort((x, y) => x.t.localeCompare(y.t))
    .at(-1);
  const candidates = [local ? { t: local.t, lat: local.lat, lng: local.lng, acc: local.acc, speed: local.speed } : null, sent ?? null];
  return candidates.filter((p): p is TrackPointRow => !!p).sort((x, y) => x.t.localeCompare(y.t)).at(-1) ?? null;
}

// ---- Tampilan ------------------------------------------------------------------------------------------------
export interface RoutePoint {
  t: string;
  lat: number;
  lng: number;
}

/** Titik sesi urut waktu: titik perekam lokal + titik di batch (titik lokal terkirim sudah dibersihkan). */
function sessionPoints(db: AppDatabase, sessionUuid: string): RoutePoint[] {
  const local = db
    .select({ t: trackPoint.t, lat: trackPoint.lat, lng: trackPoint.lng })
    .from(trackPoint)
    .where(eq(trackPoint.sessionUuid, sessionUuid))
    .all();
  const sent = db
    .select({ points: trackBatch.points })
    .from(trackBatch)
    .where(and(eq(trackBatch.sessionUuid, sessionUuid), ne(trackBatch.status, 'rejected')))
    .all()
    .flatMap((b) => b.points.map(({ t, lat, lng }) => ({ t, lat, lng })));
  // Titik lokal yang sudah dibungkus juga ada di batch; titik penanda akhir sesi dikirim ulang: unik per waktu.
  const byTime = new Map<string, RoutePoint>();
  for (const p of [...local, ...sent]) byTime.set(p.t, p);
  return [...byTime.values()].sort((a, b) => a.t.localeCompare(b.t));
}

export function routeKm(points: readonly RoutePoint[]): number {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += distanceM(points[i - 1]!, points[i]!);
  return m / 1000;
}

export interface SessionView extends TrackSessionRow {
  points: number;
  lastAt: string | null;
  km: number;
}

/** Sesi terbaru (aktif dulu) beserta jumlah titik dan jarak yang direkam. */
export function sessionViews(db: AppDatabase, userId: number, limit = 20): SessionView[] {
  const sessions = db.select().from(trackSession).where(eq(trackSession.userId, userId)).orderBy(desc(trackSession.startedAt)).limit(limit).all();
  return sessions.map((s) => {
    const points = sessionPoints(db, s.uuid);
    return { ...s, points: points.length, lastAt: points.at(-1)?.t ?? null, km: routeKm(points) };
  });
}

export interface SessionRoute extends SessionView {
  route: RoutePoint[];
}

/** Rute sesi user yang dimulai pada rentang waktu [fromIso, toIso) — untuk lapisan Jejak di peta HP. */
export function sessionRoutes(db: AppDatabase, userId: number, fromIso: string, toIso: string): SessionRoute[] {
  const sessions = db
    .select()
    .from(trackSession)
    .where(and(eq(trackSession.userId, userId), gte(trackSession.startedAt, fromIso), lt(trackSession.startedAt, toIso)))
    .orderBy(asc(trackSession.startedAt))
    .all();
  return sessions
    .map((s) => {
      const route = sessionPoints(db, s.uuid);
      return { ...s, route, points: route.length, lastAt: route.at(-1)?.t ?? null, km: routeKm(route) };
    })
    .filter((s) => s.route.length > 0);
}
