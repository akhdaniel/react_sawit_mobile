/**
 * Tiket perawatan baru (struktur tiket perawatan ERP, satu pekerja per tiket):
 * kemandoran rawat → blok → sub blok → jenis perawatan → pekerja hadir → hasil kerja → material → Simpan.
 * Batas dosis material dan estimasi upah dari tarif ERP tampil live. "Simpan & pekerja berikutnya"
 * mempertahankan blok, jenis perawatan, dan material untuk pekerja berikutnya. Mandor/kerani rawat bisa
 * "Simpan & Lanjutkan": tiket langsung maju ke tahap verifikasinya saat sinkron.
 */
import { asc, eq, inArray } from 'drizzle-orm';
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
import { rawatGangs } from '@/db/repositories/fertilization';
import { subBloksOf } from '@/db/repositories/harvest';
import {
  listWorkTypes,
  maintenanceEstimate,
  maintenanceMaterials,
  type MaintenanceTicketRow,
  type MaintenanceWorkTypeRow,
} from '@/db/repositories/maintenance';
import { block, maintenanceTicket, type MaintenanceMaterial, type MaintenanceTree } from '@/db/schema';
import { useSession } from '@/features/auth/session-store';
import { useRawatContinue } from '@/features/entry/StageContinue';
import { usePresentFieldWorkers, WorkerPicker } from '@/features/entry/WorkerPicker';
import { formatRupiah } from '@/features/harvest/calc';
import { continueTicket } from '@/features/harvest/stage';
import { saveMaintenanceTicket } from '@/features/maintenance/actions';
import { TreatedTrees } from '@/features/maintenance/TreatedTrees';
import { t } from '@/i18n/id';
import { useServices } from '@/lib/services';
import { WEATHERS } from '@/sync/contract';
import { colors, radius, spacing } from '@/theme';

type Weather = NonNullable<MaintenanceTicketRow['weather']>;

export default function NewMaintenanceTicketScreen() {
  const services = useServices();
  const { db, clock } = services;
  const workDate = clock.workDate();
  const { correctionOf } = useLocalSearchParams<{ correctionOf?: string }>();
  const afdelingIds = useSession((s) => s.user?.afdeling_ids ?? []);

  const original = useMemo(
    () =>
      correctionOf ? (db.select().from(maintenanceTicket).where(eq(maintenanceTicket.mobileUuid, correctionOf)).get() ?? null) : null,
    [correctionOf, db],
  );

  const gangs = useTableQuery(['gang'], () => rawatGangs(db, afdelingIds));
  const blocks = useTableQuery(['block'], () =>
    afdelingIds.length ? db.select().from(block).where(inArray(block.afdelingId, afdelingIds)).orderBy(asc(block.code)).all() : [],
  );
  const products = useTableQuery(['product'], () => maintenanceMaterials(db));
  const workTypes = useTableQuery(['maintenance_work_type'], () => listWorkTypes(db));

  const [gangId, setGangId] = useState<number | null>(original?.gangId ?? null);
  const [blockId, setBlockId] = useState<number | null>(original?.blockId ?? null);
  const [subBlokId, setSubBlokId] = useState<number | null>(original?.subBlokId ?? null);
  const [workType, setWorkType] = useState<string | null>(original?.workType ?? null);
  const [workerId, setWorkerId] = useState<number | null>(original?.workerEmployeeId ?? null);
  const [areaHa, setAreaHa] = useState(original?.areaHa ?? 0);
  const [trees, setTrees] = useState(original?.treeCount ?? 0);
  // HK per tiket hanya 1 atau 0,5 (sama dengan ERP); total HK harian > 1 diperiksa asisten di ERP.
  const [hk, setHk] = useState(Math.min(1, Math.max(0.5, original?.hk ?? 1)));
  const [materials, setMaterials] = useState<MaintenanceMaterial[]>(original?.materials ?? []);
  const [treated, setTreated] = useState<MaintenanceTree[]>(original?.trees ?? []);
  const [picking, setPicking] = useState(false);
  const [weather, setWeather] = useState<Weather | null>(original?.weather ?? null);
  const [notes, setNotes] = useState(original?.notes ?? '');
  const [busy, setBusy] = useState(false);

  const effGangId = gangId ?? gangs[0]?.id ?? null;
  const effBlockId = blockId ?? blocks[0]?.id ?? null;
  const theBlock = blocks.find((b) => b.id === effBlockId) ?? null;
  const subBloks = useTableQuery(['sub_blok', String(effBlockId)], () => (effBlockId ? subBloksOf(db, effBlockId) : []));
  const effSubBlokId = subBloks.some((x) => x.id === subBlokId) ? subBlokId : subBloks.length === 1 ? subBloks[0]!.id : null;

  // Jenis perawatan dari master ERP; bawaan = jenis pertama (urutan ERP).
  const theType = workTypes.find((w) => w.code === workType) ?? (workType ? null : (workTypes[0] ?? null));
  const effWorkType = theType?.code ?? workType ?? '';

  const workers = usePresentFieldWorkers(workDate, effGangId, original?.workerEmployeeId);
  const verifier = useRawatContinue(effGangId);

  // Versi master: berubah saat tarif/sub blok/karyawan/blok/produk tersinkron, memicu hitung ulang.
  const masterRev = useTableQuery(['harvest_rate', 'sub_blok', 'employee', 'block', 'product', 'maintenance_work_type'], () => ({}));
  const estimate = useMemo(
    () =>
      maintenanceEstimate(db, {
        workDate,
        blockId: effBlockId,
        subBlokId: effSubBlokId,
        workerEmployeeId: workerId,
        workType: effWorkType,
        areaHa,
        treeCount: trees,
        hk,
        materials,
      }),
    // masterRev sengaja jadi dependency: hitung ulang saat master tersinkron.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db, workDate, effBlockId, effSubBlokId, workerId, effWorkType, areaHa, trees, hk, materials, masterRev],
  );
  const over = estimate.materials.some((m) => m.status === 'over');
  const materialUsage = theType?.materialUsage ?? 'none';

  /** Pekerjaan manual tidak memakai material: material jenis sebelumnya dibuang, seperti form ERP. */
  const selectWorkType = (w: MaintenanceWorkTypeRow) => {
    setWorkType(w.code);
    if (!w.allowsTrees) setTreated([]);
    if (w.materialUsage === 'none') {
      setMaterials([]);
      setPicking(false);
    }
  };

  const setQty = (productId: number, qty: number) =>
    setMaterials((ms) => ms.map((m) => (m.product_id === productId ? { ...m, qty: Math.max(0, qty) } : m)));

  /** `next`: tetap di form untuk pekerja berikutnya. `andContinue`: Simpan & Lanjutkan. */
  const save = async (next: boolean, andContinue = false) => {
    if (!effGangId || !effBlockId || !workerId) return;
    setBusy(true);
    try {
      const ctx = await services.txContext();
      const r = saveMaintenanceTicket(db, ctx, {
        workDate,
        blockId: effBlockId,
        subBlokId: effSubBlokId,
        gangId: effGangId,
        workerEmployeeId: workerId,
        workType: effWorkType,
        areaHa,
        treeCount: trees,
        hk,
        weather,
        notes: notes.trim() || null,
        materials,
        trees: treated,
        correctionOf: original?.mobileUuid ?? null,
      });
      if (!r.ok) {
        Alert.alert(t('maintenance.title'), r.issues.map((i) => `• ${t(`maintenance.error.${i}`)}`).join('\n'));
        return;
      }
      if (andContinue) continueTicket(db, ctx, r.mobileUuid, 'maintenance_ticket');
      if (next) {
        const name = workers.find((w) => w.id === workerId)?.name ?? '';
        setWorkerId(null);
        setNotes('');
        Alert.alert(t('maintenance.title'), t('maintenance.savedNext', { worker: name }));
        return;
      }
      router.replace({ pathname: '/maintenance/[id]', params: { id: r.mobileUuid, fresh: '1' } });
    } finally {
      setBusy(false);
    }
  };

  const title = original ? t('maintenance.correction') : t('maintenance.new');
  const missing = gangs.length === 0 ? 'noGang' : blocks.length === 0 ? 'noBlock' : workTypes.length === 0 ? 'noWorkType' : null;
  if (missing) {
    return (
      <Screen title={title} back>
        <Card padded>
          <Txt>{missing === 'noWorkType' ? t('maintenance.noWorkType') : t(`fertilization.${missing}`)}</Txt>
        </Card>
      </Screen>
    );
  }

  const canSave = !!effGangId && !!effBlockId && !!effSubBlokId && !!workerId && !!theType && estimate.workQty > 0 && !over;
  const unpicked = products.filter((p) => !materials.some((m) => m.product_id === p.id));
  const steppers = {
    ha: <NumberStepper key="ha" label={t('maintenance.areaHa')} value={areaHa} onChange={(n) => setAreaHa(Math.max(0, n))} step={0.5} decimal large={estimate.unit === 'ha'} />,
    tree: <NumberStepper key="tree" label={t('maintenance.trees')} value={trees} onChange={(n) => setTrees(Math.max(0, Math.round(n)))} step={10} large={estimate.unit === 'tree'} />,
    hk: <NumberStepper key="hk" label={t('maintenance.hk')} value={hk} onChange={(n) => setHk(Math.min(1, Math.max(0.5, Math.round(n * 2) / 2)))} step={0.5} decimal large={estimate.unit === 'hk'} />,
  };
  // Satuan dasar upah jenis perawatan ditampilkan paling atas.
  const order = [...(estimate.unit ? [estimate.unit] : []), ...(['ha', 'tree', 'hk'] as const).filter((u) => u !== estimate.unit)];

  return (
    <Screen title={title} back>
      <SectionTitle>{t('fertilization.gang')}</SectionTitle>
      <View style={styles.grid}>
        {gangs.map((g) => (
          <Chip
            key={g.id}
            label={g.name}
            selected={g.id === effGangId}
            onPress={() => {
              setGangId(g.id);
              setWorkerId(null);
            }}
          />
        ))}
      </View>

      <SectionTitle>
        {`${t('fertilization.block')}${theBlock ? ` · ${t('maintenance.blockArea', { ha: theBlock.ha, trees: theBlock.treeCount ?? '—' })}` : ''}`}
      </SectionTitle>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {blocks.map((b) => (
          <Chip
            key={b.id}
            label={b.code}
            selected={b.id === effBlockId}
            onPress={() => {
              setBlockId(b.id);
              setSubBlokId(null);
            }}
          />
        ))}
      </ScrollView>

      {subBloks.length > 1 && (
        <>
          <SectionTitle>{t('fertilization.subBlok')}</SectionTitle>
          <View style={styles.grid}>
            {subBloks.map((x) => (
              <Chip key={x.id} label={x.code} selected={x.id === effSubBlokId} onPress={() => setSubBlokId(x.id)} />
            ))}
          </View>
        </>
      )}

      <SectionTitle>{t('maintenance.workType')}</SectionTitle>
      <View style={styles.grid}>
        {workTypes.map((w) => (
          <Chip key={w.code} label={w.name} selected={w.code === theType?.code} onPress={() => selectWorkType(w)} />
        ))}
      </View>
      {estimate.unit && (
        <Txt variant="small" style={{ color: colors.textMuted }}>
          {t(`maintenance.unitHint.${estimate.unit}`)}
        </Txt>
      )}

      <WorkerPicker workers={workers} selectedId={workerId} onSelect={setWorkerId} />

      <Card padded>
        {order.map((u) => steppers[u])}
        {(estimate.areaLimit != null || estimate.treeLimit != null) && (
          <Txt variant="small" style={{ color: colors.textMuted }}>
            {t('maintenance.limit', {
              limit: [estimate.areaLimit != null ? `${estimate.areaLimit} ha` : null, estimate.treeLimit != null ? `${estimate.treeLimit} pokok` : null]
                .filter(Boolean)
                .join(' · '),
            })}
          </Txt>
        )}
      </Card>

      {theType?.allowsTrees && (
        <TreatedTrees
          blockId={effBlockId}
          blockCode={theBlock?.code ?? null}
          value={treated}
          onChange={(next) => {
            setTreated(next);
            // Tiket bersatuan pokok: jumlah pokok mengikuti daftar pokok yang diperlakukan.
            if (theType.workUnit === 'tree' && next.length) setTrees(next.length);
          }}
        />
      )}

      {materialUsage !== 'none' && <SectionTitle>{t('maintenance.materials')}</SectionTitle>}
      {materialUsage !== 'none' && estimate.materials.length === 0 && (
        <Card padded>
          <Txt style={materialUsage === 'required' ? { color: colors.danger } : undefined}>
            {t(materialUsage === 'required' ? 'maintenance.materialRequired' : 'maintenance.noMaterials')}
          </Txt>
        </Card>
      )}
      {estimate.materials.map((m) => (
        <Card key={m.productId} padded style={m.status === 'over' ? { borderWidth: 2, borderColor: colors.danger } : undefined}>
          <NumberStepper label={`${m.name} (${m.uom})`} value={m.qty} onChange={(n) => setQty(m.productId, n)} step={0.5} decimal />
          <View style={styles.row}>
            <Txt variant="small" style={{ flex: 1, color: m.status === 'over' ? colors.danger : colors.textMuted }}>
              {m.status === 'over'
                ? t('maintenance.overDose')
                : m.dosagePerHa == null
                  ? t('maintenance.materialNoLimit')
                  : areaHa > 0
                    ? t('maintenance.materialLimit', { max: m.max ?? 0, uom: m.uom, dosage: m.dosagePerHa })
                    : t('maintenance.materialNeedsArea')}
            </Txt>
            <Pressable accessibilityRole="button" onPress={() => setMaterials((ms) => ms.filter((x) => x.product_id !== m.productId))}>
              <Txt style={{ color: colors.danger, fontWeight: '700' }}>{t('maintenance.remove')}</Txt>
            </Pressable>
          </View>
        </Card>
      ))}
      {materialUsage !== 'none' &&
        unpicked.length > 0 &&
        (picking ? (
          <View style={styles.grid}>
            {unpicked.map((p) => (
              <Chip
                key={p.id}
                label={p.name}
                onPress={() => {
                  setMaterials((ms) => [...ms, { product_id: p.id, qty: 0 }]);
                  setPicking(false);
                }}
              />
            ))}
          </View>
        ) : (
          <Button kind="outline" icon="flask-plus" label={t('maintenance.addMaterial')} onPress={() => setPicking(true)} />
        ))}

      <Card padded>
        <SectionTitle>{t('maintenance.weather')}</SectionTitle>
        <View style={styles.grid}>
          {WEATHERS.map((w) => (
            <Chip key={w} label={t(`fertilization.weathers.${w}`)} selected={w === weather} onPress={() => setWeather(w === weather ? null : w)} />
          ))}
        </View>
        <TextField label={t('maintenance.notes')} value={notes} onChangeText={setNotes} />
      </Card>

      <Card padded>
        <Txt variant="small" style={{ color: colors.textMuted }}>{t('maintenance.wage')}</Txt>
        <Txt style={{ fontSize: 24, fontWeight: '800', color: colors.success }}>{formatRupiah(estimate.wage)}</Txt>
        {estimate.rateAmount != null && estimate.unit ? (
          <Txt variant="small" style={{ color: colors.textMuted }}>
            {t('maintenance.wageBasis', {
              qty: estimate.workQty,
              unit: t(`maintenance.unit.${estimate.unit}`),
              rate: formatRupiah(estimate.rateAmount),
            })}
          </Txt>
        ) : workerId ? (
          <Txt variant="small" style={{ color: colors.warning }}>
            {t('maintenance.noRate')}
          </Txt>
        ) : null}
      </Card>

      {!original && (
        <Button kind="outline" icon="account-arrow-right" label={t('maintenance.saveNext')} busy={busy} disabled={!canSave} onPress={() => void save(true)} />
      )}
      <Button
        kind={verifier ? 'outline' : 'primary'}
        icon="content-save"
        label={t('maintenance.save')}
        busy={busy}
        disabled={!canSave}
        onPress={() => void save(false)}
      />
      {verifier && (
        <Button icon="check-decagram" label={t('harvest.saveContinue')} busy={busy} disabled={!canSave} onPress={() => void save(false, true)} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.xs, borderRadius: radius.sm },
});
