import type { Quat, Vec3 } from '../types';

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => {
  const n = norm(a);
  return n > 1e-12 ? scale(a, 1 / n) : [0, 0, 0];
};

export const qIdentity = (): Quat => [1, 0, 0, 0];

export function qmul(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]
  ];
}

export const qconj = (q: Quat): Quat => [q[0], -q[1], -q[2], -q[3]];

export function qnormalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

export function qFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const h = angleRad / 2;
  const s = Math.sin(h);
  const a = normalize(axis);
  return [Math.cos(h), a[0] * s, a[1] * s, a[2] * s];
}

/** Rotação incremental a partir de um vetor de rotação (rad) — mapa exponencial. */
export function qFromRotationVector(v: Vec3): Quat {
  const angle = norm(v);
  if (angle < 1e-12) return qnormalize([1, v[0] / 2, v[1] / 2, v[2] / 2]);
  return qFromAxisAngle(v, angle);
}

/** Inverso do mapa exponencial: devolve o vetor de rotação (rad). */
export function qToRotationVector(q: Quat): Vec3 {
  let [w, x, y, z] = q;
  if (w < 0) [w, x, y, z] = [-w, -x, -y, -z];
  const s = Math.hypot(x, y, z);
  if (s < 1e-12) return [2 * x, 2 * y, 2 * z];
  const angle = 2 * Math.atan2(s, w);
  return [(x / s) * angle, (y / s) * angle, (z / s) * angle];
}

/** Roda um vetor do referencial do corpo para o mundo. */
export function qRotate(q: Quat, v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  const t: Vec3 = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [
    v[0] + w * t[0] + (y * t[2] - z * t[1]),
    v[1] + w * t[1] + (z * t[0] - x * t[2]),
    v[2] + w * t[2] + (x * t[1] - y * t[0])
  ];
}

/** Roda um vetor do mundo para o referencial do corpo. */
export const qRotateInv = (q: Quat, v: Vec3): Vec3 => qRotate(qconj(q), v);

/** Menor rotação que leva o vetor a para o vetor b. */
export function qFromTwoVectors(a: Vec3, b: Vec3): Quat {
  const u = normalize(a);
  const v = normalize(b);
  const d = dot(u, v);
  if (d < -0.999999) {
    const axis = Math.abs(u[0]) < 0.9 ? cross(u, [1, 0, 0]) : cross(u, [0, 1, 0]);
    return qFromAxisAngle(axis, Math.PI);
  }
  const c = cross(u, v);
  return qnormalize([1 + d, c[0], c[1], c[2]]);
}

/**
 * Ângulos da prancha (graus): psi = yaw (shuvit, eixo Z do mundo), theta = pitch
 * (elevação do nose, + = nose para cima), phi = roll (flip, à volta do eixo da prancha).
 * Composição: q = Rz(psi) · Ry(-theta) · Rx(phi).
 */
export function eulerToQuat(psi: number, theta: number, phi: number): Quat {
  const qz = qFromAxisAngle([0, 0, 1], psi * DEG);
  const qy = qFromAxisAngle([0, 1, 0], -theta * DEG);
  const qx = qFromAxisAngle([1, 0, 0], phi * DEG);
  return qmul(qmul(qz, qy), qx);
}

/** Solução base (psi, theta, phi) com theta em [-90, 90]. */
export function quatToEuler(q: Quat): { psi: number; theta: number; phi: number } {
  const [w, x, y, z] = q;
  const r11 = 1 - 2 * (y * y + z * z);
  const r21 = 2 * (x * y + w * z);
  const r31 = 2 * (x * z - w * y);
  const r32 = 2 * (y * z + w * x);
  const r33 = 1 - 2 * (x * x + y * y);
  return {
    psi: Math.atan2(r21, r11) * RAD,
    theta: Math.asin(Math.max(-1, Math.min(1, r31))) * RAD,
    phi: Math.atan2(r32, r33) * RAD
  };
}

/** Elevação do nose (graus, entre -90 e 90). */
export function noseElevation(q: Quat): number {
  const [w, x, y, z] = q;
  return Math.asin(Math.max(-1, Math.min(1, 2 * (x * z - w * y)))) * RAD;
}

/** Leva o ângulo a para o valor equivalente (mod 360) mais próximo de ref. */
export function unwrapNear(a: number, ref: number): number {
  return a + 360 * Math.round((ref - a) / 360);
}

export const wrap180 = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * Converte uma sequência de orientações em ângulos contínuos (sem saltos de 360),
 * para se poder contar rotações completas (ex.: 720 num double flip).
 * Perto de theta = ±90 (gimbal lock) psi/phi ficam indefinidos e são mantidos.
 */
export class EulerTracker {
  psi = 0;
  theta = 0;
  phi = 0;
  private started = false;

  update(q: Quat): { psi: number; theta: number; phi: number } {
    const b = quatToEuler(q);
    if (!this.started) {
      this.started = true;
      this.psi = b.psi;
      this.theta = b.theta;
      this.phi = b.phi;
      return { psi: this.psi, theta: this.theta, phi: this.phi };
    }
    const candidates = [
      [b.psi, b.theta, b.phi],
      [b.psi + 180, 180 - b.theta, b.phi + 180]
    ];
    const nearLock = Math.abs(b.theta) > 84;
    let best: number[] | null = null;
    let bestCost = Infinity;
    for (const c of candidates) {
      const psi = nearLock ? this.psi : unwrapNear(c[0], this.psi);
      const theta = unwrapNear(c[1], this.theta);
      const phi = nearLock ? this.phi : unwrapNear(c[2], this.phi);
      const cost = Math.abs(psi - this.psi) + Math.abs(theta - this.theta) + Math.abs(phi - this.phi);
      if (cost < bestCost) {
        bestCost = cost;
        best = [psi, theta, phi];
      }
    }
    [this.psi, this.theta, this.phi] = best!;
    return { psi: this.psi, theta: this.theta, phi: this.phi };
  }
}
