/**
 * State in-memory mock server: master ber-versi (untuk delta cursor), token, transaksi
 * (idempoten per mobile_uuid), foto, keputusan approval, heartbeat.
 */
import { createHash, randomBytes } from 'node:crypto';

import { defaultDueDate } from '../../src/features/inspection/calc';
import { INFO_FLAGS } from './rules';
import {
  MASTER_ENTITY_NAMES,
  type MasterEntityName,
  type TxItem,
  type TxTypeName,
} from '../../src/sync/contract';
import { buildSeed, jakartaDate, type SeedMaster, type SeedUser } from './seed';

type AnyRecord = { id: number } & Record<string, unknown>;

interface Versioned {
  entity: MasterEntityName;
  id: number;
  v: number;
  record: AnyRecord | null; // null = dihapus (tombstone)
}

export interface StoredTx {
  item: TxItem;
  status: 'accepted' | 'rejected';
  serverId: number | null;
  reason: string | null;
  flags: string[];
  receivedAt: number;
  userId: number;
}

export interface StoredPhoto {
  photoId: number;
  mobileUuidPhoto: string;
  transactionUuid: string;
  sha256: string;
  size: number;
}

interface Session {
  user: SeedUser;
  deviceId: string;
  expiresAt: number;
}

export interface StoreOptions {
  accessTtlSec: number;
  /** Jeda sebelum transaksi accepted dianggap posted ke jurnal (ms). */
  postDelayMs: number;
  /** Jumlah maksimum record per halaman GET /master. */
  masterPageSize: number;
  now: () => number;
  /** Identitas database (server_id) di setiap respons, seperti UUID database Odoo. */
  serverId: string;
}

export const DEFAULT_OPTIONS: StoreOptions = {
  accessTtlSec: 3600,
  postDelayMs: 60_000,
  masterPageSize: 1000,
  now: () => Date.now(),
  serverId: 'mock-server-db',
};

export class Store {
  readonly opts: StoreOptions;
  users: SeedUser[] = [];
  private version = 0;
  private rows = new Map<string, Versioned>();
  private access = new Map<string, Session>();
  private refresh = new Map<string, Session>();
  transactions = new Map<string, StoredTx>();
  photos = new Map<string, StoredPhoto>();
  decisions = new Map<string, { targetUuid: string; decision: string; userId: number }>();
  heartbeats = new Map<string, Record<string, unknown>>();
  private nextServerId = 1;
  private nextPhotoId = 1;
  /** Gangguan buatan untuk menguji sync engine. */
  faults = { failRate: 0, latencyMs: 0 };

  constructor(opts: Partial<StoreOptions> = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...opts };
    this.reset();
  }

  reset(): void {
    const seed = buildSeed(jakartaDate(new Date(this.opts.now())));
    this.users = seed.users;
    this.version = 0;
    this.rows.clear();
    this.access.clear();
    this.refresh.clear();
    this.transactions.clear();
    this.photos.clear();
    this.decisions.clear();
    this.heartbeats.clear();
    this.nextServerId = 1;
    this.nextPhotoId = 1;
    for (const entity of MASTER_ENTITY_NAMES) {
      for (const record of seed.master[entity] as AnyRecord[]) this.upsertMaster(entity, record);
    }
  }

  // ---- Master ------------------------------------------------------------
  private key(entity: MasterEntityName, id: number) {
    return `${entity}:${id}`;
  }

  upsertMaster(entity: MasterEntityName, record: AnyRecord): void {
    this.rows.set(this.key(entity, record.id), { entity, id: record.id, v: ++this.version, record: { ...record } });
  }

  patchMaster(entity: MasterEntityName, id: number, patch: Record<string, unknown>): AnyRecord | null {
    const cur = this.getMaster(entity, id);
    if (!cur) return null;
    const next = { ...cur, ...patch, id };
    this.upsertMaster(entity, next);
    return next;
  }

  deleteMaster(entity: MasterEntityName, id: number): boolean {
    if (!this.getMaster(entity, id)) return false;
    this.rows.set(this.key(entity, id), { entity, id, v: ++this.version, record: null });
    return true;
  }

  getMaster<T extends AnyRecord = AnyRecord>(entity: MasterEntityName, id: number): T | null {
    return (this.rows.get(this.key(entity, id))?.record as T | undefined) ?? null;
  }

  listMaster<T extends AnyRecord = AnyRecord>(entity: MasterEntityName): T[] {
    const out: T[] = [];
    for (const r of this.rows.values()) if (r.entity === entity && r.record) out.push(r.record as T);
    return out.sort((a, b) => a.id - b.id);
  }

  /**
   * Delta sejak cursor (versi). Cursor kosong = snapshot penuh (tanpa tombstone).
   * Halaman dibatasi masterPageSize; has_more = true bila masih ada sisa.
   */
  masterSince(since: string | undefined) {
    let from = since ? Number(since) : 0;
    if (!Number.isInteger(from) || from < 0) throw new Error('cursor tidak valid');
    // Cursor dari server lama (setelah reset) → kirim snapshot penuh.
    if (from > this.version) from = 0;
    const pending = [...this.rows.values()]
      .filter((r) => r.v > from && (from > 0 || r.record))
      .sort((a, b) => a.v - b.v);
    const page = pending.slice(0, this.opts.masterPageSize);
    const changes: Partial<Record<MasterEntityName, { upserts: AnyRecord[]; deletes: number[] }>> = {};
    for (const r of page) {
      const c = (changes[r.entity] ??= { upserts: [], deletes: [] });
      if (r.record) c.upserts.push(r.record);
      else c.deletes.push(r.id);
    }
    const last = page.at(-1)?.v ?? Math.max(from, this.version);
    return { cursor: String(last), has_more: pending.length > page.length, changes };
  }

  // ---- Auth --------------------------------------------------------------
  login(login: string, password: string, deviceId: string) {
    const user = this.users.find((u) => u.login === login && u.password === password);
    return user ? this.issue(user, deviceId) : null;
  }

  refreshToken(token: string) {
    const s = this.refresh.get(token);
    if (!s) return null;
    this.refresh.delete(token); // rotasi: refresh token sekali pakai
    return this.issue(s.user, s.deviceId);
  }

  private issue(user: SeedUser, deviceId: string) {
    const accessToken = randomBytes(24).toString('hex');
    const refreshToken = randomBytes(24).toString('hex');
    const session = { user, deviceId, expiresAt: this.opts.now() + this.opts.accessTtlSec * 1000 };
    this.access.set(accessToken, session);
    this.refresh.set(refreshToken, { ...session, expiresAt: Number.MAX_SAFE_INTEGER });
    const { password: _pw, login: _login, ...publicUser } = user;
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: this.opts.accessTtlSec,
      user: publicUser,
    };
  }

  authenticate(token: string | undefined): Session | null {
    if (!token) return null;
    const s = this.access.get(token);
    if (!s) return null;
    if (s.expiresAt <= this.opts.now()) {
      this.access.delete(token);
      return null;
    }
    return s;
  }

  /** Paksa semua access token kedaluwarsa (uji alur 401 → refresh). */
  expireAllAccessTokens(): void {
    this.access.clear();
  }

  // ---- Transaksi ---------------------------------------------------------
  allocServerId(): number {
    return this.nextServerId++;
  }

  /** Tiruan dokumen ERP hasil posting: tiket panen/pemupukan/perawatan draft (menunggu verifikasi kerani), SPB berangkat. */
  documentOf(item: TxItem) {
    if (item.type === 'harvest_ticket') {
      // Seperti ERP: terangkut bila dimuat SPB yang diterima, dari HP mana pun.
      const transported = this.acceptedOfType('spb').some((s) => s.payload.harvest_ticket_uuids.includes(item.mobile_uuid));
      return { name: item.payload.ticket_no, state: 'draft', state_label: 'Draft', net_kg: null, transported };
    }
    if (item.type === 'spb') return { name: item.payload.spb_no, state: 'departed', state_label: 'Berangkat', net_kg: null };
    if (item.type === 'inspection') {
      return { name: `INS-${item.mobile_uuid.slice(0, 8).toUpperCase()}`, state: 'done', state_label: 'Selesai', net_kg: null };
    }
    if (item.type === 'fertilization_ticket' || item.type === 'maintenance_ticket') {
      const prefix = item.type === 'fertilization_ticket' ? 'PPK' : 'PRW';
      return { name: `${prefix}-${item.mobile_uuid.slice(0, 8).toUpperCase()}`, state: 'draft', state_label: 'Draft', net_kg: null };
    }
    return null;
  }

  // ---- Permintaan material ------------------------------------------------
  /** Stok gudang estate dari master produk (mock tidak memindahkan stok saat terima). */
  estateStockOf(productId: number): number | null {
    return this.getMaster<{ id: number; stock_estate?: number | null }>('product', productId)?.stock_estate ?? null;
  }

  /** Keputusan asisten terakhir atas transaksi ini. */
  decisionFor(uuid: string): 'approve' | 'reject' | 'correct' | null {
    let last: string | null = null;
    for (const d of this.decisions.values()) if (d.targetUuid === uuid) last = d.decision;
    return last as 'approve' | 'reject' | 'correct' | null;
  }

  /** Penerimaan yang berlaku atas permintaan material. */
  receiptOf(requestUuid: string) {
    return this.acceptedOfType('material_receipt').find((r) => r.payload.request_uuid === requestUuid) ?? null;
  }

  /** Seperti ERP: permintaan menunggu asisten (tidak ikut jeda posting), diposting saat disetujui, ditolak bila ditolak. */
  private materialStatus(uuid: string, tx: StoredTx) {
    const requestUuid = tx.item.type === 'material_receipt' ? tx.item.payload.request_uuid : uuid;
    const doc = {
      name: `PM/${String(this.transactions.get(requestUuid)?.serverId ?? 0).padStart(4, '0')}`,
      state: this.receiptOf(requestUuid) ? 'received' : 'approved',
      state_label: this.receiptOf(requestUuid) ? 'Diterima Mandor' : 'Disetujui - Disiapkan Gudang',
      net_kg: null,
    };
    if (tx.item.type === 'material_receipt') {
      return { mobile_uuid: uuid, status: 'posted' as const, reason: null, posted_at: new Date(tx.receivedAt).toISOString(), document: doc };
    }
    const decision = this.decisionFor(uuid);
    if (decision === 'reject') return { mobile_uuid: uuid, status: 'rejected' as const, reason: 'rejected_by_assistant: -', posted_at: null };
    if (decision === 'approve') {
      return { mobile_uuid: uuid, status: 'posted' as const, reason: null, posted_at: new Date(tx.receivedAt).toISOString(), document: doc };
    }
    return { mobile_uuid: uuid, status: 'accepted' as const, reason: null, posted_at: null };
  }

  serverStatus(uuid: string) {
    const tx = this.transactions.get(uuid);
    if (!tx) return { mobile_uuid: uuid, status: 'unknown' as const, reason: null, posted_at: null };
    if (tx.status === 'rejected') return { mobile_uuid: uuid, status: 'rejected' as const, reason: tx.reason, posted_at: null };
    if (tx.item.type === 'material_request' || tx.item.type === 'material_receipt') return this.materialStatus(uuid, tx);
    const postedAt = this.isPostedDirectly(tx) ? tx.receivedAt : tx.receivedAt + this.opts.postDelayMs;
    if (this.opts.now() >= postedAt) {
      return { mobile_uuid: uuid, status: 'posted' as const, reason: null, posted_at: new Date(postedAt).toISOString(), document: this.documentOf(tx.item) };
    }
    return { mobile_uuid: uuid, status: 'accepted' as const, reason: null, posted_at: null };
  }

  /**
   * Seperti ERP: inspeksi & tindak lanjut diposting saat diterima, atau saat disetujui asisten bila menunggu
   * (penanda selain informasi). Tipe lain memakai jeda posting tiruan.
   */
  private isPostedDirectly(tx: StoredTx): boolean {
    if (tx.item.type !== 'inspection' && tx.item.type !== 'inspection_followup') return false;
    if (tx.flags.every((f) => INFO_FLAGS.has(f))) return true;
    return [...this.decisions.values()].some((d) => d.targetUuid === tx.item.mobile_uuid && d.decision === 'approve');
  }

  acceptedOfType<T extends TxTypeName>(type: T): Extract<TxItem, { type: T }>[] {
    const out: Extract<TxItem, { type: T }>[] = [];
    for (const tx of this.transactions.values()) {
      if (tx.status === 'accepted' && tx.item.type === type) out.push(tx.item as Extract<TxItem, { type: T }>);
    }
    return out;
  }

  // ---- Inspeksi ----------------------------------------------------------
  /**
   * Tiruan posting inspeksi ERP pada master temuan terbuka: temuan inspeksi menjadi open_finding (koreksi
   * menutup temuan inspeksi asal), tindak lanjut selesai menutup temuan, yang berjalan menandainya ditindaklanjuti.
   */
  postInspection(item: Extract<TxItem, { type: 'inspection' | 'inspection_followup' }>): void {
    const findings = this.listMaster<{ id: number; mobile_uuid?: string | null; inspection_uuid?: string }>('open_finding');
    if (item.type === 'inspection_followup') {
      const ref = item.payload.finding_ref;
      const target = ref.startsWith('id:') ? findings.find((f) => f.id === Number(ref.slice(3))) : findings.find((f) => f.mobile_uuid === ref);
      if (!target) return;
      if (item.payload.done) this.deleteMaster('open_finding', target.id);
      else this.patchMaster('open_finding', target.id, { state: 'in_progress' });
      return;
    }
    const original = item.meta.correction_of;
    if (original) {
      const old = this.transactions.get(original)?.item;
      const oldUuids = new Set(old?.type === 'inspection' ? old.payload.findings.map((f) => f.finding_uuid) : []);
      for (const f of findings) if (f.mobile_uuid && oldUuids.has(f.mobile_uuid)) this.deleteMaster('open_finding', f.id);
    }
    let nextId = Math.max(0, ...findings.map((f) => f.id)) + 1;
    for (const f of item.payload.findings) {
      this.upsertMaster('open_finding', {
        id: nextId++,
        mobile_uuid: f.finding_uuid,
        inspection_id: this.transactions.get(item.mobile_uuid)?.serverId ?? null,
        blok_id: item.payload.block_id,
        category: f.category,
        severity: f.severity,
        description: f.description,
        row_no: f.row_no,
        tree_no: f.tree_no,
        due_date: defaultDueDate(item.payload.work_date, f.severity),
        pic_employee_id: null,
        state: 'open',
      });
    }
  }

  // ---- Foto --------------------------------------------------------------
  savePhoto(mobileUuidPhoto: string, transactionUuid: string, sha256: string, data: Buffer): StoredPhoto | { error: string } {
    const actual = createHash('sha256').update(data).digest('hex');
    if (actual !== sha256) return { error: 'sha256_mismatch' };
    const existing = this.photos.get(mobileUuidPhoto);
    if (existing) return existing; // idempoten
    const p = { photoId: this.nextPhotoId++, mobileUuidPhoto, transactionUuid, sha256, size: data.length };
    this.photos.set(mobileUuidPhoto, p);
    return p;
  }
}

export type MasterSeed = SeedMaster;
