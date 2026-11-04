import { describe, expect, it } from 'vitest';
import { classifyWindow, defaultReference, type Stance } from '../src/index';
import { accuracyByTrick, runCase } from '../sim/evaluate';
import { createSession, simulateCalibration } from '../sim/generator';

const ref = defaultReference();
const bases = ref.tricks.filter((t) => !t.riding);
const TRIPLES = ['triple_kickflip', 'triple_heelflip'];
const N = 12;

describe('acerto sobre dados simulados (±2000°/s, com telemóvel)', () => {
  const rows = accuracyByTrick(
    bases.filter((t) => !TRIPLES.includes(t.id)),
    N,
    (trick, i) => ({ trick, stance: (i % 2 ? 'goofy' : 'regular') as Stance, riding: 'regular', seed: 50_000 + i * 104_729 + trick.id.length })
  );
  for (const r of rows) {
    it(`${r.trick.id} ≥ 90%`, () => {
      expect(r.accuracy, [...r.confused.entries()].join('; ')).toBeGreaterThanOrEqual(0.9);
    });
  }
});

describe('triple flips e o limite do MPU-6050', () => {
  const triples = bases.filter((t) => TRIPLES.includes(t.id));

  it('com ±2000°/s o giroscópio satura e o motor avisa', () => {
    for (const trick of triples) {
      const out = runCase({ trick, stance: 'regular', riding: 'regular', seed: 77 });
      expect(out.result.warnings).toContain('gyro_saturated');
    }
  });

  it('com um sensor de ±4000°/s são classificados', () => {
    const rows = accuracyByTrick(triples, N, (trick, i) => ({
      trick,
      stance: (i % 2 ? 'goofy' : 'regular') as Stance,
      riding: 'regular',
      seed: 9_000 + i * 31,
      sim: { gyroRangeDps: 4000 }
    }));
    for (const r of rows) expect(r.accuracy).toBeGreaterThanOrEqual(0.9);
  });
});

describe('modos de deteção', () => {
  it('grinds e slides usam sustained_angle; manobras de ar usam total_rotation', () => {
    for (const trick of bases) {
      if (TRIPLES.includes(trick.id)) continue;
      const out = runCase({ trick, stance: 'regular', riding: 'regular', seed: 4242 });
      expect(out.result.mode, trick.id).toBe(trick.detection_mode);
    }
  });

  it('andar sem manobra não deteta nada', () => {
    const s = createSession(5, 'regular');
    const cal = simulateCalibration(s);
    const res = classifyWindow(cal.board, cal.phone, { stance: 'regular' });
    expect(res.detected).toBe(false);
    expect(res.reason).toBe('no_pop');
  });
});

describe('sem telemóvel', () => {
  it('pares que só diferem no corpo ficam ambíguos (Frontside 180 vs Frontside Pop Shuvit)', () => {
    const trick = ref.byId.get('frontside_180')!;
    const out = runCase({ trick, stance: 'regular', riding: 'regular', seed: 11, sim: { withPhone: false } });
    const top2 = out.result.predictions.slice(0, 2).map((p) => p.baseTrickId);
    expect(top2).toContain('frontside_180');
    expect(top2).toContain('frontside_pop_shuvit');
    expect(out.result.warnings).toContain('no_phone_data');
  });
});

describe('replay 3D', () => {
  it('gera ~60 frames/s e termina com o flip completo', () => {
    const out = runCase({ trick: ref.byId.get('kickflip')!, stance: 'regular', riding: 'regular', seed: 3 });
    const replay = out.result.replay;
    const span = replay.at(-1)!.t - replay[0].t;
    expect(replay.length / span).toBeGreaterThan(55);
    expect(replay.at(-1)!.euler.x).toBeGreaterThan(320);
    expect(replay.at(-1)!.euler.x).toBeLessThan(400);
  });
});
