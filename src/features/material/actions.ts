import { randomUUID } from 'expo-crypto';

import {
  createMaterialRequest,
  createReceipt,
  validateMaterialRequest,
  validateReceipt,
  type MaterialRequestError,
  type MaterialRequestInput,
  type ReceiptError,
} from '@/db/repositories/material-request';
import type { MaterialLine } from '@/db/schema';
import type { AppDatabase } from '@/db/types';
import { makeTxCommon, type TxContext } from '@/features/common/tx-factory';

export type MaterialRequestResult = { ok: true; mobileUuid: string } | { ok: false; issues: MaterialRequestError[] };
export type ReceiptResult = { ok: true; mobileUuid: string } | { ok: false; issues: ReceiptError[] };

/** Validasi + simpan permintaan material (nomor PM/… dibuat ERP). */
export function saveMaterialRequest(
  db: AppDatabase,
  ctx: TxContext,
  input: MaterialRequestInput,
  userAfdelingIds: readonly number[],
): MaterialRequestResult {
  const issues = validateMaterialRequest(db, input, userAfdelingIds);
  if (issues.length) return { ok: false, issues };
  const common = makeTxCommon(ctx, randomUUID(), input.correctionOf ?? null);
  return { ok: true, mobileUuid: createMaterialRequest(db, common, input) };
}

/** Validasi + simpan konfirmasi terima material. */
export function saveReceipt(db: AppDatabase, ctx: TxContext, requestUuid: string, lines: MaterialLine[], note: string | null): ReceiptResult {
  const issues = validateReceipt(db, requestUuid, lines);
  if (issues.length) return { ok: false, issues };
  return { ok: true, mobileUuid: createReceipt(db, makeTxCommon(ctx, randomUUID()), requestUuid, lines, note) };
}
