/**
 * Ringkasan harian afdeling dari server (GET /summary) untuk asisten/manajer — baca saja.
 * Disimpan per (afdeling, tanggal) agar angka terakhir tetap tampil saat tidak ada sinyal.
 */
import { and, desc, eq, lt } from 'drizzle-orm';

import type { AfdelingSummary } from '../../sync/contract';
import { dailySummary } from '../schema';
import type { AppDatabase } from '../types';

export interface CachedSummary {
  data: AfdelingSummary;
  fetchedAt: string;
}

/** Simpan/ganti ringkasan satu afdeling-tanggal, lalu buang cache yang lebih tua dari `keepFrom`. */
export function saveSummary(db: AppDatabase, summary: AfdelingSummary, fetchedAt: string, keepFrom?: string): void {
  db.transaction((tx) => {
    const values = { afdelingId: summary.afdeling_id, workDate: summary.date, data: summary as unknown as Record<string, unknown>, fetchedAt };
    tx.insert(dailySummary)
      .values(values)
      .onConflictDoUpdate({ target: [dailySummary.afdelingId, dailySummary.workDate], set: { data: values.data, fetchedAt } })
      .run();
    if (keepFrom) tx.delete(dailySummary).where(lt(dailySummary.workDate, keepFrom)).run();
  });
}

export function cachedSummary(db: AppDatabase, afdelingId: number, workDate: string): CachedSummary | null {
  const row = db
    .select()
    .from(dailySummary)
    .where(and(eq(dailySummary.afdelingId, afdelingId), eq(dailySummary.workDate, workDate)))
    .get();
  return row ? { data: row.data as unknown as AfdelingSummary, fetchedAt: row.fetchedAt } : null;
}

/** Tanggal yang punya cache untuk afdeling ini, terbaru dulu. */
export function summaryDates(db: AppDatabase, afdelingId: number): string[] {
  return db
    .select({ d: dailySummary.workDate })
    .from(dailySummary)
    .where(eq(dailySummary.afdelingId, afdelingId))
    .orderBy(desc(dailySummary.workDate))
    .all()
    .map((r) => r.d);
}
