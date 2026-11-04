import type { ImuSample, Vec3 } from './types';
import { DEG, cross, norm, scale, sub } from './math/quaternion';

const G = 9.81;

/** Média móvel centrada com janela em segundos. */
export function movingAverage(values: number[], times: number[], windowS: number): number[] {
  const out = new Array<number>(values.length);
  let lo = 0;
  let hi = 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    while (hi < values.length && times[hi] <= times[i] + windowS / 2) sum += values[hi++];
    while (times[lo] < times[i] - windowS / 2) sum -= values[lo++];
    out[i] = sum / (hi - lo);
  }
  return out;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const mean = (v: number[]): number => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

/** Primeiro índice com t >= time (pesquisa binária). */
export function indexAt(samples: { t: number }[], time: number): number {
  let lo = 0;
  let hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t < time) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(lo, samples.length - 1);
}

/**
 * Remove a aceleração centrípeta/tangencial causada por o sensor não estar no centro
 * de rotação (ω×(ω×r) + α×r). Sem isto, num flip a ~1000°/s a prancha "parece" estar
 * a 0.6 g em vez de queda livre e a deteção do ar falha.
 */
export function compensateLeverArm(samples: ImuSample[], r: Vec3): ImuSample[] {
  if (r[0] === 0 && r[1] === 0 && r[2] === 0) return samples;
  return samples.map((s, i) => {
    const w: Vec3 = scale(s.gyro, DEG);
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const dt = next.t - prev.t;
    const alpha: Vec3 = dt > 0 ? scale(sub(scale(next.gyro, DEG), scale(prev.gyro, DEG)), 1 / dt) : [0, 0, 0];
    const lever = cross(w, cross(w, r));
    const tang = cross(alpha, r);
    const extra: Vec3 = scale([lever[0] + tang[0], lever[1] + tang[1], lever[2] + tang[2]], 1 / G);
    return { t: s.t, gyro: s.gyro, accel: sub(s.accel, extra) };
  });
}

export const accelMagnitude = (samples: ImuSample[]): number[] => samples.map((s) => norm(s.accel));

/** Percentagem de amostras em que algum eixo do giroscópio bateu no limite. */
export function saturationRatio(samples: ImuSample[], rangeDps: number): number {
  let n = 0;
  for (const s of samples) {
    if (Math.max(Math.abs(s.gyro[0]), Math.abs(s.gyro[1]), Math.abs(s.gyro[2])) >= rangeDps * 0.985) n++;
  }
  return samples.length ? n / samples.length : 0;
}
