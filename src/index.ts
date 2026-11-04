import type { ClassificationResult, EngineOptions, ImuSample, UserProfile, Vec3 } from './types';
import { DEFAULT_OPTIONS } from './types';
import { defaultReference, type Reference } from './reference';
import { compensateLeverArm, indexAt, saturationRatio } from './signal';
import { segment } from './segmentation';
import { trackOrientation } from './orientation';
import { extractFeatures } from './features';
import { buildContext } from './context';
import { classifyFeatures } from './classifier';
import { buildReplay } from './replay';

/**
 * Classifica uma janela de telemetria que contém UMA manobra.
 * @param board amostras do ESP32 (≥ 2 s antes do pop recomendados, para o contexto)
 * @param phone amostras do telemóvel no mesmo relógio (ou null)
 */
export function classifyWindow(
  board: ImuSample[],
  phone: ImuSample[] | null,
  profile: UserProfile,
  options: Partial<EngineOptions> = {},
  reference: Reference = defaultReference()
): ClassificationResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const empty = (reason: string, warnings: string[] = []): ClassificationResult => ({
    detected: false,
    reason,
    predictions: [],
    unknownProbability: 1,
    warnings,
    replay: []
  });
  if (board.length < 50) return empty('not_enough_samples');

  const comp = compensateLeverArm(board, opts.mountOffset);
  const seg = segment(comp);
  if ('error' in seg) return empty(seg.error);

  const warnings: string[] = [];
  const airSlice = comp.slice(seg.popIdx, seg.landIdx + 1);
  if (saturationRatio(airSlice, opts.gyroRangeDps) > 0.01) warnings.push('gyro_saturated');
  if (!phone || phone.length === 0) warnings.push('no_phone_data');
  if (profile.phoneMountNose === undefined) warnings.push('phone_not_calibrated');

  // orientação inicial a partir da gravidade, 0.5 s antes do pop
  const initStart = indexAt(comp, seg.popT - 2.2);
  const initEnd = indexAt(comp, seg.popT - 1.7);
  let acc: Vec3 = [0, 0, 0];
  for (let i = initStart; i <= initEnd; i++) acc = [acc[0] + comp[i].accel[0], acc[1] + comp[i].accel[1], acc[2] + comp[i].accel[2]];
  const track = trackOrientation(comp, initStart, acc);

  const features = extractFeatures(comp, phone, track, seg);
  const context = buildContext(comp, phone, seg.popT, profile);
  if (context.tailFirst > 0.2 && context.tailFirst < 0.8) warnings.push('travel_direction_uncertain');

  const { predictions, unknownProbability } = classifyFeatures(features, context, profile, reference, opts.topN);
  if (features.mode === 'sustained_angle' && predictions[0]?.category === 'grind_slide') {
    const t = reference.byId.get(predictions[0].baseTrickId);
    if (t?.obstacle_side_sensitive) warnings.push('obstacle_side_unknown');
  }

  return {
    detected: true,
    mode: features.mode,
    features,
    context,
    predictions,
    unknownProbability,
    warnings,
    replay: buildReplay(track, seg.popT, seg.landT, opts.replayHz),
    events: {
      popT: seg.popT,
      landT: seg.landT,
      contact: seg.contact ? [comp[seg.contact.startIdx].t, comp[seg.contact.endIdx].t] : undefined
    }
  };
}

export * from './types';
export { loadReference, defaultReference } from './reference';
export { calibratePhoneMount } from './context';
export { confirmedSample, buildPersonalModel } from './personal';
export { signsFor } from './stance';
