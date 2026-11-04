import type { DetectionMode, ImuSample } from './types';
import { accelMagnitude, movingAverage, median } from './signal';
import { norm } from './math/quaternion';

export const SEG = {
  impactG: 2.5,
  airborneG: 0.5,
  airborneMinS: 0.06,
  popToAirMaxS: 0.12,
  minContactS: 0.3,
  maxContactS: 3.0,
  vibrationRmsG: 0.15,
  contactMaxGyroDps: 150
};

interface Run {
  start: number;
  end: number;
  peak: number;
}

export interface Segmentation {
  mode: DetectionMode;
  popIdx: number;
  popT: number;
  /** aterragem final (no grind é a saída do obstáculo) */
  landIdx: number;
  landT: number;
  /** primeira aterragem: no grind é a entrada no obstáculo */
  firstLandIdx: number;
  contact?: { startIdx: number; endIdx: number };
  vibrationRms: number;
}

function runs(flags: boolean[], times: number[], mergeGapS: number, values?: number[]): Run[] {
  const out: Run[] = [];
  let cur: Run | null = null;
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue;
    if (cur && times[i] - times[cur.end] <= mergeGapS) {
      cur.end = i;
      if (values && values[i] > values[cur.peak]) cur.peak = i;
    } else {
      cur = { start: i, end: i, peak: i };
      out.push(cur);
    }
  }
  return out;
}

/**
 * Encontra pop → (contacto) → aterragem. O pop é um impacto (tail no chão) seguido
 * de queda livre. Se depois da primeira aterragem houver um contacto de 0.3–3 s com
 * vibração forte e uma nova saída para o ar, é um grind/slide.
 */
export function segment(samples: ImuSample[]): Segmentation | { error: string } {
  const t = samples.map((s) => s.t);
  const mag = accelMagnitude(samples);
  const smooth = movingAverage(mag, t, 0.02);
  const impacts = runs(mag.map((m) => m > SEG.impactG), t, 0.04, mag);
  // junta troços de ar separados por < 60 ms sem impacto (ex.: picos falsos quando o giroscópio satura)
  const airs = runs(smooth.map((m) => m < SEG.airborneG), t, 0.01)
    .reduce<Run[]>((acc, r) => {
      const prev = acc[acc.length - 1];
      const hit = prev && impacts.some((imp) => imp.start > prev.end && imp.start < r.start);
      if (prev && !hit && t[r.start] - t[prev.end] < 0.06) prev.end = r.end;
      else acc.push({ ...r });
      return acc;
    }, [])
    .filter(
    (r) => t[r.end] - t[r.start] >= SEG.airborneMinS
  );

  let pop: Run | undefined;
  let air1: Run | undefined;
  for (const imp of impacts) {
    const a = airs.find((r) => t[r.start] >= t[imp.start] && t[r.start] - t[imp.end] <= SEG.popToAirMaxS);
    if (a) {
      pop = imp;
      air1 = a;
      break;
    }
  }
  if (!pop || !air1) return { error: 'no_pop' };

  const land1 = impacts.find((r) => r.start > air1!.start);
  if (!land1) return { error: 'no_landing' };

  const low = movingAverage(mag, t, 0.05);
  const hf = mag.map((m, i) => m - low[i]);
  const base: Segmentation = {
    mode: 'total_rotation',
    popIdx: pop.peak,
    popT: t[pop.peak],
    landIdx: land1.peak,
    landT: t[land1.peak],
    firstLandIdx: land1.peak,
    vibrationRms: 0
  };

  const air2 = airs.find(
    (r) => t[r.start] - t[land1.end] >= SEG.minContactS && t[r.start] - t[land1.end] <= SEG.maxContactS
  );
  const land2 = air2 && impacts.find((r) => r.start > air2.start);
  if (!air2 || !land2) return base;

  const c0 = land1.end + 1;
  const c1 = air2.start - 1;
  // ignorar as pontas do contacto (impacto de entrada e saída)
  const pad = Math.max(1, Math.round((c1 - c0) * 0.1));
  const idx: number[] = [];
  for (let i = c0 + pad; i <= c1 - pad; i++) idx.push(i);
  if (idx.length < 5) return base;
  const rms = Math.sqrt(idx.reduce((acc, i) => acc + hf[i] * hf[i], 0) / idx.length);
  const gyroMed = median(idx.map((i) => norm(samples[i].gyro)));
  if (rms < SEG.vibrationRmsG || gyroMed > SEG.contactMaxGyroDps) return { ...base, vibrationRms: rms };

  return {
    mode: 'sustained_angle',
    popIdx: pop.peak,
    popT: t[pop.peak],
    landIdx: land2.peak,
    landT: t[land2.peak],
    firstLandIdx: land1.peak,
    contact: { startIdx: c0 + pad, endIdx: c1 - pad },
    vibrationRms: rms
  };
}
