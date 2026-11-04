import { describe, expect, it } from 'vitest';
import { classifyWindow, defaultReference, type ImuSample } from '../src/index';
import { createSession, simulateTrick } from '../sim/generator';

const ref = defaultReference();
const kickflip = ref.byId.get('kickflip')!;

const corrupt = (samples: ImuSample[], at: number): ImuSample[] =>
  samples.map((s, i) => (i === at ? { ...s, gyro: [NaN, s.gyro[1], s.gyro[2]] } : s));

describe('amostras inválidas (NaN)', () => {
  const sim = simulateTrick(kickflip, createSession(7, 'regular'));
  const popIdx = sim.board.findIndex((s) => s.t >= sim.truth.popT);
  const phonePopIdx = sim.phone.findIndex((s) => s.t >= sim.truth.popT);

  it('um NaN no telemóvel não estraga as probabilidades', () => {
    const res = classifyWindow(sim.board, corrupt(sim.phone, phonePopIdx), { stance: 'regular' });
    expect(res.detected).toBe(true);
    expect(res.warnings).toContain('invalid_samples_dropped');
    expect(Number.isFinite(res.unknownProbability)).toBe(true);
    for (const p of res.predictions) expect(Number.isFinite(p.probability)).toBe(true);
    expect(res.predictions[0]?.baseTrickId).toBe('kickflip');
  });

  it('um NaN na prancha antes do pop não faz no_pop', () => {
    const res = classifyWindow(corrupt(sim.board, popIdx - 100), sim.phone, { stance: 'regular' });
    expect(res.detected).toBe(true);
    expect(res.predictions[0]?.baseTrickId).toBe('kickflip');
  });
});
