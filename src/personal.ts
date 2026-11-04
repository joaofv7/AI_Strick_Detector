import type { FeatureVector, PersonalSample, Riding, Stance, TrickFeatures, TrickRef } from './types';
import { FEATURE_KEYS } from './types';
import { applySigns, signsFor, trickTarget } from './stance';
import type { Reference } from './reference';

/** Mínimo de amostras confirmadas antes de adaptar uma manobra ao skater. */
export const MIN_SAMPLES = 5;
/** Quantas amostras pesam tanto como o alvo teórico. */
const PRIOR_WEIGHT = 10;
/** A tolerância nunca encolhe abaixo desta fração da original. */
const MIN_TOL_FRACTION = 0.5;

export interface PersonalStats {
  n: number;
  /** Amostras usadas em cada eixo (body_z só conta as que tinham telemóvel). */
  counts: FeatureVector;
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
  return {
    trickId,
    features: normalized,
    bodyAvailable: features.bodyAvailable,
    createdAt: new Date().toISOString()
  };
}

/**
 * Agrupa as amostras confirmadas por manobra base. Com `reference`, os ids de
 * variantes (ex.: fakie_ollie) são juntos à base (ollie), que é o que o
 * classificador procura. O body_z só usa amostras gravadas com telemóvel.
 */
export function buildPersonalModel(samples: PersonalSample[] = [], reference?: Reference): PersonalModel {
  const groups = new Map<string, PersonalSample[]>();
  for (const s of samples) {
    const id = reference?.byId.get(s.trickId)?.base ?? s.trickId;
    const g = groups.get(id) ?? [];
    g.push(s);
    groups.set(id, g);
  }
  const model: PersonalModel = new Map();
  for (const [id, group] of groups) {
    const mean = {} as FeatureVector;
    const std = {} as FeatureVector;
    const counts = {} as FeatureVector;
    for (const k of FEATURE_KEYS) {
      // amostras antigas sem o campo contam como tendo telemóvel
      const values = group
        .filter((s) => k !== 'body_z' || s.bodyAvailable !== false)
        .map((s) => s.features[k])
        .filter(Number.isFinite);
      const m = values.length ? values.reduce((a, v) => a + v, 0) / values.length : 0;
      const v = values.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, values.length - 1);
      counts[k] = values.length;
      mean[k] = m;
      std[k] = Math.sqrt(v);
    }
    model.set(id, { n: group.length, counts, mean, std });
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
  for (const k of FEATURE_KEYS) {
    const n = stats.counts[k];
    if (n < MIN_SAMPLES) continue;
    const w = n / (n + PRIOR_WEIGHT);
    target[k] = (1 - w) * target[k] + w * stats.mean[k];
    const learned = Math.max(2.5 * stats.std[k], MIN_TOL_FRACTION * tol[k]);
    tol[k] = (1 - w) * tol[k] + w * Math.min(tol[k], learned);
  }
  return { target, tol };
}
