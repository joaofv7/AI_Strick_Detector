import type { ImuSample, Vec3 } from './types';
import { DEG, RAD, cross, dot, normalize, scale, sub } from './math/quaternion';
import { indexAt } from './signal';

/**
 * O telemóvel está no bolso em orientação desconhecida. A rotação do corpo é medida
 * à volta da vertical real: o "para cima" vem da média do acelerómetro antes do pop,
 * e a velocidade de yaw é a projeção do giroscópio nesse eixo.
 */
export function phoneUp(phone: ImuSample[], t0: number, t1: number): Vec3 | null {
  let sum: Vec3 = [0, 0, 0];
  let n = 0;
  for (const s of phone) {
    if (s.t < t0 || s.t > t1) continue;
    sum = [sum[0] + s.accel[0], sum[1] + s.accel[1], sum[2] + s.accel[2]];
    n++;
  }
  return n >= 5 ? normalize(sum) : null;
}

/**
 * true se o telemóvel tem dados em todo o intervalo [t0, t1], sem buracos maiores
 * do que maxGap. Sem isto, um stream que corta no pop dava body_z ≈ 0 "medido".
 */
export function phoneCovers(phone: ImuSample[], t0: number, t1: number, maxGap: number): boolean {
  if (phone.length === 0 || phone[0].t > t0 || phone[phone.length - 1].t < t1) return false;
  for (let i = 1; i < phone.length; i++) {
    if (phone[i].t < t0) continue;
    if (phone[i].t - phone[i - 1].t > maxGap) return false;
    if (phone[i - 1].t > t1) break;
  }
  return true;
}

export interface YawSeries {
  t: number[];
  yaw: number[];
}

export function bodyYawSeries(phone: ImuSample[], up: Vec3): YawSeries {
  const t: number[] = [];
  const yaw: number[] = [];
  let acc = 0;
  for (let i = 0; i < phone.length; i++) {
    if (i > 0) {
      const dt = phone[i].t - phone[i - 1].t;
      const w = (dot(phone[i].gyro, up) + dot(phone[i - 1].gyro, up)) / 2;
      acc += w * dt;
    }
    t.push(phone[i].t);
    yaw.push(acc);
  }
  return { t, yaw };
}

export function yawAt(series: YawSeries, time: number): number {
  const s = series.t;
  if (time <= s[0]) return series.yaw[0];
  if (time >= s[s.length - 1]) return series.yaw[s.length - 1];
  const i = indexAt(s.map((t) => ({ t })), time);
  const a = i - 1;
  const f = (time - s[a]) / (s[i] - s[a]);
  return series.yaw[a] + f * (series.yaw[i] - series.yaw[a]);
}

/** Base horizontal (e1, e2) no referencial do telemóvel, com e2 = up × e1. */
export function horizontalBasis(up: Vec3): [Vec3, Vec3] {
  const ref: Vec3 = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = normalize(sub(ref, scale(up, dot(ref, up))));
  return [e1, cross(up, e1)];
}

export { DEG, RAD };
