/**
 * Analisa uma gravação real do ESP32 (CSV t,gx,gy,gz,ax,ay,az).
 * Uso: npm run analisar -- gravacoes/teste.csv [--stance goofy]
 * Mostra se os dados estão saudáveis, a rotação total em cada eixo e o que o motor deteta.
 */
import { readFileSync } from 'node:fs';
import { classifyWindow, type ImuSample, type Stance } from '../src/index';
import { trackOrientation } from '../src/orientation';
import { saturationRatio } from '../src/signal';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.log('Uso: npm run analisar -- ficheiro.csv [--stance goofy]');
  process.exit(1);
}
const stance = (args.includes('--stance') ? args[args.indexOf('--stance') + 1] : 'regular') as Stance;

// Ignora o cabeçalho, as mensagens '#' e linhas cortadas.
const samples: ImuSample[] = [];
for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
  const v = line.split(',').map(Number);
  if (v.length !== 7 || v.some((n) => !Number.isFinite(n))) continue;
  samples.push({ t: v[0], gyro: [v[1], v[2], v[3]], accel: [v[4], v[5], v[6]] });
}
if (samples.length < 50) {
  console.log(`Só ${samples.length} amostras válidas em ${file}. A gravação falhou?`);
  process.exit(1);
}

const dur = samples.at(-1)!.t - samples[0].t;
const rate = (samples.length - 1) / dur;
let maxGap = 0;
for (let i = 1; i < samples.length; i++) maxGap = Math.max(maxGap, samples[i].t - samples[i - 1].t);
const head = samples.slice(0, Math.min(200, samples.length));
const avg = (f: (s: ImuSample) => number) => head.reduce((a, s) => a + f(s), 0) / head.length;
const norm = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const f2 = (n: number) => n.toFixed(2);

console.log(`\n${samples.length} amostras, ${f2(dur)} s, ${rate.toFixed(0)} Hz (maior falha: ${(maxGap * 1000).toFixed(1)} ms)`);
console.log(`Início (parado): |a| = ${f2(avg((s) => norm(s.accel)))} g (deve dar ~1.00)`);
console.log(`  giroscópio médio: ${[0, 1, 2].map((k) => f2(avg((s) => s.gyro[k]))).join(' ')} °/s (deve dar ~0)`);
console.log(`  acelerómetro médio: ${[0, 1, 2].map((k) => f2(avg((s) => s.accel[k]))).join(' ')} g (z ~ +1 se o sensor está deitado, chip para cima)`);
console.log(`Máximos: giroscópio ${Math.max(...samples.map((s) => norm(s.gyro))).toFixed(0)} °/s, aceleração ${f2(Math.max(...samples.map((s) => norm(s.accel))))} g`);
const sat = saturationRatio(samples, 2000);
if (sat > 0) console.log(`Aviso: ${(sat * 100).toFixed(1)}% das amostras no limite de ±2000 °/s`);

const track = trackOrientation(samples, 0, samples[0].accel);
const last = track.x.length - 1;
// Soma simples do giroscópio por eixo: bom para testes de uma rotação de cada vez, não depende da montagem.
const gyroSum = [0, 0, 0];
for (let i = 1; i < samples.length; i++) for (let k = 0; k < 3; k++) gyroSum[k] += samples[i].gyro[k] * (samples[i].t - samples[i - 1].t);
console.log(`\nRotação em cada eixo do sensor: x ${gyroSum[0].toFixed(0)}°, y ${gyroSum[1].toFixed(0)}°, z ${gyroSum[2].toFixed(0)}°`);
const net = (a: number[]) => (a[last] - a[0]).toFixed(0);
console.log(`Rotação da prancha (motor): x (flip) ${net(track.x)}°, y (pitch) ${net(track.y)}°, z (shuvit) ${net(track.z)}°`);

const res = classifyWindow(samples, null, { stance });
if (!res.detected) {
  console.log(`Motor: nenhuma manobra detetada (${res.reason})`);
} else {
  console.log(`Motor: modo ${res.mode}`);
  for (const p of res.predictions.slice(0, 3)) console.log(`  ${(p.probability * 100).toFixed(1).padStart(5)}%  ${p.name}`);
  if (res.warnings.length) console.log(`Avisos: ${res.warnings.join(', ')}`);
}
