import { mapLayers } from '@/db/repositories/field-map';
import { applyMasterChanges } from '@/db/repositories/master';
import { upsertDocument } from '@/db/repositories/documents';
import { attendance, harvestTicket, inspection, inspectionFinding, spb, spbLine } from '@/db/schema';
import { masterResponseSchema } from '@/sync/contract';
import { createTestDb } from '@/test/db';
import { attendanceRow, harvestTicketRow, seedMaster, txCommon } from '@/test/fixtures';

const D = '2026-10-18';
const rect = (x: number) => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 0.5],
      [x + 0.01, 0.5],
      [x + 0.01, 0.51],
      [x, 0.51],
      [x, 0.5],
    ],
  ],
});

function setup() {
  const { db } = createTestDb();
  seedMaster(db, D);
  const page = masterResponseSchema.parse({
    cursor: 'v2',
    server_time: '2026-10-18T00:00:00.000Z',
    changes: {
      block: {
        upserts: [
          { id: 1, code: 'A01', afdeling_id: 1, ha: 30, planting_year: 2010, status: 'TM', bjr_kg: 18.5, polygon_geojson: rect(101.4) },
          { id: 2, code: 'A02', afdeling_id: 1, ha: 25, planting_year: 2010, status: 'TM', bjr_kg: 18.5, polygon_geojson: rect(101.41) },
          { id: 3, code: 'A03', afdeling_id: 1, ha: 20, planting_year: 2010, status: 'TM', bjr_kg: 18.5, polygon_geojson: null },
          { id: 9, code: 'Z09', afdeling_id: 2, ha: 20, planting_year: 2010, status: 'TM', bjr_kg: 18.5, polygon_geojson: null },
        ],
      },
      tph: {
        upserts: [
          { id: 1, code: 'T01', block_id: 1, lat: 0.505, lng: 101.405 },
          { id: 2, code: 'T02', block_id: 2, lat: null, lng: null },
        ],
      },
      work_plan: {
        upserts: [{ id: 2, date: D, afdeling_id: 1, block_id: 3, activity_id: 1, gang_id: 1, target_ha: 5, target_bunch: 100 }],
      },
      open_finding: {
        upserts: [
          {
            id: 70,
            mobile_uuid: null,
            blok_id: 2,
            category: 'piringan_kotor',
            severity: 'major',
            description: 'Piringan kotor',
            state: 'open',
            lat: 0.505,
            lng: 101.415,
          },
          {
            id: 71,
            mobile_uuid: null,
            blok_id: 9,
            category: 'piringan_kotor',
            severity: 'minor',
            description: 'Afdeling lain',
            state: 'open',
          },
        ],
      },
    },
  });
  applyMasterChanges(db, page.changes, page.cursor);
  return db;
}

describe('lapisan peta HP', () => {
  it('status blok dari tiket HP ini: rencana, sudah dipanen, restan', () => {
    const db = setup();
    // Blok 1: tiket hari ini belum masuk SPB → restan; blok 2: tiket hari ini sudah di SPB → sudah dipanen.
    const t1 = harvestTicketRow({ blockId: 1, tphId: 1, ripe: 20, unripe: 1 });
    const t2 = harvestTicketRow({ blockId: 2, tphId: 2, ripe: 10, unripe: 0 });
    // Tiket lama di luar jendela 7 hari tidak dihitung restan.
    const old = harvestTicketRow({ blockId: 2, tphId: 2, workDate: '2026-10-11' });
    db.insert(harvestTicket).values([t1, t2, old]).run();
    const s = txCommon({ lat: null, lng: null });
    db.insert(spb)
      .values({ ...s, workDate: D, spbNo: 'SPB-1', vehicleId: 1, driverName: 'Sopir', destination: 'internal_mill', totalBunch: 10, estKg: 185, photoIds: [], status: 'queued' })
      .run();
    db.insert(spbLine).values({ spbUuid: s.mobileUuid, harvestTicketUuid: t2.mobileUuid }).run();

    const layers = mapLayers(db, D, [1]);
    const byCode = Object.fromEntries(layers.blocks.map((b) => [b.code, b]));
    expect(byCode.A01).toMatchObject({ status: 'restan', tickets: 1, bunches: 21, restan: 21 });
    expect(byCode.A02).toMatchObject({ status: 'harvested', tickets: 1, bunches: 10, restan: 0 });
    expect(byCode.A03).toMatchObject({ status: 'planned', tickets: 0, geojson: null });
    expect(byCode.Z09).toBeUndefined();
    // TPH tanpa koordinat tidak digambar.
    expect(layers.tphs).toEqual([{ id: 1, code: 'T01', blockId: 1, lat: 0.505, lng: 101.405, restan: 21 }]);

    // Terangkut menurut server (SPB HP lain): restan hilang.
    upsertDocument(db, t1.mobileUuid, { name: t1.ticketNo, state: 'draft', transported: true }, '2026-10-18T03:00:00.000Z');
    expect(mapLayers(db, D, [1]).blocks.find((b) => b.id === 1)?.status).toBe('harvested');
    // Tanggal lain: tidak ada tiket, rencana kerja hanya untuk D.
    expect(new Set(mapLayers(db, '2026-10-30', [1]).blocks.map((b) => b.status))).toEqual(new Set(['none']));
  });

  it('titik transaksi berkoordinat dan temuan master + lokal', () => {
    const db = setup();
    const ticket = harvestTicketRow({ blockId: 1, tphId: 1 });
    db.insert(harvestTicket)
      .values([ticket, harvestTicketRow({ blockId: 1, tphId: 1, lat: null, lng: null })])
      .run();
    db.insert(harvestTicket)
      .values(harvestTicketRow({ blockId: 1, tphId: 1, status: 'rejected' }))
      .run();
    db.insert(attendance).values(attendanceRow()).run();
    const insp = txCommon();
    db.insert(inspection)
      .values({
        ...insp,
        workDate: D,
        inspectionType: 'mutu_panen',
        templateId: 1,
        blockId: 2,
        sampleSize: 1,
        lines: [],
        scorePct: 80,
        photoIds: [],
        status: 'queued',
      })
      .run();
    db.insert(inspectionFinding)
      .values({
        findingUuid: 'f-local',
        inspectionUuid: insp.mobileUuid,
        category: 'piringan_kotor',
        severity: 'critical',
        description: 'Lokal',
        lat: 0.506,
        lng: 101.416,
        photoIds: [],
      })
      .run();

    const layers = mapLayers(db, D, [1]);
    expect(layers.points.map((p) => p.kind).sort()).toEqual(['attendance', 'harvest_ticket', 'inspection']);
    expect(layers.points.find((p) => p.kind === 'harvest_ticket')).toMatchObject({
      uuid: ticket.mobileUuid,
      blockId: 1,
      lat: 0.51,
      lng: 101.45,
    });
    expect(layers.findings).toEqual([
      { key: 'id:70', source: 'server', severity: 'major', description: 'Piringan kotor', blockId: 2, lat: 0.505, lng: 101.415 },
      { key: 'f-local', source: 'local', severity: 'critical', description: 'Lokal', blockId: 2, lat: 0.506, lng: 101.416 },
    ]);
  });
});
