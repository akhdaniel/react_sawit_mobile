/**
 * Tombol "Tulis ke tag NFC" di detail tiket panen: menimpa tag dengan data tiket (sama dengan QR) untuk dipindai
 * kerani transport. Selalu tampil; HP tanpa NFC atau NFC mati mendapat pesan saat ditekan.
 */
import { useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';

import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Sheet } from '@/components/Sheet';
import { Txt } from '@/components/Txt';
import { transportedTicketUuids } from '@/db/repositories/harvest';
import { encodeTicketTag, tagWriteBlock } from '@/features/harvest/nfc-ticket';
import type { TicketQr } from '@/features/harvest/qr';
import { t } from '@/i18n/id';
import { cancelRead, nfcEnabled, nfcSupported, writeTextTag } from '@/lib/nfc';
import { useServices } from '@/lib/services';
import { colors, spacing } from '@/theme';

type State = { kind: 'waiting' } | { kind: 'done' } | { kind: 'error'; message: string; settings?: boolean; unsupported?: boolean };

export function NfcTicketWriteButton({ ticket }: { ticket: TicketQr }) {
  const { db, clock } = useServices();
  const [state, setState] = useState<State | null>(null);

  const start = async () => {
    if (!(await nfcSupported())) {
      setState({ kind: 'error', message: t('nfc.unsupported'), unsupported: true });
      return;
    }
    if (!(await nfcEnabled())) {
      setState({ kind: 'error', message: t('nfc.disabled'), settings: true });
      return;
    }
    setState({ kind: 'waiting' });
    const r = await writeTextTag(encodeTicketTag(ticket), (texts) =>
      tagWriteBlock(texts, ticket, { today: clock.workDate(), transported: transportedTicketUuids(db) }),
    );
    if (r.ok) setState({ kind: 'done' });
    else if (r.code === 'cancelled') setState(null);
    else if (r.code === 'blocked') setState({ kind: 'error', message: t('nfc.ticketTagInUse', { no: r.block.ticketNo }) });
    else setState({ kind: 'error', message: t(`nfc.ticketWrite.${r.code}`) });
  };

  const close = () => {
    cancelRead();
    setState(null);
  };

  const icon = state?.kind === 'done' ? 'check-circle' : state?.kind === 'error' ? 'alert-circle' : 'nfc-tap';
  const tone = state?.kind === 'done' ? colors.success : state?.kind === 'error' ? colors.danger : colors.primary;
  return (
    <>
      <Button kind="outline" icon="nfc-variant" label={t('nfc.ticketWriteButton')} onPress={() => void start()} />
      <Sheet visible={state != null} title={t('nfc.ticketWriteButton')} onClose={close}>
        <View style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.lg }}>
          <Icon name={icon} size={72} color={tone} />
          {state?.kind === 'waiting' && <ActivityIndicator size="large" color={colors.primary} />}
          <Txt variant="large" style={{ textAlign: 'center', fontWeight: '700' }}>
            {state?.kind === 'waiting'
              ? t('nfc.ticketWaitingWrite', { no: ticket.ticketNo })
              : state?.kind === 'done'
                ? t('nfc.ticketWritten', { no: ticket.ticketNo })
                : (state?.message ?? '')}
          </Txt>
          {state?.kind === 'error' && state.settings && (
            <Button icon="cog" label={t('camera.openSettings')} onPress={() => void Linking.sendIntent('android.settings.NFC_SETTINGS').catch(() => Linking.openSettings())} />
          )}
          {state?.kind === 'error' && !state.settings && !state.unsupported && <Button icon="nfc-variant" label={t('common.retry')} onPress={() => void start()} />}
          {state?.kind === 'done' && <Button label={t('common.close')} icon="check" onPress={close} />}
        </View>
      </Sheet>
    </>
  );
}
