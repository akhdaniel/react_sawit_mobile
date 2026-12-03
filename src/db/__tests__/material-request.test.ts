import { eq } from 'drizzle-orm';

import { upsertDocument } from '@/db/repositories/documents';
import { applyMasterChanges } from '@/db/repositories/master';
import {
  canCorrectRequest,
  materialRequestView,
  materialRequestViews,
  stockByProduct,
  type MaterialRequestInput,
} from '@/db/repositories/material-request';
import { buildTxItem } from '@/db/repositories/outbox';
import { materialRequest } from '@/db/schema';
import { saveMaterialRequest, saveReceipt } from '@/features/material/actions';
import type { TxContext } from '@/features/common/tx-factory';
import { masterResponseSchema, txItemSchema } from '@/sync/contract';
import { createTestDb } from '@/test/db';
import { seedMaster } from '@/test/fixtures';

jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));

const D = '2026-10-18';
const ctx: TxContext = {
  userId: 7,
  deviceId: 'dev-test-001',
  trusted: { iso: '2026-10-18T01:00:00.000Z', source: 'server' } as TxContext['trusted'],
  deviceNowIso: '2026-10-18T01:00:02.000Z',
  fix: null,
  rooted: false,
};
const input = (over: Partial<MaterialRequestInput> = {}): MaterialRequestInput => ({
  workDate: '2026-10-19',
  afdelingId: 1,
  blockId: 1,
  activityId: null,
  lines: [{ product_id: 60, qty: 20, uom: 'L' }],
  note: ' semprot minggu ini ',
  ...over,
});

function setup() {
  const { db } = createTestDb();
  seedMaster(db, D);
  const page = masterResponseSchema.parse({
    cursor: 'v2',
    server_time: '2026-10-18T00:00:00.000Z',
    changes: {
      afdeling: {
        upserts: [
          { id: 1, code: 'AFD01', name: 'Afdeling I', estate_id: 1, polygon_geojson: null, has_warehouse: true },
          { id: 2, code: 'AFD02', name: 'Afdeling II', estate_id: 1, polygon_geojson: null, has_warehouse: false },
        ],
      },
      block: { upserts: [{ id: 2, code: 'B01', afdeling_id: 2, ha: 25, planting_year: 2012, status: 'TM', bjr_kg: 17, polygon_geojson: null }] },
      product: {
        upserts: [
          { id: 60, name: 'Glifosat', uom: 'L', is_fertilizer: false, dosage_per_ha: 2, stock_estate: 40, stock_afdeling: [{ afdeling_id: 1, qty: 6 }] },
          { id: 50, name: 'Urea', uom: 'kg', is_fertilizer: true, fertilizer_group_id: 7, dosage_kg_per_tree: 1.5, stock_estate: null, stock_afdeling: [] },
        ],
      },
    },
  });
  applyMasterChanges(db, page.changes, page.cursor);
  return db;
}

const setStatus = (db: ReturnType<typeof setup>, uuid: string, status: 'accepted' | 'posted' | 'rejected', rejectReason: string | null = null) =>
  db.update(materialRequest).set({ status, rejectReason }).where(eq(materialRequest.mobileUuid, uuid)).run();

describe('permintaan material', () => {
  it('validasi dengan kode tolak server', () => {
    const db = setup();
    const issues = (i: MaterialRequestInput, afds = [1]) => {
      const r = saveMaterialRequest(db, ctx, i, afds);
      return r.ok ? [] : r.issues;
    };
    expect(issues(input(), [2])).toEqual(['afdeling_forbidden']);
    expect(issues(input({ afdelingId: 2, blockId: 2 }), [1, 2])).toEqual(['afdeling_without_warehouse']);
    expect(issues(input({ lines: [{ product_id: 60, qty: 1, uom: 'kg' }] }))).toEqual(['uom_mismatch']);
    expect(issues(input({ blockId: 2 }))).toEqual(['block_outside_afdeling']);
    expect(issues(input({ lines: [] }))).toEqual(['no_lines']);
    expect(issues(input({ lines: [{ product_id: 60, qty: 0, uom: 'L' }] }))).toEqual(['qty_invalid']);
    expect(issues(input({ lines: [{ product_id: 60, qty: 1, uom: 'L' }, { product_id: 60, qty: 2, uom: 'L' }] }))).toEqual(['duplicate_product']);
    expect(issues(input({ lines: [{ product_id: 999, qty: 1, uom: 'L' }] }))).toEqual(['unknown_product']);
  });

  it('status mengikuti transaksi & dokumen server; terima hanya setelah disetujui, sekali saja', () => {
    const db = setup();
    const r = saveMaterialRequest(db, ctx, input({ blockId: null }), [1]);
    if (!r.ok) throw new Error('gagal simpan');
    const view = () => materialRequestView(db, r.mobileUuid)!;
    expect(view()).toMatchObject({ state: 'queued', note: 'semprot minggu ini', blockCode: null, afdelingName: 'Afdeling I' });
    expect(view().lineViews).toEqual([{ productId: 60, name: 'Glifosat', uom: 'L', qty: 20, received: null }]);
    expect(saveReceipt(db, ctx, r.mobileUuid, [{ product_id: 60, qty: 20 }], null)).toEqual({ ok: false, issues: ['request_not_approved'] });

    setStatus(db, r.mobileUuid, 'accepted');
    expect(view().state).toBe('waiting');
    expect(canCorrectRequest(db, r.mobileUuid)).toBe(true);

    setStatus(db, r.mobileUuid, 'posted');
    upsertDocument(db, r.mobileUuid, { name: 'PM/2026/0007', state: 'approved', state_label: 'Disetujui - Disiapkan Gudang' }, '2026-10-18T02:00:00.000Z');
    expect(view()).toMatchObject({ state: 'approved', docNo: 'PM/2026/0007' });
    expect(canCorrectRequest(db, r.mobileUuid)).toBe(false);
    expect(saveReceipt(db, ctx, r.mobileUuid, [{ product_id: 50, qty: 1 }], null)).toEqual({ ok: false, issues: ['line_not_requested'] });

    const ok = saveReceipt(db, ctx, r.mobileUuid, [{ product_id: 60, qty: 18 }], ' kurang 2 L ');
    expect(ok.ok).toBe(true);
    expect(view().state).toBe('received');
    expect(view().lineViews[0]!.received).toBe(18);
    expect(saveReceipt(db, ctx, r.mobileUuid, [{ product_id: 60, qty: 18 }], null)).toEqual({ ok: false, issues: ['already_received'] });

    // Item kontrak sesuai skema server (baris dikirim apa adanya).
    if (!ok.ok) return;
    const req = buildTxItem(db, 'material_request', db.select().from(materialRequest).where(eq(materialRequest.mobileUuid, r.mobileUuid)).get()!, '1.0.0');
    if (!req.ok) throw new Error(req.error);
    expect(txItemSchema.safeParse(req.item).success).toBe(true);
    expect(req.item.payload).toMatchObject({ afdeling_id: 1, block_id: null, lines: [{ product_id: 60, qty: 20, uom: 'L' }] });
  });

  it('diterima dari HP lain (dokumen server) dan ditolak asisten', () => {
    const db = setup();
    const a = saveMaterialRequest(db, ctx, input(), [1]);
    const b = saveMaterialRequest(db, ctx, input({ lines: [{ product_id: 50, qty: 100, uom: 'kg' }] }), [1]);
    if (!a.ok || !b.ok) throw new Error('gagal simpan');
    setStatus(db, a.mobileUuid, 'accepted');
    setStatus(db, a.mobileUuid, 'posted');
    upsertDocument(db, a.mobileUuid, { name: 'PM/2026/0008', state: 'received' }, '2026-10-18T02:00:00.000Z');
    setStatus(db, b.mobileUuid, 'accepted');
    setStatus(db, b.mobileUuid, 'rejected', 'rejected_by_assistant: stok habis');
    const states = Object.fromEntries(materialRequestViews(db).map((v) => [v.mobileUuid, v.state]));
    expect(states).toEqual({ [a.mobileUuid]: 'received', [b.mobileUuid]: 'rejected' });
  });

  it('koreksi sebelum disetujui menggantikan permintaan asal di daftar', () => {
    const db = setup();
    const a = saveMaterialRequest(db, ctx, input(), [1]);
    if (!a.ok) throw new Error('gagal simpan');
    const fix = saveMaterialRequest(db, ctx, input({ lines: [{ product_id: 60, qty: 25, uom: 'L' }], correctionOf: a.mobileUuid }), [1]);
    expect(fix.ok).toBe(true);
    expect(materialRequestViews(db).map((v) => v.lines[0]!.qty)).toEqual([25]);
    expect(canCorrectRequest(db, a.mobileUuid)).toBe(false);
    expect(saveMaterialRequest(db, ctx, input({ correctionOf: a.mobileUuid }), [1])).toEqual({ ok: false, issues: ['request_already_approved'] });
  });

  it('stok gudang estate & gudang afdeling dari master produk', () => {
    const db = setup();
    expect(stockByProduct(db, 1).get(60)).toEqual({ estate: 40, afdeling: 6 });
    // Afdeling tanpa baris stok = 0; produk tanpa pelacakan stok = null.
    expect(stockByProduct(db, 2).get(60)).toEqual({ estate: 40, afdeling: 0 });
    expect(stockByProduct(db, 1).get(50)).toEqual({ estate: null, afdeling: null });
  });
});
