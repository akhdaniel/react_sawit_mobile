import { boundsOf, fitProjection, polygonPath, polygonPoints, zoomAt } from '@/lib/map-view';

const square = {
  type: 'Polygon',
  coordinates: [
    [
      [101.0, 0.5],
      [101.01, 0.5],
      [101.01, 0.51],
      [101.0, 0.51],
      [101.0, 0.5],
    ],
  ],
};

describe('map-view', () => {
  it('batas dari titik poligon', () => {
    expect(boundsOf(polygonPoints(JSON.stringify(square)))).toEqual({ minLat: 0.5, maxLat: 0.51, minLng: 101.0, maxLng: 101.01 });
    expect(boundsOf([])).toBeNull();
  });

  it('proyeksi memuat batas di tengah kotak dengan skala x/y sama, utara di atas', () => {
    const project = fitProjection(boundsOf(polygonPoints(square))!, 300, 200, 10);
    const sw = project({ lat: 0.5, lng: 101.0 });
    const ne = project({ lat: 0.51, lng: 101.01 });
    // Sisi pendek (tinggi 200) yang membatasi: 180 piksel untuk 0.01°.
    expect(sw.y - ne.y).toBeCloseTo(180, 0);
    expect(ne.x - sw.x).toBeCloseTo(180 * Math.cos((0.505 * Math.PI) / 180), 0);
    expect((sw.x + ne.x) / 2).toBeCloseTo(150, 5);
    expect((sw.y + ne.y) / 2).toBeCloseTo(100, 5);
  });

  it('path SVG tertutup per ring', () => {
    const d = polygonPath(square, (p) => ({ x: (p.lng - 101) * 1000, y: (p.lat - 0.5) * 1000 }));
    expect(d).toBe('M0.0 0.0 L10.0 0.0 L10.0 10.0 L0.0 10.0 L0.0 0.0 Z');
    expect(polygonPath(null, () => ({ x: 0, y: 0 }))).toBe('');
  });

  it('zoom menjaga titik pusat dan dibatasi', () => {
    const v = zoomAt({ scale: 1, tx: 10, ty: 20 }, 2, 100, 50);
    // Titik layar (100, 50) = titik peta (90, 30) sebelum dan sesudah zoom.
    expect([(100 - v.tx) / v.scale, (50 - v.ty) / v.scale]).toEqual([90, 30]);
    expect(zoomAt({ scale: 1, tx: 0, ty: 0 }, 1000, 0, 0).scale).toBe(20);
    expect(zoomAt({ scale: 1, tx: 0, ty: 0 }, 0.01, 0, 0).scale).toBe(0.5);
  });
});
