import { PanZoomController } from '@/features/map/pan-zoom';
import type { MapView } from '@/lib/map-view';

const touch = (pageX: number, pageY: number) => ({ pageX, pageY });

describe('PanZoomController', () => {
  it('geser satu jari mengikuti jari tanpa loncatan awal', () => {
    const views: MapView[] = [];
    const pz = new PanZoomController((v) => views.push(v));
    pz.move([touch(50, 50)], 8, 0); // langkah pertama hanya mencatat awal gestur
    pz.move([touch(70, 60)], 28, 10);
    expect(pz.view).toEqual({ scale: 1, tx: 20, ty: 10 });
    expect(views).toHaveLength(1);
  });

  it('cubit dua jari memperbesar di sekitar titik tengah jari', () => {
    const pz = new PanZoomController(() => undefined);
    pz.setOrigin(0, 100);
    pz.move([touch(100, 200), touch(200, 200)], 0, 0);
    pz.move([touch(50, 200), touch(250, 200)], 0, 0);
    expect(pz.view.scale).toBe(2);
    // Titik tengah jari (150, 100 di bidang peta) tetap di tempat.
    expect([(150 - pz.view.tx) / 2, (100 - pz.view.ty) / 2]).toEqual([150, 100]);
  });

  it('tombol zoom dan pusatkan', () => {
    const pz = new PanZoomController(() => undefined);
    pz.zoom(2, 100, 100);
    expect(pz.view).toEqual({ scale: 2, tx: -100, ty: -100 });
    pz.reset();
    expect(pz.view).toEqual({ scale: 1, tx: 0, ty: 0 });
  });
});
