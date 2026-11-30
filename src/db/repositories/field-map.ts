/**
 * Lapisan peta kebun HP (F-3), semuanya dari data lokal sehingga tetap tampil tanpa sinyal:
 *
 * - batas afdeling & blok dan TPH dari master;
 * - status panen blok dari tiket panen HP ini (bukan HP lain): restan = tiket 7 hari terakhir yang belum masuk
 *   SPB/terangkut, sudah dipanen = ada tiket di tanggal itu, rencana = rencana kerja panen tanpa tiket;
 * - titik transaksi HP ini di tanggal itu yang punya koordinat;
 * - temuan terbuka dari master (ERP) ditambah temuan inspeksi HP ini yang belum ada di master.
 */
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';

import {
  activity,
  afdeling,
  attendance,
  block,
  fertilizationTicket,
  harvestTicket,
  inspection,
  inspectionFinding,
  maintenanceTicket,
  openFinding,
  spb,
  tph,
  workPlan,
} from '../schema';
import type { AppDatabase } from '../types';
import { effectiveTickets, transportedTicketUuids } from './harvest';

export type BlockStatus = 'restan' | 'harvested' | 'planned' | 'none';
export const BLOCK_STATUSES: readonly BlockStatus[] = ['restan', 'harvested', 'planned', 'none'];
export type PointKind = 'attendance' | 'harvest_ticket' | 'spb' | 'fertilization_ticket' | 'maintenance_ticket' | 'inspection';
export const POINT_KINDS: readonly PointKind[] = [
  'attendance',
  'harvest_ticket',
  'spb',
  'fertilization_ticket',
  'maintenance_ticket',
  'inspection',
];
export type Severity = 'minor' | 'major' | 'critical';

/** Hari ke belakang (termasuk tanggal terpilih) untuk restan, sama dengan peta ERP. */
export const RESTAN_DAYS = 7;

export interface MapAfdeling {
  id: number;
  name: string;
  geojson: string | null;
}

export interface MapBlock {
  id: number;
  code: string;
  afdelingId: number;
  ha: number;
  geojson: string | null;
  status: BlockStatus;
  tickets: number;
  bunches: number;
  restan: number;
}

export interface MapTph {
  id: number;
  code: string;
  blockId: number;
  lat: number;
  lng: number;
  restan: number;
}

export interface MapPoint {
  kind: PointKind;
  uuid: string;
  lat: number;
  lng: number;
  at: string;
  blockId: number | null;
}

export interface MapFinding {
  key: string;
  source: 'server' | 'local';
  severity: Severity;
  description: string;
  blockId: number;
  lat: number | null;
  lng: number | null;
}

export interface MapLayers {
  afdelings: MapAfdeling[];
  blocks: MapBlock[];
  tphs: MapTph[];
  points: MapPoint[];
  findings: MapFinding[];
}

function daysBefore(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const bunchesOf = (t: { ripe: number; unripe: number; rotten: number }) => t.ripe + t.unripe + t.rotten;

export function mapLayers(db: AppDatabase, workDate: string, afdelingIds: readonly number[]): MapLayers {
  const afds = afdelingIds.length
    ? db
        .select()
        .from(afdeling)
        .where(inArray(afdeling.id, [...afdelingIds]))
        .all()
    : [];
  const blocks = afds.length
    ? db
        .select()
        .from(block)
        .where(
          inArray(
            block.afdelingId,
            afds.map((a) => a.id),
          ),
        )
        .all()
    : [];
  const blockIds = new Set(blocks.map((b) => b.id));
  const ids = [...blockIds];

  // Tiket HP ini: hari terpilih dan jendela restan.
  const since = daysBefore(workDate, RESTAN_DAYS - 1);
  const moved = transportedTicketUuids(db);
  const recent = effectiveTickets(db).filter((t) => blockIds.has(t.blockId) && t.workDate >= since && t.workDate <= workDate);
  const today = recent.filter((t) => t.workDate === workDate);
  const restanTickets = recent.filter((t) => !moved.has(t.mobileUuid));
  const sumBy = <K>(rows: typeof recent, key: (t: (typeof recent)[number]) => K) => {
    const m = new Map<K, number>();
    for (const t of rows) m.set(key(t), (m.get(key(t)) ?? 0) + bunchesOf(t));
    return m;
  };
  const restanByBlock = sumBy(restanTickets, (t) => t.blockId);
  const restanByTph = sumBy(restanTickets, (t) => t.tphId);
  const bunchesByBlock = sumBy(today, (t) => t.blockId);
  const planned = new Set(
    ids.length
      ? db
          .select({ b: workPlan.blockId })
          .from(workPlan)
          .innerJoin(activity, eq(activity.id, workPlan.activityId))
          .where(and(eq(workPlan.date, workDate), eq(activity.kind, 'harvest'), inArray(workPlan.blockId, ids)))
          .all()
          .map((r) => r.b)
      : [],
  );

  const mapBlocks: MapBlock[] = blocks.map((b) => {
    const tickets = today.filter((t) => t.blockId === b.id).length;
    const restan = restanByBlock.get(b.id) ?? 0;
    const status: BlockStatus = restan > 0 ? 'restan' : tickets > 0 ? 'harvested' : planned.has(b.id) ? 'planned' : 'none';
    return {
      id: b.id,
      code: b.code,
      afdelingId: b.afdelingId,
      ha: b.ha,
      geojson: b.polygonGeojson,
      status,
      tickets,
      bunches: bunchesByBlock.get(b.id) ?? 0,
      restan,
    };
  });

  const tphs = ids.length
    ? db
        .select()
        .from(tph)
        .where(and(inArray(tph.blockId, ids), isNotNull(tph.lat), isNotNull(tph.lng)))
        .all()
        .map((x) => ({
          id: x.id,
          code: x.code,
          blockId: x.blockId,
          lat: x.lat!,
          lng: x.lng!,
          restan: restanByTph.get(x.id) ?? 0,
        }))
    : [];

  return {
    afdelings: afds.map((a) => ({
      id: a.id,
      name: a.name,
      geojson: a.polygonGeojson,
    })),
    blocks: mapBlocks,
    tphs,
    points: transactionPoints(db, workDate, blockIds),
    findings: findings(db, blockIds),
  };
}

/** Titik transaksi HP ini di tanggal itu (tidak ditolak, berkoordinat); transaksi berblok hanya di blok terpilih. */
function transactionPoints(db: AppDatabase, workDate: string, blockIds: Set<number>): MapPoint[] {
  const sources = [
    ['attendance', attendance, null],
    ['harvest_ticket', harvestTicket, harvestTicket.blockId],
    ['spb', spb, null],
    ['fertilization_ticket', fertilizationTicket, fertilizationTicket.blockId],
    ['maintenance_ticket', maintenanceTicket, maintenanceTicket.blockId],
    ['inspection', inspection, inspection.blockId],
  ] as const;
  const points: MapPoint[] = [];
  for (const [kind, table, blockCol] of sources) {
    const rows = db
      .select({
        uuid: table.mobileUuid,
        lat: table.lat,
        lng: table.lng,
        at: table.createdTrustedAt,
        blockId: blockCol ?? sql<number | null>`NULL`,
      })
      .from(table)
      .where(and(eq(table.workDate, workDate), ne(table.status, 'rejected'), isNotNull(table.lat), isNotNull(table.lng)))
      .all();
    for (const r of rows) {
      if (r.blockId != null && !blockIds.has(r.blockId)) continue;
      points.push({
        kind,
        uuid: r.uuid,
        lat: r.lat!,
        lng: r.lng!,
        at: r.at,
        blockId: r.blockId,
      });
    }
  }
  return points.sort((a, b) => a.at.localeCompare(b.at));
}

/** Temuan terbuka master ditambah temuan inspeksi HP ini (tidak ditolak, belum dikoreksi) yang belum masuk master. */
function findings(db: AppDatabase, blockIds: Set<number>): MapFinding[] {
  const ids = [...blockIds];
  if (ids.length === 0) return [];
  const server = db.select().from(openFinding).where(inArray(openFinding.blokId, ids)).all();
  const known = new Set(server.map((f) => f.mobileUuid).filter((u): u is string => !!u));
  const inspections = db
    .select({
      uuid: inspection.mobileUuid,
      correctionOf: inspection.correctionOf,
      blockId: inspection.blockId,
    })
    .from(inspection)
    .where(and(ne(inspection.status, 'rejected'), inArray(inspection.blockId, ids)))
    .all();
  const superseded = new Set(inspections.map((i) => i.correctionOf).filter((u): u is string => !!u));
  const live = new Map(inspections.filter((i) => !superseded.has(i.uuid)).map((i) => [i.uuid, i.blockId]));
  const local = live.size
    ? db
        .select()
        .from(inspectionFinding)
        .where(inArray(inspectionFinding.inspectionUuid, [...live.keys()]))
        .all()
    : [];
  return [
    ...server.map((f) => ({
      key: `id:${f.id}`,
      source: 'server' as const,
      severity: f.severity,
      description: f.description,
      blockId: f.blokId,
      lat: f.lat,
      lng: f.lng,
    })),
    ...local
      .filter((f) => !known.has(f.findingUuid))
      .map((f) => ({
        key: f.findingUuid,
        source: 'local' as const,
        severity: f.severity,
        description: f.description,
        blockId: live.get(f.inspectionUuid)!,
        lat: f.lat,
        lng: f.lng,
      })),
  ];
}
