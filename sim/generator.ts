/**
 * Simulador de telemetria do S-trick. Gera o que o ESP32 (prancha) e o telemóvel
 * (bolso) leriam numa manobra: giroscópio em °/s e acelerómetro em g, com ruído,
 * bias, saturação do sensor, vibração nos grinds e variação de estilo do skater.
 *
 * A física: a orientação da prancha é descrita por yaw (shuvit), pitch e roll (flip);
 * o giroscópio é derivado da orientação e o acelerómetro mede força específica
 * (gravidade + aceleração linear; ~0 g no ar) mais o efeito de braço do sensor.
 */
import type { ImuSample, Quat, Riding, Stance, TrickRef, Vec3 } from '../src/types';
import {
  DEG,
  RAD,
  cross,
  eulerToQuat,
  qFromAxisAngle,
  qRotateInv,
  qToRotationVector,
  qconj,
  qmul,
  scale
} from '../src/math/quaternion';
import { signsFor, trickTarget } from '../src/stance';
import { Rng } from './random';

export interface SimSession {
  seed: number;
  stance: Stance;
  rng: Rng;
  /** orientação fixa do telemóvel no bolso (corpo → telemóvel) */
  pocket: Quat;
  /** para onde o corpo está virado face ao nose, na stance natural */
  facingDeg: number;
}

export interface SimOptions {
  riding: Riding;
  fs: number;
  phoneFs: number;
  gyroRangeDps: number;
  accelRangeG: number;
  mountOffset: Vec3;
  withPhone: boolean;
  /** multiplica todas as variações de estilo/ruído (1 = realista) */
  variability: number;
}

export const DEFAULT_SIM: SimOptions = {
  riding: 'regular',
  fs: 400,
  phoneFs: 100,
  gyroRangeDps: 2000,
  accelRangeG: 16,
  mountOffset: [0, 0, -0.02],
  withPhone: true,
  variability: 1
};

export interface SimTruth {
  trickId: string;
  stance: Stance;
  riding: Riding;
  popT: number;
  landT: number;
  actual: { x: number; y: number; z: number; y_peak: number; body_z: number };
}

export interface SimResult {
  board: ImuSample[];
  phone: ImuSample[];
  truth: SimTruth;
}

export function createSession(seed: number, stance: Stance = 'regular'): SimSession {
  const rng = new Rng(seed);
  const axis: Vec3 = [rng.gauss(), rng.gauss(), rng.gauss()];
  const pocket = qFromAxisAngle(axis, rng.uniform(0, Math.PI));
  return { seed, stance, rng, pocket, facingDeg: stance === 'regular' ? 90 : -90 };
}

// ---------- perfis de movimento ----------

/** Perfil de rotação: velocidade em trapézio suave (pico ≈ 1.25× a média). */
function rotationProfile(u: number, u0 = 0.06, u1 = 0.88, ramp = 0.2): number {
  if (u <= u0) return 0;
  if (u >= u1) return 1;
  const s = (u - u0) / (u1 - u0);
  const r = ramp;
  const area = 1 - r; // área da velocidade normalizada (rampas de cosseno contam metade)
  let integral: number;
  if (s < r) integral = (s - (r / Math.PI) * Math.sin((Math.PI * s) / r)) / 2;
  else if (s < 1 - r) integral = r / 2 + (s - r);
  else {
    const q = s - (1 - r);
    integral = r / 2 + (1 - 2 * r) + (q + (r / Math.PI) * Math.sin((Math.PI * q) / r)) / 2;
  }
  return integral / area;
}

/** Pico de pitch do pop: sobe até 1 em `peak`, volta a 0 em `end`. */
function popBump(u: number, peak: number, end: number): number {
  if (u <= 0) return 0;
  if (u < peak) return Math.sin((Math.PI / 2) * (u / peak));
  if (u < end) return Math.cos((Math.PI / 2) * ((u - peak) / (end - peak))) ** 2;
  return 0;
}

const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const gaussPulse = (t: number, c: number, sigma: number) => Math.exp(-0.5 * ((t - c) / sigma) ** 2);
const clip = (v: number, r: number) => Math.max(-r, Math.min(r, v));
const roundToFlat = (theta: number, phi: number): [number, number] => {
  let th = 180 * Math.round(theta / 180);
  let ph = 180 * Math.round(phi / 180);
  if (((Math.round(th / 180) + Math.round(ph / 180)) & 1) === 1) {
    ph = phi > ph ? ph + 180 : ph - 180;
  }
  return [th, ph];
};

type Phase = 'ground' | 'air' | 'contact';

interface Motion {
  euler(t: number): [number, number, number]; // psi, theta, phi
  phase(t: number): Phase;
  linAccel(t: number): Vec3; // aceleração linear no mundo (g), só no chão
  impulses: { t: number; amp: number; sigma: number }[];
  bodyYaw(t: number): number;
  duration: number;
}

// ---------- geração ----------

function buildMotion(trick: TrickRef | null, session: SimSession, opts: SimOptions, preS: number): {
  motion: Motion;
  truth: Omit<SimTruth, 'trickId'>;
} {
  const rng = session.rng;
  const v = opts.variability;
  const signs = signsFor(session.stance, opts.riding);
  const travel = opts.riding === 'fakie' || opts.riding === 'reversed' ? -1 : 1;

  // remadas e curvas antes do pop
  const carveA = rng.uniform(3, 7);
  const carveF = rng.uniform(0.3, 0.6);
  const carvePh = rng.uniform(0, 2 * Math.PI);
  const latA = rng.uniform(0.03, 0.07);
  const latPh = rng.uniform(0, 2 * Math.PI);
  const pushes = [
    { c: preS - rng.uniform(0.6, 1.0), amp: rng.uniform(0.12, 0.25), s: rng.uniform(0.1, 0.15) },
    { c: preS - rng.uniform(1.4, 2.0), amp: rng.uniform(0.1, 0.22), s: rng.uniform(0.1, 0.15) }
  ];
  const carve = (t: number) => carveA * Math.sin(2 * Math.PI * carveF * t + carvePh);
  const groundAccel = (t: number, psi: number, withPush: boolean): Vec3 => {
    let fwd = -0.015;
    if (withPush) for (const p of pushes) fwd += p.amp * gaussPulse(t, p.c, p.s);
    fwd *= travel;
    const lat = latA * Math.sin(2 * Math.PI * carveF * t + latPh);
    const c = Math.cos(psi * DEG);
    const s = Math.sin(psi * DEG);
    return [fwd * c - lat * s, fwd * s + lat * c, 0];
  };

  const tPop = preS;
  const facing = session.facingDeg + (opts.riding === 'switch' || opts.riding === 'reversed' ? 180 : 0);

  if (!trick) {
    const dur = preS;
    return {
      motion: {
        euler: (t) => [carve(t), 0, 0],
        phase: () => 'ground',
        linAccel: (t) => groundAccel(t, carve(t), true),
        impulses: [],
        bodyYaw: (t) => carve(t) + facing,
        duration: dur
      },
      truth: { stance: session.stance, riding: opts.riding, popT: NaN, landT: NaN, actual: { x: 0, y: 0, z: 0, y_peak: 0, body_z: 0 } }
    };
  }

  const tgt = trickTarget(trick);
  const jitter = (val: number, sd: number, sdZero: number) => val + rng.gauss(val === 0 ? sdZero * v : sd * v);
  // num grind o ângulo de encaixe é mais consistente do que uma rotação no ar
  const isGrind = trick.detection_mode === 'sustained_angle';
  const rotSd = isGrind ? 5 : 10;
  const X = jitter(tgt.x * signs.x, rotSd, isGrind ? 3 : 4);
  const Y = jitter(tgt.y * signs.y, isGrind ? 4 : 8, 3);
  const Z = jitter(tgt.z * signs.z, rotSd, isGrind ? 3 : 4);
  const rewind = (trick.special_pattern?.x_rewind ?? 0) * signs.x * (1 + rng.gauss(0.1 * v));
  const P = tgt.y_peak * signs.y_peak * (1 + rng.gauss(0.08 * v)) + rng.gauss(3 * v);
  const B = jitter(tgt.body_z * signs.body_z, 12, 6);
  const psi0 = carve(tPop);

  if (trick.detection_mode === 'total_rotation') {
    const T = Math.min(0.8, 0.42 + (0.08 * (Math.abs(X) + Math.abs(Z))) / 360) * rng.uniform(0.95, 1.1);
    const tLand = tPop + T;
    const usesBump = Math.abs(Y) < 180;
    const air = (u: number): [number, number, number] => {
      const S = rotationProfile(u);
      const b = usesBump ? popBump(u, 0.12, 0.55) : 0;
      // hospital flip: meio flip e volta para trás (rewind/2 para cada lado)
      const back = (rewind / 2) * Math.sin(Math.PI * S);
      return [psi0 + Z * S, Y * S * (1 - b) + P * b, X * S + back];
    };
    const land = air(1);
    const [thF, phF] = roundToFlat(land[1], land[2]);
    const after = (t: number): [number, number, number] => {
      const k = smooth((t - tLand) / 0.08);
      return [land[0] + carve(t) - carve(tLand), land[1] + (thF - land[1]) * k, land[2] + (phF - land[2]) * k];
    };
    const bodyStart = tPop - 0.05;
    const bodyEnd = tLand + 0.1;
    return {
      motion: {
        euler: (t) => (t < tPop ? [carve(t), 0, 0] : t < tLand ? air((t - tPop) / T) : after(t)),
        phase: (t) => (t >= tPop && t < tLand ? 'air' : 'ground'),
        linAccel: (t) => groundAccel(t, carve(t), t < tPop),
        impulses: [
          { t: tPop, amp: rng.uniform(3.8, 5.5), sigma: 0.006 },
          { t: tLand, amp: rng.uniform(4, 6.5), sigma: 0.008 }
        ],
        bodyYaw: (t) => carve(t) + facing + B * rotationProfile((t - bodyStart) / (bodyEnd - bodyStart), 0, 1),
        duration: tLand + 0.7
      },
      truth: { stance: session.stance, riding: opts.riding, popT: tPop, landT: tLand, actual: { x: X, y: Y, z: Z, y_peak: P, body_z: B } }
    };
  }

  // grind / slide
  const T1 = rng.uniform(0.22, 0.3);
  const C = rng.uniform(0.6, 1.2);
  const T2 = rng.uniform(0.22, 0.3);
  const tIn = tPop + T1;
  const tOut = tIn + C;
  const tLand = tOut + T2;
  const wob = [rng.uniform(0, 6), rng.uniform(0, 6), rng.uniform(0, 6)];
  const entry = (u: number): [number, number, number] => {
    const S = rotationProfile(u, 0.05, 0.9, 0.3);
    const b = popBump(u, 0.3, 0.9);
    return [psi0 + Z * S, Y * S * (1 - b) + P * b, X * S];
  };
  const lock = (t: number): [number, number, number] => [
    psi0 + Z + 2 * Math.sin(3.1 * t + wob[0]),
    Y + 1.5 * Math.sin(4.3 * t + wob[1]),
    X + 1.5 * Math.sin(5.7 * t + wob[2])
  ];
  const exit = (u: number): [number, number, number] => {
    const S = rotationProfile(u, 0.05, 0.9, 0.3);
    const l = lock(tOut);
    return [l[0] + (psi0 - l[0]) * S, l[1] * (1 - S), l[2] * (1 - S)];
  };
  const bodyEntry = (t: number) => B * rotationProfile((t - tPop) / T1, 0, 1);
  const bodyExit = (t: number) => B * (1 - rotationProfile((t - tOut) / T2, 0, 1));
  return {
    motion: {
      euler: (t) =>
        t < tPop
          ? [carve(t), 0, 0]
          : t < tIn
            ? entry((t - tPop) / T1)
            : t < tOut
              ? lock(t)
              : t < tLand
                ? exit((t - tOut) / T2)
                : [psi0 + carve(t) - carve(tLand), 0, 0],
      phase: (t) => (t < tPop || t >= tLand ? 'ground' : t < tIn || t >= tOut ? 'air' : 'contact'),
      linAccel: (t) => groundAccel(t, carve(t), t < tPop),
      impulses: [
        { t: tPop, amp: rng.uniform(3.8, 5.5), sigma: 0.006 },
        { t: tIn, amp: rng.uniform(3, 4.5), sigma: 0.008 },
        { t: tLand, amp: rng.uniform(4, 6), sigma: 0.008 }
      ],
      bodyYaw: (t) => carve(t) + facing + (t < tIn ? bodyEntry(t) : t < tOut ? B : bodyExit(t)),
      duration: tLand + 0.7
    },
    truth: { stance: session.stance, riding: opts.riding, popT: tPop, landT: tLand, actual: { x: X, y: Y, z: Z, y_peak: P, body_z: B } }
  };
}

function renderBoard(m: Motion, session: SimSession, opts: SimOptions): ImuSample[] {
  const rng = session.rng;
  const v = opts.variability;
  const dt = 1 / opts.fs;
  const n = Math.floor(m.duration * opts.fs);
  const times = Array.from({ length: n + 1 }, (_, i) => i * dt);
  const qs = times.map((t) => {
    const [psi, th, ph] = m.euler(t);
    return eulerToQuat(psi, th, ph);
  });
  const omega: Vec3[] = qs.map((q, i) => {
    const nq = qs[Math.min(i + 1, n)];
    if (i === n) return [0, 0, 0];
    return scale(qToRotationVector(qmul(qconj(q), nq)), 1 / dt); // rad/s, referencial da prancha
  });
  omega[n] = omega[n - 1];
  const bias: Vec3 = [rng.gauss(1 * v), rng.gauss(1 * v), rng.gauss(1 * v)];
  const r = opts.mountOffset;
  const out: ImuSample[] = [];
  for (let i = 0; i <= n; i++) {
    const t = times[i];
    const q = qs[i];
    const w = omega[i];
    const phase = m.phase(t);
    let f: Vec3;
    if (phase === 'air') f = [0, 0, 0];
    else {
      const a = m.linAccel(t);
      f = qRotateInv(q, [a[0], a[1], 1 + a[2]]);
    }
    if (phase === 'contact') {
      // atrito no ferro/madeira: vibração forte de alta frequência
      f = [f[0] + rng.gauss(0.3), f[1] + rng.gauss(0.3), f[2] + rng.gauss(0.35) + 0.2 * Math.sin(2 * Math.PI * 90 * t)];
    } else {
      const noise = phase === 'ground' ? 0.04 : 0.03;
      f = [f[0] + rng.gauss(noise), f[1] + rng.gauss(noise), f[2] + rng.gauss(noise)];
    }
    for (const imp of m.impulses) {
      const g = imp.amp * gaussPulse(t, imp.t, imp.sigma);
      if (g > 1e-4) f = [f[0] - 0.3 * g, f[1], f[2] + g];
    }
    // braço do sensor (não está no centro de rotação)
    const wPrev = omega[Math.max(0, i - 1)];
    const wNext = omega[Math.min(n, i + 1)];
    const alpha = scale([wNext[0] - wPrev[0], wNext[1] - wPrev[1], wNext[2] - wPrev[2]], 1 / (2 * dt));
    const lever = cross(w, cross(w, r));
    const tang = cross(alpha, r);
    f = [f[0] + (lever[0] + tang[0]) / 9.81, f[1] + (lever[1] + tang[1]) / 9.81, f[2] + (lever[2] + tang[2]) / 9.81];

    const gyro: Vec3 = [0, 1, 2].map((k) => clip(w[k] * RAD + bias[k] + rng.gauss(0.6), opts.gyroRangeDps)) as Vec3;
    const accel: Vec3 = [0, 1, 2].map((k) => clip(f[k], opts.accelRangeG)) as Vec3;
    out.push({ t: Math.round(t * 1e5) / 1e5, gyro, accel });
  }
  return out;
}

function renderPhone(m: Motion, session: SimSession, opts: SimOptions, popT: number, landT: number): ImuSample[] {
  const rng = session.rng;
  const dt = 1 / opts.phoneFs;
  const n = Math.floor(m.duration * opts.phoneFs);
  const clockOffset = rng.gauss(0.02);
  const qAt = (t: number) => qmul(qFromAxisAngle([0, 0, 1], m.bodyYaw(t) * DEG), session.pocket);
  const bias: Vec3 = [rng.gauss(0.3), rng.gauss(0.3), rng.gauss(0.3)];
  const out: ImuSample[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i * dt;
    const q = qAt(t);
    const w = scale(qToRotationVector(qmul(qconj(q), qAt(t + dt))), 1 / dt);
    const inAir = !Number.isNaN(popT) && t > popT + 0.05 && t < landT - 0.05;
    let fw: Vec3;
    if (inAir) fw = [0, 0, 0.3];
    else {
      const a = m.linAccel(t);
      fw = [a[0], a[1], 1 + a[2]];
    }
    if (!Number.isNaN(landT)) fw = [fw[0], fw[1], fw[2] + 1.5 * gaussPulse(t, landT + 0.03, 0.02)];
    const f = qRotateInv(q, fw);
    out.push({
      t: Math.round((t + clockOffset) * 1e5) / 1e5,
      gyro: [0, 1, 2].map((k) => w[k] * RAD + bias[k] + rng.gauss(0.3)) as Vec3,
      accel: [0, 1, 2].map((k) => f[k] + rng.gauss(0.03)) as Vec3
    });
  }
  return out;
}

const PRE_S = 2.4;

export function simulateTrick(trick: TrickRef, session: SimSession, options: Partial<SimOptions> = {}): SimResult {
  const opts = { ...DEFAULT_SIM, ...options };
  const { motion, truth } = buildMotion(trick, session, opts, PRE_S);
  const board = renderBoard(motion, session, opts);
  const phone = opts.withPhone ? renderPhone(motion, session, opts, truth.popT, truth.landT) : [];
  return { board, phone, truth: { trickId: trick.id, ...truth } };
}

/** Alguns segundos a andar normalmente, para calibrar a posição do telemóvel no bolso. */
export function simulateCalibration(session: SimSession, options: Partial<SimOptions> = {}): { board: ImuSample[]; phone: ImuSample[] } {
  const opts = { ...DEFAULT_SIM, ...options, riding: 'regular' as Riding };
  const { motion } = buildMotion(null, session, opts, 4);
  return { board: renderBoard(motion, session, opts), phone: renderPhone(motion, session, opts, NaN, NaN) };
}
