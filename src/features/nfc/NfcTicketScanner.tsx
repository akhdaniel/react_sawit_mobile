/**
 * Pemindai tag NFC tiket panen untuk SPB: selama lembar terbuka, tag ditempel satu per satu dan teks tiket
 * diteruskan ke `onCode` (format sama dengan QR). Tag yang sama dalam 3 detik diabaikan. HP tanpa NFC atau
 * NFC mati mendapat pesan di lembar ini (tombol pembukanya selalu tampil).
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Vibration, View } from 'react-native';

import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Sheet } from '@/components/Sheet';
import { Txt } from '@/components/Txt';
import { ticketFromTag } from '@/features/harvest/nfc-ticket';
import { t } from '@/i18n/id';
import { cancelRead, nfcEnabled, nfcSupported, readCard } from '@/lib/nfc';
import { colors, spacing } from '@/theme';

export function NfcTicketScanner({
  visible,
  footer,
  onCode,
  onInvalid,
  onClose,
}: {
  visible: boolean;
  footer?: string;
  onCode: (raw: string) => void;
  onInvalid: () => void;
  onClose: () => void;
}) {
  const [problem, setProblem] = useState<'unsupported' | 'disabled' | null>(null);
  // Callback terbaru tanpa memulai ulang loop pembacaan.
  const handlers = useRef({ onCode, onInvalid });
  useEffect(() => {
    handlers.current = { onCode, onInvalid };
  });

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const recent = new Map<string, number>();
    void (async () => {
      if (!(await nfcSupported())) {
        setProblem('unsupported');
        return;
      }
      if (!(await nfcEnabled())) {
        setProblem('disabled');
        return;
      }
      setProblem(null);
      while (active) {
        const card = await readCard(60_000);
        if (!active) break;
        if (!card) continue; // timeout: tunggu tag berikutnya
        const raw = card.texts.find((s) => ticketFromTag([s]) != null)?.trim();
        const key = raw ?? `uid:${card.uid ?? ''}`;
        const now = Date.now();
        if ((recent.get(key) ?? 0) > now - 3000) continue;
        recent.set(key, now);
        Vibration.vibrate(60);
        if (raw) handlers.current.onCode(raw);
        else handlers.current.onInvalid();
        // Beri jeda agar tag yang masih menempel tidak langsung terbaca ulang.
        await new Promise((r) => setTimeout(r, 800));
      }
    })();
    return () => {
      active = false;
      cancelRead();
    };
  }, [visible]);

  return (
    <Sheet visible={visible} title={t('nfc.ticketScanTitle')} onClose={onClose}>
      <View style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.lg }}>
        <Icon name={problem ? 'alert-circle' : 'nfc-tap'} size={72} color={problem ? colors.danger : colors.primary} />
        {!problem && <ActivityIndicator size="large" color={colors.primary} />}
        <Txt variant="large" style={{ textAlign: 'center', fontWeight: '700' }}>
          {problem === 'unsupported' ? t('nfc.unsupported') : problem === 'disabled' ? t('nfc.disabled') : t('nfc.ticketWaitingScan')}
        </Txt>
        {!!footer && !problem && <Txt style={{ textAlign: 'center' }}>{footer}</Txt>}
        {problem === 'disabled' && (
          <Button icon="cog" label={t('camera.openSettings')} onPress={() => void Linking.sendIntent('android.settings.NFC_SETTINGS').catch(() => Linking.openSettings())} />
        )}
        <Button label={t('common.back')} icon="check" onPress={onClose} />
      </View>
    </Sheet>
  );
}
