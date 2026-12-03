/**
 * Kartu rekam jejak di beranda: status sesi aktif (jumlah titik, jarak, sejak kapan) dengan tombol berhenti, atau sakelar
 * "Rekam jejak saya" untuk mandor beserta ringkasan sesi terakhir. Persetujuan privasi diminta sekali sebelum rekaman
 * pertama.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { Txt } from '@/components/Txt';
import { useSession } from '@/features/auth/session-store';
import { t } from '@/i18n/id';
import { colors, spacing } from '@/theme';

import { fmtKm, hhmm } from './format';
import { canTrack, MANDOR_TRACK_ROLES, useTracking } from './useTracking';

export function TrackingCard() {
  const roles = useSession((s) => s.user?.roles ?? []);
  const { consent, sessions, active, start, stop } = useTracking();
  const [busy, setBusy] = useState(false);
  if (!canTrack(roles)) return null;
  const isMandor = roles.some((r) => MANDOR_TRACK_ROLES.includes(r));
  if (!active && !isMandor) return null;
  const last = active ? null : (sessions.find((x) => x.endedAt && x.points > 0) ?? null);

  const onStart = async () => {
    if (consent !== 'accepted') {
      router.push({ pathname: '/tracking-consent', params: { next: 'mandor' } });
      return;
    }
    setBusy(true);
    try {
      const failure = await start('mandor');
      if (failure) Alert.alert(t('tracking.title'), t(`tracking.failure.${failure}`));
    } finally {
      setBusy(false);
    }
  };
  const onStop = () =>
    Alert.alert(t('tracking.title'), t(active?.kind === 'spb' ? 'tracking.confirmArrive' : 'tracking.confirmStop'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t(active?.kind === 'spb' ? 'tracking.arrive' : 'tracking.stop'),
        onPress: () => {
          setBusy(true);
          void stop().finally(() => setBusy(false));
        },
      },
    ]);

  return (
    <Card padded style={active ? { borderWidth: 2, borderColor: colors.success } : undefined}>
      <View style={styles.row}>
        <Icon name={active ? 'map-marker-path' : 'map-marker-off-outline'} size={28} color={active ? colors.success : colors.textMuted} />
        <View style={{ flex: 1 }}>
          <Txt style={{ fontWeight: '700' }}>{active ? t(active.kind === 'spb' ? 'tracking.activeSpb' : 'tracking.activeMandor') : t('tracking.idle')}</Txt>
          <Txt variant="small" style={{ color: colors.textMuted }}>
            {active
              ? t('tracking.progress', { n: active.points, km: fmtKm(active.km), since: hhmm(active.startedAt), until: hhmm(active.stopAt) })
              : t('tracking.idleHint')}
          </Txt>
          {last && (
            <Txt variant="small" style={{ color: colors.textMuted }}>
              {t('tracking.lastSession', { since: hhmm(last.startedAt), until: hhmm(last.lastAt ?? last.endedAt!), km: fmtKm(last.km), n: last.points })}
            </Txt>
          )}
        </View>
      </View>
      {active ? (
        <Button
          kind="outline"
          icon={active.kind === 'spb' ? 'flag-checkered' : 'stop-circle-outline'}
          label={t(active.kind === 'spb' ? 'tracking.arrive' : 'tracking.stop')}
          busy={busy}
          onPress={onStop}
        />
      ) : (
        <Button kind="outline" icon="map-marker-path" label={t('tracking.startMandor')} busy={busy} onPress={() => void onStart()} />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm },
});
