import { eq } from 'drizzle-orm';

import { checkIn } from '@/features/attendance/actions';
import { faceEnrollmentStates, faceModelForGang, faceTemplatesFor } from '@/db/repositories/face';
import { applyMasterChanges } from '@/db/repositories/master';
import { buildTxItem } from '@/db/repositories/outbox';
import { attendance, faceEnrollment, photo } from '@/db/schema';
import type { TxContext } from '@/features/common/tx-factory';
import { enrollFace } from '@/features/face/enroll';
import { masterResponseSchema } from '@/sync/contract';
import { createTestDb } from '@/test/db';
import { seedMaster } from '@/test/fixtures';

jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));

const D = '2026-10-18';
const MODEL = 'sface-2021dec-int8';
const ctx: TxContext = {
  userId: 7,
  deviceId: 'dev-test-001',
  trusted: { iso: '2026-10-18T01:00:00.000Z', source: 'server' } as TxContext['trusted'],
  deviceNowIso: '2026-10-18T01:00:02.000Z',
  fix: null,
  rooted: false,
};
const photoOf = (id: string) => ({ id, localUri: `file:///photos/${id}.jpg`, sha256: 'a'.repeat(64), sizeBytes: 1000, quality: 0.6, maxEdge: 1280 });

function setup(faceMode: 'off' | 'flag' = 'flag') {
  const { db } = createTestDb();
  seedMaster(db, D);
  applyMasterChanges(
    db,
    masterResponseSchema.parse({
      cursor: 'v2',
      server_time: '2026-10-18T00:00:00.000Z',
      changes: {
        estate: { upserts: [{ id: 1, code: 'EST', name: 'Estate', face_mode: faceMode }] },
        employee: {
          upserts: [
            { id: 10, nik: '1401001', name: 'Agus', type: 'SKU', gang_id: 1, active: true, face_consent: true },
            { id: 11, nik: '1401002', name: 'Budi', type: 'BHL', gang_id: 1, active: true, face_consent: false },
          ],
        },
        face_model: { upserts: [{ id: 1, code: MODEL, embedding_size: 3, threshold: 0.363, margin: 0.05 }] },
        face_template: { upserts: [{ id: 5, employee_id: 10, model_version: MODEL, embeddings: [[1, 0, 0]] }] },
      },
    }).changes,
    'v2',
  );
  return db;
}

describe('verifikasi wajah di HP', () => {
  it('model hanya aktif bila estate kemandoran berstatus Penanda', () => {
    expect(faceModelForGang(setup('flag'), 1, MODEL)?.threshold).toBeCloseTo(0.363);
    expect(faceModelForGang(setup('off'), 1, MODEL)).toBeNull();
    expect(faceModelForGang(setup('flag'), 1, 'versi-lain')).toBeNull();
  });

  it('status pendaftaran: terdaftar, belum setuju, menunggu HR', () => {
    const db = setup();
    expect(faceTemplatesFor(db, [10, 11], MODEL).get(10)).toEqual([[1, 0, 0]]);
    const before = faceEnrollmentStates(db, [10, 11], MODEL);
    expect(before.get(10)).toBe('enrolled');
    expect(before.get(11)).toBe('no_consent');
  });

  it('pendaftaran wajah menjadi transaksi face_enrollment dengan foto acuan', () => {
    const db = setup();
    const poses = ['p1', 'p2', 'p3'].map((id, i) => ({
      photo: photoOf(`00000000-0000-4000-8000-00000000000${i}`),
      embedding: [1, i / 10, 0],
      quality: 0.5,
    }));
    const uuid = enrollFace(db, ctx, { employeeId: 11, modelVersion: MODEL, poses });
    expect(faceEnrollmentStates(db, [11], MODEL).get(11)).toBe('pending');
    expect(db.select().from(photo).where(eq(photo.transactionUuid, uuid)).all()).toHaveLength(3);
    const row = db.select().from(faceEnrollment).where(eq(faceEnrollment.mobileUuid, uuid)).get()!;
    const built = buildTxItem(db, 'face_enrollment', row, '1.0.0');
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.item.payload).toMatchObject({ employee_id: 11, model_version: MODEL, quality: 0.5 });
      expect((built.item.payload as { embeddings: unknown[] }).embeddings).toHaveLength(3);
    }
  });

  it('hasil wajah ikut payload absensi; absen tanpa pemeriksaan tetap sah', () => {
    const db = setup();
    checkIn(db, ctx, {
      workDate: D,
      gangId: 1,
      entries: [
        { employeeId: 10, attStatus: 'hadir', face: { faceStatus: 'no_match', faceScore: 0.21, faceModelVersion: MODEL, faceOverrideReason: 'Masker/helm' } },
        { employeeId: 11, attStatus: 'hadir' },
      ],
    });
    const rows = db.select().from(attendance).all();
    const items = rows.map((r) => buildTxItem(db, 'attendance', r, '1.0.0'));
    expect(items.every((i) => i.ok)).toBe(true);
    const payloads = items.map((i) => (i.ok ? i.item.payload : null)) as Record<string, unknown>[];
    expect(payloads.find((p) => p.employee_id === 10)).toMatchObject({ face_status: 'no_match', face_score: 0.21, face_override_reason: 'Masker/helm' });
    expect(payloads.find((p) => p.employee_id === 11)).toMatchObject({ face_status: null });
  });
});
