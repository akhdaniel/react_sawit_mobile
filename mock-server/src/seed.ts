/**
 * Data dummy deterministik: 1 estate, 3 afdeling, 40 blok (+ sub blok), 120 TPH, 200 pekerja + sopir,
 * plus gang, kegiatan, material, aturan dosis, kendaraan, tarif panen, PKS, rencana kerja, template inspeksi,
 * dan akun uji per peran (struktur master ERP).
 */
import type { AuthUser, MasterEntityName, MasterRecordInput, Role } from '../../src/sync/contract';

/** Password semua akun uji mock server. */
export const TEST_PASSWORD = 'sawit123';

export interface SeedUser extends AuthUser {
  login: string;
  password: string;
}

export type SeedMaster = { [E in MasterEntityName]: MasterRecordInput<E>[] };

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (n: number, d = 6) => Math.round(n * 10 ** d) / 10 ** d;

/** Kelas medan (id ERP) untuk sub blok dan baris tarif panen. */
const TERRAIN_FLAT = 1;
const TERRAIN_HILLY = 2;

type Ring = [number, number][];
const rect = (lng0: number, lat0: number, lng1: number, lat1: number): Ring => [
  [lng0, lat0],
  [lng1, lat0],
  [lng1, lat1],
  [lng0, lat1],
  [lng0, lat0],
];
const polygon = (ring: Ring) => ({ type: 'Polygon', coordinates: [ring.map(([x, y]) => [round(x), round(y)])] });

const FIRST = ['Agus', 'Budi', 'Cahyo', 'Dedi', 'Eko', 'Fajar', 'Gunawan', 'Hendra', 'Imam', 'Joko', 'Kurnia', 'Lukman', 'Made', 'Nanda', 'Oki', 'Putra', 'Rahmat', 'Slamet', 'Teguh', 'Udin', 'Wahyu', 'Yusuf', 'Zainal', 'Siti', 'Rina', 'Dewi', 'Sri', 'Tuti'];
const LAST = ['Saputra', 'Siregar', 'Nasution', 'Harahap', 'Lubis', 'Simanjuntak', 'Wibowo', 'Santoso', 'Hidayat', 'Pratama', 'Gultom', 'Purba', 'Sinaga', 'Hasibuan', 'Setiawan'];

/** Tanggal kalender YYYY-MM-DD di zona Asia/Jakarta. */
export function jakartaDate(d = new Date(), addDays = 0): string {
  const shifted = new Date(d.getTime() + addDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(shifted);
}

export const BASE = { lat: 0.5, lng: 101.4 };
const AFD_W = 0.03; // derajat bujur per afdeling
const AFD_H = 0.05; // derajat lintang
const COLS = 3;
const ROWS = 5;

export function buildSeed(today = jakartaDate()): { master: SeedMaster; users: SeedUser[] } {
  const rnd = mulberry32(42);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

  const estate = [{ id: 1, code: 'SWT1', name: 'Kebun Sawit Indah' }];

  const afdCodes = ['AFD01', 'AFD02', 'AFD03'];
  const afdeling = afdCodes.map((code, i) => ({
    id: i + 1,
    code,
    name: `Afdeling ${['I', 'II', 'III'][i]}`,
    estate_id: 1,
    polygon_geojson: polygon(rect(BASE.lng + i * AFD_W, BASE.lat, BASE.lng + (i + 1) * AFD_W, BASE.lat + AFD_H)),
    // Afdeling III belum punya gudang afdeling: tidak bisa mengajukan permintaan material.
    has_warehouse: i < 2,
  }));

  // 40 blok: 14 + 13 + 13, grid 3×5 di dalam afdeling.
  const blocksPerAfd = [14, 13, 13];
  const block: SeedMaster['block'] = [];
  const sub_blok: SeedMaster['sub_blok'] = [];
  const tph: SeedMaster['tph'] = [];
  let blockId = 0;
  let tphId = 0;
  blocksPerAfd.forEach((n, ai) => {
    for (let k = 0; k < n; k++) {
      blockId++;
      const col = k % COLS;
      const row = Math.floor(k / COLS);
      const w = AFD_W / COLS;
      const h = AFD_H / ROWS;
      const lng0 = BASE.lng + ai * AFD_W + col * w;
      const lat0 = BASE.lat + row * h;
      const tbm = blockId % 10 === 0;
      const year = tbm ? 2023 : 1998 + Math.floor(rnd() * 20);
      const age = 2026 - year;
      const code = `${'ABC'[ai]}${String(k + 1).padStart(2, '0')}`;
      const trees = 2000 + Math.floor(rnd() * 1500);
      block.push({
        id: blockId,
        code,
        afdeling_id: ai + 1,
        ha: round(20 + rnd() * 15, 2),
        planting_year: year,
        status: tbm ? 'TBM' : 'TM',
        bjr_kg: tbm ? 0 : round(Math.min(26, 6 + age * 0.9 + rnd() * 2), 1),
        polygon_geojson: polygon(rect(lng0, lat0, lng0 + w, lat0 + h)),
        tree_count: trees,
        tree_count_productive: tbm ? 0 : trees - 40,
        tree_count_sisipan: 30,
        tree_count_dead: 10,
      });
      // Sub blok utama; tiap blok ke-5 punya dua sub blok dengan kelas medan berbeda.
      sub_blok.push({ id: sub_blok.length + 1, code: 'A', block_id: blockId, terrain_class_id: TERRAIN_FLAT });
      if (blockId % 5 === 0) sub_blok.push({ id: sub_blok.length + 1, code: 'B', block_id: blockId, terrain_class_id: TERRAIN_HILLY });
      for (let t = 1; t <= 3; t++) {
        tphId++;
        tph.push({
          id: tphId,
          code: `${code}-T${t}`,
          block_id: blockId,
          lat: round(lat0 + (h * t) / 4),
          lng: round(lng0 + w * (0.2 + rnd() * 0.6)),
        });
      }
    }
  });

  // 12 gang: per afdeling 3 panen + 1 rawat.
  const gang: SeedMaster['gang'] = [];
  for (let ai = 0; ai < 3; ai++) {
    for (let g = 0; g < 4; g++) {
      gang.push({
        id: gang.length + 1,
        name: g < 3 ? `Panen ${afdCodes[ai]}-${g + 1}` : `Rawat ${afdCodes[ai]}`,
        foreman_employee_id: null,
        afdeling_id: ai + 1,
        gang_type: g < 3 ? ('panen' as const) : ('rawat' as const),
      });
    }
  }

  // 200 pekerja dibagi rata ke 12 gang; pekerja pertama tiap gang = mandor.
  const employee: SeedMaster['employee'] = [];
  for (let i = 0; i < 200; i++) {
    const g = gang[i % gang.length]!;
    const r = rnd();
    employee.push({
      id: i + 1,
      nik: `1401${String(10_000_000 + i * 7919).padStart(12, '0')}`,
      name: `${pick(FIRST)} ${pick(LAST)}`,
      type: r < 0.6 ? 'SKU' : r < 0.9 ? 'BHL' : 'BORONGAN',
      employee_type: r < 0.6 ? 'employee' : 'daily_worker',
      role: g.name.startsWith('Panen') ? 'pemanen' : 'pekerja_rawat',
      gang_id: g.id,
      active: i % 41 !== 40, // beberapa pekerja nonaktif
      nfc_uid: `04${(0xa10000 + i + 1).toString(16).toUpperCase()}A5B680`, // UID 7 byte kartu dummy
    });
    if (g.foreman_employee_id == null) g.foreman_employee_id = i + 1;
  }
  // Sopir truk sendiri (tanpa kemandoran).
  for (let i = 0; i < 6; i++) {
    employee.push({ id: 201 + i, nik: `1499${String(9000 + i).padStart(12, '0')}`, name: `Sopir ${pick(FIRST)}`, type: 'SKU', gang_id: null, active: true, role: 'sopir', employee_type: 'employee' });
  }

  const activity: SeedMaster['activity'] = [
    { id: 1, code: 'PN01', name: 'Panen TBS', kind: 'harvest', wage_basis: 'per_bunch', rate: 2500 },
    { id: 2, code: 'RW01', name: 'Semprot herbisida', kind: 'upkeep', wage_basis: 'per_ha', rate: 75_000 },
    { id: 3, code: 'RW02', name: 'Pemupukan', kind: 'upkeep', wage_basis: 'per_ha', rate: 60_000 },
    { id: 4, code: 'RW03', name: 'Tunas pokok', kind: 'upkeep', wage_basis: 'per_tree', rate: 1_500 },
    { id: 5, code: 'RW04', name: 'Dongkel anak kayu', kind: 'upkeep', wage_basis: 'per_ha', rate: 55_000 },
    { id: 6, code: 'UM01', name: 'Kerja umum', kind: 'general', wage_basis: 'daily', rate: 120_000 },
  ];

  // Stok tiruan: gudang estate (Bahan Kimia 80, Pupuk 2000) dan gudang Afdeling I/II.
  const herbicideStock = { stock_estate: 80, stock_afdeling: [{ afdeling_id: 1, qty: 10 }, { afdeling_id: 2, qty: 0 }] };
  const fertilizerStock = { stock_estate: 2000, stock_afdeling: [{ afdeling_id: 1, qty: 150 }, { afdeling_id: 2, qty: 0 }] };
  const product: SeedMaster['product'] = [
    // Herbisida dengan dosis standar per Ha (material tiket perawatan).
    { id: 1, name: 'Glifosat 480 SL', uom: 'L', is_fertilizer: false, dosage_per_ha: 2, ...herbicideStock },
    { id: 2, name: 'Parakuat 276 SL', uom: 'L', is_fertilizer: false, dosage_per_ha: 1.5, ...herbicideStock },
    // Pupuk (kategori Pupuk ERP): kelompok 1 = Makro, 2 = Makro Curah; dosis per pokok per aplikasi.
    { id: 3, name: 'Urea', uom: 'kg', is_fertilizer: true, fertilizer_group_id: 1, dosage_kg_per_tree: 1.25, ...fertilizerStock },
    { id: 4, name: 'NPK 15-15-15', uom: 'kg', is_fertilizer: true, fertilizer_group_id: 1, dosage_kg_per_tree: 2, ...fertilizerStock },
    { id: 5, name: 'MOP (KCl)', uom: 'kg', is_fertilizer: true, fertilizer_group_id: 1, dosage_kg_per_tree: 1.5, ...fertilizerStock },
    { id: 6, name: 'Dolomit', uom: 'kg', is_fertilizer: true, fertilizer_group_id: 2, dosage_kg_per_tree: 1.5, ...fertilizerStock },
  ];

  const dosage_rule: SeedMaster['dosage_rule'] = [
    { id: 1, activity_id: 2, product_id: 1, dose_per_ha: 1.5, tolerance_pct: 10 },
    { id: 2, activity_id: 2, product_id: 2, dose_per_ha: 1.0, tolerance_pct: 10 },
    { id: 3, activity_id: 3, product_id: 3, dose_per_ha: 150, tolerance_pct: 5 },
    { id: 4, activity_id: 3, product_id: 4, dose_per_ha: 200, tolerance_pct: 5 },
    { id: 5, activity_id: 3, product_id: 5, dose_per_ha: 100, tolerance_pct: 5 },
    { id: 6, activity_id: 3, product_id: 6, dose_per_ha: 250, tolerance_pct: 5 },
  ];

  const vehicleTypes = ['Dump Truck', 'Colt Diesel', 'Traktor Gandeng'];
  const vehicle: SeedMaster['vehicle'] = Array.from({ length: 8 }, (_, i) => ({
    id: i + 1,
    plate: `BM ${8101 + i * 37} ${pick(['AK', 'BU', 'CS', 'DR'])}`,
    type: vehicleTypes[i % vehicleTypes.length]!,
    ownership: i < 6 ? ('own' as const) : ('rental' as const),
  }));

  // Tarif panen ERP: umum per janjang, dan khusus pekerja harian per kg dengan kelas medan.
  const harvest_rate: SeedMaster['harvest_rate'] = [
    {
      id: 1,
      estate_id: 1,
      employee_type: null,
      date_from: '2026-01-01',
      date_to: null,
      lines: [
        { grade: 'ripe', line_type: 'premium', basis: 'per_bunch', scope: 'all', amount: 2_500 },
        { grade: 'unripe', line_type: 'penalty', basis: 'per_bunch', scope: 'all', amount: 5_000 },
        { grade: 'long_stalk', line_type: 'penalty', basis: 'per_bunch', scope: 'all', amount: 1_000 },
        { grade: 'loose_fruit', line_type: 'premium', basis: 'per_kg', scope: 'all', amount: 150 },
      ],
      fertilization_lines: [
        { fertilizer_group_id: 1, method: 'manual', basis: 'per_kg', amount: 300 },
        { fertilizer_group_id: 1, method: 'manual', terrain_class_id: TERRAIN_HILLY, basis: 'per_kg', amount: 350 },
        { fertilizer_group_id: 2, method: 'manual', basis: 'per_kg', amount: 150 },
        { fertilizer_group_id: null, method: 'mekanis', basis: 'per_tree', amount: 80 },
      ],
      maintenance_lines: [
        { work_type: 'semprot_gulma', amount: 60_000 },
        { work_type: 'semprot_gulma', terrain_class_id: TERRAIN_HILLY, amount: 75_000 },
        { work_type: 'pruning', amount: 1_500 },
        { work_type: 'perawatan_parit', amount: 110_000 },
      ],
    },
    {
      id: 2,
      estate_id: 1,
      employee_type: 'daily_worker',
      date_from: '2026-01-01',
      date_to: null,
      lines: [
        { grade: 'ripe', line_type: 'premium', basis: 'per_kg', scope: 'all', terrain_class_id: TERRAIN_FLAT, amount: 120 },
        { grade: 'ripe', line_type: 'premium', basis: 'per_kg', scope: 'all', terrain_class_id: TERRAIN_HILLY, amount: 150 },
        { grade: 'unripe', line_type: 'penalty', basis: 'per_kg', scope: 'all', amount: 100 },
        { grade: 'loose_fruit', line_type: 'premium', basis: 'per_kg', scope: 'all', amount: 150 },
      ],
    },
  ];

  const pks: SeedMaster['pks'] = [
    // Area PKS sendiri: truk yang masuk radius dianggap tiba (rekam jejak SPB berhenti).
    { id: 1, code: 'PKS1', name: 'PKS Sawit Indah', estate_id: 1, lat: BASE.lat - 0.02, lng: BASE.lng + 0.05, radius_m: 300 },
    { id: 2, code: 'PKSM', name: 'PKS Mitra Rokan', estate_id: null },
  ];

  // Rencana kerja 7 hari mulai hari ini: tiap gang panen ke blok TM bergilir, gang rawat ke satu blok.
  const work_plan: SeedMaster['work_plan'] = [];
  for (let d = 0; d < 7; d++) {
    const date = shiftDate(today, d);
    for (const g of gang) {
      const tm = block.filter((b) => b.afdeling_id === g.afdeling_id && b.status === 'TM');
      const harvest = g.name.startsWith('Panen');
      const idx = (g.id * 3 + d) % tm.length;
      const b = tm[idx]!;
      work_plan.push({
        id: work_plan.length + 1,
        date,
        afdeling_id: g.afdeling_id,
        block_id: b.id,
        activity_id: harvest ? 1 : d % 2 === 0 ? 2 : 3,
        gang_id: g.id,
        target_ha: round(b.ha * 0.5, 2),
        target_bunch: harvest ? Math.round(b.ha * 0.5 * 120) : null,
      });
    }
  }

  // Template inspeksi bawaan ERP (data xerpium_plantation_inspection) dengan peran HP bawaan per jenis.
  const inspection_template: SeedMaster['inspection_template'] = [
    { id: 1, code: 'TKS-STD', name: 'Taksasi Panen Besok', inspection_type: 'taksasi', sample_unit: 'pokok', default_sample_size: 30, pass_score_pct: 80, allowed_roles: ['inspektur', 'asisten', 'mandor_panen', 'kerani_panen'] },
    { id: 2, code: 'MP-STD', name: 'Mutu Panen (Ancak)', inspection_type: 'mutu_panen', sample_unit: 'ancak', default_sample_size: 10, pass_score_pct: 80, allowed_roles: ['inspektur', 'asisten', 'mandor_panen'] },
    { id: 3, code: 'MR-STD', name: 'Mutu Rawat', inspection_type: 'mutu_rawat', sample_unit: 'titik', default_sample_size: 5, pass_score_pct: 80, allowed_roles: ['inspektur', 'asisten', 'mandor_rawat'] },
    { id: 4, code: 'SNS-STD', name: 'Sensus Pokok', inspection_type: 'sensus', sample_unit: 'blok', default_sample_size: 1, pass_score_pct: 80, allowed_roles: ['inspektur', 'asisten', 'mandor_panen', 'mandor_rawat', 'kerani_panen', 'kerani_rawat'] },
    { id: 5, code: 'HP-STD', name: 'Hama & Penyakit', inspection_type: 'hama_penyakit', sample_unit: 'pokok', default_sample_size: 20, pass_score_pct: 80, allowed_roles: ['inspektur', 'asisten', 'mandor_panen', 'mandor_rawat', 'kerani_panen', 'kerani_rawat'] },
    { id: 6, code: 'INF-STD', name: 'Infrastruktur Kebun', inspection_type: 'infrastruktur', sample_unit: 'titik', default_sample_size: 1, pass_score_pct: 80, allowed_roles: ['inspektur', 'asisten', 'mandor_panen', 'mandor_rawat', 'kerani_panen', 'kerani_rawat'] },
    { id: 7, code: 'UMUM-STD', name: 'Inspeksi Umum', inspection_type: 'umum', sample_unit: 'titik', default_sample_size: 1, pass_score_pct: 80, allowed_roles: ['inspektur', 'asisten', 'mandor_panen', 'mandor_rawat', 'kerani_panen', 'kerani_rawat'] },
  ];
  const inspection_item: SeedMaster['inspection_item'] = [
    { id: 1, template_id: 2, sequence: 10, code: 'BRD', name: 'Brondolan tidak dikutip di piringan', value_type: 'count', select_options: [], uom: 'butir', weight: 1, bad_when: 'gt', threshold: 0, threshold_text: null, finding_category: 'brondolan_tinggal', finding_severity: 'minor', required: true },
    { id: 2, template_id: 2, sequence: 20, code: 'MTG', name: 'Buah matang tidak dipanen', value_type: 'count', select_options: [], uom: 'janjang', weight: 2, bad_when: 'gt', threshold: 0, threshold_text: null, finding_category: 'buah_matang_tinggal', finding_severity: 'minor', required: true },
    { id: 3, template_id: 2, sequence: 30, code: 'MTH', name: 'Buah mentah dipanen', value_type: 'count', select_options: [], uom: 'janjang', weight: 2, bad_when: 'gt', threshold: 0, threshold_text: null, finding_category: 'buah_mentah_dipanen', finding_severity: 'minor', required: true },
    { id: 4, template_id: 2, sequence: 40, code: 'PLP', name: 'Pelepah tidak disusun di gawangan mati', value_type: 'bool', select_options: [], uom: null, weight: 1, bad_when: 'true', threshold: 0, threshold_text: null, finding_category: 'pelepah_tidak_disusun', finding_severity: 'minor', required: true },
    { id: 5, template_id: 2, sequence: 50, code: 'TGK', name: 'Tangkai panjang (lebih dari 2 cm)', value_type: 'count', select_options: [], uom: 'janjang', weight: 1, bad_when: 'gt', threshold: 0, threshold_text: null, finding_category: 'tangkai_panjang', finding_severity: 'minor', required: true },
    { id: 6, template_id: 3, sequence: 10, code: 'PRG', name: 'Kebersihan piringan', value_type: 'score_1_5', select_options: [], uom: null, weight: 2, bad_when: 'lt', threshold: 3, threshold_text: null, finding_category: 'piringan_kotor', finding_severity: 'minor', required: true },
    { id: 7, template_id: 3, sequence: 20, code: 'GWG', name: 'Kebersihan gawangan', value_type: 'score_1_5', select_options: [], uom: null, weight: 1, bad_when: 'lt', threshold: 3, threshold_text: null, finding_category: 'gawangan_kotor', finding_severity: 'minor', required: true },
    { id: 8, template_id: 3, sequence: 30, code: 'PPK', name: 'Pupuk tersebar merata di piringan', value_type: 'bool', select_options: [], uom: null, weight: 1, bad_when: 'false', threshold: 0, threshold_text: null, finding_category: 'pupuk_tidak_tepat', finding_severity: 'minor', required: false },
    { id: 9, template_id: 5, sequence: 10, code: 'ULT', name: 'Serangan ulat api / ulat kantong', value_type: 'select', select_options: ['Tidak ada', 'Ringan', 'Sedang', 'Berat'], uom: null, weight: 1, bad_when: 'in', threshold: 0, threshold_text: 'Sedang|Berat', finding_category: 'hama', finding_severity: 'major', required: true },
    { id: 10, template_id: 5, sequence: 20, code: 'TKS', name: 'Bekas serangan tikus baru', value_type: 'count', select_options: [], uom: 'pokok', weight: 1, bad_when: 'gt', threshold: 0, threshold_text: null, finding_category: 'hama', finding_severity: 'minor', required: true },
    { id: 11, template_id: 5, sequence: 30, code: 'GND', name: 'Gejala Ganoderma (busuk pangkal batang)', value_type: 'bool', select_options: [], uom: null, weight: 2, bad_when: 'true', threshold: 0, threshold_text: null, finding_category: 'penyakit', finding_severity: 'major', required: true },
    { id: 12, template_id: 6, sequence: 10, code: 'JLN', name: 'Kondisi jalan produksi', value_type: 'score_1_5', select_options: [], uom: null, weight: 2, bad_when: 'lt', threshold: 3, threshold_text: null, finding_category: 'infrastruktur_rusak', finding_severity: 'minor', required: true },
    { id: 13, template_id: 6, sequence: 20, code: 'JMB', name: 'Kondisi jembatan / titi panen', value_type: 'score_1_5', select_options: [], uom: null, weight: 1, bad_when: 'lt', threshold: 3, threshold_text: null, finding_category: 'infrastruktur_rusak', finding_severity: 'minor', required: false },
    { id: 14, template_id: 6, sequence: 30, code: 'PRT', name: 'Kondisi parit / drainase', value_type: 'score_1_5', select_options: [], uom: null, weight: 1, bad_when: 'lt', threshold: 3, threshold_text: null, finding_category: 'infrastruktur_rusak', finding_severity: 'minor', required: true },
    { id: 15, template_id: 7, sequence: 10, code: 'CAT', name: 'Catatan pengamatan', value_type: 'text', select_options: [], uom: null, weight: 0, bad_when: null, threshold: 0, threshold_text: null, finding_category: null, finding_severity: 'minor', required: false },
  ];

  const open_finding: SeedMaster['open_finding'] = [];
  // Cermin data awal master Hama & Penyakit ERP (sebagian).
  const pest_disease: SeedMaster['pest_disease'] = [
    { id: 1, code: 'UAP', name: 'Ulat Api', kind: 'pest', census_group: null, sequence: 20 },
    { id: 2, code: 'KTD', name: 'Kumbang Tanduk', kind: 'pest', census_group: null, sequence: 10 },
    { id: 3, code: 'GNB', name: 'Ganoderma (Busuk Pangkal Batang)', kind: 'disease', census_group: 'ganoderma', sequence: 10 },
  ];

  // Cermin data awal master Jenis Perawatan ERP.
  const maintenance_work_type: SeedMaster['maintenance_work_type'] = [
    { id: 1, code: 'semprot_gulma', name: 'Semprot Gulma', work_unit: 'ha', material_usage: 'required', allows_trees: false, sequence: 10 },
    { id: 2, code: 'babat_gawangan', name: 'Babat Gawangan', work_unit: 'ha', material_usage: 'none', allows_trees: false, sequence: 20 },
    { id: 3, code: 'garuk_piringan', name: 'Garuk Piringan', work_unit: 'tree', material_usage: 'none', allows_trees: false, sequence: 30 },
    { id: 4, code: 'dongkel_anak_kayu', name: 'Dongkel Anak Kayu', work_unit: 'ha', material_usage: 'none', allows_trees: false, sequence: 40 },
    { id: 5, code: 'pruning', name: 'Pruning', work_unit: 'tree', material_usage: 'none', allows_trees: false, sequence: 50 },
    { id: 6, code: 'kastrasi', name: 'Kastrasi', work_unit: 'tree', material_usage: 'none', allows_trees: false, sequence: 60 },
    { id: 7, code: 'pengendalian_hama', name: 'Pengendalian Hama', work_unit: 'ha', material_usage: 'required', allows_trees: true, sequence: 70 },
    { id: 8, code: 'pengendalian_tikus', name: 'Pengendalian Tikus', work_unit: 'ha', material_usage: 'required', allows_trees: true, sequence: 80 },
    { id: 9, code: 'pengendalian_penyakit', name: 'Pengendalian Penyakit', work_unit: 'tree', material_usage: 'optional', allows_trees: true, sequence: 90 },
    { id: 10, code: 'perawatan_parit', name: 'Perawatan Parit', work_unit: 'hk', material_usage: 'none', allows_trees: false, sequence: 100 },
    { id: 11, code: 'lainnya', name: 'Lainnya', work_unit: 'hk', material_usage: 'optional', allows_trees: false, sequence: 999 },
  ];

  // employee_id: karyawan seed yang ditautkan (mandor panen/rawat = mandor kemandoran pertama/rawat AFD01).
  const user = (id: number, login: string, name: string, roles: Role[], afdeling_ids: number[], employee_id: number): SeedUser => ({
    id,
    login,
    password: TEST_PASSWORD,
    name,
    roles,
    afdeling_ids,
    employee_id,
  });
  const users = [
    user(101, 'mandor.panen', 'Slamet Riyadi', ['mandor_panen'], [1], 1),
    user(102, 'kerani.panen', 'Rina Marlina', ['kerani_panen'], [1], 13),
    user(103, 'mandor.rawat', 'Joko Susilo', ['mandor_rawat'], [1], 4),
    user(104, 'kerani.transport', 'Dedi Kurniawan', ['kerani_transport'], [1, 2, 3], 25),
    user(105, 'asisten', 'Ir. Hendra Gunawan', ['asisten'], [1], 49),
    user(106, 'asisten2', 'Siti Aminah', ['asisten'], [2, 3], 50),
    user(107, 'kerani.rawat', 'Wulan Sari', ['kerani_rawat'], [1], 16),
    user(108, 'inspektur', 'Andi Prasetyo', ['inspektur'], [1, 2, 3], 61),
    user(109, 'manajer', 'Bambang Sutrisno', ['manajer'], [1, 2, 3], 62),
  ];

  return {
    master: {
      estate,
      afdeling,
      block,
      tph,
      employee,
      gang,
      activity,
      product,
      dosage_rule,
      vehicle,
      work_plan,
      sub_blok,
      harvest_rate,
      pks,
      inspection_template,
      inspection_item,
      open_finding,
      pest_disease,
      maintenance_work_type,
      face_model: [],
      face_template: [],
    },
    users,
  };
}

export function shiftDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
