/**
 * NFC (react-native-nfc-manager): baca kartu pekerja/tag tiket (UID + teks NDEF) dan tulis teks ke tag tiket.
 */
import NfcManager, { Ndef, NfcTech } from 'react-native-nfc-manager';

import { decodeTextRecord, normalizeUid, type NdefRecordLike } from './nfc-parse';

export interface CardRead {
  uid: string | null;
  texts: string[];
}

let started: Promise<boolean> | null = null;

/** true bila HP punya NFC (inisialisasi sekali). */
export function nfcSupported(): Promise<boolean> {
  started ??= NfcManager.isSupported()
    .then(async (ok) => {
      if (ok) await NfcManager.start();
      return ok;
    })
    .catch(() => false);
  return started;
}

export async function nfcEnabled(): Promise<boolean> {
  return NfcManager.isEnabled().catch(() => false);
}

/** Tunggu kartu ditempelkan; null bila dibatalkan / timeout. */
export async function readCard(timeoutMs = 20_000): Promise<CardRead | null> {
  if (!(await nfcSupported())) throw new Error('NFC tidak didukung HP ini');
  const timer = setTimeout(() => void NfcManager.cancelTechnologyRequest().catch(() => undefined), timeoutMs);
  try {
    await NfcManager.requestTechnology([NfcTech.Ndef, NfcTech.NfcA, NfcTech.MifareClassic, NfcTech.IsoDep]);
    const tag = await NfcManager.getTag();
    if (!tag) return null;
    const texts = (tag.ndefMessage ?? [])
      .map((r) => decodeTextRecord(r as unknown as NdefRecordLike))
      .filter((s): s is string => s != null);
    return { uid: normalizeUid(tag.id), texts };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    await NfcManager.cancelTechnologyRequest().catch(() => undefined);
  }
}

export type WriteResult<B> =
  | { ok: true }
  | { ok: false; code: 'cancelled' | 'read_only' | 'too_small' | 'write_failed' }
  | { ok: false; code: 'blocked'; block: B };

/**
 * Tunggu tag NDEF ditempelkan lalu timpa isinya dengan satu Text Record. `check` menerima teks tag saat ini
 * (sebelum ditimpa) dan bisa membatalkan penulisan dengan mengembalikan alasan.
 */
export async function writeTextTag<B>(text: string, check?: (existingTexts: string[]) => B | null, timeoutMs = 20_000): Promise<WriteResult<B>> {
  if (!(await nfcSupported())) throw new Error('NFC tidak didukung HP ini');
  const timer = setTimeout(() => void NfcManager.cancelTechnologyRequest().catch(() => undefined), timeoutMs);
  try {
    try {
      await NfcManager.requestTechnology(NfcTech.Ndef);
    } catch {
      return { ok: false, code: 'cancelled' };
    }
    const tag = await NfcManager.getTag();
    if (!tag) return { ok: false, code: 'cancelled' };
    const existing = (tag.ndefMessage ?? [])
      .map((r) => decodeTextRecord(r as unknown as NdefRecordLike))
      .filter((s): s is string => s != null);
    const block = check?.(existing) ?? null;
    if (block != null) return { ok: false, code: 'blocked', block };
    if (tag.isWritable === false) return { ok: false, code: 'read_only' };
    const bytes = Ndef.encodeMessage([Ndef.textRecord(text, 'id')]);
    if (tag.maxSize != null && tag.maxSize > 0 && bytes.length > tag.maxSize) return { ok: false, code: 'too_small' };
    await NfcManager.ndefHandler.writeNdefMessage(bytes);
    return { ok: true };
  } catch {
    return { ok: false, code: 'write_failed' };
  } finally {
    clearTimeout(timer);
    await NfcManager.cancelTechnologyRequest().catch(() => undefined);
  }
}

export function cancelRead(): void {
  void NfcManager.cancelTechnologyRequest().catch(() => undefined);
}
