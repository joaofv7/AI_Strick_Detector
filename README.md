# S-trick Classifier

Motor de deteção e classificação de manobras de skate do **S-trick**, mais um simulador para o testar enquanto ainda não há gravações reais.

- **Motor** (`src/`): recebe as leituras do ESP32 + MPU-6050 (prancha) e do telemóvel (bolso), deteta o pop, a aterragem e os grinds, calcula as rotações em X, Y e Z e devolve as manobras mais prováveis com percentagem, mais a série para o replay 3D.
- **Simulador** (`sim/`): gera leituras sintéticas realistas das 54 manobras do catálogo, com ruído, bias, saturação do sensor, vibração nos grinds, estilo variável e o telemóvel numa orientação aleatória no bolso.

O motor é TypeScript puro, sem APIs de Node. O mesmo código corre na app React Native (offline, no skatepark) e no backend Express.

## Como correr

```bash
npm install
```

```bash
npm test
```

```bash
npm run sim -- kickflip
```

```bash
npm run sim -- tre_flip --stance goofy --riding switch --seed 4
```

```bash
npm run confusion -- --n 50
```

Opções do `sim`:

- `--stance goofy`
- `--riding fakie|switch|reversed`
- `--gyro-range 4000`
- `--no-phone`
- `--no-calibration`
- `--csv saida.csv` grava as leituras da prancha em CSV.

`confusion` mostra a taxa de acerto por manobra e com o que cada uma é confundida.

## Utilização no código

```ts
import { classifyWindow, calibratePhoneMount, confirmedSample } from './src';

// 1x por sessão: o skater anda ~4 s normalmente (stance natural, nose à frente)
profile.phoneMountNose = calibratePhoneMount(calBoard, calPhone) ?? undefined;

const result = classifyWindow(boardSamples, phoneSamples, profile);
result.predictions; // [{ name: 'Switch Kickflip', probability: 0.97, riding: 'switch', ... }, ...]
result.replay;      // [{ t, q: [w,x,y,z], euler: {x,y,z} }, ...] a 60 Hz para o visualizador 3D
result.warnings;    // ex.: 'gyro_saturated', 'phone_not_calibrated', 'obstacle_side_unknown'

// quando o skater CONFIRMA a manobra na app → guardar no MySQL e passar em profile.personalSamples
const sample = confirmedSample(result.features!, 'kickflip', profile.stance, 'regular');
```

A janela tem de conter **uma** manobra e cerca de 2,4 s antes do pop, que servem para o contexto (remadas e orientação inicial). O formato de cada amostra é `{ t: segundos, gyro: [°/s ×3], accel: [g ×3] }`. No CSV do ESP32 fica `t,gx,gy,gz,ax,ay,az`. Os relógios da prancha e do telemóvel têm de estar alinhados (bastam ±50 ms).

## Como funciona

1. **Compensação do braço do sensor.** O ESP32 não está no centro de rotação. Num flip a 1000°/s isso dá ~0,6 g falsos, que o motor retira (ω×(ω×r) + α×r).
2. **Segmentação.**
   - Pop: impacto acima de 2,5 g seguido de queda livre.
   - Aterragem: o impacto seguinte.
   - Grind: se depois da 1.ª aterragem houver 0,3–3 s de contacto com vibração forte e uma nova saída para o ar, passa a modo `sustained_angle`.
3. **Orientação.** O giroscópio é integrado em quaternions, com correção suave da inclinação pela gravidade, e convertido em ângulos contínuos: X = flip, Y = pitch (elevação do nose), Z = shuvit. Integrar eixo a eixo dava valores errados em manobras combinadas como o tre flip.
4. **Features.**
   - Modo ar: X/Y/Z totais, pico de pitch na 1.ª metade do ar e rotação do corpo (telemóvel). Inclui ainda o "rewind" de X, que distingue o hospital flip.
   - Modo grind: ângulos médios durante o contacto.
5. **Contexto (fakie/switch).**
   - Direção de marcha: o sinal da remada medida no eixo do nose.
   - Corpo virado ao contrário: compara a direção do nose vista pelo telemóvel com a da calibração.
   - Daqui saem 4 hipóteses com probabilidade: regular, fakie, switch e reversed (prancha virada).
6. **Classificação.**
   - Para cada hipótese × manobra, os sinais do catálogo são ajustados (goofy/switch: X, Z e corpo × −1; Y nunca inverte).
   - Calcula-se `d² = Σ ((medido − alvo) / (tolerância/2))²` e a manobra é rejeitada se algum eixo passar 2× a tolerância.
   - A probabilidade é proporcional a `P(riding) × exp(−d²/2)`, com uma classe "desconhecida".
7. **Aprendizagem por skater.** Com ≥ 5 amostras confirmadas de uma manobra, o alvo aproxima-se da média do skater e a tolerância aperta, até um mínimo de 50%. A previsão nunca é usada como rótulo.

## Resultados no simulador

Com 60 amostras por manobra, metade goofy e telemóvel calibrado:

| Cenário | Resultado |
|---|---|
| MPU-6050 (±2000°/s) | **100%** em 52 das 54 manobras; triple kickflip/heelflip ~45% (saturação, com aviso `gyro_saturated`) |
| Sensor de ±4000°/s | ~99% em todas, incluindo os triples |
| Sem telemóvel | Pop Shuvit ↔ 180, Bigflip ↔ Tre Flip, Bigspin ↔ 360 Shuvit, etc. ficam indistinguíveis (como previsto no ponto 3.2 da especificação) |
| Switch sem calibração | O switch kickflip é lido como heelflip; o motor avisa `phone_not_calibrated` |

**Atenção:** isto mede a coerência do motor com o modelo físico do simulador, não a precisão no mundo real. Os números verdadeiros só vêm de gravações reais. As variações de estilo do simulador foram escolhidas para corresponder às tolerâncias do JSON.

## Alterações ao `tricks_reference.json` (v1.1.0)

- O nome do campo continua `board_angles` (a especificação dizia `target_angles`).
- `tolerance` ganhou `y_peak` e `body_z`, que a especificação pedia e faltavam.
- `stance_modifier` passou a `riding` + `base`. Fakie Ollie e Switch Ollie são variantes de nome do Ollie, e os ângulos vêm sempre da base.
- `switch_ollie.y_peak_pitch` passou de −35 para **+35**, porque o switch ollie bate o tail (com −35 era igual ao nollie).
- `540_shuvit` e `720_shuvit` passaram para a categoria `shuvit`.
- `hospital_flip`: X líquido 0 (meio flip e volta) e `special_pattern.x_rewind: 360`.
- Foram acrescentados `boardslide_bs_rotation` e `lipslide_bs_rotation` (Z −90°), e `obstacle_side_sensitive` nos slides a 90°.

## Limitações conhecidas

- **Saturação do MPU-6050.** Triple flips passam os ±2000°/s. Recomenda-se um sensor de ±4000°/s (ex.: família LSM6DSV/ISM330) para manobras Pro.
- **Boardslide vs lipslide.** Têm os mesmos ângulos, e a prancha não sabe de que lado está o obstáculo. Neste momento só o sinal do `y_peak` os separa, o que é frágil. É preciso validar com dados reais ou perguntar ao skater.
- **Direção de marcha.** Depende de haver uma remada nos ~2 s antes da manobra. Se o skater só vier a deslizar, o motor mostra regular e fakie com probabilidades parecidas (aviso `travel_direction_uncertain`).
- **Calibração do telemóvel.** Sem ela, o switch não é detetado. Se o telemóvel mudar de posição no bolso, é preciso recalibrar.
- **Uma manobra por janela.** Partir uma sessão contínua em janelas (uma por pop) fica para a integração com a app.
- **Valores do catálogo.** São teóricos. Os ângulos de encaixe dos grinds (smith/feeble ±12°) e o pico do dolphin flip devem ser revistos com gravações.

## Recomendações para o firmware (ESP32)

- Configurar o MPU-6050 em **±2000°/s e ±16 g** (o padrão é ±250°/s, que satura logo num ollie) e amostrar a **≥ 400 Hz**. A 100 Hz, um flip a 2000°/s anda 20° entre amostras.
- Enviar por BLE em lotes com timestamp, ou fazer já a deteção do pop no ESP32 e mandar só a janela da manobra.
- Montar o sensor o mais perto possível do centro da prancha e medir `mountOffset`.

## Estrutura

```
src/      motor (types, reference, math/quaternion, signal, segmentation, orientation,
          features, phone, context, stance, classifier, personal, replay, index)
sim/      generator (física), evaluate, cli, confusion
tests/    vitest
```
