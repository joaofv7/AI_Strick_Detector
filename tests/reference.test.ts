import { describe, expect, it } from 'vitest';
import raw from '../tricks_reference.json';
import { loadReference } from '../src/reference';
import { EulerTracker, eulerToQuat, quatToEuler, qFromRotationVector, qmul, DEG } from '../src/math/quaternion';

describe('tricks_reference.json', () => {
  const ref = loadReference();

  it('tem 54 manobras válidas com ids únicos', () => {
    expect(ref.tricks).toHaveLength(54);
    expect(ref.byId.size).toBe(54);
    expect(ref.version).toBe('1.1.0');
  });

  it('todas as tolerâncias têm os 5 eixos', () => {
    for (const t of ref.tricks) {
      expect(Object.keys(t.tolerance).sort()).toEqual(['body_z', 'x', 'y', 'y_peak', 'z']);
    }
  });

  it('liga as variantes fakie/switch à manobra base', () => {
    expect(ref.variants.get('ollie')?.fakie?.id).toBe('fakie_ollie');
    expect(ref.variants.get('ollie')?.switch?.id).toBe('switch_ollie');
    expect(ref.bases.total_rotation.find((t) => t.id === 'fakie_ollie')).toBeUndefined();
  });

  it('rejeita um catálogo mal formado', () => {
    const broken = structuredClone(raw) as { tricks: { tolerance: Record<string, number> }[] };
    delete broken.tricks[0].tolerance.body_z;
    expect(() => loadReference(broken)).toThrow();
  });
});

describe('quaternions e ângulos contínuos', () => {
  it('converte ida e volta', () => {
    for (const [psi, th, ph] of [[30, 20, -40], [-120, -60, 170], [10, 80, 5]]) {
      const e = quatToEuler(eulerToQuat(psi, th, ph));
      expect(e.psi).toBeCloseTo(psi, 6);
      expect(e.theta).toBeCloseTo(th, 6);
      expect(e.phi).toBeCloseTo(ph, 6);
    }
  });

  it('conta 720° num double flip integrado passo a passo', () => {
    let q = eulerToQuat(0, 0, 0);
    const tr = new EulerTracker();
    tr.update(q);
    for (let i = 0; i < 400; i++) {
      q = qmul(q, qFromRotationVector([1.8 * DEG, 0, 0]));
      tr.update(q);
    }
    expect(tr.phi).toBeCloseTo(720, 3);
  });

  it('atravessa a vertical sem perder a contagem (impossible: 360° em pitch)', () => {
    const tr = new EulerTracker();
    for (let th = 0; th <= 360; th += 1) tr.update(eulerToQuat(0, th, 0));
    expect(tr.theta).toBeCloseTo(360, 3);
    expect(Math.abs(tr.phi) % 360).toBeLessThan(1);
  });
});
