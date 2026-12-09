/**
 * Transaksi — dibuat di HP, dikirim oleh sync engine.
 *
 * APPEND-ONLY: setelah keluar dari status draft/queued, kolom bisnis tidak boleh berubah;
 * koreksi = baris baru dengan correction_of = mobile_uuid asal. Aturan ini dijaga oleh
 * trigger SQLite (lihat migrasi append_only_guards) dan oleh src/db/tx-status.ts.
 */
import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { FACE_STATUSES } from '../../sync/contract/transactions';
import { TX_STATUSES } from '../tx-status';

/** Kolom umum semua tabel transaksi. Dipanggil per tabel (builder kolom tidak boleh dibagi). */
const txColumns = () => ({
  mobileUuid: text('mobile_uuid').primaryKey(),
  userId: integer('user_id').notNull(),
  deviceId: text('device_id').notNull(),
  /** ISO-8601 UTC dari trusted-time (waktu server + selisih monotonic), bukan jam HP. */
  createdTrustedAt: text('created_trusted_at').notNull(),
  /** Jam HP saat dibuat — hanya untuk audit selisih dengan trusted time. */
  deviceTimeAt: text('device_time_at').notNull(),
  /**
   * 'server' = dari anchor waktu server + jam monotonic; 'device' = anchor hilang
   * (belum pernah sinkron / HP reboot) sehingga waktu hanya perkiraan dari jam HP.
   */
  timeSource: text('time_source', { enum: ['server', 'device'] }).notNull().default('device'),
  lat: real('lat'),
  lng: real('lng'),
  accuracyM: real('accuracy_m'),
  mocked: integer('mocked', { mode: 'boolean' }).notNull().default(false),
  /** Perangkat terdeteksi root/emulator saat transaksi dibuat. */
  rooted: integer('rooted', { mode: 'boolean' }).notNull().default(false),
  status: text('status', { enum: TX_STATUSES }).notNull().default('draft'),
  rejectReason: text('reject_reason'),
  serverId: integer('server_id'),
  sentAt: text('sent_at'),
  postedAt: text('posted_at'),
  correctionOf: text('correction_of'),
});

export const attendance = sqliteTable(
  'attendance',
  {
    ...txColumns(),
    /** YYYY-MM-DD (dari trusted time, zona waktu perangkat). */
    workDate: text('work_date').notNull(),
    employeeId: integer('employee_id').notNull(),
    gangId: integer('gang_id').notNull(),
    type: text('type', { enum: ['check_in', 'check_out'] }).notNull(),
    attStatus: text('att_status', { enum: ['hadir', 'terlambat', 'sakit', 'izin', 'mangkir'] }).notNull(),
    lateReason: text('late_reason'),
    photoId: text('photo_id'),
    outsideAfdeling: integer('outside_afdeling', { mode: 'boolean' }).notNull().default(false),
    /** Hasil verifikasi wajah (mode Penanda); null = tidak diperiksa. */
    faceStatus: text('face_status', { enum: FACE_STATUSES }),
    faceScore: real('face_score'),
    faceModelVersion: text('face_model_version'),
    livenessPassed: integer('liveness_passed', { mode: 'boolean' }),
    faceOverrideReason: text('face_override_reason'),
  },
  (t) => [
    index('attendance_date_employee_idx').on(t.workDate, t.employeeId),
    index('attendance_status_idx').on(t.status),
  ],
);

export const assignment = sqliteTable(
  'assignment',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    workPlanId: integer('work_plan_id'),
    unplannedReason: text('unplanned_reason'),
    activityId: integer('activity_id').notNull(),
    blockId: integer('block_id').notNull(),
    employeeIds: text('employee_ids', { mode: 'json' }).$type<number[]>().notNull(),
  },
  (t) => [index('assignment_date_idx').on(t.workDate), index('assignment_status_idx').on(t.status)],
);

export const harvestTicket = sqliteTable(
  'harvest_ticket',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    ticketNo: text('ticket_no').notNull(),
    tphId: integer('tph_id').notNull(),
    blockId: integer('block_id').notNull(),
    /** Sub blok (kelas medan → tarif). Null pada tiket dari versi aplikasi lama. */
    subBlokId: integer('sub_blok_id'),
    harvesterEmployeeId: integer('harvester_employee_id').notNull(),
    ripe: integer('ripe').notNull().default(0),
    unripe: integer('unripe').notNull().default(0),
    rotten: integer('rotten').notNull().default(0),
    emptyBunch: integer('empty_bunch').notNull().default(0),
    longStalk: integer('long_stalk').notNull().default(0),
    looseFruitKg: real('loose_fruit_kg').notNull().default(0),
    /** (ripe + unripe + rotten) × block.bjr_kg */
    estKg: real('est_kg').notNull(),
    photoId: text('photo_id'),
    isLateEntry: integer('is_late_entry', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    uniqueIndex('harvest_ticket_no_uq').on(t.ticketNo),
    index('harvest_ticket_date_tph_harvester_idx').on(t.workDate, t.tphId, t.harvesterEmployeeId),
    index('harvest_ticket_status_idx').on(t.status),
  ],
);

export const spb = sqliteTable(
  'spb',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    spbNo: text('spb_no').notNull(),
    vehicleId: integer('vehicle_id').notNull(),
    driverName: text('driver_name').notNull(),
    /** Sopir karyawan untuk truk sendiri. */
    driverEmployeeId: integer('driver_employee_id'),
    pksId: integer('pks_id'),
    /** Titik muat SPB induk (diisi pada SPB langsir). */
    transferPoint: text('transfer_point'),
    destination: text('destination', { enum: ['internal_mill', 'partner_mill'] }).notNull(),
    /** SPB induk untuk langsir. */
    parentSpbUuid: text('parent_spb_uuid'),
    totalBunch: integer('total_bunch').notNull(),
    estKg: real('est_kg').notNull(),
    /** Minimal 2 foto (divalidasi zod). */
    photoIds: text('photo_ids', { mode: 'json' }).$type<string[]>().notNull(),
  },
  (t) => [uniqueIndex('spb_no_uq').on(t.spbNo), index('spb_status_idx').on(t.status)],
);

/** Baris SPB — bagian dari payload SPB, ikut aturan append-only induknya. */
export const spbLine = sqliteTable(
  'spb_line',
  {
    spbUuid: text('spb_uuid').notNull(),
    harvestTicketUuid: text('harvest_ticket_uuid').notNull(),
    /** Janjang dimuat; null = tiket dimuat utuh (data versi lama). */
    bunchCount: integer('bunch_count'),
    looseFruitKg: real('loose_fruit_kg'),
  },
  (t) => [
    primaryKey({ columns: [t.spbUuid, t.harvestTicketUuid] }),
    index('spb_line_ticket_idx').on(t.harvestTicketUuid),
  ],
);

/** Tiket pemupukan: satu pekerja per tiket (struktur tiket pemupukan ERP). */
export const fertilizationTicket = sqliteTable(
  'fertilization_ticket',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    blockId: integer('block_id').notNull(),
    subBlokId: integer('sub_blok_id'),
    gangId: integer('gang_id').notNull(),
    workerEmployeeId: integer('worker_employee_id').notNull(),
    productId: integer('product_id').notNull(),
    method: text('method', { enum: ['manual', 'mekanis', 'drone'] }).notNull(),
    applicationRound: integer('application_round'),
    treeCount: integer('tree_count').notNull(),
    qtyKg: real('qty_kg').notNull(),
    weather: text('weather', { enum: ['cerah', 'berawan', 'hujan_ringan', 'hujan_lebat'] }),
    notes: text('notes'),
  },
  (t) => [
    index('fertilization_ticket_date_worker_idx').on(t.workDate, t.workerEmployeeId),
    index('fertilization_ticket_status_idx').on(t.status),
  ],
);

/** Baris material, disimpan dalam bentuk kontrak API (dikirim apa adanya). */
/** Pokok yang diperlakukan (tiket pengendalian): QR pokok dipindai, atau rujukan temuan terbuka. */
export interface MaintenanceTree {
  palm_tree_qr: string | null;
  finding_ref: string | null;
}

export interface MaintenanceMaterial {
  product_id: number;
  qty: number;
}

/** Tiket perawatan: satu pekerja per tiket, material sebagai baris tiket (struktur tiket perawatan ERP). */
export const maintenanceTicket = sqliteTable(
  'maintenance_ticket',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    blockId: integer('block_id').notNull(),
    subBlokId: integer('sub_blok_id'),
    gangId: integer('gang_id').notNull(),
    workerEmployeeId: integer('worker_employee_id').notNull(),
    workType: text('work_type').notNull(),
    areaHa: real('area_ha').notNull().default(0),
    treeCount: integer('tree_count').notNull().default(0),
    hk: real('hk').notNull().default(1),
    weather: text('weather', { enum: ['cerah', 'berawan', 'hujan_ringan', 'hujan_lebat'] }),
    notes: text('notes'),
    materials: text('materials', { mode: 'json' }).$type<MaintenanceMaterial[]>().notNull(),
    trees: text('trees', { mode: 'json' }).$type<MaintenanceTree[]>().notNull().default(sql`'[]'`),
  },
  (t) => [
    index('maintenance_ticket_date_worker_idx').on(t.workDate, t.workerEmployeeId),
    index('maintenance_ticket_status_idx').on(t.status),
  ],
);

/** @deprecated Diganti tiket perawatan; tetap untuk transaksi lama yang belum terkirim. */
export const upkeep = sqliteTable(
  'upkeep',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    activityId: integer('activity_id').notNull(),
    blockId: integer('block_id').notNull(),
    employeeIds: text('employee_ids', { mode: 'json' }).$type<number[]>().notNull(),
    hk: real('hk').notNull(),
    realizedHa: real('realized_ha'),
    realizedTrees: integer('realized_trees'),
    photoId: text('photo_id'),
  },
  (t) => [index('upkeep_date_idx').on(t.workDate), index('upkeep_status_idx').on(t.status)],
);

export const materialUsage = sqliteTable(
  'material_usage',
  {
    ...txColumns(),
    upkeepUuid: text('upkeep_uuid').notNull(),
    productId: integer('product_id').notNull(),
    qty: real('qty').notNull(),
    uom: text('uom').notNull(),
    overDose: integer('over_dose', { mode: 'boolean' }).notNull().default(false),
    approvalNote: text('approval_note'),
  },
  (t) => [index('material_usage_upkeep_idx').on(t.upkeepUuid), index('material_usage_status_idx').on(t.status)],
);

export const dailyReport = sqliteTable(
  'daily_report',
  {
    ...txColumns(),
    date: text('date').notNull(),
    gangId: integer('gang_id').notNull(),
    summaryJson: text('summary_json', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    signaturePngId: text('signature_png_id'),
  },
  (t) => [index('daily_report_date_gang_idx').on(t.date, t.gangId), index('daily_report_status_idx').on(t.status)],
);

export const approvalDecision = sqliteTable(
  'approval_decision',
  {
    ...txColumns(),
    targetUuid: text('target_uuid').notNull(),
    targetType: text('target_type').notNull(),
    decision: text('decision', { enum: ['approve', 'reject', 'correct'] }).notNull(),
    note: text('note'),
    correctedJson: text('corrected_json', { mode: 'json' }).$type<Record<string, unknown>>(),
  },
  (t) => [index('approval_decision_target_idx').on(t.targetUuid), index('approval_decision_status_idx').on(t.status)],
);

/**
 * Tombol Lanjutkan tiket panen. Target salah satu: tiket HP ini (target_uuid) atau tiket ERP dari antrean
 * verifikasi (core_ticket_id). Hasilnya (tahap ERP) terlihat di status dokumen tiketnya.
 */
export const stageConfirm = sqliteTable(
  'stage_confirm',
  {
    ...txColumns(),
    targetType: text('target_type', { enum: ['harvest_ticket', 'fertilization_ticket', 'maintenance_ticket'] }).notNull(),
    targetUuid: text('target_uuid'),
    coreTicketId: integer('core_ticket_id'),
  },
  (t) => [
    index('stage_confirm_target_idx').on(t.targetUuid),
    index('stage_confirm_core_idx').on(t.coreTicketId),
    index('stage_confirm_status_idx').on(t.status),
  ],
);

/** Isian satu item checklist, disimpan dalam bentuk kontrak API (dikirim apa adanya). */
export interface InspectionLine {
  item_id: number;
  value_num: number | null;
  value_bool: boolean | null;
  value_text: string | null;
}

export interface InspectionTaksasi {
  sampled_trees: number;
  ripe_bunches_counted: number;
  harvest_date_target: string;
}

export interface InspectionSensus {
  tree_count_productive: number;
  tree_count_sisipan: number;
  tree_count_dead: number;
  tree_count_abnormal: number;
}

/** Inspeksi lapangan (struktur inspeksi ERP); temuannya di tabel anak inspection_finding. */
export const inspection = sqliteTable(
  'inspection',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    inspectionType: text('inspection_type', {
      enum: ['taksasi', 'mutu_panen', 'mutu_rawat', 'sensus', 'hama_penyakit', 'infrastruktur', 'umum'],
    }).notNull(),
    templateId: integer('template_id').notNull(),
    blockId: integer('block_id').notNull(),
    tphId: integer('tph_id'),
    harvesterEmployeeId: integer('harvester_employee_id'),
    gangId: integer('gang_id'),
    sampleSize: integer('sample_size').notNull(),
    lines: text('lines', { mode: 'json' }).$type<InspectionLine[]>().notNull(),
    taksasi: text('taksasi', { mode: 'json' }).$type<InspectionTaksasi>(),
    sensus: text('sensus', { mode: 'json' }).$type<InspectionSensus>(),
    /** Skor dihitung HP dengan rumus inspeksi ERP; server menghitung ulang. */
    scorePct: real('score_pct').notNull(),
    photoIds: text('photo_ids', { mode: 'json' }).$type<string[]>().notNull(),
  },
  (t) => [index('inspection_date_idx').on(t.workDate), index('inspection_status_idx').on(t.status)],
);

/** Temuan inspeksi — bagian dari payload inspeksi, ikut aturan append-only induknya (seperti spb_line). */
export const inspectionFinding = sqliteTable(
  'inspection_finding',
  {
    /** UUID temuan dari HP; koreksi inspeksi boleh membawa ulang temuan yang sama (kunci = inspeksi + temuan). */
    findingUuid: text('finding_uuid').notNull(),
    inspectionUuid: text('inspection_uuid').notNull(),
    itemId: integer('item_id'),
    category: text('category').notNull(),
    severity: text('severity', { enum: ['minor', 'major', 'critical'] }).notNull(),
    description: text('description').notNull(),
    rowNo: integer('row_no'),
    treeNo: integer('tree_no'),
    palmTreeQr: text('palm_tree_qr'),
    organismId: integer('organism_id'),
    lat: real('lat'),
    lng: real('lng'),
    photoIds: text('photo_ids', { mode: 'json' }).$type<string[]>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.inspectionUuid, t.findingUuid] }),
    index('inspection_finding_uuid_idx').on(t.findingUuid),
  ],
);

/** Tindak lanjut temuan dari HP; `finding_ref` = finding_uuid temuan HP atau `id:<id ERP>`. */
export const inspectionFollowup = sqliteTable(
  'inspection_followup',
  {
    ...txColumns(),
    findingRef: text('finding_ref').notNull(),
    actionText: text('action_text').notNull(),
    done: integer('done', { mode: 'boolean' }).notNull(),
    photoIds: text('photo_ids', { mode: 'json' }).$type<string[]>().notNull(),
  },
  (t) => [index('inspection_followup_finding_idx').on(t.findingRef), index('inspection_followup_status_idx').on(t.status)],
);

export const photo = sqliteTable(
  'photo',
  {
    id: text('id').primaryKey(),
    /** Transaksi pemilik foto (diisi saat foto ditautkan). */
    transactionUuid: text('transaction_uuid'),
    localUri: text('local_uri').notNull(),
    sha256: text('sha256').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    takenTrustedAt: text('taken_trusted_at').notNull(),
    lat: real('lat'),
    lng: real('lng'),
    accuracyM: real('accuracy_m'),
    mocked: integer('mocked', { mode: 'boolean' }).notNull().default(false),
    uploadStatus: text('upload_status', { enum: ['pending', 'uploading', 'uploaded', 'failed'] })
      .notNull()
      .default('pending'),
    serverPhotoId: integer('server_photo_id'),
  },
  (t) => [index('photo_upload_status_idx').on(t.uploadStatus), index('photo_transaction_idx').on(t.transactionUuid)],
);

/** Baris terima material, disimpan dalam bentuk kontrak API (dikirim apa adanya). */
export interface MaterialLine {
  product_id: number;
  qty: number;
}

/** Baris permintaan material: ditambah nama satuan produk. */
export interface MaterialRequestLine extends MaterialLine {
  uom: string;
}

/** Permintaan material gudang afdeling (mandor rawat); disetujui asisten jadi transfer gudang estate → afdeling. */
export const materialRequest = sqliteTable(
  'material_request',
  {
    ...txColumns(),
    workDate: text('work_date').notNull(),
    afdelingId: integer('afdeling_id').notNull(),
    blockId: integer('block_id'),
    activityId: integer('activity_id'),
    lines: text('lines', { mode: 'json' }).$type<MaterialRequestLine[]>().notNull(),
    note: text('note'),
  },
  (t) => [index('material_request_date_idx').on(t.workDate), index('material_request_status_idx').on(t.status)],
);

/** Konfirmasi terima material atas permintaan yang disetujui. */
export const materialReceipt = sqliteTable(
  'material_receipt',
  {
    ...txColumns(),
    requestUuid: text('request_uuid').notNull(),
    lines: text('lines', { mode: 'json' }).$type<MaterialLine[]>().notNull(),
    note: text('note'),
  },
  (t) => [index('material_receipt_request_idx').on(t.requestUuid)],
);

/** Pendaftaran wajah pekerja (data wajah dihitung di HP; foto acuan ditautkan lewat tabel photo). */
export const faceEnrollment = sqliteTable(
  'face_enrollment',
  {
    ...txColumns(),
    employeeId: integer('employee_id').notNull(),
    modelVersion: text('model_version').notNull(),
    embeddings: text('embeddings', { mode: 'json' }).$type<{ values: number[] }[]>().notNull(),
    quality: real('quality'),
    photoIds: text('photo_ids', { mode: 'json' }).$type<string[]>().notNull(),
  },
  (t) => [index('face_enrollment_employee_idx').on(t.employeeId), index('face_enrollment_status_idx').on(t.status)],
);

/** Persetujuan privasi pelacakan (setuju/menolak) per pengguna. */
export const trackingConsent = sqliteTable('tracking_consent', {
  ...txColumns(),
  version: text('version').notNull(),
  accepted: integer('accepted', { mode: 'boolean' }).notNull(),
});

/** Titik jejak dalam bentuk kontrak API (dikirim apa adanya). */
export interface TrackPointRow {
  t: string;
  lat: number;
  lng: number;
  acc: number | null;
  speed: number | null;
}

/** Batch jejak: titik perekam (track_point lokal) yang dibungkus jadi transaksi saat sinkron. */
export const trackBatch = sqliteTable(
  'track_batch',
  {
    ...txColumns(),
    sessionUuid: text('session_uuid').notNull(),
    vehicleId: integer('vehicle_id'),
    spbUuid: text('spb_uuid'),
    points: text('points', { mode: 'json' }).$type<TrackPointRow[]>().notNull(),
    /** Terisi pada batch terakhir sesi: ERP menutup trip. */
    endReason: text('end_reason', { enum: ['arrived_pks', 'manual', 'max_duration', 'end_of_day', 'replaced'] }),
  },
  (t) => [index('track_batch_session_idx').on(t.sessionUuid)],
);

/** Tabel transaksi berkolom umum, dikunci dengan `type` di POST /transactions. */
export const transactionTables = {
  attendance,
  assignment,
  harvest_ticket: harvestTicket,
  spb,
  fertilization_ticket: fertilizationTicket,
  maintenance_ticket: maintenanceTicket,
  upkeep,
  material_usage: materialUsage,
  daily_report: dailyReport,
  approval_decision: approvalDecision,
  stage_confirm: stageConfirm,
  inspection,
  inspection_followup: inspectionFollowup,
  material_request: materialRequest,
  material_receipt: materialReceipt,
  tracking_consent: trackingConsent,
  track_batch: trackBatch,
  face_enrollment: faceEnrollment,
} as const;

export type TransactionType = keyof typeof transactionTables;
export const TRANSACTION_TYPES = Object.keys(transactionTables) as TransactionType[];
