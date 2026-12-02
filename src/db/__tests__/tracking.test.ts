import { eq } from 'drizzle-orm';

import { applyMasterChanges } from '@/db/repositories/master';
import { buildTxItem } from '@/db/repositories/outbox';
import {
  activeSession,
  consentState,
  CONSENT_VERSION,
  flushTrackBatches,
  localStopIso,
  recordLocations,
  sessionRoutes,
  sessionViews,
  startSession,
  stopAtFor,
  type RawLocation,
} from '@/db/repositories/tracking';
import { trackBatch, trackingConsent, trackPoint, trackSession } from '@/db/schema';
import { masterResponseSchema, txItemSchema } from '@/sync/contract';
import { createTestDb } from '@/test/db';
import { seedMaster, txCommon } from '@/test/fixtures';

const START = '2026-12-01T01:00:00.000Z';
/** Titik ke-i: tiap menit, bergerak ``stepM`` meter ke utara (≈ 0,000009° per meter). */
const loc = (minute: number, stepM = 0, over: Partial<RawLocation> = {}): RawLocation => ({
  t: new Date(Date.parse(START) + minute * 60_000).toISOString(),
  lat: 0.5 + (minute * stepM) / 111_320,
  lng: 101.4,
  acc: 10,
  speed: 1.2,
  mocked: false,
  ...over,
});

function setup() {
  const { db } = createTestDb();
  seedMaster(db, '2026-12-01');
  const page = masterResponseSchema.parse({
    cursor: 'v2',
    server_time: START,
    changes: { pks: { upserts: [{ id: 5, code: 'PKS1', name: 'PKS Satu', lat: 0.6, lng: 101.4, radius_m: 300 }] } },
  });
  applyMasterChanges(db, page.changes, page.cursor);
  return db;
}

const begin = (db: ReturnType<typeof setup>, kind: 'spb' | 'mandor', uuid = 'aaaaaaaa-0000-4000-8000-000000000001') =>
  startSession(db, {
    uuid,
    userId: 7,
    kind,
    vehicleId: kind === 'spb' ? 3 : null,
    spbUuid: kind === 'spb' ? 'bbbbbbbb-0000-4000-8000-000000000002' : null,
    startedAt: START,
    stopAt: stopAtFor(kind, START, localStopIso('2026-12-01', 420)),
  });

describe('rekam jejak', () => {
  it('batas berhenti: SPB 6 jam, mandor pukul 18.00 WIB', () => {
    expect(stopAtFor('spb', START, 'x')).toBe('2026-12-01T07:00:00.000Z');
    expect(localStopIso('2026-12-01', 420)).toBe('2026-12-01T11:00:00.000Z');
  });

  it('persetujuan terakhir versi sekarang; ditolak server diabaikan', () => {
    const db = setup();
    expect(consentState(db, 7)).toBe('none');
    db.insert(trackingConsent)
      .values({ ...txCommon({ createdTrustedAt: START }), version: CONSENT_VERSION, accepted: true, status: 'queued' })
      .run();
    expect(consentState(db, 7)).toBe('accepted');
    db.insert(trackingConsent)
      .values({
        ...txCommon({ createdTrustedAt: '2026-12-01T02:00:00.000Z' }),
        version: CONSENT_VERSION,
        accepted: false,
        status: 'queued',
      })
      .run();
    expect(consentState(db, 7)).toBe('declined');
    db.insert(trackingConsent)
      .values({ ...txCommon({ createdTrustedAt: '2026-12-01T03:00:00.000Z' }), version: 'lama', accepted: true, status: 'queued' })
      .run();
    expect(consentState(db, 7)).toBe('none');
  });

  it('saring titik: pindah ≥ 50 m atau ≥ 5 menit; tanpa sesi tidak menyimpan', () => {
    const db = setup();
    expect(recordLocations(db, [loc(0)])).toEqual({ stored: 0, ended: 'manual' });
    begin(db, 'mandor');
    // Diam 0–9 menit: titik pertama, lalu tiap 5 menit.
    const still = Array.from({ length: 10 }, (_, i) => loc(i));
    expect(recordLocations(db, still).stored).toBe(2);
    // Bergerak 60 m/menit: setiap titik disimpan; titik lama/duplikat diabaikan.
    expect(recordLocations(db, [loc(10, 60), loc(11, 60), loc(11, 60), loc(3)]).stored).toBe(2);
    expect(
      db
        .select()
        .from(trackPoint)
        .all()
        .map((p) => p.t.slice(11, 16)),
    ).toEqual(['01:00', '01:05', '01:10', '01:11']);
  });

  it('sesi SPB berhenti saat masuk area PKS; mandor berhenti pukul 18.00', () => {
    const db = setup();
    begin(db, 'spb');
    const r = recordLocations(db, [loc(0), loc(1, 0, { lat: 0.601 }), loc(2, 0, { lat: 0.602 })]);
    expect(r.ended).toBe('arrived_pks');
    expect(db.select().from(trackPoint).all()).toHaveLength(2);
    expect(activeSession(db)).toBeNull();
    expect(db.select().from(trackSession).get()).toMatchObject({ endReason: 'arrived_pks', endedAt: loc(1).t });

    begin(db, 'mandor', 'aaaaaaaa-0000-4000-8000-000000000009');
    expect(recordLocations(db, [loc(0), loc(10 * 60 + 1)])).toEqual({ stored: 1, ended: 'end_of_day' });
  });

  it('sesi baru mengakhiri sesi aktif lama (satu perekam per HP)', () => {
    const db = setup();
    begin(db, 'mandor');
    begin(db, 'spb', 'aaaaaaaa-0000-4000-8000-000000000003');
    expect(db.select().from(trackSession).where(eq(trackSession.endReason, 'replaced')).all()).toHaveLength(1);
    expect(activeSession(db)?.kind).toBe('spb');
  });

  it('titik dibungkus jadi track_batch sesuai kontrak; GPS palsu menandai batch; titik terkirim dibersihkan', () => {
    const db = setup();
    begin(db, 'spb');
    recordLocations(db, [loc(0, 60), loc(1, 60, { mocked: true }), loc(2, 60)]);
    let n = 0;
    const uuids = flushTrackBatches(
      db,
      () => `cccccccc-0000-4000-8000-00000000000${++n}`,
      (mobileUuid, last, mocked) => ({
        ...txCommon({ mobileUuid, lat: last.lat, lng: last.lng, mocked }),
        status: 'queued' as const,
      }),
    );
    expect(uuids).toEqual(['cccccccc-0000-4000-8000-000000000001']);
    const row = db.select().from(trackBatch).get()!;
    expect(row).toMatchObject({ sessionUuid: 'aaaaaaaa-0000-4000-8000-000000000001', vehicleId: 3, mocked: true });
    expect(row.points).toHaveLength(3);
    const built = buildTxItem(db, 'track_batch', row, '1.0.0');
    if (!built.ok) throw new Error(built.error);
    expect(txItemSchema.safeParse(built.item).success).toBe(true);
    expect(built.item.payload).toMatchObject({
      session_uuid: row.sessionUuid,
      vehicle_id: 3,
      spb_uuid: 'bbbbbbbb-0000-4000-8000-000000000002',
    });
    // Tidak dibungkus dua kali; setelah diterima server, salinan titik lokal dihapus.
    expect(
      flushTrackBatches(
        db,
        () => 'x',
        () => ({}) as never,
      ),
    ).toEqual([]);
    expect(sessionViews(db, 7)[0]).toMatchObject({ points: 3, lastAt: loc(2).t });
    db.update(trackBatch).set({ status: 'accepted' }).run();
    flushTrackBatches(
      db,
      () => 'y',
      () => ({}) as never,
    );
    expect(db.select().from(trackPoint).all()).toEqual([]);
    expect(sessionViews(db, 7)[0]?.points).toBe(3);
  });

  it('rute & jarak sesi dari titik lokal dan titik batch (tanpa ganda), per tanggal lokal', () => {
    const db = setup();
    begin(db, 'mandor');
    recordLocations(db, [loc(0, 60), loc(1, 60), loc(2, 60)]);
    flushTrackBatches(
      db,
      () => 'cccccccc-0000-4000-8000-000000000001',
      (mobileUuid, last, mocked) => ({ ...txCommon({ mobileUuid, lat: last.lat, lng: last.lng, mocked }), status: 'queued' as const }),
    );
    // Titik baru belum dibungkus: ikut rute bersama titik di batch.
    recordLocations(db, [loc(3, 60)]);
    const [view] = sessionViews(db, 7);
    expect(view).toMatchObject({ points: 4, lastAt: loc(3).t });
    expect(view!.km).toBeCloseTo(0.18, 2); // 3 langkah × 60 m
    const day = (d: string, next: string) => sessionRoutes(db, 7, localStopIso(d, 420, 0), localStopIso(next, 420, 0));
    const [route] = day('2026-12-01', '2026-12-02');
    expect(route?.route.map((p) => p.t)).toEqual([loc(0).t, loc(1).t, loc(2).t, loc(3).t]);
    expect(route).toMatchObject({ kind: 'mandor', points: 4 });
    expect(day('2026-11-30', '2026-12-01')).toEqual([]);
    expect(sessionRoutes(db, 8, localStopIso('2026-12-01', 420, 0), localStopIso('2026-12-02', 420, 0))).toEqual([]);
  });

  it('alasan berakhir ikut batch terakhir; tanpa titik baru dikirim penanda akhir; hanya sekali', () => {
    const db = setup();
    let n = 0;
    const flush = () =>
      flushTrackBatches(
        db,
        () => `dddddddd-0000-4000-8000-${String(++n).padStart(12, '0')}`,
        (mobileUuid, last, mocked) => ({
          ...txCommon({ mobileUuid, lat: last.lat, lng: last.lng, mocked }),
          status: 'queued' as const,
        }),
      );
    // Tiba di PKS: alasan ikut batch berisi titik terakhir.
    begin(db, 'spb');
    recordLocations(db, [loc(0), loc(1, 0, { lat: 0.601 })]);
    expect(flush()).toHaveLength(1);
    expect(db.select().from(trackBatch).get()).toMatchObject({ endReason: 'arrived_pks' });
    expect(flush()).toEqual([]);

    // Titik sudah terkirim, lalu sesi dihentikan manual: batch penanda berisi titik terakhir.
    const sid = 'aaaaaaaa-0000-4000-8000-000000000010';
    begin(db, 'mandor', sid);
    recordLocations(db, [loc(0, 60), loc(1, 60)]);
    flush();
    db.update(trackSession)
      .set({ endedAt: loc(2).t, endReason: 'manual' })
      .where(eq(trackSession.uuid, sid))
      .run();
    const [marker] = flush();
    const row = db.select().from(trackBatch).where(eq(trackBatch.mobileUuid, marker!)).get()!;
    expect(row).toMatchObject({ endReason: 'manual', sessionUuid: sid });
    expect(row.points).toEqual([{ t: loc(1).t, lat: loc(1, 60).lat, lng: 101.4, acc: 10, speed: 1.2 }]);
    const built = buildTxItem(db, 'track_batch', row, '1.0.0');
    if (!built.ok) throw new Error(built.error);
    expect(txItemSchema.safeParse(built.item).success).toBe(true);
    expect(flush()).toEqual([]);

    // Sesi tanpa titik sama sekali: tidak ada trip di ERP, tidak ada batch.
    begin(db, 'mandor', 'aaaaaaaa-0000-4000-8000-000000000011');
    db.update(trackSession)
      .set({ endedAt: loc(1).t, endReason: 'manual' })
      .where(eq(trackSession.uuid, 'aaaaaaaa-0000-4000-8000-000000000011'))
      .run();
    expect(flush()).toEqual([]);
    expect(db.select().from(trackSession).where(eq(trackSession.uuid, 'aaaaaaaa-0000-4000-8000-000000000011')).get()?.endBatchUuid).toBe(
      'none',
    );
  });

  it('item persetujuan sesuai kontrak', () => {
    const db = setup();
    db.insert(trackingConsent)
      .values({ ...txCommon(), version: CONSENT_VERSION, accepted: true, status: 'queued' })
      .run();
    const built = buildTxItem(db, 'tracking_consent', db.select().from(trackingConsent).get()!, '1.0.0');
    if (!built.ok) throw new Error(built.error);
    expect(txItemSchema.safeParse(built.item).success).toBe(true);
    expect(built.item.payload).toEqual({ version: CONSENT_VERSION, accepted: true });
  });
});
