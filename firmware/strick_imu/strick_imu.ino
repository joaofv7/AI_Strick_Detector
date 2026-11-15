// Strick: lê o IMU (MPU-6050 / 6500 / 9250) a 400 Hz e envia por USB em CSV:
//   t,gx,gy,gz,ax,ay,az   (t em segundos, giroscópio em °/s, acelerómetro em g)
// As linhas que começam por '#' são mensagens de estado e são ignoradas na análise.
// Usa só a biblioteca Wire, porque as bibliotecas do MPU-6050 recusam o 6500/9250.

#include <Wire.h>

const int PIN_SDA = 21;  // ESP32: D21
const int PIN_SCL = 22;  // ESP32: D22
const uint8_t ADDR = 0x68;  // 0x69 se o pino AD0 estiver ligado a 3V3
const uint32_t PERIOD_US = 2500;  // 400 Hz

const float GYRO_LSB = 16.4f;    // ±2000 °/s
const float ACCEL_LSB = 2048.0f;  // ±16 g

float bias[3] = {0, 0, 0};
uint32_t t0, next;

void writeReg(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(ADDR);
  Wire.write(reg);
  Wire.write(val);
  Wire.endTransmission();
}

uint8_t readReg(uint8_t reg) {
  Wire.beginTransmission(ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return 0xFF;
  Wire.requestFrom(ADDR, (uint8_t)1);
  return Wire.available() ? Wire.read() : 0xFF;
}

// Lê acelerómetro (0x3B..0x40) e giroscópio (0x43..0x48) de uma vez.
bool readRaw(int16_t a[3], int16_t g[3]) {
  Wire.beginTransmission(ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(ADDR, (uint8_t)14) != 14) return false;
  uint8_t b[14];
  for (int i = 0; i < 14; i++) b[i] = Wire.read();
  for (int i = 0; i < 3; i++) {
    a[i] = (int16_t)(b[i * 2] << 8 | b[i * 2 + 1]);
    g[i] = (int16_t)(b[8 + i * 2] << 8 | b[8 + i * 2 + 1]);
  }
  return true;
}

void setup() {
  Serial.begin(921600);
  delay(300);
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(400000);

  uint8_t who = readReg(0x75);
  Serial.printf("# WHO_AM_I = 0x%02X ", who);
  if (who == 0x68) Serial.println("(MPU-6050)");
  else if (who == 0x70) Serial.println("(MPU-6500)");
  else if (who == 0x71 || who == 0x73) Serial.println("(MPU-9250)");
  else {
    Serial.println("-> sensor não encontrado. Verifica VCC->3V3, GND, SDA->D21, SCL->D22.");
    while (true) delay(1000);
  }

  writeReg(0x6B, 0x01);  // acorda o sensor, relógio do giroscópio
  delay(100);
  writeReg(0x1A, 0x01);  // filtro passa-baixo ~185 Hz
  writeReg(0x1B, 0x18);  // giroscópio ±2000 °/s
  writeReg(0x1C, 0x18);  // acelerómetro ±16 g
  if (who != 0x68) writeReg(0x1D, 0x01);  // filtro do acelerómetro (só 6500/9250)

  // O bias do giroscópio é medido com a prancha parada durante 1 s.
  Serial.println("# a medir o bias: não mexas no sensor durante 1 s");
  int16_t a[3], g[3];
  int n = 0;
  double sum[3] = {0, 0, 0};
  for (int i = 0; i < 400; i++) {
    if (readRaw(a, g)) {
      for (int k = 0; k < 3; k++) sum[k] += g[k] / GYRO_LSB;
      n++;
    }
    delay(2);
  }
  for (int k = 0; k < 3; k++) bias[k] = n ? sum[k] / n : 0;
  Serial.printf("# bias (°/s): %.2f %.2f %.2f\n", bias[0], bias[1], bias[2]);

  Serial.println("t,gx,gy,gz,ax,ay,az");
  t0 = micros();
  next = t0;
}

void loop() {
  while ((int32_t)(micros() - next) < 0) {}
  uint32_t now = micros();
  next += PERIOD_US;
  if ((int32_t)(now - next) > (int32_t)(10 * PERIOD_US)) next = now + PERIOD_US;  // recupera de um atraso grande

  int16_t a[3], g[3];
  if (!readRaw(a, g)) {
    Serial.println("# erro de leitura I2C");
    return;
  }
  Serial.printf("%.5f,%.2f,%.2f,%.2f,%.4f,%.4f,%.4f\n",
                (now - t0) / 1e6,
                g[0] / GYRO_LSB - bias[0], g[1] / GYRO_LSB - bias[1], g[2] / GYRO_LSB - bias[2],
                a[0] / ACCEL_LSB, a[1] / ACCEL_LSB, a[2] / ACCEL_LSB);
}
