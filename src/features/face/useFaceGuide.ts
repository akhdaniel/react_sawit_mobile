/**
 * Petunjuk wajah langsung: ambil snapshot preview kamera berkala, perkecil, lalu deteksi wajah di HP
 * (tanpa data wajah). Berhenti saat tidak aktif (mis. sedang memotret) dan saat layar ditutup.
 */
import { useEffect, useState, type RefObject } from 'react';
import type { CameraRef } from 'react-native-vision-camera';

import { expoPhotoIO } from '@/lib/photo.expo';

import XsmFace from '../../../modules/xsm-face';
import { liveGuide, type LiveGuide } from './live-guide';

/** Lebar snapshot yang dideteksi (cukup untuk wajah yang dibidik dari jarak kerja). */
const SNAPSHOT_WIDTH = 480;
/** Jeda antar pemeriksaan agar kamera dan baterai tidak terbebani. */
const INTERVAL_MS = 250;

export function useFaceGuide(camera: RefObject<CameraRef | null>, active: boolean): LiveGuide | null {
  const [guide, setGuide] = useState<LiveGuide | null>(null);

  useEffect(() => {
    if (!active || !XsmFace) return;
    const face = XsmFace;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let path: string | null = null;
      try {
        const snapshot = await camera.current?.takeSnapshot();
        if (snapshot && !stopped) {
          const scale = Math.min(1, SNAPSHOT_WIDTH / snapshot.width);
          const small = scale < 1 ? await snapshot.resizeAsync(Math.round(snapshot.width * scale), Math.round(snapshot.height * scale)) : snapshot;
          path = await small.saveToTemporaryFileAsync('jpg', 70);
          const analysis = await face.analyze(path, false);
          if (!stopped) setGuide(liveGuide(analysis));
        }
      } catch {
        // Preview belum siap atau snapshot gagal: coba lagi di putaran berikutnya.
      } finally {
        if (path) expoPhotoIO.remove(path);
        if (!stopped) timer = setTimeout(() => void tick(), INTERVAL_MS);
      }
    };
    timer = setTimeout(() => void tick(), INTERVAL_MS);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [camera, active]);

  // Petunjuk lama tidak ditampilkan saat tidak aktif (mis. sedang memotret).
  return active ? guide : null;
}
