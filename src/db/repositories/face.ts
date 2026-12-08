/**
 * Data wajah di HP: mode wajah estate, model aktif, data wajah acuan pekerja (master), dan pendaftaran lokal.
 */
import { and, desc, eq, inArray } from 'drizzle-orm';

import { afdeling, employee, estate, faceEnrollment, faceModel, faceTemplate, gang, photo } from '../schema';
import type { AppDatabase } from '../types';
import type { NewPhoto } from './photos';

export type FaceModelRow = typeof faceModel.$inferSelect;
export type NewFaceEnrollment = typeof faceEnrollment.$inferInsert;

/** Model yang dipakai bila verifikasi wajah aktif di estate kemandoran ini; null = wajah tidak diperiksa. */
export function faceModelForGang(db: AppDatabase, gangId: number, modelVersion: string): FaceModelRow | null {
  const row = db
    .select({ mode: estate.faceMode })
    .from(gang)
    .innerJoin(afdeling, eq(afdeling.id, gang.afdelingId))
    .innerJoin(estate, eq(estate.id, afdeling.estateId))
    .where(eq(gang.id, gangId))
    .get();
  if (row?.mode !== 'flag') return null;
  return db.select().from(faceModel).where(eq(faceModel.code, modelVersion)).get() ?? null;
}

/** Data wajah acuan per pekerja untuk versi model ini (beberapa template digabung). */
export function faceTemplatesFor(db: AppDatabase, employeeIds: readonly number[], modelVersion: string): Map<number, number[][]> {
  const out = new Map<number, number[][]>();
  if (employeeIds.length === 0) return out;
  const rows = db
    .select()
    .from(faceTemplate)
    .where(and(inArray(faceTemplate.employeeId, [...employeeIds]), eq(faceTemplate.modelVersion, modelVersion)))
    .all();
  for (const r of rows) out.set(r.employeeId, [...(out.get(r.employeeId) ?? []), ...r.embeddings]);
  return out;
}

/**
 * Status pendaftaran wajah pekerja di HP:
 * enrolled = data wajah disetujui HR (ada di master); pending = pendaftaran dari HP ini belum disetujui;
 * rejected = pendaftaran terakhir ditolak server; no_consent = belum ada persetujuan biometrik; none = belum didaftarkan.
 */
export type FaceEnrollmentState = 'enrolled' | 'pending' | 'rejected' | 'no_consent' | 'none';

export function faceEnrollmentStates(db: AppDatabase, employeeIds: readonly number[], modelVersion: string): Map<number, FaceEnrollmentState> {
  const states = new Map<number, FaceEnrollmentState>();
  if (employeeIds.length === 0) return states;
  const templates = faceTemplatesFor(db, employeeIds, modelVersion);
  const consent = new Map(
    db.select({ id: employee.id, consent: employee.faceConsent }).from(employee).where(inArray(employee.id, [...employeeIds])).all().map((e) => [e.id, e.consent]),
  );
  const latest = new Map<number, string>();
  for (const e of db
    .select({ employeeId: faceEnrollment.employeeId, status: faceEnrollment.status })
    .from(faceEnrollment)
    .where(and(inArray(faceEnrollment.employeeId, [...employeeIds]), eq(faceEnrollment.modelVersion, modelVersion)))
    .orderBy(desc(faceEnrollment.createdTrustedAt))
    .all()) {
    if (!latest.has(e.employeeId)) latest.set(e.employeeId, e.status);
  }
  for (const id of employeeIds) {
    const status = latest.get(id);
    if (templates.has(id)) states.set(id, 'enrolled');
    else if (status && status !== 'rejected') states.set(id, 'pending');
    else if (consent.get(id) !== true) states.set(id, 'no_consent');
    else states.set(id, status === 'rejected' ? 'rejected' : 'none');
  }
  return states;
}

/** Simpan pendaftaran wajah + foto acuannya secara atomik (foto ditautkan ke transaksi pendaftaran). */
export function saveFaceEnrollment(db: AppDatabase, row: NewFaceEnrollment, photos: NewPhoto[]): void {
  db.transaction((tx) => {
    const t = tx as unknown as AppDatabase;
    for (const p of photos) t.insert(photo).values({ ...p, transactionUuid: row.mobileUuid }).run();
    t.insert(faceEnrollment).values(row).run();
  });
}
