/**
 * Peta kebun polos (F-3): batas afdeling & blok, TPH, titik transaksi HP ini, temuan terbuka, dan rute rekam jejak
 * pengguna ini (F-4) digambar dengan SVG
 * dari data lokal — tanpa tile dan tanpa API key, tetap jalan tanpa sinyal. Geser satu jari, cubit untuk zoom, ketuk
 * objek untuk rinciannya. Warna blok dari tiket panen HP ini saja (lihat repositories/field-map).
 */
import { type ComponentRef, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path, Polyline, Text as SvgText } from 'react-native-svg';

import { Card } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { useTableQuery } from '@/db/provider';
import {
  BLOCK_STATUSES,
  mapLayers,
  POINT_KINDS,
  type BlockStatus,
  type MapBlock,
  type MapFinding,
  type MapPoint,
  type MapTph,
  type PointKind,
  type Severity,
} from '@/db/repositories/field-map';
import { localStopIso, sessionRoutes, type SessionRoute } from '@/db/repositories/tracking';
import { useSession } from '@/features/auth/session-store';
import { PanZoomController } from '@/features/map/pan-zoom';
import { useSecurity } from '@/features/security/security-store';
import { fmtKm, hhmm } from '@/features/tracking/format';
import { canTrack } from '@/features/tracking/useTracking';
import { t } from '@/i18n/id';
import { geojsonCenter } from '@/lib/geo';
import { boundsOf, fitProjection, INITIAL_VIEW, polygonPath, polygonPoints, type MapView } from '@/lib/map-view';
import { useServices } from '@/lib/services';
import { shiftDate } from '@/sync/engine';
import { colors, radius, spacing } from '@/theme';

/** Sama dengan peta ERP. */
const STATUS_COLOR: Record<BlockStatus, string> = {
  restan: '#dc3545',
  harvested: '#28a745',
  planned: '#ffc107',
  none: '#adb5bd',
};
const SEVERITY_COLOR: Record<Severity, string> = {
  critical: '#b02a37',
  major: '#fd7e14',
  minor: '#0d6efd',
};
const KIND_COLOR: Record<PointKind, string> = {
  attendance: '#0ea5e9',
  harvest_ticket: '#15803d',
  spb: '#7c3aed',
  fertilization_ticket: '#a16207',
  maintenance_ticket: '#0f766e',
  inspection: '#db2777',
};
/** Sama dengan peta ERP. */
const TRACK_COLOR: Record<SessionRoute['kind'], string> = { spb: '#0d6efd', mandor: '#6f42c1' };
type LayerKey = 'blocks' | 'tphs' | 'points' | 'findings' | 'tracks';
const LAYERS: readonly LayerKey[] = ['blocks', 'tphs', 'points', 'findings', 'tracks'];
const WATCHED = [
  'afdeling',
  'block',
  'tph',
  'work_plan',
  'open_finding',
  'harvest_ticket',
  'spb',
  'spb_line',
  'tx_document',
  'attendance',
  'fertilization_ticket',
  'maintenance_ticket',
  'inspection',
  'inspection_finding',
];

type Selected =
  | { type: 'block'; item: MapBlock }
  | { type: 'tph'; item: MapTph }
  | { type: 'point'; item: MapPoint }
  | { type: 'finding'; item: MapFinding }
  | { type: 'track'; item: SessionRoute }
  | { type: 'me' };

export default function MapScreen() {
  const services = useServices();
  const { db, clock } = services;
  const afdIds = useSession((s) => s.user?.afdeling_ids ?? []);
  const userId = useSession((s) => s.user?.id ?? 0);
  const tracker = canTrack(useSession((s) => s.user?.roles ?? []));
  const fix = useSecurity((s) => s.lastFix);
  const today = clock.workDate();
  const [date, setDate] = useState(today);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    blocks: true,
    tphs: true,
    points: true,
    findings: true,
    tracks: true,
  });
  const [selected, setSelected] = useState<Selected | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationFailed, setLocationFailed] = useState(false);

  const data = useTableQuery([...WATCHED, date, afdIds.join('-')], () => mapLayers(db, date, afdIds));
  const routes = useTableQuery(['track_session', 'track_point', 'track_batch', date, `user:${userId}`], () =>
    tracker
      ? sessionRoutes(db, userId, localStopIso(date, clock.utcOffsetMinutes, 0), localStopIso(shiftDate(date, 1), clock.utcOffsetMinutes, 0))
      : [],
  );
  const layerKeys = tracker ? LAYERS : LAYERS.filter((l) => l !== 'tracks');

  // ---- Ukuran & proyeksi -----------------------------------------------------------------------------------
  const [size, setSize] = useState({ width: 0, height: 0 });
  const frame = useRef<ComponentRef<typeof View>>(null);
  const bounds = useMemo(
    () =>
      boundsOf([
        ...data.afdelings.flatMap((a) => polygonPoints(a.geojson)),
        ...data.blocks.flatMap((b) => polygonPoints(b.geojson)),
        ...data.tphs,
        ...routes.flatMap((r) => r.route),
      ]),
    [data, routes],
  );
  const project = useMemo(
    () => (bounds && size.width > 0 ? fitProjection(bounds, size.width, size.height) : null),
    [bounds, size.width, size.height],
  );

  // ---- Geser & cubit ---------------------------------------------------------------------------------------
  const [view, setView] = useState<MapView>(INITIAL_VIEW);
  const [panZoom] = useState(() => new PanZoomController(setView));
  const zoomButton = (factor: number) => panZoom.zoom(factor, size.width / 2, size.height / 2);

  const locate = async () => {
    setLocating(true);
    try {
      const r = await services.refreshLocation();
      setLocationFailed(!r.ok);
      if (r.ok) setSelected({ type: 'me' });
    } finally {
      setLocating(false);
    }
  };

  const s = view.scale;
  const unmapped = data.blocks.filter((b) => !b.geojson);
  const findingsNoLocation = data.findings.filter((f) => f.lat == null || f.lng == null).length;
  const statusCount = (st: BlockStatus) => data.blocks.filter((b) => b.status === st).length;
  const blockCode = (id: number | null) => data.blocks.find((b) => b.id === id)?.code ?? '';
  const dateLabel = (d: string) => (d === today ? t('summary.today') : d === shiftDate(today, -1) ? t('summary.yesterday') : d);

  return (
    <Screen title={t('map.title')} back scroll={false}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={styles.chips}>
        {[today, shiftDate(today, -1), shiftDate(today, -2)].map((d) => (
          <Chip key={d} label={dateLabel(d)} selected={d === date} onPress={() => setDate(d)} />
        ))}
        {layerKeys.map((l) => (
          <Chip key={l} label={t(`map.layer.${l}`)} selected={layers[l]} onPress={() => setLayers((x) => ({ ...x, [l]: !x[l] }))} />
        ))}
      </ScrollView>

      <View
        ref={frame}
        style={styles.map}
        onLayout={(e) => {
          setSize({
            width: e.nativeEvent.layout.width,
            height: e.nativeEvent.layout.height,
          });
          frame.current?.measureInWindow((x, y) => panZoom.setOrigin(x, y));
        }}
        {...panZoom.responder.panHandlers}
      >
        {project ? (
          <Svg width={size.width} height={size.height}>
            <G transform={`translate(${view.tx} ${view.ty}) scale(${s})`}>
              {data.afdelings.map(
                (a) =>
                  a.geojson && (
                    <Path
                      key={`a${a.id}`}
                      d={polygonPath(a.geojson, project)}
                      fill="none"
                      stroke={colors.text}
                      strokeWidth={2 / s}
                      strokeDasharray={`${6 / s} ${4 / s}`}
                    />
                  ),
              )}
              {layers.blocks &&
                data.blocks.map((b) => {
                  if (!b.geojson) return null;
                  const center = geojsonCenter(b.geojson);
                  const c = center ? project(center) : null;
                  const isSel = selected?.type === 'block' && selected.item.id === b.id;
                  return (
                    <G key={`b${b.id}`} onPress={() => setSelected({ type: 'block', item: b })}>
                      <Path
                        d={polygonPath(b.geojson, project)}
                        fill={STATUS_COLOR[b.status]}
                        fillOpacity={0.45}
                        fillRule="evenodd"
                        stroke={isSel ? colors.primary : STATUS_COLOR[b.status]}
                        strokeWidth={(isSel ? 3 : 1) / s}
                      />
                      {c && (
                        <SvgText x={c.x} y={c.y} fontSize={12 / s} fontWeight="bold" fill={colors.text} textAnchor="middle">
                          {b.code}
                        </SvgText>
                      )}
                    </G>
                  );
                })}
              {layers.tphs &&
                data.tphs.map((x) => {
                  const p = project(x);
                  return (
                    <Circle
                      key={`t${x.id}`}
                      cx={p.x}
                      cy={p.y}
                      r={6 / s}
                      fill={x.restan ? STATUS_COLOR.restan : '#495057'}
                      stroke="#fff"
                      strokeWidth={1.5 / s}
                      onPress={() => setSelected({ type: 'tph', item: x })}
                    />
                  );
                })}
              {layers.points &&
                data.points.map((pt) => {
                  const p = project(pt);
                  return (
                    <Circle
                      key={`p${pt.kind}${pt.uuid}`}
                      cx={p.x}
                      cy={p.y}
                      r={5 / s}
                      fill={KIND_COLOR[pt.kind]}
                      stroke="#fff"
                      strokeWidth={1 / s}
                      onPress={() => setSelected({ type: 'point', item: pt })}
                    />
                  );
                })}
              {layers.findings &&
                data.findings.map((f) => {
                  if (f.lat == null || f.lng == null) return null;
                  const p = project({ lat: f.lat, lng: f.lng });
                  return (
                    <Circle
                      key={`f${f.key}`}
                      cx={p.x}
                      cy={p.y}
                      r={8 / s}
                      fill={SEVERITY_COLOR[f.severity]}
                      stroke="#fff"
                      strokeWidth={2 / s}
                      onPress={() => setSelected({ type: 'finding', item: f })}
                    />
                  );
                })}
              {layers.tracks &&
                routes.map((r) => {
                  const pts = r.route.map((pt) => project(pt));
                  const isSel = selected?.type === 'track' && selected.item.uuid === r.uuid;
                  const ends: [typeof pts[number], string][] = [
                    [pts[0]!, '#198754'],
                    [pts[pts.length - 1]!, '#dc3545'],
                  ];
                  const select = () => setSelected({ type: 'track', item: r });
                  return (
                    <G key={`r${r.uuid}`} onPress={select}>
                      <Polyline
                        points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
                        fill="none"
                        stroke={TRACK_COLOR[r.kind]}
                        strokeOpacity={0.85}
                        strokeWidth={(isSel ? 6 : 4) / s}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      {ends.map(([p, color], i) => (
                        <Circle key={i} cx={p.x} cy={p.y} r={6 / s} fill={color} stroke="#fff" strokeWidth={2 / s} />
                      ))}
                    </G>
                  );
                })}
              {fix &&
                (() => {
                  const p = project(fix);
                  return (
                    <G onPress={() => setSelected({ type: 'me' })}>
                      <Circle cx={p.x} cy={p.y} r={14 / s} fill={colors.primary} fillOpacity={0.2} />
                      <Circle cx={p.x} cy={p.y} r={6 / s} fill={colors.primary} stroke="#fff" strokeWidth={2 / s} />
                    </G>
                  );
                })()}
            </G>
          </Svg>
        ) : (
          size.width > 0 && (
            <View style={styles.empty}>
              <Txt style={{ textAlign: 'center' }}>{t('map.empty')}</Txt>
            </View>
          )
        )}
        <View style={styles.controls}>
          <MapButton icon="plus" label={t('map.zoomIn')} onPress={() => zoomButton(1.5)} />
          <MapButton icon="minus" label={t('map.zoomOut')} onPress={() => zoomButton(1 / 1.5)} />
          <MapButton icon="fit-to-screen-outline" label={t('map.reset')} onPress={() => panZoom.reset()} />
          <MapButton icon={locating ? 'crosshairs' : 'crosshairs-gps'} label={t('map.myLocation')} onPress={() => void locate()} />
        </View>
      </View>

      <ScrollView style={styles.info} contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.lg }}>
        {selected && <SelectedCard selected={selected} blockCode={blockCode} />}
        {locationFailed && (
          <Card padded style={{ backgroundColor: colors.warningSoft }}>
            <Txt>{t('map.locationFailed')}</Txt>
          </Card>
        )}
        <Card padded>
          <View style={styles.legend}>
            {BLOCK_STATUSES.map((st) => (
              <Legend key={st} color={STATUS_COLOR[st]} label={`${t(`map.status.${st}`)} (${statusCount(st)})`} square />
            ))}
          </View>
          {layers.points && (
            <View style={[styles.legend, { marginTop: spacing.sm }]}>
              {POINT_KINDS.map((k) => (
                <Legend key={k} color={KIND_COLOR[k]} label={t(`map.kind.${k}`)} />
              ))}
            </View>
          )}
          {tracker && layers.tracks && routes.length > 0 && (
            <View style={[styles.legend, { marginTop: spacing.sm }]}>
              {(['spb', 'mandor'] as const).map((k) => (
                <Legend key={k} color={TRACK_COLOR[k]} label={`${t(`map.track.${k}`)} (${routes.filter((r) => r.kind === k).length})`} line />
              ))}
              <Legend color="#198754" label={t('map.track.start')} />
              <Legend color="#dc3545" label={t('map.track.end')} />
            </View>
          )}
          <Txt variant="small" style={styles.note}>
            {t('map.statusNote')}
          </Txt>
          {!selected && (
            <Txt variant="small" style={styles.note}>
              {t('map.hint')}
            </Txt>
          )}
          {unmapped.length > 0 && (
            <Txt variant="small" style={styles.note}>
              {t('map.unmapped', {
                n: unmapped.length,
                codes: unmapped.map((b) => b.code).join(', '),
              })}
            </Txt>
          )}
          {findingsNoLocation > 0 && (
            <Txt variant="small" style={styles.note}>
              {t('map.findingsNoLocation', { n: findingsNoLocation })}
            </Txt>
          )}
        </Card>
      </ScrollView>
    </Screen>
  );
}

function SelectedCard({ selected, blockCode }: { selected: Selected; blockCode: (id: number | null) => string }) {
  switch (selected.type) {
    case 'block': {
      const b = selected.item;
      return (
        <Card padded>
          <Txt variant="title">{t('map.block', { code: b.code, ha: b.ha })}</Txt>
          <Legend color={STATUS_COLOR[b.status]} label={t(`map.status.${b.status}`)} square />
          <Txt>{t('map.tickets', { n: b.tickets, bunches: b.bunches })}</Txt>
          <Txt>{t('map.restan', { n: b.restan })}</Txt>
        </Card>
      );
    }
    case 'tph':
      return (
        <Card padded>
          <Txt variant="title">{t('map.tph', { code: selected.item.code })}</Txt>
          <Txt>{`${t('entity.block')} ${blockCode(selected.item.blockId)}`}</Txt>
          <Txt>{t('map.restan', { n: selected.item.restan })}</Txt>
        </Card>
      );
    case 'point': {
      const p = selected.item;
      return (
        <Card padded>
          <Legend color={KIND_COLOR[p.kind]} label={t(`map.kind.${p.kind}`)} />
          <Txt>
            {new Date(p.at).toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Txt>
          {p.blockId != null && <Txt>{`${t('entity.block')} ${blockCode(p.blockId)}`}</Txt>}
        </Card>
      );
    }
    case 'finding': {
      const f = selected.item;
      return (
        <Card padded>
          <Legend color={SEVERITY_COLOR[f.severity]} label={`${t('menu.findings')} ${t(`map.severity.${f.severity}`)}`} />
          <Txt>{`${t('entity.block')} ${blockCode(f.blockId)}`}</Txt>
          <Txt>{f.description}</Txt>
          {f.source === 'local' && (
            <Txt variant="small" style={styles.note}>
              {t('map.findingLocal')}
            </Txt>
          )}
        </Card>
      );
    }
    case 'track': {
      const r = selected.item;
      return (
        <Card padded>
          <Legend color={TRACK_COLOR[r.kind]} label={t(`map.track.${r.kind}`)} line />
          <Txt>
            {t('map.track.summary', {
              since: hhmm(r.startedAt),
              until: r.endedAt ? hhmm(r.lastAt ?? r.endedAt) : t('map.track.recording'),
              km: fmtKm(r.km),
              n: r.points,
            })}
          </Txt>
          <Txt variant="small" style={styles.note}>
            {t('map.track.note')}
          </Txt>
        </Card>
      );
    }
    case 'me':
      return (
        <Card padded>
          <Legend color={colors.primary} label={t('map.you')} />
        </Card>
      );
  }
}

function Legend({ color, label, square, line }: { color: string; label: string; square?: boolean; line?: boolean }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.swatch, { backgroundColor: color, borderRadius: square ? 3 : 7 }, line && styles.swatchLine]} />
      <Txt variant="small">{label}</Txt>
    </View>
  );
}

function MapButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.mapButton, pressed && { opacity: 0.7 }]}
    >
      <Icon name={icon} size={24} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Layar tanpa scroll: baris chip jangan ikut melar mengisi tinggi, chip tetap setinggi isinya.
  chipRow: { flexGrow: 0, flexShrink: 0 },
  chips: { gap: spacing.sm, paddingVertical: spacing.xs, alignItems: 'center' },
  map: {
    height: 360,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: '#e9ecdf',
    marginTop: spacing.sm,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  controls: {
    position: 'absolute',
    right: spacing.sm,
    top: spacing.sm,
    gap: spacing.xs,
  },
  mapButton: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { flex: 1, marginTop: spacing.sm },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  swatch: { width: 14, height: 14 },
  swatchLine: { width: 18, height: 4, borderRadius: 2 },
  note: { color: colors.textMuted, marginTop: spacing.xs },
});
