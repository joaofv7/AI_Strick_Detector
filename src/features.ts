import type { ImuSample, TrickFeatures } from './types';
import type { OrientationTrack } from './orientation';
import type { Segmentation } from './segmentation';
import { bodyYawSeries, phoneCovers, phoneUp, yawAt } from './phone';
import { indexAt, mean } from './signal';
import { norm } from './math/quaternion';

/** Margens à volta dos eventos (s) */
const PRE_POP = 0.05;
const POST_LAND = 0.03;
const BODY_PRE = 0.15;
const BODY_POST = 0.3;
/** Início dos dados do telemóvel usados para achar a vertical (s antes do pop) */
const PHONE_UP_PRE = 1.5;
/** Maior buraco aceite entre amostras do telemóvel (s) */
const PHONE_MAX_GAP = 0.1;

function signedExtreme(values: number[]): number {
  let best = 0;
  for (const v of values) if (Math.abs(v) > Math.abs(best)) best = v;
  return best;
}

export function extractFeatures(
  board: ImuSample[],
  phone: ImuSample[] | null,
  track: OrientationTrack,
  seg: Segmentation
): TrickFeatures {
  const tAt = (time: number) => indexAt(track.t.map((t) => ({ t })), time);
  const i0 = tAt(seg.popT - PRE_POP);
  const iPop = tAt(seg.popT);
  const iLand = tAt(seg.landT + POST_LAND);
  const iFirstLand = tAt(board[seg.firstLandIdx].t);

  let body_z = 0;
  let bodyAvailable = false;
  let bodySeries: ReturnType<typeof bodyYawSeries> | null = null;
  // o body_z precisa do telemóvel até ao fim do grind ou um pouco depois da aterragem
  const bodyEnd =
    seg.mode === 'sustained_angle' && seg.contact ? board[seg.contact.endIdx].t : seg.landT + BODY_POST;
  if (phone && phone.length > 10 && phoneCovers(phone, seg.popT - PHONE_UP_PRE, bodyEnd, PHONE_MAX_GAP)) {
    const up = phoneUp(phone, seg.popT - PHONE_UP_PRE, seg.popT - 0.2);
    if (up) {
      bodySeries = bodyYawSeries(phone, up);
      bodyAvailable = true;
    }
  }
  const body0 = bodySeries ? yawAt(bodySeries, seg.popT - BODY_PRE) : 0;

  let maxG = 0;
  for (let i = seg.popIdx; i <= seg.landIdx; i++) maxG = Math.max(maxG, norm(board[i].accel));

  if (seg.mode === 'sustained_angle' && seg.contact) {
    const c0 = tAt(board[seg.contact.startIdx].t);
    const c1 = tAt(board[seg.contact.endIdx].t);
    const slice = (arr: number[]) => arr.slice(c0, c1 + 1);
    if (bodySeries) {
      const ts = track.t.slice(c0, c1 + 1);
      body_z = mean(ts.map((t) => yawAt(bodySeries!, t))) - body0;
    }
    return {
      mode: 'sustained_angle',
      x: mean(slice(track.x)) - track.x[i0],
      y: mean(slice(track.y)) - track.y[i0],
      z: mean(slice(track.z)) - track.z[i0],
      // pico do pop: primeira metade da entrada (depois o nose pode baixar até ao ângulo de encaixe)
      y_peak: signedExtreme(track.elevation.slice(iPop, Math.max(iPop + 1, Math.round((iPop + iFirstLand) / 2)) + 1)),
      body_z,
      x_rewind: 0,
      maxG,
      airTime: board[seg.firstLandIdx].t - seg.popT,
      contactTime: board[seg.contact.endIdx].t - board[seg.contact.startIdx].t,
      bodyAvailable
    };
  }

  // Rewind (flip que roda e volta): vem direto do giroscópio X, que não sofre do
  // gimbal lock dos ângulos quando o nose fica na vertical (impossible).
  let gxNet = 0;
  let gxPath = 0;
  for (let i = seg.popIdx + 1; i <= seg.landIdx; i++) {
    const d = ((board[i].gyro[0] + board[i - 1].gyro[0]) / 2) * (board[i].t - board[i - 1].t);
    gxNet += d;
    gxPath += Math.abs(d);
  }
  const xNet = track.x[iLand] - track.x[i0];
  if (bodySeries) body_z = yawAt(bodySeries, seg.landT + BODY_POST) - body0;
  // pico do pop: só na primeira metade do ar (num impossible o nose também aponta para baixo depois)
  const iHalf = tAt(seg.popT + (seg.landT - seg.popT) / 2);

  return {
    mode: 'total_rotation',
    x: xNet,
    y: track.y[iLand] - track.y[i0],
    z: track.z[iLand] - track.z[i0],
    y_peak: signedExtreme(track.elevation.slice(iPop, iHalf + 1)),
    body_z,
    x_rewind: Math.max(0, gxPath - Math.abs(gxNet)),
    maxG,
    airTime: seg.landT - seg.popT,
    contactTime: 0,
    bodyAvailable
  };
}
