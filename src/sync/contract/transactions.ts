/**
 * Skema zod transaksi untuk POST /xsm/v1/transactions.
 * `payload` = kolom bisnis; `meta` = kolom audit/anti-fraud yang sama untuk semua tipe.
 */
import { z } from 'zod';

import { FERTILIZATION_METHODS, FINDING_SEVERITIES, INSPECTION_TYPES, isoDate } from './master';

const id = z.int().positive();
const uuid = z.uuid();
const count = z.int().nonnegative();

/** Cuaca saat bekerja (sama dengan pilihan cuaca tiket kerja lapangan ERP). */
export const WEATHERS = ['cerah', 'berawan', 'hujan_ringan', 'hujan_lebat'] as const;

/** <kode_afdeling>-<yyMMdd>-<device_short>-<seq 4 digit> */
export const DOC_NO_REGEX = /^[A-Z0-9]+-\d{6}-[A-Z0-9]{4}-\d{4}$/;
const docNo = z.string().regex(DOC_NO_REGEX, 'format nomor dokumen tidak valid');

export const txMetaSchema = z.object({
  user_id: id,
  device_id: z.string().min(1),
  created_trusted_at: z.iso.datetime({ offset: true }),
  device_time_at: z.iso.datetime({ offset: true }),
  time_source: z.enum(['server', 'device']),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  accuracy_m: z.number().nonnegative().nullable(),
  mocked: z.boolean(),
  rooted: z.boolean(),
  correction_of: uuid.nullable(),
  app_version: z.string().optional(),
});
export type TxMeta = z.infer<typeof txMetaSchema>;

/** Hasil verifikasi wajah absensi (sama dengan pilihan Hasil Wajah ERP). */
export const FACE_STATUSES = ['match', 'no_match', 'no_template', 'liveness_failed', 'skipped'] as const;
export type FaceStatus = (typeof FACE_STATUSES)[number];

export const attendancePayloadSchema = z
  .object({
    work_date: isoDate,
    employee_id: id,
    gang_id: id,
    type: z.enum(['check_in', 'check_out']),
    att_status: z.enum(['hadir', 'terlambat', 'sakit', 'izin', 'mangkir']),
    late_reason: z.string().nullable(),
    photo_id: uuid.nullable(),
    outside_afdeling: z.boolean(),
    /** Hasil verifikasi wajah di HP (mode Penanda); kosong = tidak diperiksa. */
    face_status: z.enum(FACE_STATUSES).nullable().optional(),
    face_score: z.number().nullable().optional(),
    face_model_version: z.string().nullable().optional(),
    liveness_passed: z.boolean().nullable().optional(),
    face_override_reason: z.string().nullable().optional(),
  })
  .refine((p) => p.att_status !== 'terlambat' || !!p.late_reason?.trim(), {
    message: 'alasan terlambat wajib diisi',
    path: ['late_reason'],
  });

export const assignmentPayloadSchema = z
  .object({
    work_date: isoDate,
    work_plan_id: id.nullable(),
    unplanned_reason: z.string().nullable(),
    activity_id: id,
    block_id: id,
    employee_ids: z.array(id).min(1),
  })
  .refine((p) => p.work_plan_id != null || !!p.unplanned_reason?.trim(), {
    message: 'penugasan di luar rencana wajib diberi alasan',
    path: ['unplanned_reason'],
  });

export const harvestTicketPayloadSchema = z.object({
  work_date: isoDate,
  ticket_no: docNo,
  tph_id: id,
  block_id: id,
  harvester_employee_id: id,
  ripe: count,
  unripe: count,
  rotten: count,
  empty_bunch: count,
  long_stalk: count,
  loose_fruit_kg: z.number().nonnegative(),
  est_kg: z.number().nonnegative(),
  photo_id: uuid.nullable(),
  is_late_entry: z.boolean(),
  /** Sub blok tiket (struktur tiket panen ERP). Opsional demi kompatibilitas HP lama. */
  sub_blok_id: id.nullish(),
});

export const spbLineSchema = z.object({
  ticket_uuid: uuid,
  bunch_count: count,
  loose_fruit_kg: z.number().nonnegative(),
});

export const spbPayloadSchema = z.object({
  work_date: isoDate,
  spb_no: docNo,
  vehicle_id: id,
  driver_name: z.string().min(1),
  destination: z.enum(['internal_mill', 'partner_mill']),
  parent_spb_uuid: uuid.nullable(),
  total_bunch: count,
  est_kg: z.number().nonnegative(),
  photo_ids: z.array(uuid).min(2, 'minimal 2 foto'),
  harvest_ticket_uuids: z.array(uuid).min(1),
  pks_id: id.nullish(),
  /** Sopir karyawan (truk sendiri); driver_name tetap diisi untuk cetak/arsip. */
  driver_employee_id: id.nullish(),
  /** Titik muat SPB induk, diisi saat membuat SPB langsir. */
  transfer_point: z.string().nullish(),
  /** Muatan per tiket seperti baris SPB ERP; janjang < tiket = sisanya restan. */
  lines: z.array(spbLineSchema).nullish(),
});

/** Tiket pemupukan: satu pekerja per tiket, seperti tiket pemupukan ERP (nomor dibuat ERP saat posting). */
export const fertilizationTicketPayloadSchema = z.object({
  work_date: isoDate,
  block_id: id,
  sub_blok_id: id.nullable(),
  /** Kemandoran rawat yang mengawasi pekerja hari itu. */
  gang_id: id,
  worker_employee_id: id,
  product_id: id,
  method: z.enum(FERTILIZATION_METHODS),
  application_round: z.int().positive().nullable(),
  tree_count: z.int().positive(),
  qty_kg: z.number().positive(),
  weather: z.enum(WEATHERS).nullable(),
  notes: z.string().nullable(),
});

export const maintenanceMaterialSchema = z.object({ product_id: id, qty: z.number().positive() });
/** Pokok yang diperlakukan pada tiket pengendalian: QR pokok, atau rujukan temuan terbuka (finding_uuid / id:<ERP>). */
export const maintenanceTreeSchema = z
  .object({ palm_tree_qr: z.string().nullable(), finding_ref: z.string().nullable() })
  .refine((t) => !!(t.palm_tree_qr || t.finding_ref), 'palm_tree_qr atau finding_ref wajib');

/**
 * Tiket perawatan: satu pekerja per tiket, material sebagai baris tiket, seperti tiket perawatan ERP
 * (nomor dibuat ERP saat posting). Hasil kerja diisi sesuai satuan jenis perawatan (Ha / pokok / HK).
 */
export const maintenanceTicketPayloadSchema = z.object({
  work_date: isoDate,
  block_id: id,
  sub_blok_id: id.nullable(),
  gang_id: id,
  worker_employee_id: id,
  /** Kode master Jenis Perawatan. */
  work_type: z.string().min(1),
  area_ha: z.number().nonnegative(),
  tree_count: count,
  hk: z.number().nonnegative(),
  weather: z.enum(WEATHERS).nullable(),
  notes: z.string().nullable(),
  materials: z.array(maintenanceMaterialSchema),
  /** Opsional di server (HP lama tidak mengirim); hanya untuk jenis pengendalian hama/tikus/penyakit. */
  trees: z.array(maintenanceTreeSchema),
});

/** @deprecated Diganti tiket perawatan (maintenance_ticket); tetap untuk transaksi lama yang belum terkirim. */
export const upkeepPayloadSchema = z.object({
  work_date: isoDate,
  activity_id: id,
  block_id: id,
  employee_ids: z.array(id).min(1),
  hk: z.number().nonnegative(),
  realized_ha: z.number().nonnegative().nullable(),
  realized_trees: count.nullable(),
  photo_id: uuid.nullable(),
});

export const materialUsagePayloadSchema = z
  .object({
    upkeep_uuid: uuid,
    product_id: id,
    qty: z.number().positive(),
    uom: z.string().min(1),
    over_dose: z.boolean(),
    approval_note: z.string().nullable(),
  })
  .refine((p) => !p.over_dose || !!p.approval_note?.trim(), {
    message: 'pemakaian melebihi dosis wajib diberi catatan',
    path: ['approval_note'],
  });

export const dailyReportPayloadSchema = z.object({
  date: isoDate,
  gang_id: id,
  summary_json: z.record(z.string(), z.unknown()),
  signature_png_id: uuid.nullable(),
});

export const approvalDecisionPayloadSchema = z.object({
  target_uuid: uuid,
  target_type: z.string().min(1),
  decision: z.enum(['approve', 'reject', 'correct']),
  note: z.string().nullable(),
  corrected_json: z.record(z.string(), z.unknown()).nullable(),
});

/** Tiket yang tahapnya bisa dilanjutkan dari HP (tombol Lanjutkan). */
export const STAGE_TARGET_TYPES = ['harvest_ticket', 'fertilization_ticket', 'maintenance_ticket'] as const;
export type StageTargetType = (typeof STAGE_TARGET_TYPES)[number];

/**
 * Tombol Lanjutkan tiket panen/pemupukan/perawatan: tiket ERP maju satu tahap atas nama pengirim. Targetnya salah satu:
 * tiket dari HP ini (`target_uuid`) atau tiket ERP dari antrean verifikasi (`core_ticket_id`, id tiket inti
 * sesuai `target_type`). Bila tahap berikutnya bukan milik pengirim (kerani sebelum verifikasi mandor), server
 * menundanya sampai giliran pengirim.
 */
export const stageConfirmPayloadSchema = z
  .object({
    target_type: z.enum(STAGE_TARGET_TYPES),
    target_uuid: uuid.nullable(),
    core_ticket_id: id.nullable(),
  })
  .refine((p) => (p.target_uuid == null) !== (p.core_ticket_id == null), {
    message: 'isi salah satu dari target_uuid atau core_ticket_id',
  });

/** Isian satu item checklist; hanya kolom sesuai tipe isian item yang diisi. */
export const inspectionLineSchema = z.object({
  item_id: id,
  value_num: z.number().nullable(),
  value_bool: z.boolean().nullable(),
  value_text: z.string().nullable(),
});

/** Temuan dalam inspeksi; `finding_uuid` dibuat HP dan menjadi UUID temuan ERP (rujukan tindak lanjut). */
export const inspectionFindingSchema = z.object({
  finding_uuid: uuid,
  item_id: id.nullable(),
  category: z.string().min(1),
  severity: z.enum(FINDING_SEVERITIES),
  description: z.string().trim().min(1),
  row_no: count.nullable(),
  tree_no: count.nullable(),
  palm_tree_qr: z.string().nullable(),
  /** Jenis hama/penyakit (master) untuk kategori hama/penyakit. */
  organism_id: id.nullable(),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  photo_ids: z.array(uuid),
});

export const inspectionTaksasiSchema = z.object({
  sampled_trees: count,
  ripe_bunches_counted: count,
  harvest_date_target: isoDate,
});

export const inspectionSensusSchema = z.object({
  tree_count_productive: count,
  tree_count_sisipan: count,
  tree_count_dead: count,
  tree_count_abnormal: count,
});

/**
 * Inspeksi lapangan (cermin PAYLOAD_SPECS xerpium_sawit_mobile_inspection). Server menghitung ulang skor dengan
 * model inspeksi ERP; selisih > 0,5 poin ditolak `score_mismatch`.
 */
export const inspectionPayloadSchema = z.object({
  work_date: isoDate,
  inspection_type: z.enum(INSPECTION_TYPES),
  template_id: id,
  block_id: id,
  tph_id: id.nullable(),
  harvester_employee_id: id.nullable(),
  gang_id: id.nullable(),
  sample_size: count,
  lines: z.array(inspectionLineSchema),
  findings: z.array(inspectionFindingSchema),
  taksasi: inspectionTaksasiSchema.nullable(),
  sensus: inspectionSensusSchema.nullable(),
  score_pct: z.number().nonnegative(),
  photo_ids: z.array(uuid),
});

/** Rujukan temuan untuk tindak lanjut: `finding_uuid` temuan dari HP, atau `id:<id ERP>` dari master temuan terbuka. */
export const FINDING_REF_REGEX = /^(id:[1-9]\d*|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;

export const inspectionFollowupPayloadSchema = z.object({
  finding_ref: z.string().regex(FINDING_REF_REGEX, 'rujukan temuan tidak valid'),
  action_text: z.string().trim().min(1),
  done: z.boolean(),
  photo_ids: z.array(uuid),
});

/**
 * Permintaan material gudang afdeling (mandor rawat): selalu menunggu keputusan asisten; setelah disetujui menjadi
 * transfer internal draft gudang estate → gudang afdeling. uom = nama satuan produk di master (harus sama di server).
 */
export const materialRequestLineSchema = z.object({ product_id: id, qty: z.number().positive(), uom: z.string().min(1) });
export const materialRequestPayloadSchema = z
  .object({
    work_date: isoDate,
    afdeling_id: id,
    block_id: id.nullable(),
    activity_id: id.nullable(),
    lines: z.array(materialRequestLineSchema).min(1),
    note: z.string().nullable(),
  })
  .refine((p) => new Set(p.lines.map((l) => l.product_id)).size === p.lines.length, {
    message: 'material tidak boleh dobel',
    path: ['lines'],
  });

/** Konfirmasi terima: transfer divalidasi sebanyak qty (sisa dibatalkan); qty 0 = material itu tidak diterima. */
export const materialReceiptLineSchema = z.object({ product_id: id, qty: z.number().nonnegative() });
export const materialReceiptPayloadSchema = z.object({
  request_uuid: uuid,
  lines: z.array(materialReceiptLineSchema).min(1),
  note: z.string().nullable(),
});

/** Persetujuan privasi pekerja sebelum jejak lokasinya direkam (versi teks yang ditampilkan HP). */
export const trackingConsentPayloadSchema = z.object({ version: z.string().min(1), accepted: z.boolean() });

/** Titik jejak: t = waktu GPS; acc = akurasi (m); speed = m/detik (kosong bila HP tidak tahu). */
export const trackPointSchema = z.object({
  t: z.iso.datetime({ offset: true }),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  acc: z.number().nonnegative().nullable(),
  speed: z.number().nullable(),
});
export type TrackPoint = z.infer<typeof trackPointSchema>;
export const MAX_TRACK_POINTS = 500;
/** Alasan sesi rekam berakhir; dikirim pada batch terakhir sesi agar ERP menutup trip. */
export const TRACK_END_REASONS = ['arrived_pks', 'manual', 'max_duration', 'end_of_day', 'replaced'] as const;
export type TrackEndReason = (typeof TRACK_END_REASONS)[number];

/** Sekumpulan titik satu sesi rekam (kerani transport selama SPB, mandor bila diaktifkan); satu trip ERP per sesi. */
export const trackBatchPayloadSchema = z
  .object({
    session_uuid: uuid,
    vehicle_id: id.nullable(),
    spb_uuid: uuid.nullable(),
    points: z.array(trackPointSchema).min(1).max(MAX_TRACK_POINTS),
    end_reason: z.enum(TRACK_END_REASONS).nullable(),
  })
  .refine((p) => p.points.every((pt, i) => i === 0 || pt.t >= p.points[i - 1]!.t), { message: 'titik harus urut waktu', path: ['points'] });

/** Pendaftaran wajah pekerja: data wajah dihitung di HP, disetujui HR estate di ERP. */
export const faceEnrollmentPayloadSchema = z.object({
  employee_id: id,
  model_version: z.string().min(1),
  embeddings: z.array(z.object({ values: z.array(z.number()).min(1) })).min(1).max(5),
  quality: z.number().nonnegative().nullable(),
  photo_ids: z.array(uuid).min(1),
});

export const txPayloadSchemas = {
  attendance: attendancePayloadSchema,
  assignment: assignmentPayloadSchema,
  harvest_ticket: harvestTicketPayloadSchema,
  spb: spbPayloadSchema,
  fertilization_ticket: fertilizationTicketPayloadSchema,
  maintenance_ticket: maintenanceTicketPayloadSchema,
  upkeep: upkeepPayloadSchema,
  material_usage: materialUsagePayloadSchema,
  daily_report: dailyReportPayloadSchema,
  approval_decision: approvalDecisionPayloadSchema,
  stage_confirm: stageConfirmPayloadSchema,
  inspection: inspectionPayloadSchema,
  inspection_followup: inspectionFollowupPayloadSchema,
  material_request: materialRequestPayloadSchema,
  material_receipt: materialReceiptPayloadSchema,
  tracking_consent: trackingConsentPayloadSchema,
  track_batch: trackBatchPayloadSchema,
  face_enrollment: faceEnrollmentPayloadSchema,
} as const;

export type TxTypeName = keyof typeof txPayloadSchemas;
export const TX_TYPE_NAMES = Object.keys(txPayloadSchemas) as TxTypeName[];
export type TxPayload<T extends TxTypeName> = z.infer<(typeof txPayloadSchemas)[T]>;

const itemOf = <T extends TxTypeName>(type: T) =>
  z.object({ type: z.literal(type), mobile_uuid: uuid, payload: txPayloadSchemas[type], meta: txMetaSchema });

export const txItemSchema = z.discriminatedUnion('type', [
  itemOf('attendance'),
  itemOf('assignment'),
  itemOf('harvest_ticket'),
  itemOf('spb'),
  itemOf('fertilization_ticket'),
  itemOf('maintenance_ticket'),
  itemOf('upkeep'),
  itemOf('material_usage'),
  itemOf('daily_report'),
  itemOf('approval_decision'),
  itemOf('stage_confirm'),
  itemOf('inspection'),
  itemOf('inspection_followup'),
  itemOf('material_request'),
  itemOf('material_receipt'),
  itemOf('tracking_consent'),
  itemOf('track_batch'),
  itemOf('face_enrollment'),
]);
export type TxItem = z.infer<typeof txItemSchema>;

export const MAX_TX_BATCH = 500;
