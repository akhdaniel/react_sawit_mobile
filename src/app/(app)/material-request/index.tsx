/**
 * Permintaan material gudang (mandor rawat): daftar permintaan dengan statusnya
 * (belum terkirim → menunggu asisten → disetujui/disiapkan gudang → diterima, atau ditolak).
 */
import { router } from 'expo-router';

import { Button } from '@/components/Button';
import { Card, SectionTitle } from '@/components/Card';
import { ListRow } from '@/components/ListRow';
import { Screen } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { useTableQuery } from '@/db/provider';
import { materialRequestViews, type RequestState } from '@/db/repositories/material-request';
import { useRefresh } from '@/features/sync/useRefresh';
import { t } from '@/i18n/id';
import { useServices } from '@/lib/services';

const REQUEST_TONE: Record<RequestState, 'primary' | 'accent' | 'danger' | 'success'> = {
  queued: 'primary',
  waiting: 'accent',
  approved: 'primary',
  received: 'success',
  rejected: 'danger',
};

export default function MaterialRequestListScreen() {
  const refresh = useRefresh();
  const { db } = useServices();
  const rows = useTableQuery(['material_request', 'material_receipt', 'tx_document', 'product'], () => materialRequestViews(db));

  return (
    <Screen refresh={refresh} title={t('material.title')} back>
      <Button icon="package-variant-plus" label={t('material.new')} onPress={() => router.push('/material-request/new')} />
      <SectionTitle>{t('material.list')}</SectionTitle>
      {rows.length === 0 ? (
        <Card padded>
          <Txt>{t('material.none')}</Txt>
        </Card>
      ) : (
        <Card>
          {rows.map((r, i) => (
            <ListRow
              key={r.mobileUuid}
              icon="package-variant"
              tone={REQUEST_TONE[r.state]}
              label={r.docNo ?? t('material.untitled', { date: r.workDate })}
              description={`${r.lineViews.map((l) => `${l.name} ${l.qty} ${l.uom}`).join(', ')} · ${t(`material.state.${r.state}`)}`}
              last={i === rows.length - 1}
              onPress={() => router.push({ pathname: '/material-request/[id]', params: { id: r.mobileUuid } })}
            />
          ))}
        </Card>
      )}
    </Screen>
  );
}
