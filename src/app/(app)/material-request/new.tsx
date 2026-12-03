/**
 * Permintaan material baru (atau ubah permintaan yang belum disetujui): afdeling bergudang → tanggal butuh → blok
 * (opsional) → material & jumlah (stok gudang estate dan gudang afdeling dari master tampil sebagai info) → catatan →
 * Simpan. Dikirim saat sinkron dan menunggu persetujuan asisten.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Card, SectionTitle } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { NumberStepper } from '@/components/NumberStepper';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { Txt } from '@/components/Txt';
import { useTableQuery } from '@/db/provider';
import { stockByProduct } from '@/db/repositories/material-request';
import { afdeling, block, materialRequest, product, type MaterialRequestLine } from '@/db/schema';
import { useSession } from '@/features/auth/session-store';
import { saveMaterialRequest } from '@/features/material/actions';
import { t } from '@/i18n/id';
import { useServices } from '@/lib/services';
import { shiftDate } from '@/sync/engine';
import { colors, spacing } from '@/theme';

export default function NewMaterialRequestScreen() {
  const services = useServices();
  const { db, clock } = services;
  const today = clock.workDate();
  const { correctionOf } = useLocalSearchParams<{ correctionOf?: string }>();
  const afdelingIds = useSession((s) => s.user?.afdeling_ids ?? []);

  const original = useMemo(
    () => (correctionOf ? (db.select().from(materialRequest).where(eq(materialRequest.mobileUuid, correctionOf)).get() ?? null) : null),
    [correctionOf, db],
  );

  const afds = useTableQuery(['afdeling'], () =>
    afdelingIds.length
      ? db
          .select()
          .from(afdeling)
          .where(and(inArray(afdeling.id, afdelingIds), eq(afdeling.hasWarehouse, true)))
          .orderBy(asc(afdeling.name))
          .all()
      : [],
  );
  const products = useTableQuery(['product'], () => db.select().from(product).orderBy(asc(product.name)).all());

  const [afdId, setAfdId] = useState<number | null>(original?.afdelingId ?? null);
  const effAfdId = afds.some((a) => a.id === afdId) ? afdId : (afds[0]?.id ?? null);
  const stock = useTableQuery(['product', String(effAfdId)], () => stockByProduct(db, effAfdId));
  const dates = [today, shiftDate(today, 1), shiftDate(today, 2)];
  const [workDate, setWorkDate] = useState(original?.workDate ?? shiftDate(today, 1));
  const [blockId, setBlockId] = useState<number | null>(original?.blockId ?? null);
  const blocks = useTableQuery(['block', String(effAfdId)], () =>
    effAfdId ? db.select().from(block).where(eq(block.afdelingId, effAfdId)).orderBy(asc(block.code)).all() : [],
  );
  const [lines, setLines] = useState<MaterialRequestLine[]>(original?.lines ?? []);
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState(original?.note ?? '');
  const [busy, setBusy] = useState(false);

  const effBlockId = blocks.some((b) => b.id === blockId) ? blockId : null;
  const byId = new Map(products.map((p) => [p.id, p]));
  const unpicked = products.filter((p) => !lines.some((l) => l.product_id === p.id));
  const setQty = (productId: number, qty: number) => setLines((ls) => ls.map((l) => (l.product_id === productId ? { ...l, qty } : l)));
  const canSave = effAfdId != null && lines.length > 0 && lines.every((l) => l.qty > 0);
  const dateLabel = (d: string) => (d === today ? t('summary.today') : d === shiftDate(today, 1) ? t('material.tomorrow') : d);

  const save = async () => {
    if (effAfdId == null) return;
    setBusy(true);
    try {
      const r = saveMaterialRequest(
        db,
        await services.txContext(),
        { workDate, afdelingId: effAfdId, blockId: effBlockId, activityId: null, lines, note, correctionOf: original?.mobileUuid ?? null },
        afdelingIds,
      );
      if (!r.ok) {
        Alert.alert(t('material.title'), r.issues.map((i) => t(`material.error.${i}`)).join('\n'));
        return;
      }
      router.replace({ pathname: '/material-request/[id]', params: { id: r.mobileUuid, fresh: '1' } });
    } finally {
      setBusy(false);
    }
  };

  if (afds.length === 0) {
    return (
      <Screen title={t('material.new')} back>
        <Card padded>
          <Txt>{t('material.noWarehouse')}</Txt>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen title={original ? t('material.edit') : t('material.new')} back>
      {afds.length > 1 && (
        <Card padded>
          <SectionTitle>{t('entity.afdeling')}</SectionTitle>
          <View style={styles.grid}>
            {afds.map((a) => (
              <Chip key={a.id} label={a.name} selected={a.id === effAfdId} onPress={() => setAfdId(a.id)} />
            ))}
          </View>
        </Card>
      )}
      <Card padded>
        <SectionTitle>{t('material.workDate')}</SectionTitle>
        <View style={styles.grid}>
          {[...new Set([...dates, workDate])].map((d) => (
            <Chip key={d} label={dateLabel(d)} selected={d === workDate} onPress={() => setWorkDate(d)} />
          ))}
        </View>
        <SectionTitle>{t('material.block')}</SectionTitle>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          <Chip label={t('material.noBlock')} selected={effBlockId == null} onPress={() => setBlockId(null)} />
          {blocks.map((b) => (
            <Chip key={b.id} label={b.code} selected={b.id === effBlockId} onPress={() => setBlockId(b.id)} />
          ))}
        </ScrollView>
      </Card>

      <SectionTitle>{t('material.materials')}</SectionTitle>
      {lines.length === 0 && (
        <Card padded>
          <Txt>{t('material.noLines')}</Txt>
        </Card>
      )}
      {lines.map((l) => {
        const p = byId.get(l.product_id);
        const s = stock.get(l.product_id);
        const over = s?.estate != null && l.qty > s.estate;
        const uom = p?.uom ?? l.uom;
        return (
          <Card key={l.product_id} padded style={over ? { borderWidth: 2, borderColor: colors.warning } : undefined}>
            <NumberStepper label={`${p?.name ?? `#${l.product_id}`} (${p?.uom ?? ''})`} value={l.qty} onChange={(n) => setQty(l.product_id, n)} step={1} decimal />
            <View style={styles.row}>
              <Txt variant="small" style={{ flex: 1, color: over ? colors.text : colors.textMuted, fontWeight: over ? '700' : undefined }}>
                {s?.estate != null
                  ? `${t(over ? 'material.overStock' : 'material.stock', { qty: s.estate, uom })}\n${t('material.stockAfdeling', { qty: s.afdeling ?? 0, uom })}`
                  : t('material.stockUnknown')}
              </Txt>
              <Pressable accessibilityRole="button" onPress={() => setLines((ls) => ls.filter((x) => x.product_id !== l.product_id))}>
                <Txt style={{ color: colors.danger, fontWeight: '700' }}>{t('maintenance.remove')}</Txt>
              </Pressable>
            </View>
          </Card>
        );
      })}
      {unpicked.length > 0 &&
        (picking ? (
          <View style={styles.grid}>
            {unpicked.map((p) => (
              <Chip
                key={p.id}
                label={p.name}
                onPress={() => {
                  setLines((ls) => [...ls, { product_id: p.id, qty: 0, uom: p.uom }]);
                  setPicking(false);
                }}
              />
            ))}
          </View>
        ) : (
          <Button kind="outline" icon="flask-plus" label={t('maintenance.addMaterial')} onPress={() => setPicking(true)} />
        ))}
      <Txt variant="small" style={{ color: colors.textMuted }}>
        {t('material.stockAt')}
      </Txt>

      <Card padded>
        <TextField label={t('material.note')} value={note} onChangeText={setNote} />
      </Card>
      <Button icon="content-save" label={t('material.save')} busy={busy} disabled={!canSave} onPress={() => void save()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.xs },
});
