import type { ImuSample, Riding, RidingContext, UserProfile, Vec3 } from './types';
import { RAD, dot, norm } from './math/quaternion';
import { median, movingAverage } from './signal';
import { horizontalBasis, phoneUp } from './phone';

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Probabilidade a priori de o corpo estar ao contrário quando não há calibração. */
const BODY_PRIOR = 0.1;

/**
 * Direção de marcha: o acelerómetro não mede velocidade constante, mas as remadas
 * empurram a prancha para a frente. Devolve o maior desvio (em g) da aceleração ao
 * longo do nose antes do pop: positivo = nose à frente.
 */
export function travelEvidence(board: ImuSample[], t0: number, t1: number): number {
  const win = board.filter((s) => s.t >= t0 && s.t <= t1);
  if (win.length < 10) return 0;
  const ax = movingAverage(
    win.map((s) => s.accel[0]),
    win.map((s) => s.t),
    0.25
  );
  const m = median(ax);
  let best = 0;
  for (const v of ax) if (Math.abs(v - m) > Math.abs(best)) best = v - m;
  return best;
}

/**
 * Ângulo entre o referencial horizontal da prancha e o do telemóvel, obtido alinhando
 * as acelerações horizontais que ambos sentem (remadas, curvas). Como o telemóvel está
 * preso ao corpo, este ângulo muda ~180° quando o skater anda em switch.
 */
export function relativeHeading(
  board: ImuSample[],
  phone: ImuSample[],
  t0: number,
  t1: number
): { nose: Vec3; quality: number } | null {
  const up = phoneUp(phone, t0, t1);
  if (!up) return null;
  const [e1, e2] = horizontalBasis(up);
  const bw = board.filter((s) => s.t >= t0 && s.t <= t1);
  const pw = phone.filter((s) => s.t >= t0 && s.t <= t1);
  if (bw.length < 20 || pw.length < 20) return null;

  const smooth = (vals: number[], times: number[]) => movingAverage(vals, times, 0.1);
  const bt = bw.map((s) => s.t);
  const pt = pw.map((s) => s.t);
  const bx = smooth(bw.map((s) => s.accel[0]), bt);
  const by = smooth(bw.map((s) => s.accel[1]), bt);
  const px = smooth(pw.map((s) => dot(s.accel, e1)), pt);
  const py = smooth(pw.map((s) => dot(s.accel, e2)), pt);

  // grelha comum a 50 Hz
  const grid: number[] = [];
  for (let t = t0 + 0.1; t <= t1 - 0.1; t += 0.02) grid.push(t);
  const sample = (times: number[], vals: number[]) => {
    let j = 0;
    return grid.map((t) => {
      while (j < times.length - 1 && times[j + 1] <= t) j++;
      return vals[j];
    });
  };
  const B = [sample(bt, bx), sample(bt, by)];
  const P = [sample(pt, px), sample(pt, py)];
  const center = (v: number[]) => {
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return v.map((x) => x - m);
  };
  const [b1, b2, p1, p2] = [center(B[0]), center(B[1]), center(P[0]), center(P[1])];
  let re = 0;
  let im = 0;
  let mag = 0;
  for (let i = 0; i < grid.length; i++) {
    re += b1[i] * p1[i] + b2[i] * p2[i];
    im += b1[i] * p2[i] - b2[i] * p1[i];
    mag += Math.hypot(b1[i], b2[i]) * Math.hypot(p1[i], p2[i]);
  }
  if (mag < 1e-9) return null;
  const alpha = Math.atan2(im, re);
  // direção do nose da prancha expressa no referencial do telemóvel (não depende da base e1/e2)
  const nose: Vec3 = [
    Math.cos(alpha) * e1[0] + Math.sin(alpha) * e2[0],
    Math.cos(alpha) * e1[1] + Math.sin(alpha) * e2[1],
    Math.cos(alpha) * e1[2] + Math.sin(alpha) * e2[2]
  ];
  return { nose, quality: Math.hypot(re, im) / mag };
}

/**
 * Calibração: gravar alguns segundos a andar normalmente (stance natural, nose à frente).
 * Devolve a direção do nose no referencial do telemóvel, a guardar no perfil, ou
 * null se os dados não chegarem (listas vazias, sem sobreposição no tempo, má qualidade).
 */
export function calibratePhoneMount(board: ImuSample[], phone: ImuSample[]): Vec3 | null {
  if (board.length === 0 || phone.length === 0) return null;
  const t0 = Math.max(board[0].t, phone[0].t);
  const t1 = Math.min(board[board.length - 1].t, phone[phone.length - 1].t);
  if (!(t1 > t0)) return null;
  const r = relativeHeading(board, phone, t0, t1);
  return r && r.quality > 0.3 ? r.nose : null;
}

export function buildContext(
  board: ImuSample[],
  phone: ImuSample[] | null,
  popT: number,
  profile: UserProfile
): RidingContext {
  const t0 = popT - 2.0;
  const t1 = popT - 0.15;
  const travel = travelEvidence(board, t0, t1);
  const tailFirst = clamp(1 - sigmoid(travel / 0.02), 0.02, 0.98);

  let bodyOpposite = BODY_PRIOR;
  let bodyEvidence: number | null = null;
  if (phone && phone.length > 0 && profile.phoneMountNose) {
    const rel = relativeHeading(board, phone, t0, t1);
    if (rel && rel.quality > 0.3) {
      const c = dot(rel.nose, profile.phoneMountNose) / (norm(rel.nose) * norm(profile.phoneMountNose));
      bodyEvidence = Math.acos(Math.max(-1, Math.min(1, c))) * RAD;
      bodyOpposite = clamp(sigmoid((bodyEvidence - 90) / 15), 0.02, 0.98);
    }
  }

  const probabilities: Record<Riding, number> = {
    regular: (1 - tailFirst) * (1 - bodyOpposite),
    fakie: tailFirst * (1 - bodyOpposite),
    switch: (1 - tailFirst) * bodyOpposite,
    reversed: tailFirst * bodyOpposite
  };
  return { probabilities, tailFirst, bodyOpposite, travelEvidence: travel, bodyEvidence };
}

export type { Vec3 };
