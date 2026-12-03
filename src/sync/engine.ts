/**
 * Sync engine — SATU-SATUNYA tempat aplikasi memanggil API.
 *
 * Urutan: push transaksi → unggah foto → polling status → tarik master (delta cursor) →
 * rencana kerja hari ini → antrean approval (asisten) → antrean verifikasi tiket (mandor/kerani panen dan rawat) → heartbeat. Push didahulukan agar data lapangan secepatnya keluar
 * dari HP. Error jaringan/autentikasi menghentikan langkah berikutnya; error server pada satu
 * langkah dicatat lalu langkah lain tetap dicoba.
 */
import { getPendingSummary } from '../db/repositories/pending';
import { replaceInbox, type InboxItem } from '../db/repositories/approval';
import { replaceVerificationQueue } from '../db/repositories/verification';
import { applyMasterChanges, getCursor, resetMasterData, upsertWorkPlans } from '../db/repositories/master';
import { DOCUMENT_WATCH_DAYS } from '../db/repositories/documents';
import { getMeta, META_KEYS, setMeta } from '../db/repositories/meta';
import {
  applyPushResults,
  applyStatusResults,
  collectOutbox,
  listAwaitingPost,
  listPendingPhotos,
  markPhoto,
  markSent,
  type InvalidEntry,
  type PhotoRow,
  type PushResult,
  type StatusResult,
} from '../db/repositories/outbox';
import type { AppDatabase } from '../db/types';
import { AuthRequiredError } from './api-client';
import { replacePresentWorkers } from '../db/repositories/presence';
import { saveSummary } from '../db/repositories/summary';
import type { AfdelingSummary, MasterRecord, MasterResponse, PresentWorker, TxItem, VerificationsResponse } from './contract';
import { MAX_TX_BATCH } from './contract';
import { ApiError, NetworkError } from './http';

export interface SyncApi {
  getMaster(since: string | null): Promise<MasterResponse>;
  getWorkplan(date: string): Promise<{ items: MasterRecord<'work_plan'>[] }>;
  postTransactions(items: TxItem[]): Promise<{ results: PushResult[] }>;
  getStatus(ids: string[]): Promise<{ results: StatusResult[] }>;
  uploadPhoto(photo: PhotoRow): Promise<{ photo_id: number }>;
  heartbeat(body: { app_version: string; battery: number | null; pending_count: number; last_sync_at: string | null }): Promise<void>;
  getApprovals(afdelingId: number): Promise<{ items: InboxItem[] }>;
  getVerifications(): Promise<Pick<VerificationsResponse, 'items' | 'fertilization_items' | 'maintenance_items'>>;
  /** Absensi masuk tanggal kerja dari HP mana pun di afdeling user. */
  getPresentWorkers(date: string): Promise<{ items: PresentWorker[] }>;
  /** Ringkasan harian satu afdeling (asisten/manajer). */
  getSummary(afdelingId: number, date: string): Promise<AfdelingSummary>;
}

export type SyncStep =
  | 'push'
  | 'photos'
  | 'status'
  | 'master'
  | 'workplan'
  | 'approvals'
  | 'verifications'
  | 'presence'
  | 'summary'
  | 'heartbeat';
export const SYNC_STEPS: readonly SyncStep[] = [
  'push',
  'photos',
  'status',
  'master',
  'workplan',
  'approvals',
  'verifications',
  'presence',
  'summary',
  'heartbeat',
];

export type SyncErrorKind = 'offline' | 'auth' | 'server' | 'unknown';

export interface SyncResult {
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  push: { sent: number; accepted: number; duplicate: number; rejected: number; invalid: InvalidEntry[] };
  photos: { uploaded: number; failed: number; missingFile: number };
  status: { checked: number; posted: number; rejected: number };
  master: { pages: number; upserted: number; deleted: number };
  workplan: { items: number };
  approvals: { items: number };
  /** Opsional: hasil sinkron yang tersimpan dari versi aplikasi lama belum punya kolom ini. */
  verifications?: { items: number };
  /** Error yang menghentikan sinkron (offline/auth) atau error per langkah. */
  errors: { step: SyncStep; kind: SyncErrorKind; message: string }[];
}

export interface SyncDeps {
  db: AppDatabase;
  api: SyncApi;
  /** ISO trusted time. */
  nowIso(): string;
  workDate(): string;
  appVersion: string;
  battery(): Promise<number | null>;
  photoFileExists(localUri: string): boolean;
  onStep?(step: SyncStep): void;
  /** Afdeling yang inbox approval-nya ditarik (hanya untuk peran asisten). */
  approvalAfdelingIds?: number[];
  /** Tarik antrean verifikasi tiket panen/pemupukan/perawatan (hanya untuk mandor dan kerani panen/rawat). */
  verificationEnabled?: boolean;
  /** Tarik kehadiran hari ini dari server (mandor, kerani, asisten): pekerja bantuan dari HP lain. */
  presenceEnabled?: boolean;
  /** Afdeling yang ringkasan hariannya (hari ini & kemarin) ditarik (asisten, manajer). */
  summaryAfdelingIds?: number[];
  batchSize?: number;
  statusChunk?: number;
  photoLimit?: number;
  maxMasterPages?: number;
}

export function classifyError(err: unknown): SyncErrorKind {
  if (err instanceof NetworkError) return 'offline';
  if (err instanceof AuthRequiredError) return 'auth';
  if (err instanceof ApiError) return 'server';
  return 'unknown';
}

class FatalSyncError extends Error {}

function emptyResult(startedAt: string): SyncResult {
  return {
    startedAt,
    finishedAt: startedAt,
    ok: false,
    push: { sent: 0, accepted: 0, duplicate: 0, rejected: 0, invalid: [] },
    photos: { uploaded: 0, failed: 0, missingFile: 0 },
    status: { checked: 0, posted: 0, rejected: 0 },
    master: { pages: 0, upserted: 0, deleted: 0 },
    workplan: { items: 0 },
    approvals: { items: 0 },
    verifications: { items: 0 },
    errors: [],
  };
}

async function pushTransactions(d: SyncDeps, r: SyncResult): Promise<void> {
  const batch = Math.min(d.batchSize ?? MAX_TX_BATCH, MAX_TX_BATCH);
  // Batasi putaran agar item yang tidak pernah dijawab server tidak memutar tanpa akhir.
  for (let round = 0; round < 50; round++) {
    const { entries, invalid } = collectOutbox(d.db, batch, d.appVersion);
    if (round === 0) r.push.invalid = invalid;
    if (entries.length === 0) return;
    markSent(d.db, entries, d.nowIso());
    let results: PushResult[];
    try {
      results = (await d.api.postTransactions(entries.map((e) => e.item))).results;
    } catch (err) {
      // 409 untuk seluruh batch = semua sudah ada di server → anggap sukses.
      if (err instanceof ApiError && err.status === 409) {
        results = entries.map((e) => ({ mobile_uuid: e.mobileUuid, status: 'duplicate' as const }));
      } else throw err;
    }
    const s = applyPushResults(d.db, entries, results);
    r.push.sent += entries.length;
    r.push.accepted += s.accepted;
    r.push.duplicate += s.duplicate;
    r.push.rejected += s.rejected;
    if (s.missing === entries.length) return; // server tidak menjawab satu pun → coba lagi nanti
    if (entries.length < batch) return;
  }
}

async function uploadPhotos(d: SyncDeps, r: SyncResult): Promise<void> {
  const photos = listPendingPhotos(d.db, d.photoLimit ?? 50);
  for (const p of photos) {
    if (!d.photoFileExists(p.localUri)) {
      markPhoto(d.db, p.id, 'failed');
      r.photos.missingFile++;
      continue;
    }
    markPhoto(d.db, p.id, 'uploading');
    try {
      const res = await d.api.uploadPhoto(p);
      markPhoto(d.db, p.id, 'uploaded', res.photo_id);
      r.photos.uploaded++;
    } catch (err) {
      const kind = classifyError(err);
      // Gagal jaringan/auth → kembali pending; ditolak server (mis. hash tidak cocok) → failed.
      markPhoto(d.db, p.id, kind === 'server' && err instanceof ApiError && err.status < 500 ? 'failed' : 'pending');
      if (kind === 'offline' || kind === 'auth') throw err;
      r.photos.failed++;
    }
  }
}

/** YYYY-MM-DD digeser `days` hari. */
export function shiftDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function pollStatus(d: SyncDeps, r: SyncResult): Promise<void> {
  const chunk = d.statusChunk ?? 100;
  const awaiting = listAwaitingPost(d.db, 2000, shiftDate(d.workDate(), -DOCUMENT_WATCH_DAYS));
  for (let i = 0; i < awaiting.length; i += chunk) {
    const part = awaiting.slice(i, i + chunk);
    const res = await d.api.getStatus(part.map((a) => a.mobileUuid));
    const s = applyStatusResults(d.db, part, res.results, d.nowIso());
    r.status.checked += part.length;
    r.status.posted += s.posted;
    r.status.rejected += s.rejected;
  }
}

async function pullMaster(d: SyncDeps, r: SyncResult): Promise<void> {
  const maxPages = d.maxMasterPages ?? 100;
  for (let page = 0; page < maxPages; page++) {
    let res;
    try {
      res = await d.api.getMaster(getCursor(d.db));
    } catch (err) {
      // Cursor tidak dikenali server (mis. pindah server): buang master lama, tarik snapshot penuh.
      if (!(err instanceof ApiError && err.code === 'invalid_cursor') || getCursor(d.db) == null) throw err;
      resetMasterData(d.db);
      res = await d.api.getMaster(null);
    }
    const s = applyMasterChanges(d.db, res.changes, res.cursor);
    r.master.pages++;
    r.master.upserted += s.upserted;
    r.master.deleted += s.deleted;
    if (!res.has_more) return;
  }
}

async function pullWorkplan(d: SyncDeps, r: SyncResult): Promise<void> {
  const res = await d.api.getWorkplan(d.workDate());
  r.workplan.items = upsertWorkPlans(d.db, res.items);
}

async function pullApprovals(d: SyncDeps, r: SyncResult): Promise<void> {
  for (const afd of d.approvalAfdelingIds ?? []) {
    const res = await d.api.getApprovals(afd);
    replaceInbox(d.db, afd, res.items, d.nowIso());
    r.approvals.items += res.items.length;
  }
}

async function pullVerifications(d: SyncDeps, r: SyncResult): Promise<void> {
  if (!d.verificationEnabled) return;
  const res = await d.api.getVerifications();
  replaceVerificationQueue(d.db, res, d.nowIso());
  r.verifications = { items: res.items.length + res.fertilization_items.length + res.maintenance_items.length };
}

async function pullPresence(d: SyncDeps): Promise<void> {
  if (!d.presenceEnabled) return;
  const date = d.workDate();
  try {
    const res = await d.api.getPresentWorkers(date);
    replacePresentWorkers(d.db, date, res.items, d.nowIso());
  } catch (err) {
    // Server lama belum punya endpoint ini: kehadiran cukup dari absensi di HP ini.
    if (err instanceof ApiError && err.status === 404) return;
    throw err;
  }
}

/** Hari cache ringkasan yang disimpan (termasuk hari ini). */
const SUMMARY_KEEP_DAYS = 7;

async function pullSummary(d: SyncDeps): Promise<void> {
  const ids = d.summaryAfdelingIds ?? [];
  if (!ids.length) return;
  const today = d.workDate();
  try {
    for (const afd of ids) {
      for (const date of [today, shiftDate(today, -1)]) {
        saveSummary(d.db, await d.api.getSummary(afd, date), d.nowIso(), shiftDate(today, -(SUMMARY_KEEP_DAYS - 1)));
      }
    }
  } catch (err) {
    // Server lama belum punya endpoint ini: menu ringkasan menampilkan "belum ada data".
    if (err instanceof ApiError && err.status === 404) return;
    throw err;
  }
}

async function sendHeartbeat(d: SyncDeps): Promise<void> {
  await d.api.heartbeat({
    app_version: d.appVersion,
    battery: await d.battery().catch(() => null),
    pending_count: getPendingSummary(d.db).total,
    last_sync_at: getMeta(d.db, META_KEYS.lastSyncAt),
  });
}

export async function runSync(d: SyncDeps): Promise<SyncResult> {
  const r = emptyResult(d.nowIso());
  const steps: [SyncStep, () => Promise<void>][] = [
    ['push', () => pushTransactions(d, r)],
    ['photos', () => uploadPhotos(d, r)],
    ['status', () => pollStatus(d, r)],
    ['master', () => pullMaster(d, r)],
    ['workplan', () => pullWorkplan(d, r)],
    ['approvals', () => pullApprovals(d, r)],
    ['verifications', () => pullVerifications(d, r)],
    ['presence', () => pullPresence(d)],
    ['summary', () => pullSummary(d)],
    ['heartbeat', () => sendHeartbeat(d)],
  ];
  try {
    for (const [step, fn] of steps) {
      d.onStep?.(step);
      try {
        await fn();
      } catch (err) {
        const kind = classifyError(err);
        r.errors.push({ step, kind, message: err instanceof Error ? err.message : String(err) });
        if (kind === 'offline' || kind === 'auth') throw new FatalSyncError();
      }
    }
  } catch (err) {
    if (!(err instanceof FatalSyncError)) throw err;
  }
  r.finishedAt = d.nowIso();
  r.ok = r.errors.length === 0;
  if (!r.errors.some((e) => e.kind === 'offline' || e.kind === 'auth')) {
    setMeta(d.db, META_KEYS.lastSyncAt, r.finishedAt);
  }
  setMeta(d.db, META_KEYS.lastSyncResult, JSON.stringify(r));
  return r;
}

let running: Promise<SyncResult> | null = null;

/** Single-flight: panggilan saat sinkron berjalan mendapat promise yang sama. */
export function syncNow(d: SyncDeps): Promise<SyncResult> {
  running ??= runSync(d).finally(() => {
    running = null;
  });
  return running;
}

export function isSyncRunning(): boolean {
  return running != null;
}
