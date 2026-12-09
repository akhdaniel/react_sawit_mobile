/**
 * Pendaftaran wajah pekerja kemandoran (H2): 3 pose dari kamera belakang, data wajah dihitung di HP, lalu dikirim
 * sebagai transaksi face_enrollment. Data wajah baru dipakai saat absen setelah disetujui HR estate di ERP.
 */
import { and, asc, eq } from 'drizzle-orm';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Card, SectionTitle } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { ListRow } from '@/components/ListRow';
import { Screen } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { useTableQuery } from '@/db/provider';
import { faceEnrollmentStates, faceModelForGang, type FaceEnrollmentState } from '@/db/repositories/face';
import { employee } from '@/db/schema';
import { useGangSelection } from '@/features/attendance/useGang';
import { CameraCapture, type CapturedPhoto } from '@/features/camera/CameraCapture';
import { enrollFace, type EnrollPose } from '@/features/face/enroll';
import { photoIssues, type FaceIssue } from '@/features/face/quality';
import { t } from '@/i18n/id';
import { expoPhotoIO } from '@/lib/photo.expo';
import { useServices } from '@/lib/services';
import { spacing } from '@/theme';

import XsmFace from '../../../modules/xsm-face';

type Employee = typeof employee.$inferSelect;

const POSES = ['front', 'left', 'right'] as const;
/** Ketajaman (variansi Laplacian) yang dianggap kualitas penuh. */
const FULL_SHARPNESS = 200;

const STATE_TONE: Record<FaceEnrollmentState, 'success' | 'accent' | 'danger' | 'primary'> = {
  enrolled: 'success',
  pending: 'primary',
  rejected: 'danger',
  no_consent: 'accent',
  none: 'accent',
};

export default function FaceEnrollScreen() {
  const services = useServices();
  const { db } = services;
  const info = XsmFace?.modelInfo() ?? null;
  const { gangs, selected, select } = useGangSelection();
  const model = useTableQuery(['estate', 'face_model', String(selected?.id)], () =>
    selected && info?.available ? faceModelForGang(db, selected.id, info.version) : null,
  );
  const members = useTableQuery(['employee', String(selected?.id)], () =>
    selected ? db.select().from(employee).where(and(eq(employee.gangId, selected.id), eq(employee.active, true))).orderBy(asc(employee.name)).all() : [],
  );
  const states = useTableQuery(['employee', 'face_template', 'face_enrollment', String(selected?.id)], () =>
    model ? faceEnrollmentStates(db, members.map((m) => m.id), model.code) : new Map<number, FaceEnrollmentState>(),
  );
  const [worker, setWorker] = useState<Employee | null>(null);
  const [poses, setPoses] = useState<EnrollPose[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [busy, setBusy] = useState(false);

  const discard = (list: EnrollPose[]) => list.forEach((p) => expoPhotoIO.remove(p.photo.localUri));

  const cancel = () => {
    discard(poses);
    setPoses([]);
    setWorker(null);
  };

  const start = (w: Employee) => {
    const state = states.get(w.id) ?? 'none';
    if (state === 'no_consent') {
      Alert.alert(t('faceEnroll.title'), t('faceEnroll.noConsent', { name: w.name }));
      return;
    }
    const begin = () => {
      discard(poses);
      setPoses([]);
      setWorker(w);
    };
    if (state === 'enrolled' || state === 'pending') {
      Alert.alert(t('faceEnroll.title'), t(`faceEnroll.redo.${state}`, { name: w.name }), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('faceEnroll.redoConfirm'), onPress: begin },
      ]);
    } else {
      begin();
    }
  };

  const onCaptured = async (photo: CapturedPhoto) => {
    setCapturing(false);
    if (!XsmFace) return;
    setBusy(true);
    try {
      const analysis = await XsmFace.analyze(photo.localUri, true);
      const issues = photoIssues(analysis);
      const face = analysis.faces[analysis.embeddedFace];
      if (issues.length > 0 || !analysis.embedding || !face) {
        expoPhotoIO.remove(photo.localUri);
        const list = (issues.length ? issues : ['no_landmarks']) as FaceIssue[];
        Alert.alert(t('faceEnroll.retakeTitle'), list.map((i) => t(`faceTrial.issue.${i}`)).join(', '));
        return;
      }
      setPoses((p) => [...p, { photo, embedding: analysis.embedding!, quality: Math.min(1, face.sharpness / FULL_SHARPNESS) }]);
    } catch (e) {
      expoPhotoIO.remove(photo.localUri);
      Alert.alert(t('faceEnroll.title'), e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!worker || !model) return;
    setBusy(true);
    try {
      enrollFace(db, await services.txContext(), { employeeId: worker.id, modelVersion: model.code, poses });
      Alert.alert(t('faceEnroll.title'), t('faceEnroll.sent', { name: worker.name }));
      setPoses([]);
      setWorker(null);
    } catch (e) {
      Alert.alert(t('faceEnroll.title'), e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!info?.available) {
    return (
      <Screen title={t('faceEnroll.title')} back>
        <Txt>{t('faceEnroll.unsupported')}</Txt>
      </Screen>
    );
  }

  return (
    <Screen title={t('faceEnroll.title')} back>
      {gangs.length > 1 && (
        <View style={styles.wrap}>
          {gangs.map((g) => (
            <Chip key={g.id} label={g.name} selected={g.id === selected?.id} onPress={() => select(g.id)} />
          ))}
        </View>
      )}
      {!model ? (
        <Txt>{t('faceEnroll.inactive')}</Txt>
      ) : worker ? (
        <Card padded>
          <Txt style={styles.bold}>{worker.name}</Txt>
          <Txt>{t('faceEnroll.progress', { count: poses.length, total: POSES.length })}</Txt>
          {poses.length < POSES.length && <Txt>{t(`faceEnroll.pose.${POSES[poses.length]!}`)}</Txt>}
          <Button
            icon="camera"
            kind="outline"
            label={t('faceEnroll.takePose')}
            busy={busy}
            disabled={poses.length >= POSES.length}
            onPress={() => setCapturing(true)}
          />
          <Button icon="send" label={t('faceEnroll.submit')} busy={busy} disabled={poses.length < POSES.length} onPress={() => void submit()} />
          <Button kind="outline" label={t('common.cancel')} onPress={cancel} />
        </Card>
      ) : (
        <>
          <Txt>{t('faceEnroll.hint')}</Txt>
          <SectionTitle>{t('faceEnroll.workers')}</SectionTitle>
          <Card>
            {members.map((m, i) => {
              const state = states.get(m.id) ?? 'none';
              return (
                <ListRow
                  key={m.id}
                  icon="face-recognition"
                  tone={STATE_TONE[state]}
                  label={m.name}
                  value={t(`faceEnroll.state.${state}`)}
                  last={i === members.length - 1}
                  onPress={() => start(m)}
                />
              );
            })}
          </Card>
        </>
      )}
      <CameraCapture
        faceGuide
        visible={capturing}
        title={worker ? `${worker.name} · ${t(`faceEnroll.pose.${POSES[Math.min(poses.length, POSES.length - 1)]!}`)}` : ''}
        onCaptured={(p) => void onCaptured(p)}
        onCancel={() => setCapturing(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  bold: { fontWeight: '700' },
});
