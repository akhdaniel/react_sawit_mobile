/**
 * Permintaan material gudang afdeling (F-5): mandor rawat meminta pupuk/bahan kimia untuk afdelingnya, asisten
 * menyetujui (antrean persetujuan), server membuat transfer draft gudang estate → gudang afdeling yang disiapkan
 * gudang, lalu mandor mengonfirmasi jumlah yang diterima (transfer divalidasi sebanyak itu).
 *
 * - Hanya afdeling yang punya gudang afdeling; stok gudang estate dan gudang afdeling dari master produk.
 * - Status permintaan dari status transaksi + dokumen server (nomor PM/…, disetujui/diterima/ditolak), sehingga
 *   penerimaan dari HP lain ikut terlihat setelah sinkron.
 * - Validasi memakai kode tolak server yang sama.
 */
import { and, desc, eq, inArray, ne } from 'drizzle-orm';

import { afdeling, block, materialReceipt, materialRequest, product, txDocument, type MaterialLine, type MaterialRequestLine } from '../schema';
import type { AppDatabase } from '../types';

export type MaterialRequestRow = typeof materialRequest.$inferSelect;

export interface MaterialRequestInput {
  workDate: string;
  afdelingId: number;
  blockId: number | null;
  activityId: number | null;
  lines: MaterialRequestLine[];
  note: string | null;
  correctionOf?: string | null;
}

export type MaterialRequestError =
  | 'no_lines'
  | 'qty_invalid'
  | 'duplicate_product'
  | 'unknown_product'
  | 'afdeling_forbidden'
  | 'afdeling_without_warehouse'
  | 'block_outside_afdeling'
  | 'uom_mismatch'
  | 'request_already_approved';

/**
 * queued = belum diterima server (draft/antre/terkirim); waiting = menunggu asisten; approved = disetujui, disiapkan
 * gudang; received = sudah dikonfirmasi diterima; rejected = ditolak server/asisten.
 */
export type RequestState = 'queued' | 'waiting' | 'approved' | 'received' | 'rejected';

export function validateMaterialRequest(db: AppDatabase, input: MaterialRequestInput, userAfdelingIds: readonly number[]): MaterialRequestError[] {
  const issues: MaterialRequestError[] = [];
  if (!userAfdelingIds.includes(input.afdelingId)) issues.push('afdeling_forbidden');
  else if (!hasWarehouse(db, input.afdelingId)) issues.push('afdeling_without_warehouse');
  if (input.blockId != null) {
    const b = db.select({ afd: block.afdelingId }).from(block).where(eq(block.id, input.blockId)).get();
    if (!b || b.afd !== input.afdelingId) issues.push('block_outside_afdeling');
  }
  if (input.lines.length === 0) issues.push('no_lines');
  if (input.lines.some((l) => !(l.qty > 0))) issues.push('qty_invalid');
  const ids = input.lines.map((l) => l.product_id);
  if (new Set(ids).size !== ids.length) issues.push('duplicate_product');
  if (ids.length) {
    const known = new Map(db.select({ id: product.id, uom: product.uom }).from(product).where(inArray(product.id, ids)).all().map((p) => [p.id, p.uom]));
    if (ids.some((p) => !known.has(p))) issues.push('unknown_product');
    else if (input.lines.some((l) => known.get(l.product_id) !== l.uom)) issues.push('uom_mismatch');
  }
  if (input.correctionOf && !canCorrectRequest(db, input.correctionOf)) issues.push('request_already_approved');
  return issues;
}

export function createMaterialRequest(
  db: AppDatabase,
  common: Omit<typeof materialRequest.$inferInsert, keyof MaterialRequestInput | 'lines' | 'note'>,
  input: MaterialRequestInput,
): string {
  db.insert(materialRequest)
    .values({
      ...common,
      correctionOf: input.correctionOf ?? null,
      workDate: input.workDate,
      afdelingId: input.afdelingId,
      blockId: input.blockId,
      activityId: input.activityId,
      lines: input.lines,
      note: input.note?.trim() || null,
    })
    .run();
  return common.mobileUuid;
}

function liveReceipt(db: AppDatabase, requestUuid: string) {
  return db
    .select()
    .from(materialReceipt)
    .where(and(eq(materialReceipt.requestUuid, requestUuid), ne(materialReceipt.status, 'rejected')))
    .get();
}

export function requestState(row: Pick<MaterialRequestRow, 'status'>, docState: string | null, hasLocalReceipt: boolean): RequestState {
  if (row.status === 'rejected' || docState === 'rejected') return 'rejected';
  if (docState === 'received' || hasLocalReceipt) return 'received';
  if (row.status === 'posted' || docState === 'approved') return 'approved';
  if (row.status === 'accepted') return 'waiting';
  return 'queued';
}

export interface MaterialRequestView extends MaterialRequestRow {
  state: RequestState;
  docNo: string | null;
  afdelingName: string;
  blockCode: string | null;
  lineViews: { productId: number; name: string; uom: string; qty: number; received: number | null }[];
}

function decorate(db: AppDatabase, rows: MaterialRequestRow[]): MaterialRequestView[] {
  if (rows.length === 0) return [];
  const uuids = rows.map((r) => r.mobileUuid);
  const docs = new Map(db.select().from(txDocument).where(inArray(txDocument.mobileUuid, uuids)).all().map((d) => [d.mobileUuid, d]));
  const receipts = new Map(
    db
      .select()
      .from(materialReceipt)
      .where(and(inArray(materialReceipt.requestUuid, uuids), ne(materialReceipt.status, 'rejected')))
      .all()
      .map((r) => [r.requestUuid, r]),
  );
  const productIds = [...new Set(rows.flatMap((r) => r.lines.map((l) => l.product_id)))];
  const products = new Map(db.select().from(product).where(inArray(product.id, productIds)).all().map((p) => [p.id, p]));
  const afds = new Map(db.select().from(afdeling).where(inArray(afdeling.id, rows.map((r) => r.afdelingId))).all().map((a) => [a.id, a.name]));
  const blockIds = rows.map((r) => r.blockId).filter((b): b is number => b != null);
  const blocks = new Map(blockIds.length ? db.select().from(block).where(inArray(block.id, blockIds)).all().map((b) => [b.id, b.code]) : []);
  return rows.map((r) => {
    const doc = docs.get(r.mobileUuid);
    const receipt = receipts.get(r.mobileUuid);
    const got = new Map(receipt?.lines.map((l) => [l.product_id, l.qty]));
    return {
      ...r,
      state: requestState(r, doc?.state ?? null, !!receipt),
      docNo: doc?.name ?? null,
      afdelingName: afds.get(r.afdelingId) ?? `#${r.afdelingId}`,
      blockCode: r.blockId != null ? (blocks.get(r.blockId) ?? `#${r.blockId}`) : null,
      lineViews: r.lines.map((l) => {
        const p = products.get(l.product_id);
        return { productId: l.product_id, name: p?.name ?? `#${l.product_id}`, uom: p?.uom ?? '', qty: l.qty, received: receipt ? (got.get(l.product_id) ?? 0) : null };
      }),
    };
  });
}

/** Permintaan terbaru (yang sudah dikoreksi disembunyikan), terbaru dulu. */
export function materialRequestViews(db: AppDatabase, limit = 100): MaterialRequestView[] {
  const rows = db.select().from(materialRequest).orderBy(desc(materialRequest.createdTrustedAt)).limit(limit).all();
  const corrected = new Set(rows.filter((r) => r.correctionOf && r.status !== 'rejected').map((r) => r.correctionOf));
  return decorate(db, rows.filter((r) => !corrected.has(r.mobileUuid)));
}

export function materialRequestView(db: AppDatabase, mobileUuid: string): MaterialRequestView | null {
  const row = db.select().from(materialRequest).where(eq(materialRequest.mobileUuid, mobileUuid)).get();
  return row ? (decorate(db, [row])[0] ?? null) : null;
}

/** Permintaan boleh diubah (koreksi) selama belum disetujui dan belum punya koreksi yang tidak ditolak. */
export function canCorrectRequest(db: AppDatabase, mobileUuid: string): boolean {
  const view = materialRequestView(db, mobileUuid);
  if (!view || (view.state !== 'queued' && view.state !== 'waiting')) return false;
  const existing = db
    .select({ u: materialRequest.mobileUuid })
    .from(materialRequest)
    .where(and(eq(materialRequest.correctionOf, mobileUuid), ne(materialRequest.status, 'rejected')))
    .get();
  return !existing;
}

// ---- Terima material -------------------------------------------------------
export type ReceiptError = 'request_not_approved' | 'already_received' | 'line_not_requested' | 'qty_invalid';

export function validateReceipt(db: AppDatabase, requestUuid: string, lines: MaterialLine[]): ReceiptError[] {
  const view = materialRequestView(db, requestUuid);
  if (!view || view.state === 'queued' || view.state === 'waiting' || view.state === 'rejected') return ['request_not_approved'];
  if (view.state === 'received') return ['already_received'];
  const issues: ReceiptError[] = [];
  const requested = new Set(view.lines.map((l) => l.product_id));
  const ids = lines.map((l) => l.product_id);
  if (lines.length === 0 || new Set(ids).size !== ids.length || ids.some((p) => !requested.has(p))) issues.push('line_not_requested');
  if (lines.some((l) => !(l.qty >= 0))) issues.push('qty_invalid');
  return issues;
}

export function createReceipt(
  db: AppDatabase,
  common: Omit<typeof materialReceipt.$inferInsert, 'requestUuid' | 'lines' | 'note'>,
  requestUuid: string,
  lines: MaterialLine[],
  note: string | null,
): string {
  db.insert(materialReceipt).values({ ...common, requestUuid, lines, note: note?.trim() || null }).run();
  return common.mobileUuid;
}

export function receiptOf(db: AppDatabase, requestUuid: string) {
  return liveReceipt(db, requestUuid) ?? null;
}

// ---- Gudang & stok (dari master) -------------------------------------------
/** Afdeling punya gudang afdeling: syarat permintaan material. */
export function hasWarehouse(db: AppDatabase, afdelingId: number): boolean {
  return !!db.select({ w: afdeling.hasWarehouse }).from(afdeling).where(eq(afdeling.id, afdelingId)).get()?.w;
}

export interface MaterialStock {
  /** Stok tersedia gudang estate asal material; null = stok tidak dilacak. */
  estate: number | null;
  /** Stok tersedia di gudang afdeling terpilih; null = stok tidak dilacak. */
  afdeling: number | null;
}

/** Stok per produk HP untuk satu afdeling, dari master produk terakhir. */
export function stockByProduct(db: AppDatabase, afdelingId: number | null): Map<number, MaterialStock> {
  return new Map(
    db
      .select({ id: product.id, estate: product.stockEstate, perAfd: product.stockAfdeling })
      .from(product)
      .all()
      .map((p) => {
        const tracked = p.estate != null;
        const atAfd = p.perAfd?.find((s) => s.afdeling_id === afdelingId)?.qty;
        return [p.id, { estate: p.estate, afdeling: tracked ? (atAfd ?? 0) : null }];
      }),
  );
}
