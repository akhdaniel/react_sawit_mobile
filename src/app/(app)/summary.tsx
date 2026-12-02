/**
 * Ringkasan harian afdeling untuk asisten/manajer (baca saja): angka dari server (GET /summary) yang ditarik saat
 * sinkron dan disimpan di HP, sehingga tanpa sinyal tetap tampil data terakhir beserta waktu pengambilannya.
 */
import { useNetInfo } from '@react-native-community/netinfo';
import { inArray } from 'drizzle-orm';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Card, SectionTitle } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { useTableQuery } from '@/db/provider';
import { cachedSummary, summaryDates } from '@/db/repositories/summary';
import { afdeling } from '@/db/schema';
import { useSession } from '@/features/auth/session-store';
import { useRefresh } from '@/features/sync/useRefresh';
import { t } from '@/i18n/id';
import { useServices } from '@/lib/services';
import { shiftDate } from '@/sync/engine';
import { colors, radius, spacing, typography } from '@/theme';

type Tone = 'primary' | 'success' | 'warning' | 'danger';

const TONE: Record<Tone, { fg: string; bg: string }> = {
  primary: { fg: colors.primary, bg: colors.primarySoft },
  success: { fg: colors.success, bg: colors.successSoft },
  warning: { fg: colors.text, bg: colors.warningSoft },
  danger: { fg: colors.danger, bg: colors.dangerSoft },
};

const num = (n: number, digits = 0) => n.toLocaleString('id-ID', { maximumFractionDigits: digits });
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);

function Stat({ icon, label, value, sub, tone = 'primary' }: { icon: IconName; label: string; value: string; sub?: string; tone?: Tone }) {
  const c = TONE[tone];
  return (
    <View style={[styles.stat, { backgroundColor: c.bg }]} accessible accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ''}`}>
      <View style={styles.statHead}>
        <Icon name={icon} size={20} color={c.fg} />
        <Txt variant="small" style={styles.statLabel} numberOfLines={2}>
          {label}
        </Txt>
      </View>
      <Txt style={[styles.statValue, { color: c.fg }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Txt>
      {sub ? (
        <Txt variant="small" style={styles.statSub}>
          {sub}
        </Txt>
      ) : null}
    </View>
  );
}

export default function SummaryScreen() {
  const refresh = useRefresh();
  const net = useNetInfo();
  const { db, clock } = useServices();
  const user = useSession((s) => s.user);
  const afdIds = user?.afdeling_ids ?? [];
  const [afdId, setAfdId] = useState<number | null>(null);
  const currentAfd = afdId ?? afdIds[0] ?? 0;
  const today = clock.workDate();
  const [date, setDate] = useState(today);

  const names = useTableQuery(['afdeling'], () =>
    afdIds.length ? new Map(db.select().from(afdeling).where(inArray(afdeling.id, afdIds)).all().map((a) => [a.id, a.name])) : new Map<number, string>(),
  );
  // Afdeling & tanggal ikut kunci: tanpa itu query tidak dijalankan ulang saat chip diganti.
  const dates = useTableQuery(['daily_summary', `afd:${currentAfd}`], () => summaryDates(db, currentAfd));
  const cached = useTableQuery(['daily_summary', `afd:${currentAfd}`, date], () => cachedSummary(db, currentAfd, date));
  const dateChoices = [...new Set([today, shiftDate(today, -1), ...dates])].sort().reverse();
  const dateLabel = (d: string) => (d === today ? t('summary.today') : d === shiftDate(today, -1) ? t('summary.yesterday') : d);

  const s = cached?.data;
  const prodPct = s ? pct(s.production.bunches, s.plan.target_bunch) : null;

  return (
    <Screen refresh={refresh} title={t('summary.title')} subtitle={names.get(currentAfd) ?? undefined} back>
      {afdIds.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {afdIds.map((id) => (
            <Chip key={id} label={names.get(id) ?? `#${id}`} selected={id === currentAfd} onPress={() => setAfdId(id)} />
          ))}
        </ScrollView>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {dateChoices.map((d) => (
          <Chip key={d} label={dateLabel(d)} selected={d === date} onPress={() => setDate(d)} />
        ))}
      </ScrollView>

      {net.isConnected === false && (
        <Card padded style={{ backgroundColor: colors.warningSoft }}>
          <Txt>{t('summary.offline')}</Txt>
        </Card>
      )}

      {!s || !cached ? (
        <Card padded>
          <Txt>{t('summary.empty')}</Txt>
        </Card>
      ) : (
        <>
          <Txt variant="small" style={styles.fetched}>
            {t('summary.fetchedAt', { time: new Date(cached.fetchedAt).toLocaleString('id-ID') })}
          </Txt>

          <SectionTitle>{t('summary.production')}</SectionTitle>
          <View style={styles.grid}>
            <Stat
              icon="palm-tree"
              label={t('summary.bunches')}
              value={num(s.production.bunches)}
              sub={s.plan.target_bunch > 0 ? t('summary.ofTarget', { target: num(s.plan.target_bunch), pct: prodPct ?? 0 }) : t('summary.noTarget')}
              tone={prodPct == null ? 'primary' : prodPct >= 100 ? 'success' : prodPct >= 80 ? 'primary' : 'warning'}
            />
            <Stat
              icon="scale"
              label={t('summary.estKg')}
              value={num(s.production.est_kg)}
              sub={s.plan.taksasi_kg != null ? t('summary.taksasi', { kg: num(s.plan.taksasi_kg) }) : t('summary.tickets', { count: s.production.tickets })}
            />
            <Stat
              icon="truck-check"
              label={t('summary.netKg')}
              value={num(s.production.net_kg)}
              sub={t('summary.tickets', { count: s.production.tickets })}
            />
            <Stat
              icon="timer-sand"
              label={t('summary.restan')}
              value={num(s.restan.bunches)}
              sub={t('summary.restan7d', { count: num(s.restan.bunches_7d) })}
              tone={s.restan.bunches_7d > 0 ? 'warning' : 'success'}
            />
          </View>

          <SectionTitle>{t('summary.workforce')}</SectionTitle>
          <View style={styles.grid}>
            <Stat
              icon="account-check"
              label={t('summary.present')}
              value={num(s.attendance.present)}
              sub={t('summary.lateAbsent', { late: s.attendance.late, absent: s.attendance.absent })}
              tone={s.attendance.absent > 0 ? 'warning' : 'primary'}
            />
            <Stat icon="account-hard-hat" label={t('summary.harvesters')} value={num(s.production.harvesters)} sub={t('summary.targetHa', { ha: num(s.plan.target_ha, 2) })} />
            <Stat
              icon="sack"
              label={t('summary.fertilizer')}
              value={num(s.upkeep.fertilizer_kg)}
              sub={t('summary.tickets', { count: s.upkeep.fertilization_tickets })}
            />
            <Stat
              icon="sprout"
              label={t('summary.maintenanceHk')}
              value={num(s.upkeep.maintenance_hk, 2)}
              sub={t('summary.tickets', { count: s.upkeep.maintenance_tickets })}
            />
          </View>

          <SectionTitle>{t('summary.control')}</SectionTitle>
          <View style={styles.grid}>
            <Stat icon="check-decagram" label={t('summary.approvals')} value={num(s.pending.approvals)} tone={s.pending.approvals > 0 ? 'warning' : 'success'} />
            <Stat
              icon="clipboard-check"
              label={t('summary.unverified')}
              value={num(s.pending.unverified_tickets)}
              sub={t('summary.unverifiedHint')}
              tone={s.pending.unverified_tickets > 0 ? 'warning' : 'success'}
            />
            {s.quality && (
              <Stat
                icon="clipboard-check-outline"
                label={t('summary.quality')}
                value={s.quality.avg_score_pct == null ? '–' : `${num(s.quality.avg_score_pct, 1)}%`}
                sub={t('summary.inspections', { count: s.quality.inspections, failed: s.quality.failed })}
                tone={s.quality.failed > 0 ? 'danger' : 'primary'}
              />
            )}
            {s.findings && (
              <Stat
                icon="alert-circle-check"
                label={t('summary.findings')}
                value={num(s.findings.open)}
                sub={t('summary.findingsSub', { critical: s.findings.critical, overdue: s.findings.overdue })}
                tone={s.findings.critical > 0 || s.findings.overdue > 0 ? 'danger' : s.findings.open > 0 ? 'warning' : 'success'}
              />
            )}
          </View>

          {s.tracks && (
            <>
              <SectionTitle>{t('summary.tracks')}</SectionTitle>
              <View style={styles.grid}>
                <Stat icon="map-marker-path" label={t('summary.trips')} value={num(s.tracks.trips)} sub={t('summary.tripsKm', { km: num(s.tracks.km, 1) })} />
                <Stat
                  icon="map-marker-alert"
                  label={t('summary.trackEvents')}
                  value={num(s.tracks.long_stop + s.tracks.signal_gap + s.tracks.no_track)}
                  sub={t('summary.trackEventsSub', { stop: s.tracks.long_stop, gap: s.tracks.signal_gap, noTrack: s.tracks.no_track })}
                  tone={s.tracks.no_track > 0 ? 'danger' : s.tracks.long_stop + s.tracks.signal_gap > 0 ? 'warning' : 'success'}
                />
              </View>
              <Txt variant="small" style={styles.fetched}>
                {t('summary.trackEventsHint')}
              </Txt>
            </>
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { gap: spacing.sm, paddingVertical: spacing.xs },
  fetched: { color: colors.textMuted, marginLeft: spacing.xs },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stat: { flexBasis: '47%', flexGrow: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
  statHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  statLabel: { flex: 1, color: colors.textMuted, fontWeight: '700' },
  statValue: { fontSize: typography.hero + 8, lineHeight: typography.hero + 14, fontWeight: '800' },
  statSub: { color: colors.textMuted },
});
