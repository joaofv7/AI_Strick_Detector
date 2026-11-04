/**
 * Uso: npm run sim -- <trickId> [--stance goofy] [--riding fakie|switch|reversed] [--seed 7]
 *                      [--gyro-range 4000] [--no-phone] [--no-calibration] [--csv ficheiro.csv]
 */
import { writeFileSync } from 'node:fs';
import { calibratePhoneMount, classifyWindow, defaultReference, type Riding, type Stance, type UserProfile } from '../src/index';
import { createSession, simulateCalibration, simulateTrick } from './generator';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const ref = defaultReference();
const trickId = args.find((a) => !a.startsWith('--') && ref.byId.has(a));
if (!trickId) {
  console.log('Indica uma manobra. Disponíveis:\n' + ref.tricks.map((t) => `  ${t.id}`).join('\n'));
  process.exit(1);
}
const stance = opt('stance', 'regular') as Stance;
const riding = opt('riding', 'regular') as Riding;
const seed = Number(opt('seed', '1'));
const gyroRangeDps = Number(opt('gyro-range', '2000'));
const withPhone = !flag('no-phone');

const session = createSession(seed, stance);
const profile: UserProfile = { stance };
if (withPhone && !flag('no-calibration')) {
  const cal = simulateCalibration(session, { gyroRangeDps });
  profile.phoneMountNose = calibratePhoneMount(cal.board, cal.phone) ?? undefined;
}
const sim = simulateTrick(ref.byId.get(trickId)!, session, { riding, gyroRangeDps, withPhone });
const res = classifyWindow(sim.board, withPhone ? sim.phone : null, profile, { gyroRangeDps });

const f1 = (n: number) => n.toFixed(1).padStart(7);
console.log(`\nManobra simulada: ${trickId}  (stance ${stance}, riding ${riding}, seed ${seed})`);
console.log(`Real:    x${f1(sim.truth.actual.x)}  y${f1(sim.truth.actual.y)}  z${f1(sim.truth.actual.z)}  y_peak${f1(sim.truth.actual.y_peak)}  body${f1(sim.truth.actual.body_z)}`);
if (!res.detected) {
  console.log(`Não detetada: ${res.reason}`);
  process.exit(0);
}
const f = res.features!;
console.log(`Medido:  x${f1(f.x)}  y${f1(f.y)}  z${f1(f.z)}  y_peak${f1(f.y_peak)}  body${f1(f.body_z)}  rewind${f1(f.x_rewind)}`);
console.log(`Modo: ${res.mode}   ar: ${f.airTime.toFixed(2)} s   contacto: ${f.contactTime.toFixed(2)} s   maxG: ${f.maxG.toFixed(1)}`);
const c = res.context!;
console.log(
  `Contexto: tail à frente ${(c.tailFirst * 100).toFixed(0)}%  corpo ao contrário ${(c.bodyOpposite * 100).toFixed(0)}%  ` +
    `(remada ${c.travelEvidence.toFixed(3)} g, ângulo corpo ${c.bodyEvidence?.toFixed(0) ?? '-'}°)`
);
console.log('\nTop 3:');
for (const p of res.predictions.slice(0, 3)) {
  console.log(`  ${(p.probability * 100).toFixed(1).padStart(5)}%  ${p.name.padEnd(32)} d=${p.distance.toFixed(2)}`);
}
console.log(`  ${(res.unknownProbability * 100).toFixed(1).padStart(5)}%  (desconhecida)`);
if (res.warnings.length) console.log(`Avisos: ${res.warnings.join(', ')}`);
console.log(`\nReplay: ${res.replay.length} frames (${res.replay[0]?.t}s a ${res.replay.at(-1)?.t}s)`);

const csv = opt('csv', '');
if (csv) {
  const lines = ['t,gx,gy,gz,ax,ay,az', ...sim.board.map((s) => [s.t, ...s.gyro, ...s.accel].map((v) => +v.toFixed(5)).join(','))];
  writeFileSync(csv, lines.join('\n'));
  console.log(`CSV da prancha gravado em ${csv}`);
}
