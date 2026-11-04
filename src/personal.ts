import type { FeatureVector, PersonalSample, Riding, Stance, TrickFeatures, TrickRef } from './types';
import { FEATURE_KEYS } from './types';
import { applySigns, signsFor, trickTarget } from './stance';

/** Mínimo de amostras confirmadas antes de adaptar uma manobra ao skater. */
export const MIN_SAMPLES = 5;
/** Quantas amostras pesam tanto como o alvo teórico. */
const PRIOR_WEIGHT = 10;
/** A tolerância nunca encolhe abaixo desta fração da original. */
const MIN_TOL_FRACTION = 0.5;

export interface PersonalStats {
  n: number;
  mean: FeatureVector;
  std: FeatureVector;
}
export type PersonalModel = Map<string, PersonalStats>;

/**
 * Cria a amostra a guardar quando o skater CONFIRMA a manobra que fez. Nunca usar a
 * própria previsão como rótulo, senão o modelo reforça os seus erros.
 */
export function confirmedSample(
  features: TrickFeatures,
  trickId: string,
  stance: Stance,
  riding: Riding
): PersonalSample {
  const normalized = applySigns(
    { x: features.x, y: features.y, z: features.z, y_peak: features.y_peak, body_z: features.body_z },
    signsFor(stance, riding)
  );
  return { trickId, features: normalized, createdAt: new Date().toISOString() };
}

export function buildPersonalModel(samples: PersonalSample[] = []): PersonalModel {
  const groups = new Map<string, FeatureVector[]>();
  for (const s of samples) {
    const g = groups.get(s.trickId) ?? [];
    g.push(s.features);
    groups.set(s.trickId, g);
  }
  const model: PersonalModel = new Map();
  for (const [id, list] of groups) {
    const mean = {} as FeatureVector;
    const std = {} as FeatureVector;
    for (const k of FEATURE_KEYS) {
      const m = list.reduce((a, f) => a + f[k], 0) / list.length;
      const v = list.reduce((a, f) => a + (f[k] - m) ** 2, 0) / Math.max(1, list.length - 1);
      mean[k] = m;
      std[k] = Math.sqrt(v);
    }
    model.set(id, { n: list.length, mean, std });
  }
  return model;
}

/**
 * Alvo e tolerância efetivos (base Regular) para esta manobra e este skater:
 * mistura o valor teórico com a média do skater e aperta a tolerância até ao
 * desvio observado, sem passar do mínimo.
 */
export function effectiveTarget(trick: TrickRef, model: PersonalModel | null): { target: FeatureVector; tol: FeatureVector } {
  const target = trickTarget(trick);
  const tol = { ...trick.tolerance };
  const stats = model?.get(trick.id);
  if (!stats || stats.n < MIN_SAMPLES) return { target, tol };
  const w = stats.n / (stats.n + PRIOR_WEIGHT);
  for (const k of FEATURE_KEYS) {
    target[k] = (1 - w) * target[k] + w * stats.mean[k];
    const learned = Math.max(2.5 * stats.std[k], MIN_TOL_FRACTION * tol[k]);
    tol[k] = (1 - w) * tol[k] + w * Math.min(tol[k], learned);
  }
  return { target, tol };
}
