/**
 * Mode pindai per pekerja (H4) untuk "absen masuk semua" di estate dengan verifikasi wajah: kamera terus terbuka,
 * pekerja maju satu per satu, HP memotret otomatis saat wajah layak lalu mencocokkan 1:N dengan pekerja kemandoran
 * yang belum absen. Absen yang cocok langsung tersimpan per pekerja beserta fotonya; sisanya diabsen per pekerja.
 */
import { randomUUID } from 'expo-crypto';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Camera, CommonResolutions, useCameraDevice, useCameraPermission, usePhotoOutput, type CameraRef } from 'react-native-vision-camera';

import { Button } from '@/components/Button';
import { CenterMessage } from '@/components/CenterMessage';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { Txt } from '@/components/Txt';
import type { FaceModelRow } from '@/db/repositories/face';
import type { CapturedPhoto } from '@/features/camera/CameraCapture';
import { t } from '@/i18n/id';
import { DEFAULT_PHOTO_POLICY, processPhoto, type PhotoPolicy } from '@/lib/photo';
import { expoPhotoIO } from '@/lib/photo.expo';
import { colors, spacing, touch } from '@/theme';

import XsmFace from '../../../modules/xsm-face';
import { faceHint } from './live-guide';
import { pickedCheck, scanDecision } from './scan';
import { useFaceGuide } from './useFaceGuide';
import type { FaceCheck } from './verify';

/** Foto per pekerja lebih kecil dari foto bukti biasa: satu kemandoran bisa 30 foto. */
const SCAN_PHOTO_POLICY: PhotoPolicy = { ...DEFAULT_PHOTO_POLICY, maxEdge: 960, targetBytes: 150_000, fallbackEdge: 720 };
/** Jeda setelah satu pemotretan otomatis, agar pekerja berikutnya sempat maju. */
const COOLDOWN_MS = 1500;
const PICK_REASON = 'Dipilih mandor (wajah mirip)';

export interface ScanWorker {
  id: number;
  name: string;
}

type Banner = { tone: 'success' | 'warning'; text: string } | null;
type Pick = { photo: CapturedPhoto; options: { employeeId: number; score: number }[] } | null;

export function FaceScan({
  visible,
  workers,
  templates,
  model,
  onMatched,
  onClose,
}: {
  visible: boolean;
  /** Pekerja kemandoran yang belum absen. */
  workers: ScanWorker[];
  templates: ReadonlyMap<number, number[][]>;
  model: FaceModelRow;
  /** Simpan absen satu pekerja; false bila gagal (pesan sudah ditampilkan pemanggil). */
  onMatched: (employeeId: number, photo: CapturedPhoto, check: FaceCheck, reason: string | null) => Promise<boolean>;
  onClose: (scanned: number) => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => onClose(0)} statusBarTranslucent>
      {visible && <ScanBody workers={workers} templates={templates} model={model} onMatched={onMatched} onClose={onClose} />}
    </Modal>
  );
}

function ScanBody({
  workers,
  templates,
  model,
  onMatched,
  onClose,
}: {
  workers: ScanWorker[];
  templates: ReadonlyMap<number, number[][]>;
  model: FaceModelRow;
  onMatched: (employeeId: number, photo: CapturedPhoto, check: FaceCheck, reason: string | null) => Promise<boolean>;
  onClose: (scanned: number) => void;
}) {
  const insets = useSafeAreaInsets();
  const permission = useCameraPermission();
  const device = useCameraDevice('back');
  const photoOutput = usePhotoOutput({ targetResolution: CommonResolutions.FHD_4_3, qualityPrioritization: 'speed' });
  const outputs = useMemo(() => [photoOutput], [photoOutput]);
  const cameraRef = useRef<CameraRef>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [pick, setPick] = useState<Pick>(null);
  const [done, setDone] = useState<number[]>([]);
  const lastShot = useRef(0);
  const rule = { threshold: model.threshold, margin: model.margin };
  const names = useMemo(() => new Map(workers.map((w) => [w.id, w.name])), [workers]);
  const remaining = workers.filter((w) => !done.includes(w.id));
  const scannable = remaining.filter((w) => templates.has(w.id));
  const { guide, liveness, resetLiveness } = useFaceGuide(cameraRef, ready && !busy && !pick && scannable.length > 0, true);
  // Foto otomatis hanya setelah pekerja di depan kamera lolos tantangan menoleh dan kembali hadap depan.
  // Hasil lolos yang kedaluwarsa diulang sendiri oleh snapshot berikutnya.
  const faceReady = guide?.state === 'ok' && liveness?.step === 'passed';

  const save = async (employeeId: number, photo: CapturedPhoto, check: FaceCheck, reason: string | null) => {
    if (await onMatched(employeeId, photo, check, reason)) {
      setDone((d) => [...d, employeeId]);
      Vibration.vibrate(60);
      setBanner({ tone: 'success', text: t('faceScan.matched', { name: names.get(employeeId) ?? `#${employeeId}`, score: (check.score ?? 0).toFixed(2) }) });
    }
  };

  const shoot = async () => {
    if (!XsmFace) return;
    setBusy(true);
    lastShot.current = Date.now();
    let photo: CapturedPhoto | null = null;
    let keep = false;
    try {
      const raw = (await photoOutput.capturePhotoToFile({}, {})).filePath;
      const id = randomUUID();
      photo = { id, ...(await processPhoto(raw, id, expoPhotoIO, SCAN_PHOTO_POLICY)) };
      const analysis = await XsmFace.analyze(photo.localUri, true);
      const decision = scanDecision(analysis, templates, scannable.map((w) => w.id), rule, model.code);
      if (decision.kind === 'match') {
        keep = true;
        await save(decision.employeeId, photo, { ...decision.check, livenessPassed: true }, null);
      } else if (decision.kind === 'ambiguous') {
        keep = true;
        setPick({ photo, options: decision.options });
      } else if (decision.kind === 'unknown') {
        setBanner({ tone: 'warning', text: t('faceScan.unknown') });
      } else {
        setBanner({ tone: 'warning', text: decision.issues.map((i) => t(`faceTrial.issue.${i}`)).join(', ') });
      }
    } catch (e) {
      setBanner({ tone: 'warning', text: e instanceof Error ? e.message : String(e) });
    } finally {
      // Foto yang tidak dipakai untuk absen langsung dihapus.
      if (photo && !keep) expoPhotoIO.remove(photo.localUri);
      // Pekerja berikutnya (atau foto ulang) harus menoleh lagi.
      resetLiveness();
      lastShot.current = Date.now();
      setBusy(false);
    }
  };

  // Rana otomatis saat petunjuk wajah hijau.
  useEffect(() => {
    if (!faceReady || busy || pick || Date.now() - lastShot.current < COOLDOWN_MS) return;
    void shoot();
    // shoot memakai state terbaru saat dipanggil; dipicu hanya oleh perubahan petunjuk.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guide, liveness]);

  const choose = async (option: { employeeId: number; score: number } | null) => {
    const current = pick;
    setPick(null);
    if (!current) return;
    if (!option) {
      expoPhotoIO.remove(current.photo.localUri);
      return;
    }
    setBusy(true);
    try {
      await save(option.employeeId, current.photo, { ...pickedCheck(option, rule, model.code), livenessPassed: true }, PICK_REASON);
    } finally {
      lastShot.current = Date.now();
      setBusy(false);
    }
  };

  if (!permission.hasPermission) {
    return (
      <CenterMessage text={`${t('camera.permissionTitle')}\n${t('camera.permissionHint')}`}>
        {permission.canRequestPermission ? (
          <Button icon="camera" label={t('camera.allow')} onPress={() => void permission.requestPermission()} />
        ) : (
          <Button icon="cog" label={t('camera.openSettings')} onPress={() => void Linking.openSettings()} />
        )}
        <Button kind="outline" label={t('common.cancel')} onPress={() => onClose(done.length)} />
      </CenterMessage>
    );
  }
  if (!device) {
    return (
      <CenterMessage text={t('camera.noDevice')}>
        <Button kind="outline" label={t('common.cancel')} onPress={() => onClose(done.length)} />
      </CenterMessage>
    );
  }

  const hint = busy ? t('faceScan.checking') : scannable.length === 0 ? t('faceScan.allDone') : faceHint(guide, liveness);

  return (
    <View style={styles.root}>
      <Camera
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        device={device}
        isActive
        outputs={outputs}
        resizeMode="cover"
        onStarted={() => setReady(true)}
        onStopped={() => setReady(false)}
      />
      <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={() => onClose(done.length)} style={styles.roundBtn}>
          <Icon name="close" size={30} color={colors.onPrimary} />
        </Pressable>
        <Txt variant="large" style={styles.title} numberOfLines={2}>
          {t('faceScan.title')}
        </Txt>
        <View style={styles.roundBtn} />
      </View>
      {banner && (
        <View style={[styles.banner, { backgroundColor: banner.tone === 'success' ? colors.success : colors.warning }]} accessibilityRole="alert">
          <Txt style={[styles.bannerText, { color: banner.tone === 'success' ? colors.onPrimary : colors.onWarning }]}>{banner.text}</Txt>
        </View>
      )}
      <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.lg }]}>
        {pick ? (
          <>
            <Txt style={styles.light}>{t('faceScan.pick')}</Txt>
            <View style={styles.wrap}>
              {pick.options.map((o) => (
                <Chip key={o.employeeId} label={`${names.get(o.employeeId) ?? `#${o.employeeId}`} (${o.score.toFixed(2)})`} onPress={() => void choose(o)} />
              ))}
              <Chip label={t('faceScan.none')} onPress={() => void choose(null)} />
            </View>
          </>
        ) : (
          <Txt style={[styles.light, faceReady && !busy && { color: colors.success }]}>{hint}</Txt>
        )}
        <Txt style={styles.light}>
          {t('faceScan.progress', { done: done.length, left: scannable.length, unregistered: remaining.length - scannable.length })}
        </Txt>
        <Button icon="check" label={t('faceScan.finish')} onPress={() => onClose(done.length)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, gap: spacing.sm, backgroundColor: 'rgba(0,0,0,0.45)', paddingBottom: spacing.sm },
  title: { flex: 1, color: colors.onPrimary, fontWeight: '800', textAlign: 'center' },
  roundBtn: { width: touch.minSize, height: touch.minSize, alignItems: 'center', justifyContent: 'center' },
  banner: { margin: spacing.md, padding: spacing.md, borderRadius: 12 },
  bannerText: { fontWeight: '800', textAlign: 'center' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: spacing.sm, padding: spacing.md, backgroundColor: 'rgba(0,0,0,0.55)' },
  light: { color: colors.onPrimary, fontWeight: '700', textAlign: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'center' },
});
