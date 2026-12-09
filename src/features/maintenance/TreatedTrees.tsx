/**
 * Pokok yang diperlakukan pada tiket perawatan pengendalian (hama/tikus/penyakit): pindai QR label pokok, atau pilih
 * dari temuan terbuka blok ini (pokok dicocokkan ERP dari temuannya). ERP menjadikan setiap pokok Perlakuan Pohon
 * di tiket inti; pokok yang tidak dikenali ditandai "Pokok tidak terdaftar" setelah sinkron.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Card, SectionTitle } from '@/components/Card';
import { ListRow } from '@/components/ListRow';
import { Sheet } from '@/components/Sheet';
import { Txt } from '@/components/Txt';
import { useTableQuery } from '@/db/provider';
import { listOpenFindings, type OpenFindingView } from '@/db/repositories/inspection';
import type { MaintenanceTree } from '@/db/schema';
import { useSession } from '@/features/auth/session-store';
import { parseTreeQr } from '@/features/inspection/tree-qr';
import { QrScanner } from '@/features/transport/QrScanner';
import { t } from '@/i18n/id';
import { useServices } from '@/lib/services';
import { colors, spacing } from '@/theme';

/** Kategori temuan tentang pokok (cermin jembatan temuan → pohon di ERP). */
const TREE_FINDING_CATEGORIES = ['hama', 'penyakit', 'pokok_mati', 'pokok_abnormal'];

const keyOf = (x: MaintenanceTree) => x.palm_tree_qr ?? x.finding_ref ?? '';

export function TreatedTrees({
  blockCode,
  blockId,
  value,
  onChange,
}: {
  blockCode: string | null;
  blockId: number | null;
  value: MaintenanceTree[];
  onChange: (trees: MaintenanceTree[]) => void;
}) {
  const { db } = useServices();
  const afdelingIds = useSession((s) => s.user?.afdeling_ids ?? []);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const findings = useTableQuery(['open_finding', 'inspection', 'inspection_finding', 'pest_disease', `afd:${afdelingIds.join('-')}`], () =>
    listOpenFindings(db, afdelingIds),
  );
  const taken = new Set(value.map(keyOf));
  const candidates = findings.filter(
    (f) => f.blokId === blockId && TREE_FINDING_CATEGORIES.includes(f.category) && !taken.has(f.ref) && f.treeLink !== 'not_found',
  );
  const labelOf = (x: MaintenanceTree) => {
    if (x.palm_tree_qr) return x.palm_tree_qr;
    const f = findings.find((o) => o.ref === x.finding_ref);
    return f ? findingLabel(f) : t('treatedTrees.fromFinding');
  };

  const onCode = (raw: string) => {
    const tree = parseTreeQr(raw);
    if (!tree) {
      setScanNote(t('finding.qrInvalid'));
      return;
    }
    if (blockCode && tree.blockCode !== blockCode.replace(/[^A-Z0-9]/gi, '').toUpperCase()) {
      setScanNote(t('treatedTrees.otherBlock', { block: tree.blockCode }));
      return;
    }
    if (taken.has(tree.code)) {
      setScanNote(t('treatedTrees.duplicate', { code: tree.code }));
      return;
    }
    onChange([...value, { palm_tree_qr: tree.code, finding_ref: null }]);
    setScanNote(t('treatedTrees.added', { code: tree.code, count: value.length + 1 }));
  };

  return (
    <>
      <SectionTitle>{t('treatedTrees.title', { count: value.length })}</SectionTitle>
      <Card padded>
        <Txt variant="small" style={{ color: colors.textMuted }}>
          {t('treatedTrees.hint')}
        </Txt>
        {value.map((x) => (
          <View key={keyOf(x)} style={styles.row}>
            <Txt style={{ flex: 1 }}>{labelOf(x)}</Txt>
            <Pressable accessibilityRole="button" onPress={() => onChange(value.filter((y) => keyOf(y) !== keyOf(x)))}>
              <Txt style={{ color: colors.danger, fontWeight: '700' }}>{t('maintenance.remove')}</Txt>
            </Pressable>
          </View>
        ))}
        <View style={styles.buttons}>
          <Button kind="outline" icon="qrcode-scan" label={t('finding.scanQr')} disabled={!blockId} onPress={() => setScanning(true)} />
          <Button
            kind="outline"
            icon="alert-circle-check"
            label={t('treatedTrees.fromFindings', { count: candidates.length })}
            disabled={!candidates.length}
            onPress={() => setPicking(true)}
          />
        </View>
      </Card>
      <QrScanner
        visible={scanning}
        title={t('finding.scanQr')}
        footer={scanNote ?? t('treatedTrees.scanHint')}
        onCode={onCode}
        onClose={() => {
          setScanNote(undefined);
          setScanning(false);
        }}
      />
      <Sheet visible={picking} title={t('treatedTrees.pickTitle')} onClose={() => setPicking(false)}>
        <Card>
          {candidates.map((f, i) => (
            <ListRow
              key={f.ref}
              icon="alert-circle"
              label={findingLabel(f)}
              description={f.description}
              last={i === candidates.length - 1}
              onPress={() => {
                onChange([...value, { palm_tree_qr: null, finding_ref: f.ref }]);
                if (candidates.length <= 1) setPicking(false);
              }}
            />
          ))}
        </Card>
      </Sheet>
    </>
  );
}

function findingLabel(f: OpenFindingView): string {
  const what = f.organism ?? t(`finding.categories.${f.category as 'lainnya'}`);
  const where = f.rowNo || f.treeNo ? ` · ${t('finding.location', { row: f.rowNo ?? '—', tree: f.treeNo ?? '—' })}` : '';
  return `${what}${where}`;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  buttons: { gap: spacing.sm, marginTop: spacing.sm },
});
