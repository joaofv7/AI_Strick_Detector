import type { FeatureVector, Riding, Stance, TrickRef } from './types';

export type SignVector = FeatureVector;

const IDENTITY: SignVector = { x: 1, y: 1, z: 1, y_peak: 1, body_z: 1 };
/** Espelho goofy/switch: X, Z e corpo invertem; Y nunca inverte. */
const MIRROR: SignVector = { x: -1, y: 1, z: -1, y_peak: 1, body_z: -1 };
/** Prancha virada (nose atrás): roda 180° em Z, por isso X e Y invertem, Z não. */
const REVERSED: SignVector = { x: -1, y: -1, z: 1, y_peak: -1, body_z: 1 };

const mul = (a: SignVector, b: SignVector): SignVector => ({
  x: a.x * b.x,
  y: a.y * b.y,
  z: a.z * b.z,
  y_peak: a.y_peak * b.y_peak,
  body_z: a.body_z * b.body_z
});

/**
 * Sinais a multiplicar pelos valores do catálogo (base Regular) para obter o que o
 * sensor da prancha deve ler. Fakie não muda sinais: os pés ficam no mesmo sítio.
 */
export function signsFor(stance: Stance, riding: Riding): SignVector {
  const stanceSigns = stance === 'goofy' ? MIRROR : IDENTITY;
  const ridingSigns = riding === 'switch' ? MIRROR : riding === 'reversed' ? REVERSED : IDENTITY;
  return mul(stanceSigns, ridingSigns);
}

export function trickTarget(trick: TrickRef): FeatureVector {
  return {
    x: trick.board_angles.x,
    y: trick.board_angles.y,
    z: trick.board_angles.z,
    y_peak: trick.y_peak_pitch,
    body_z: trick.phone_body_z
  };
}

/** Aplica os sinais (é a sua própria inversa, por isso serve também para normalizar). */
export function applySigns(v: FeatureVector, s: SignVector): FeatureVector {
  return {
    x: v.x * s.x,
    y: v.y * s.y,
    z: v.z * s.z,
    y_peak: v.y_peak * s.y_peak,
    body_z: v.body_z * s.body_z
  };
}

export function ridingLabel(riding: Riding): string {
  return riding === 'fakie' ? 'Fakie ' : riding === 'switch' ? 'Switch ' : '';
}
