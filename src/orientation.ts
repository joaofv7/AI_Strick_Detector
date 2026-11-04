import type { ImuSample, Quat, Vec3 } from './types';
import {
  DEG,
  EulerTracker,
  cross,
  noseElevation,
  norm,
  normalize,
  qFromRotationVector,
  qFromTwoVectors,
  qRotateInv,
  qmul,
  qnormalize,
  scale
} from './math/quaternion';

export interface OrientationTrack {
  t: number[];
  q: Quat[];
  /** Ângulos contínuos (graus): x = flip, y = pitch, z = shuvit */
  x: number[];
  y: number[];
  z: number[];
  elevation: number[];
}

/**
 * Integra o giroscópio em quaternions (não eixo a eixo, para que manobras combinadas
 * como o tre flip deem os ângulos certos). Quando a prancha está quase parada e a ler
 * ~1 g, corrige a inclinação com a gravidade (filtro tipo Mahony) para eliminar drift.
 */
export function trackOrientation(samples: ImuSample[], startIdx: number, initAccel: Vec3): OrientationTrack {
  // Ganho baixo: um empurrão de 0.2 g pareceria uma inclinação de ~11° se confiássemos muito no acelerómetro.
  const kp = 0.5;
  let q: Quat = qFromTwoVectors(initAccel, [0, 0, 1]);
  const tracker = new EulerTracker();
  const out: OrientationTrack = { t: [], q: [], x: [], y: [], z: [], elevation: [] };

  const push = (t: number, qq: Quat) => {
    const e = tracker.update(qq);
    out.t.push(t);
    out.q.push(qq);
    out.x.push(e.phi);
    out.y.push(e.theta);
    out.z.push(e.psi);
    out.elevation.push(noseElevation(qq));
  };

  push(samples[startIdx].t, q);
  for (let i = startIdx + 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const dt = b.t - a.t;
    if (dt <= 0) continue;
    let w: Vec3 = scale([(a.gyro[0] + b.gyro[0]) / 2, (a.gyro[1] + b.gyro[1]) / 2, (a.gyro[2] + b.gyro[2]) / 2], DEG);
    const g = norm(b.accel);
    if (Math.abs(g - 1) < 0.1 && norm(w) < 200 * DEG) {
      const upBody = qRotateInv(q, [0, 0, 1]);
      const err = cross(normalize(b.accel), upBody);
      w = [w[0] + kp * err[0], w[1] + kp * err[1], w[2] + kp * err[2]];
    }
    q = qnormalize(qmul(q, qFromRotationVector(scale(w, dt))));
    push(b.t, q);
  }
  return out;
}
