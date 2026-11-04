import { describe, expect, it } from 'vitest';
import { classifyWindow, defaultReference, signsFor, type Riding } from '../src/index';
import { runCase } from '../sim/evaluate';
import { createSession, simulateTrick } from '../sim/generator';

const ref = defaultReference();
const kickflip = ref.byId.get('kickflip')!;
const heelflip = ref.byId.get('heelflip')!;

describe('regra de inversão Regular / Goofy', () => {
  it('Y nunca inverte; X, Z e corpo invertem em goofy', () => {
    expect(signsFor('goofy', 'regular')).toEqual({ x: -1, y: 1, z: -1, y_peak: 1, body_z: -1 });
    expect(signsFor('regular', 'regular')).toEqual({ x: 1, y: 1, z: 1, y_peak: 1, body_z: 1 });
  });

  it('kickflip e heelflip nunca se confundem quando a stance é conhecida', () => {
    for (const stance of ['regular', 'goofy'] as const) {
      for (let i = 0; i < 15; i++) {
        expect(runCase({ trick: kickflip, stance, riding: 'regular', seed: 300 + i }).result.predictions[0].baseTrickId).toBe('kickflip');
        expect(runCase({ trick: heelflip, stance, riding: 'regular', seed: 600 + i }).result.predictions[0].baseTrickId).toBe('heelflip');
      }
    }
  });

  it('um goofy registado como regular vê o kickflip como heelflip (prova de que a regra é precisa)', () => {
    const s = createSession(21, 'goofy');
    const sim = simulateTrick(kickflip, s);
    const res = classifyWindow(sim.board, null, { stance: 'regular' });
    expect(res.predictions[0].baseTrickId).toBe('heelflip');
  });
});

describe('deteção automática de fakie / switch', () => {
  const cases: [string, Riding, string][] = [
    ['kickflip', 'fakie', 'kickflip'],
    ['kickflip', 'switch', 'kickflip'],
    ['frontside_180', 'switch', 'frontside_180'],
    ['ollie', 'fakie', 'fakie_ollie'],
    ['ollie', 'switch', 'switch_ollie'],
    ['tre_flip', 'reversed', 'tre_flip']
  ];
  for (const [id, riding, expectedId] of cases) {
    it(`${id} em ${riding} → ${expectedId} (${riding})`, () => {
      let ok = 0;
      for (let i = 0; i < 10; i++) {
        const out = runCase({ trick: ref.byId.get(id)!, stance: i % 2 ? 'goofy' : 'regular', riding, seed: 900 + i * 13 });
        const top = out.result.predictions[0];
        if (top.trickId === expectedId && top.riding === riding) ok++;
      }
      expect(ok).toBeGreaterThanOrEqual(9);
    });
  }

  it('sem calibração do telemóvel o motor avisa', () => {
    const out = runCase({ trick: kickflip, stance: 'regular', riding: 'switch', seed: 5, calibrate: false });
    expect(out.result.warnings).toContain('phone_not_calibrated');
  });
});
