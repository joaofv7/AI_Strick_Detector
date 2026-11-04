import type { FeatureKey, Prediction, Riding, RidingContext, TrickFeatures, TrickRef, UserProfile } from './types';
import type { Reference } from './reference';
import { applySigns, ridingLabel, signsFor } from './stance';
import { buildPersonalModel, effectiveTarget, type PersonalModel } from './personal';

export const CLASSIFIER = {
  /** sigma = tolerância / 2, ou seja a tolerância do catálogo corresponde a 2 sigma */
  sigmaFraction: 0.5,
  /** Rejeita a manobra se algum eixo estiver mais longe do que isto × tolerância */
  gateFactor: 2,
  /** Distância² (em sigmas) a partir da qual "desconhecida" ganha */
  unknownD2: 20,
  rewindTol: 120,
  /** Hipóteses de riding com menos probabilidade do que isto são ignoradas */
  minRidingProb: 0.01
};

interface Scored {
  trick: TrickRef;
  base: TrickRef;
  riding: Riding;
  d2: number;
  score: number;
}

/**
 * Se o nose passou pela vertical, a mesma rotação pode ser descrita de duas formas
 * (yaw+180, 180-pitch, roll+180). Ex.: um dolphin flip (x 180, y -180) também se lê
 * como um 180 em z. Devolve as leituras equivalentes a testar.
 */
function equivalentReadings(f: TrickFeatures): TrickFeatures[] {
  if (f.mode !== 'total_rotation' || Math.abs(f.y_peak) < 80) return [f];
  const out = [f];
  for (const sx of [180, -180]) for (const sy of [180, -180]) for (const sz of [180, -180]) {
    out.push({ ...f, x: f.x + sx, y: sy - f.y, z: f.z + sz });
  }
  return out;
}

function distance(
  features: TrickFeatures,
  base: TrickRef,
  profile: UserProfile,
  riding: Riding,
  model: PersonalModel | null
): number | null {
  let best: number | null = null;
  for (const f of equivalentReadings(features)) {
    const d = distanceOne(f, base, profile, riding, model);
    if (d !== null && (best === null || d < best)) best = d;
  }
  return best;
}

function distanceOne(
  features: TrickFeatures,
  base: TrickRef,
  profile: UserProfile,
  riding: Riding,
  model: PersonalModel | null
): number | null {
  const { target, tol } = effectiveTarget(base, model);
  const expected = applySigns(target, signsFor(profile.stance, riding));
  const keys: FeatureKey[] = features.bodyAvailable ? ['x', 'y', 'z', 'y_peak', 'body_z'] : ['x', 'y', 'z', 'y_peak'];
  let d2 = 0;
  for (const k of keys) {
    const diff = features[k] - expected[k];
    // !(… <= …) também rejeita NaN, que passaria num teste com ">"
    if (!(Math.abs(diff) <= CLASSIFIER.gateFactor * tol[k])) return null;
    d2 += (diff / (tol[k] * CLASSIFIER.sigmaFraction)) ** 2;
  }
  if (features.mode === 'total_rotation') {
    const rewindTarget = base.special_pattern?.x_rewind ?? 0;
    const diff = features.x_rewind - rewindTarget;
    if (!(Math.abs(diff) <= CLASSIFIER.gateFactor * CLASSIFIER.rewindTol)) return null;
    d2 += (diff / (CLASSIFIER.rewindTol * CLASSIFIER.sigmaFraction)) ** 2;
  }
  return d2;
}

/**
 * Classificador de centro mais próximo com tolerâncias por eixo ("KNN ponderado"):
 * para cada hipótese de riding × manobra calcula a distância normalizada e converte
 * em probabilidade com exp(-d²/2) × P(riding). Inclui a classe "desconhecida".
 */
export function classifyFeatures(
  features: TrickFeatures,
  context: RidingContext,
  profile: UserProfile,
  reference: Reference,
  topN = 5
): { predictions: Prediction[]; unknownProbability: number } {
  const model = profile.personalSamples?.length ? buildPersonalModel(profile.personalSamples, reference) : null;
  const bases = reference.bases[features.mode];
  const scored: Scored[] = [];

  for (const riding of Object.keys(context.probabilities) as Riding[]) {
    const pr = context.probabilities[riding];
    if (pr < CLASSIFIER.minRidingProb) continue;
    for (const base of bases) {
      const d2 = distance(features, base, profile, riding, model);
      if (d2 === null) continue;
      const variant = riding === 'fakie' || riding === 'switch' ? reference.variants.get(base.id)?.[riding] : undefined;
      scored.push({ trick: variant ?? base, base, riding, d2, score: pr * Math.exp(-d2 / 2) });
    }
  }

  const unknownScore = Math.exp(-CLASSIFIER.unknownD2 / 2);
  const total = scored.reduce((a, s) => a + s.score, 0) + unknownScore;
  scored.sort((a, b) => b.score - a.score);

  const predictions: Prediction[] = scored.slice(0, topN).map((s) => ({
    trickId: s.trick.id,
    baseTrickId: s.base.id,
    name: s.trick === s.base ? `${ridingLabel(s.riding)}${s.base.name}` : s.trick.name,
    riding: s.riding,
    probability: s.score / total,
    distance: Math.sqrt(s.d2),
    difficulty: s.trick.difficulty,
    category: s.trick.category
  }));
  return { predictions, unknownProbability: unknownScore / total };
}
