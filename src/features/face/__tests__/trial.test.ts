import { addParticipant, evaluateProbe, parseTrial, toCsv, UNKNOWN_PERSON, emptyTrial } from '@/features/face/trial';

const base = {
  at: '2026-12-08T07:00:00Z',
  device: 'SM-A155F',
  modelVersion: 'sface-2021dec-int8',
  condition: { time: 'pagi' as const, helmet: true, note: 'teduh, "blok A"' },
  detectMs: 50,
  embedMs: 120,
  issues: [],
};

describe('uji coba wajah', () => {
  const data = addParticipant(
    addParticipant(emptyTrial(), { code: 'P01', name: 'Ani', embeddings: [[1, 0, 0]], createdAt: base.at }),
    { code: 'P02', name: 'Budi', embeddings: [[0, 1, 0]], createdAt: base.at },
  );

  it('peserta wajib berkode dan berdata wajah; kode sama menggantikan', () => {
    expect(() => addParticipant(data, { code: ' ', name: 'x', embeddings: [[1]], createdAt: base.at })).toThrow();
    expect(() => addParticipant(data, { code: 'P03', name: 'x', embeddings: [], createdAt: base.at })).toThrow();
    const replaced = addParticipant(data, { code: 'P01', name: 'Ani 2', embeddings: [[1, 1, 0]], createdAt: base.at });
    expect(replaced.participants.map((p) => p.name)).toEqual(['Budi', 'Ani 2']);
  });

  it('mencatat prediksi, skor peserta sebenarnya, dan orang tak terdaftar', () => {
    const hit = evaluateProbe(data, [0.98, 0.1, 0], { ...base, actualCode: 'P01' });
    expect(hit.predictedCode).toBe('P01');
    expect(hit.verdict).toBe('match');
    expect(hit.actualScore).toBeCloseTo(hit.topScore ?? 0);
    const stranger = evaluateProbe(data, [0, 0, 1], { ...base, actualCode: UNKNOWN_PERSON });
    expect(stranger.verdict).toBe('no_match');
    expect(stranger.actualScore).toBeNull();
  });

  it('CSV memakai header tetap dan meloloskan tanda kutip/koma', () => {
    const csv = toCsv([evaluateProbe(data, [0.98, 0.1, 0], { ...base, actualCode: 'P01' })]).split('\n');
    expect(csv[0]).toBe('at,device,model_version,time,helmet,note,actual,predicted,verdict,top_score,second_score,actual_score,detect_ms,embed_ms,issues');
    expect(csv[1]).toContain('"teduh, ""blok A"""');
    expect(csv[1]).toContain(',P01,P01,match,');
  });

  it('file rusak atau kosong menjadi data kosong', () => {
    expect(parseTrial(null)).toEqual(emptyTrial());
    expect(parseTrial('{rusak')).toEqual(emptyTrial());
  });
});
