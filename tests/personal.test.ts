import { describe, expect, it } from 'vitest';
import { buildPersonalModel, classifyWindow, confirmedSample, defaultReference, type PersonalSample, type TrickFeatures } from '../src/index';
import { effectiveTarget } from '../src/personal';
import { createSession, simulateTrick } from '../sim/generator';

const ref = defaultReference();
const kickflip = ref.byId.get('kickflip')!;

const feat = (over: Partial<TrickFeatures>): TrickFeatures => ({
  mode: 'total_rotation', x: 360, y: 0, z: 0, y_peak: 30, body_z: 0,
  x_rewind: 0, maxG: 5, airTime: 0.5, contactTime: 0, bodyAvailable: true, ...over
});

describe('aprendizagem por skater', () => {
  it('guarda amostras normalizadas para base Regular (goofy é espelhado)', () => {
    const s = confirmedSample(feat({ x: -350, z: 10 }), 'kickflip', 'goofy', 'regular');
    expect(s.features.x).toBe(350);
    expect(s.features.z).toBe(-10);
  });

  it('só adapta depois de 5 amostras confirmadas', () => {
    const few = buildPersonalModel(Array.from({ length: 4 }, () => confirmedSample(feat({ y_peak: 55 }), 'kickflip', 'regular', 'regular')));
    expect(effectiveTarget(kickflip, few).target.y_peak).toBe(30);
  });

  it('desloca o alvo para o estilo do skater e aumenta a confiança', () => {
    // skater com pop muito alto (~60°) em vez dos 30° do catálogo
    const samples: PersonalSample[] = Array.from({ length: 30 }, (_, i) =>
      confirmedSample(feat({ x: 355 + (i % 5), y_peak: 58 + (i % 4) }), 'kickflip', 'regular', 'regular')
    );
    const model = buildPersonalModel(samples);
    const adapted = effectiveTarget(kickflip, model);
    expect(adapted.target.y_peak).toBeGreaterThan(50);
    expect(adapted.tol.x).toBeLessThan(kickflip.tolerance.x);

    const s = createSession(8, 'regular');
    const sim = simulateTrick({ ...kickflip, y_peak_pitch: 60 }, s);
    const before = classifyWindow(sim.board, sim.phone, { stance: 'regular' });
    const after = classifyWindow(sim.board, sim.phone, { stance: 'regular', personalSamples: samples });
    const pBefore = before.predictions.find((p) => p.baseTrickId === 'kickflip')?.probability ?? 0;
    const pAfter = after.predictions.find((p) => p.baseTrickId === 'kickflip')?.probability ?? 0;
    expect(before.predictions[0]?.distance ?? 99).toBeGreaterThan(after.predictions[0].distance);
    expect(pAfter).toBeGreaterThanOrEqual(pBefore);
  });
});

describe('aprendizagem por skater: casos limite', () => {
  it('amostras confirmadas com o id de uma variante (fakie_ollie) adaptam a manobra base', () => {
    const ollie = ref.byId.get('ollie')!;
    const samples = Array.from({ length: 20 }, () =>
      confirmedSample(feat({ x: 0, y_peak: ollie.y_peak_pitch + 20 }), 'fakie_ollie', 'regular', 'regular')
    );
    const model = buildPersonalModel(samples, ref);
    expect(model.has('ollie')).toBe(true);
    expect(effectiveTarget(ollie, model).target.y_peak).toBeGreaterThan(ollie.y_peak_pitch + 5);
  });

  it('amostras gravadas sem telemóvel não mexem no body_z', () => {
    const fs180 = ref.byId.get('frontside_180')!;
    const samples = Array.from({ length: 20 }, (_, i) =>
      confirmedSample(
        feat({ x: 0, z: fs180.board_angles.z + (i % 3), y_peak: fs180.y_peak_pitch, body_z: 0, bodyAvailable: false }),
        'frontside_180',
        'regular',
        'regular'
      )
    );
    expect(samples[0].bodyAvailable).toBe(false);
    const model = buildPersonalModel(samples, ref);
    const adapted = effectiveTarget(fs180, model);
    expect(adapted.target.body_z).toBe(fs180.phone_body_z);
    expect(adapted.tol.body_z).toBe(fs180.tolerance.body_z);
    // os outros eixos continuam a adaptar
    expect(adapted.tol.z).toBeLessThan(fs180.tolerance.z);

    // um FS 180 com telemóvel continua a ser reconhecido depois dessas amostras
    const sim = simulateTrick(fs180, createSession(21, 'regular'));
    const res = classifyWindow(sim.board, sim.phone, { stance: 'regular', personalSamples: samples });
    expect(res.predictions[0]?.baseTrickId).toBe('frontside_180');
  });
});
