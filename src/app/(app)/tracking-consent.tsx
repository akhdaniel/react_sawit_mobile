/**
 * Persetujuan privasi rekam jejak (sekali per versi teks). Setuju → izin lokasi latar belakang lalu mulai merekam
 * sesuai ``next`` (mandor, atau SPB yang baru disimpan). Menolak → tidak merekam; SPB tetap bisa dibuat.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Screen } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { saveConsent } from '@/features/tracking/actions';
import type { StartFailure } from '@/features/tracking/recorder';
import { useTracking } from '@/features/tracking/useTracking';
import { t } from '@/i18n/id';
import { useServices } from '@/lib/services';
import { spacing } from '@/theme';

export default function TrackingConsentScreen() {
  const services = useServices();
  const { start } = useTracking();
  const { next, spbUuid, vehicleId, then } = useLocalSearchParams<{ next?: 'mandor' | 'spb'; spbUuid?: string; vehicleId?: string; then?: string }>();
  const [busy, setBusy] = useState(false);

  const leave = () => {
    if (then) router.replace({ pathname: '/transport/[id]', params: { id: then, fresh: '1' } });
    else router.back();
  };

  const decide = async (accepted: boolean) => {
    setBusy(true);
    try {
      saveConsent(services.db, await services.txContext(), accepted);
      if (accepted && next) {
        const failure = await start(next, { spbUuid: spbUuid ?? null, vehicleId: vehicleId ? Number(vehicleId) : null }).catch(
          (): StartFailure => 'start_failed',
        );
        if (failure) Alert.alert(t('tracking.title'), t(`tracking.failure.${failure}`));
      }
      leave();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t('tracking.consentTitle')} back>
      <Card padded>
        <View style={{ gap: spacing.sm }}>
          {t('tracking.consentText')
            .split('\n')
            .map((line) => (
              <Txt key={line}>{line}</Txt>
            ))}
        </View>
      </Card>
      <Txt variant="small" style={styles.note}>
        {t('tracking.backgroundNote')}
      </Txt>
      <Button icon="check" label={t('tracking.accept')} busy={busy} onPress={() => void decide(true)} />
      <Button kind="outline" icon="close" label={t('tracking.decline')} disabled={busy} onPress={() => void decide(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: spacing.xs },
});
