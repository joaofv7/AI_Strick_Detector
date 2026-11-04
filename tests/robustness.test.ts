import { describe, expect, it } from 'vitest';
import { calibratePhoneMount, classifyWindow, defaultReference, type ImuSample } from '../src/index';
import { createSession, simulateCalibration, simulateTrick } from '../sim/generator';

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

describe('telemóvel que deixa de enviar dados', () => {
  const fs180 = ref.byId.get('frontside_180')!;
  const sim = simulateTrick(fs180, createSession(21, 'regular'));
  const cut = sim.phone.filter((s) => s.t < sim.truth.popT);

  it('não usa um body_z que não foi medido', () => {
    const res = classifyWindow(sim.board, cut, { stance: 'regular' });
    expect(res.features?.bodyAvailable).toBe(false);
    expect(res.warnings).toContain('phone_data_gap');
    // sem body_z, FS 180 e FS pop shuvit ficam ambíguos em vez de dar shuvit com confiança
    const ids = res.predictions.slice(0, 3).map((p) => p.baseTrickId);
    expect(ids).toContain('frontside_180');
  });

  it('com o stream completo continua a usar o body_z', () => {
    const res = classifyWindow(sim.board, sim.phone, { stance: 'regular' });
    expect(res.features?.bodyAvailable).toBe(true);
    expect(res.warnings).not.toContain('phone_data_gap');
    expect(res.predictions[0]?.baseTrickId).toBe('frontside_180');
  });
});

describe('calibratePhoneMount com dados insuficientes', () => {
  const cal = simulateCalibration(createSession(3, 'regular'));

  it('devolve null com listas vazias', () => {
    expect(calibratePhoneMount([], [])).toBeNull();
    expect(calibratePhoneMount(cal.board, [])).toBeNull();
    expect(calibratePhoneMount([], cal.phone)).toBeNull();
  });

  it('devolve null sem sobreposição no tempo', () => {
    const late = cal.phone.map((s) => ({ ...s, t: s.t + 1000 }));
    expect(calibratePhoneMount(cal.board, late)).toBeNull();
  });

  it('continua a calibrar com dados normais', () => {
    expect(calibratePhoneMount(cal.board, cal.phone)).not.toBeNull();
  });
});
