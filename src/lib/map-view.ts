/**
 * Proyeksi & tampilan peta polos (SVG) tanpa tile: koordinat GeoJSON [lng, lat] → piksel layar dengan proyeksi
 * equirectangular lokal (cukup akurat untuk area satu kebun), plus geser/zoom tampilan.
 */
import { parsePolygons } from './geo';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Bounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Batas semua titik; null bila kosong. */
export function boundsOf(points: readonly LatLng[]): Bounds | null {
  if (points.length === 0) return null;
  const b = {
    minLat: Infinity,
    maxLat: -Infinity,
    minLng: Infinity,
    maxLng: -Infinity,
  };
  for (const p of points) {
    b.minLat = Math.min(b.minLat, p.lat);
    b.maxLat = Math.max(b.maxLat, p.lat);
    b.minLng = Math.min(b.minLng, p.lng);
    b.maxLng = Math.max(b.maxLng, p.lng);
  }
  return b;
}

/** Semua titik ring polygon GeoJSON (untuk menghitung batas). */
export function polygonPoints(geojson: unknown): LatLng[] {
  return parsePolygons(geojson).flatMap((poly) => poly.flatMap((ring) => ring.map(([lng, lat]) => ({ lat: lat!, lng: lng! }))));
}

export type Projector = (p: LatLng) => Point;

/**
 * Proyeksi yang memuat ``bounds`` di kotak ``width`` × ``height`` dengan jarak tepi ``padding``, skala sama di
 * sumbu x/y (bujur dikoreksi cos lintang) dan berpusat. Area satu titik diberi luas minimum ±50 m.
 */
export function fitProjection(bounds: Bounds, width: number, height: number, padding = 16): Projector {
  const MIN_SPAN = 0.0005;
  const midLat = (bounds.minLat + bounds.maxLat) / 2;
  const midLng = (bounds.minLng + bounds.maxLng) / 2;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const spanX = Math.max((bounds.maxLng - bounds.minLng) * kx, MIN_SPAN);
  const spanY = Math.max(bounds.maxLat - bounds.minLat, MIN_SPAN);
  const scale = Math.min((width - 2 * padding) / spanX, (height - 2 * padding) / spanY);
  return (p) => ({
    x: width / 2 + (p.lng - midLng) * kx * scale,
    y: height / 2 - (p.lat - midLat) * scale,
  });
}

/** Atribut ``d`` path SVG untuk Polygon/MultiPolygon (lubang ikut, fill-rule evenodd). */
export function polygonPath(geojson: unknown, project: Projector): string {
  return parsePolygons(geojson)
    .flatMap((poly) =>
      poly.map(
        (ring) =>
          ring
            .map(([lng, lat], i) => {
              const { x, y } = project({ lat: lat!, lng: lng! });
              return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
            })
            .join(' ') + ' Z',
      ),
    )
    .join(' ');
}

/** Tampilan peta: skala dan geser (piksel) di atas hasil proyeksi. */
export interface MapView {
  scale: number;
  tx: number;
  ty: number;
}

export const INITIAL_VIEW: MapView = { scale: 1, tx: 0, ty: 0 };
export const MIN_SCALE = 0.5;
export const MAX_SCALE = 20;

/** Zoom ``factor`` kali dengan titik layar (cx, cy) tetap di tempat; skala dibatasi MIN/MAX. */
export function zoomAt(view: MapView, factor: number, cx: number, cy: number): MapView {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
  const k = scale / view.scale;
  return { scale, tx: cx - (cx - view.tx) * k, ty: cy - (cy - view.ty) * k };
}

/** Titik layar dari titik proyeksi setelah geser/zoom. */
export function toScreen(view: MapView, p: Point): Point {
  return { x: p.x * view.scale + view.tx, y: p.y * view.scale + view.ty };
}
