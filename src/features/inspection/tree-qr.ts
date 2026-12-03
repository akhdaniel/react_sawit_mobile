/**
 * QR label pokok sawit (dicetak ERP, xerpium_tree_tracking): `TREE-<estate>-<blok>-<baris 3 digit>-<pokok 3 digit>`,
 * pokok sisipan di posisi yang sama mendapat akhiran `-S<n>`. Hanya huruf besar, angka, dan `-` (mode alfanumerik
 * QR) agar label kecil di batang tetap terbaca; kode dibekukan saat pokok dibuat sehingga label terpasang tidak
 * berubah. Isi hanya identitas — rincian pokok ada di ERP.
 */
export const TREE_QR_REGEX = /^TREE-([A-Z0-9]+)-([A-Z0-9]+)-(\d{3})-(\d{3})(?:-S(\d+))?$/;

export interface TreeQr {
  code: string;
  estateCode: string;
  blockCode: string;
  rowNo: number;
  treeNo: number;
  /** 0 = pokok asli, n = sisipan ke-n. */
  replant: number;
}

export function parseTreeQr(raw: string): TreeQr | null {
  const code = raw.trim().toUpperCase();
  const m = TREE_QR_REGEX.exec(code);
  if (!m) return null;
  const [, estateCode, blockCode, row, col, replant] = m as unknown as [string, string, string, string, string, string?];
  return { code, estateCode, blockCode, rowNo: Number(row), treeNo: Number(col), replant: replant ? Number(replant) : 0 };
}
