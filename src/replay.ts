import type { ReplayFrame } from './types';
import type { OrientationTrack } from './orientation';

/**
 * Série reduzida de orientações para o visualizador 3D da app, de 0.3 s antes do pop
 * até 0.3 s depois da aterragem. Os ângulos são relativos ao instante antes do pop.
 */
export function buildReplay(track: OrientationTrack, popT: number, landT: number, hz: number): ReplayFrame[] {
  const t0 = popT - 0.3;
  const t1 = landT + 0.3;
  const frames: ReplayFrame[] = [];
  let j = 0;
  while (j < track.t.length - 1 && track.t[j] < popT - 0.05) j++;
  const ref = { x: track.x[j], y: track.y[j], z: track.z[j] };
  j = 0;
  for (let t = t0; t <= t1 + 1e-9; t += 1 / hz) {
    while (j < track.t.length - 1 && track.t[j + 1] <= t) j++;
    if (track.t[j] < t0 - 1 / hz) continue;
    frames.push({
      t: Math.round((t - popT) * 1000) / 1000,
      q: track.q[j],
      euler: { x: track.x[j] - ref.x, y: track.y[j] - ref.y, z: track.z[j] - ref.z }
    });
  }
  return frames;
}
