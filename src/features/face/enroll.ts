/** Pendaftaran wajah pekerja dari HP (transaksi append-only, disetujui HR estate di ERP). */
import { randomUUID } from 'expo-crypto';

import { saveFaceEnrollment } from '@/db/repositories/face';
import type { AppDatabase } from '@/db/types';
import { photoRow } from '@/features/attendance/actions';
import type { CapturedPhoto } from '@/features/camera/CameraCapture';
import { makeTxCommon, type TxContext } from '@/features/common/tx-factory';

export interface EnrollPose {
  photo: CapturedPhoto;
  embedding: number[];
  /** Ketajaman relatif 0–1 untuk skor kualitas pendaftaran. */
  quality: number;
}

export function enrollFace(db: AppDatabase, ctx: TxContext, args: { employeeId: number; modelVersion: string; poses: EnrollPose[] }): string {
  if (args.poses.length === 0) throw new Error('belum ada pose wajah');
  const mobileUuid = randomUUID();
  saveFaceEnrollment(
    db,
    {
      ...makeTxCommon(ctx, mobileUuid),
      employeeId: args.employeeId,
      modelVersion: args.modelVersion,
      embeddings: args.poses.map((p) => ({ values: p.embedding })),
      quality: args.poses.reduce((sum, p) => sum + p.quality, 0) / args.poses.length,
      photoIds: args.poses.map((p) => p.photo.id),
    },
    args.poses.map((p) => photoRow(p.photo, ctx)),
  );
  return mobileUuid;
}
