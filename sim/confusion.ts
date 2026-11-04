/**
 * Uso: npm run confusion -- [--n 50] [--gyro-range 2000] [--no-phone]
 * Mostra a taxa de acerto por manobra e com o que é confundida.
 */
import { defaultReference, type Stance } from '../src/index';
import { accuracyByTrick } from './evaluate';

const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const n = Number(opt('n', '50'));
const gyroRangeDps = Number(opt('gyro-range', '2000'));
const withPhone = !args.includes('--no-phone');

const ref = defaultReference();
const bases = ref.tricks.filter((t) => !t.riding);
const t0 = Date.now();
const rows = accuracyByTrick(bases, n, (trick, i) => ({
  trick,
  stance: (i % 2 ? 'goofy' : 'regular') as Stance,
  riding: 'regular',
  seed: 1000 + i * 7919 + trick.id.length * 31,
  sim: { gyroRangeDps, withPhone }
}));

let total = 0;
console.log(`\n${n} amostras por manobra (metade goofy), giroscópio ±${gyroRangeDps}°/s, telemóvel: ${withPhone ? 'sim' : 'não'}\n`);
for (const r of rows.sort((a, b) => a.accuracy - b.accuracy)) {
  total += r.accuracy;
  const conf = [...r.confused.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(', ');
  console.log(`${(r.accuracy * 100).toFixed(0).padStart(4)}%  ${r.trick.id.padEnd(24)} ${conf}`);
}
console.log(`\nMédia: ${((total / rows.length) * 100).toFixed(1)}%   (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
