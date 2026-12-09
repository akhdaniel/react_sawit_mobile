/**
 * Uji coba teknis verifikasi wajah (F1). Hanya ada di build uji (extra.faceTrial = true): peserta sukarela
 * didaftarkan dan diuji di HP ini saja, tanpa sinkron; hasilnya dibagikan sebagai CSV. Foto langsung dihapus
 * setelah data wajahnya dihitung.
 */
import * as Device from 'expo-device';
import { useState } from 'react';
import { Alert, Share, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Card, SectionTitle } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { ListRow } from '@/components/ListRow';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { Txt } from '@/components/Txt';
import { CameraCapture, type CapturedPhoto } from '@/features/camera/CameraCapture';
import { photoIssues, type FaceIssue } from '@/features/face/quality';
import { addParticipant, evaluateProbe, toCsv, UNKNOWN_PERSON, type TrialCondition, type TrialData, type TrialLog } from '@/features/face/trial';
import { clearTrial, loadTrial, saveTrial } from '@/features/face/trial-store';
import { t } from '@/i18n/id';
import { expoPhotoIO } from '@/lib/photo.expo';
import { spacing } from '@/theme';

import XsmFace from '../../../modules/xsm-face';

/** Jumlah pose per peserta saat pendaftaran uji coba. */
const ENROLL_POSES = 3;
const TIMES: TrialCondition['time'][] = ['pagi', 'siang', 'sore'];

const issueText = (issues: readonly string[]) => issues.map((i) => t(`faceTrial.issue.${i as FaceIssue}`)).join(', ');

export default function FaceTrialScreen() {
  const info = XsmFace?.modelInfo() ?? null;
  const [data, setData] = useState<TrialData>(() => loadTrial());
  const [capture, setCapture] = useState<'enroll' | 'test' | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Pendaftaran peserta
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [poses, setPoses] = useState<number[][]>([]);
  // Kondisi uji
  const [time, setTime] = useState<TrialCondition['time']>('pagi');
  const [helmet, setHelmet] = useState(false);
  const [note, setNote] = useState('');
  const [actual, setActual] = useState<string>(UNKNOWN_PERSON);
  const [last, setLast] = useState<TrialLog | null>(null);

  const persist = async (next: TrialData) => {
    setData(next);
    await saveTrial(next);
  };

  const onCaptured = async (photo: CapturedPhoto) => {
    const kind = capture;
    setCapture(null);
    if (!XsmFace || !kind) return;
    setBusy(true);
    setMessage(null);
    try {
      const analysis = await XsmFace.analyze(photo.localUri, true);
      const issues = photoIssues(analysis);
      if (kind === 'enroll') {
        if (issues.length > 0 || !analysis.embedding) {
          setMessage(t('faceTrial.retake', { issues: issueText(issues.length ? issues : ['no_landmarks']) }));
        } else {
          setPoses((p) => [...p, analysis.embedding!]);
        }
        return;
      }
      const base = {
        at: new Date().toISOString(),
        device: Device.modelName ?? '-',
        modelVersion: info?.version ?? '-',
        condition: { time, helmet, note: note.trim() },
        actualCode: actual,
        detectMs: analysis.detectMs,
        embedMs: analysis.embedMs,
        issues,
      };
      const log: TrialLog = analysis.embedding
        ? evaluateProbe(data, analysis.embedding, base)
        : { ...base, predictedCode: null, verdict: 'no_embedding', topScore: null, secondScore: null, actualScore: null };
      setLast(log);
      await persist({ ...data, logs: [...data.logs, log] });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      // Data uji coba hanya data wajah (vektor); fotonya tidak disimpan.
      expoPhotoIO.remove(photo.localUri);
      setBusy(false);
    }
  };

  const saveParticipant = async () => {
    try {
      const next = addParticipant(data, { code, name: name.trim(), embeddings: poses, createdAt: new Date().toISOString() });
      await persist(next);
      setCode('');
      setName('');
      setPoses([]);
      setMessage(t('faceTrial.saved'));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const exportCsv = () => {
    void Share.share({ title: t('faceTrial.title'), message: toCsv(data.logs) });
  };

  const clearAll = () => {
    Alert.alert(t('faceTrial.clear'), t('faceTrial.clearConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('faceTrial.clear'),
        style: 'destructive',
        onPress: () => {
          clearTrial();
          setData(loadTrial());
          setLast(null);
          setPoses([]);
        },
      },
    ]);
  };

  if (!XsmFace) {
    return (
      <Screen title={t('faceTrial.title')} back>
        <Txt>{t('faceTrial.unsupported')}</Txt>
      </Screen>
    );
  }

  return (
    <Screen title={t('faceTrial.title')} back>
      <Card>
        <ListRow icon="face-recognition" label={t('faceTrial.model')} value={info?.version ?? '-'} />
        <ListRow
          icon={info?.available ? 'check-circle' : 'alert-circle'}
          tone={info?.available ? 'success' : 'accent'}
          label={info?.available ? t('faceTrial.modelReady') : t('faceTrial.modelMissing')}
        />
        <ListRow icon="account-group" label={t('faceTrial.participants')} value={String(data.participants.length)} />
        <ListRow icon="table" label={t('faceTrial.logs')} value={String(data.logs.length)} last />
      </Card>
      <Txt>{t('faceTrial.privacy')}</Txt>
      {message && <Txt style={styles.message}>{message}</Txt>}

      <SectionTitle>{t('faceTrial.enrollTitle')}</SectionTitle>
      <Card padded>
        <TextField label={t('faceTrial.code')} value={code} onChangeText={setCode} autoCapitalize="characters" />
        <TextField label={t('faceTrial.name')} value={name} onChangeText={setName} />
        <Txt>{t('faceTrial.poses', { count: poses.length, total: ENROLL_POSES })}</Txt>
        <Button
          icon="camera"
          kind="outline"
          label={t('faceTrial.takePose')}
          busy={busy}
          disabled={!info?.available || poses.length >= ENROLL_POSES}
          onPress={() => setCapture('enroll')}
        />
        <Button
          icon="content-save"
          label={t('faceTrial.saveParticipant')}
          disabled={poses.length < ENROLL_POSES || !code.trim()}
          onPress={() => void saveParticipant()}
        />
      </Card>

      <SectionTitle>{t('faceTrial.testTitle')}</SectionTitle>
      <Card padded>
        <Txt>{t('faceTrial.actual')}</Txt>
        <View style={styles.wrap}>
          <Chip label={t('faceTrial.unknownPerson')} selected={actual === UNKNOWN_PERSON} onPress={() => setActual(UNKNOWN_PERSON)} />
          {data.participants.map((p) => (
            <Chip key={p.code} label={p.name ? `${p.code} ${p.name}` : p.code} selected={actual === p.code} onPress={() => setActual(p.code)} />
          ))}
        </View>
        <View style={styles.wrap}>
          {TIMES.map((x) => (
            <Chip key={x} label={t(`faceTrial.time.${x}`)} selected={time === x} onPress={() => setTime(x)} />
          ))}
          <Chip label={t('faceTrial.helmet')} selected={helmet} onPress={() => setHelmet((h) => !h)} />
        </View>
        <TextField label={t('faceTrial.note')} value={note} onChangeText={setNote} />
        <Button
          icon="camera-account"
          label={t('faceTrial.takeTest')}
          busy={busy}
          disabled={!info?.available || data.participants.length === 0}
          onPress={() => setCapture('test')}
        />
      </Card>

      {last && (
        <Card>
          <ListRow
            icon={last.verdict === 'match' ? 'check-circle' : 'close-circle'}
            tone={last.verdict === 'match' ? 'success' : 'accent'}
            label={t('faceTrial.result', { verdict: last.verdict, predicted: last.predictedCode ?? '-' })}
            description={t('faceTrial.scores', {
              top: last.topScore?.toFixed(3) ?? '-',
              actual: last.actualScore?.toFixed(3) ?? '-',
            })}
          />
          <ListRow
            icon="timer-outline"
            label={t('faceTrial.timing', { detect: last.detectMs, embed: last.embedMs })}
            description={last.issues.length ? issueText(last.issues) : undefined}
            last
          />
        </Card>
      )}

      <Button icon="share-variant" kind="outline" label={t('faceTrial.export')} disabled={data.logs.length === 0} onPress={exportCsv} />
      <Button icon="delete" kind="outline" label={t('faceTrial.clear')} onPress={clearAll} />

      <CameraCapture
        faceGuide
        visible={capture !== null}
        title={capture === 'enroll' ? t('faceTrial.takePose') : t('faceTrial.takeTest')}
        onCaptured={(p) => void onCaptured(p)}
        onCancel={() => setCapture(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  message: { fontWeight: '700' },
});
