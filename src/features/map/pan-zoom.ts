/**
 * Geser (satu jari) & cubit-zoom (dua jari) peta SVG dengan PanResponder bawaan RN, tanpa modul gesture native.
 * State gerak disimpan di instance (dibuat sekali per layar), tampilan dikirim lewat ``onChange``.
 */
import { type GestureResponderEvent, PanResponder, type PanResponderGestureState, type PanResponderInstance } from 'react-native';

import { INITIAL_VIEW, type MapView, zoomAt } from '@/lib/map-view';

/** Gerak minimum (piksel) sebelum dianggap geser; di bawahnya ketukan diteruskan ke objek peta. */
const TAP_SLOP = 6;

interface Touch {
  pageX: number;
  pageY: number;
}

const pinchOf = ([a, b]: readonly Touch[]) => ({
  x: (a!.pageX + b!.pageX) / 2,
  y: (a!.pageY + b!.pageY) / 2,
  d: Math.hypot(a!.pageX - b!.pageX, a!.pageY - b!.pageY),
});

export class PanZoomController {
  view: MapView = INITIAL_VIEW;
  /** Posisi kiri-atas bidang peta di layar (untuk titik pusat cubit). */
  private origin = { x: 0, y: 0 };
  private start: MapView = INITIAL_VIEW;
  private touches = 0;
  private base = { dx: 0, dy: 0 };
  private pinch = { x: 0, y: 0, d: 0 };
  readonly responder: PanResponderInstance;

  constructor(private readonly onChange: (view: MapView) => void) {
    this.responder = PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.numberActiveTouches > 1 || Math.abs(g.dx) > TAP_SLOP || Math.abs(g.dy) > TAP_SLOP,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        this.touches = 0;
      },
      onPanResponderMove: (e: GestureResponderEvent, g: PanResponderGestureState) => this.move(e.nativeEvent.touches, g.dx, g.dy),
    });
  }

  setOrigin(x: number, y: number): void {
    this.origin = { x, y };
  }

  set(view: MapView): void {
    this.view = view;
    this.onChange(view);
  }

  /** Zoom tombol: pusat di titik (cx, cy) bidang peta. */
  zoom(factor: number, cx: number, cy: number): void {
    this.set(zoomAt(this.view, factor, cx, cy));
  }

  reset(): void {
    this.set(INITIAL_VIEW);
  }

  /** Satu langkah gerak: ``touches`` jari aktif, (dx, dy) total geser sejak gestur dimulai. */
  move(touches: readonly Touch[], dx: number, dy: number): void {
    const n = touches.length;
    if (n !== this.touches) {
      // Jumlah jari berubah: mulai ulang dari tampilan sekarang agar peta tidak meloncat.
      this.touches = n;
      this.start = this.view;
      this.base = { dx, dy };
      if (n >= 2) this.pinch = pinchOf(touches);
      return;
    }
    if (n >= 2) {
      const now = pinchOf(touches);
      const zoomed = zoomAt(this.start, now.d / Math.max(this.pinch.d, 1), this.pinch.x - this.origin.x, this.pinch.y - this.origin.y);
      this.set({ ...zoomed, tx: zoomed.tx + now.x - this.pinch.x, ty: zoomed.ty + now.y - this.pinch.y });
    } else {
      this.set({ ...this.start, tx: this.start.tx + dx - this.base.dx, ty: this.start.ty + dy - this.base.dy });
    }
  }
}
