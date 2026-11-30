/** Keputusan saat tiket dipindai (QR atau tag NFC) ke SPB baru. */
export type ScanDecision = 'ok' | 'duplicate' | 'transported';

/**
 * `transported` = tiket yang sudah masuk SPB menurut HP ini (SPB lokal + status dari server); `carried` = tiket
 * SPB induk yang ikut terbawa saat langsir (boleh muncul lagi).
 */
export function scanDecision(
  uuid: string,
  current: readonly { uuid: string }[],
  transported: ReadonlySet<string>,
  carried: ReadonlySet<string> = new Set(),
): ScanDecision {
  if (current.some((c) => c.uuid === uuid)) return 'duplicate';
  if (transported.has(uuid) && !carried.has(uuid)) return 'transported';
  return 'ok';
}
