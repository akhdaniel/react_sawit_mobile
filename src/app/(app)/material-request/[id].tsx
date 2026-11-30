/**
 * Detail permintaan material: status, material diminta/diterima, alasan tolak, ubah (sebelum disetujui), dan
 * konfirmasi terima (setelah disetujui asisten) dengan jumlah per material.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { Button } from '@/components/Button';
import { Card, SectionTitle } from '@/components/Card';
import { ListRow } from '@/components/ListRow';
import { NumberStepper } from '@/components/NumberStepper';
import { Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { StatusPill, type PillTone } from '@/components/StatusPill';
import { TextField } from '@/components/TextField';
import { Txt } from '@/components/Txt';
import { useTableQuery } from '@/db/provider';
import { canCorrectRequest, materialRequestView, type RequestState } from '@/db/repositories/material-request';
import type { MaterialLine } from '@/db/schema';
import { reasonLabel } from '@/features/common/reason';
import { saveReceipt } from '@/features/material/actions';
import { useRefresh } from '@/features/sync/useRefresh';
import { t } from '@/i18n/id';
import { useServices } from '@/lib/services';
import { colors } from '@/theme';

const PILL: Record<RequestState, PillTone> = { queued: 'neutral', waiting: 'warning', approved: 'primary', received: 'success', rejected: 'danger' };

export default function MaterialRequestScreen() {
  const refresh = useRefresh();
  const services = useServices();
  const { db } = services;
  const { id, fresh } = useLocalSearchParams<{ id: string; fresh?: string }>();
  const req = useTableQuery(['material_request', 'material_receipt', 'tx_document', 'product', 'afdeling', 'block'], () => materialRequestView(db, id));
  const correctable = useTableQuery(['material_request', 'tx_document'], () => canCorrectRequest(db, id));
  const [receiving, setReceiving] = useState<MaterialLine[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (!req) {
    return (
      <Screen title={t('material.title')} back>
        <Txt>—</Txt>
      </Screen>
    );
  }

  const confirm = async () => {
    if (!receiving) return;
    setBusy(true);
    try {
      const r = saveReceipt(db, await services.txContext(), req.mobileUuid, receiving, note);
      if (!r.ok) {
        Alert.alert(t('material.receive'), r.issues.map((i) => t(`material.receiptError.${i}`)).join('\n'));
        return;
      }
      setReceiving(null);
      Alert.alert(t('material.receive'), t('material.received'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      refresh={refresh}
      title={req.docNo ?? t('material.untitled', { date: req.workDate })}
      subtitle={fresh ? t('material.saved') : req.afdelingName}
      back
    >
      <Card padded>
        <StatusPill label={t(`material.state.${req.state}`)} tone={PILL[req.state]} />
        <Txt>{t(`material.stateHint.${req.state}`)}</Txt>
        {req.state === 'rejected' && req.rejectReason && <Txt style={{ color: colors.danger }}>{reasonLabel(req.rejectReason)}</Txt>}
      </Card>
      <Card>
        <ListRow icon="calendar" label={t('material.workDate')} value={req.workDate} />
        <ListRow icon="map-marker" tone="accent" label={t('material.block')} value={req.blockCode ?? t('material.noBlock')} last={!req.note} />
        {req.note && <ListRow icon="note-text" label={req.note} last />}
      </Card>
      <SectionTitle>{t('material.materials')}</SectionTitle>
      <Card>
        {req.lineViews.map((l, i) => (
          <ListRow
            key={l.productId}
            icon="flask"
            label={l.name}
            description={l.received != null ? t('material.receivedQty', { qty: l.received, uom: l.uom }) : undefined}
            value={`${l.qty} ${l.uom}`}
            last={i === req.lineViews.length - 1}
          />
        ))}
      </Card>
      {req.state === 'approved' && (
        <Button
          icon="package-variant-closed-check"
          label={t('material.receive')}
          onPress={() => {
            setNote('');
            setReceiving(req.lineViews.map((l) => ({ product_id: l.productId, qty: l.qty })));
          }}
        />
      )}
      {correctable && (
        <Button
          kind="outline"
          icon="pencil"
          label={t('material.edit')}
          onPress={() => router.push({ pathname: '/material-request/new', params: { correctionOf: req.mobileUuid } })}
        />
      )}
      <Sheet visible={receiving != null} title={t('material.receive')} onClose={() => setReceiving(null)}>
        <Txt>{t('material.receiveHint')}</Txt>
        {receiving?.map((line) => {
          const l = req.lineViews.find((x) => x.productId === line.product_id);
          return (
            <NumberStepper
              key={line.product_id}
              label={`${l?.name ?? ''} (${l?.uom ?? ''}) · ${t('material.requestedQty', { qty: l?.qty ?? 0 })}`}
              value={line.qty}
              decimal
              onChange={(n) => setReceiving((cur) => cur?.map((c) => (c.product_id === line.product_id ? { ...c, qty: n } : c)) ?? null)}
            />
          );
        })}
        <TextField label={t('material.note')} value={note} onChangeText={setNote} />
        <Button icon="check" label={t('material.confirmReceive')} busy={busy} onPress={() => void confirm()} />
      </Sheet>
    </Screen>
  );
}
