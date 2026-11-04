// Tipos partilhados pelo motor, pelo simulador e (mais tarde) pela app e pelo backend.

export type Vec3 = [number, number, number];
/** Quaternion [w, x, y, z], roda vetores do referencial do sensor para o mundo. */
export type Quat = [number, number, number, number];

/**
 * Uma leitura do IMU. Formato esperado também nos CSV exportados do ESP32:
 * t (segundos), gx, gy, gz (graus/s), ax, ay, az (g).
 * Eixos da prancha: x = nose, y = lado esquerdo, z = para cima (deck).
 */
export interface ImuSample {
  t: number;
  gyro: Vec3;
  accel: Vec3;
}

export type Stance = 'regular' | 'goofy';
/**
 * Como o skater está a andar em relação à sua stance natural:
 * - regular: stance natural, nose à frente
 * - fakie: stance natural, tail à frente
 * - switch: stance contrária, nose à frente
 * - reversed: stance natural mas com a prancha virada (nose atrás)
 */
export type Riding = 'regular' | 'fakie' | 'switch' | 'reversed';
export type Category = 'air_basic' | 'flip_trick' | 'shuvit' | 'advanced_combo' | 'grind_slide';
export type DetectionMode = 'total_rotation' | 'sustained_angle';
export type Difficulty = 'Beginner' | 'Intermediate' | 'Advanced' | 'Pro';

/** As 5 dimensões comparadas pelo classificador. */
export interface FeatureVector {
  x: number;
  y: number;
  z: number;
  y_peak: number;
  body_z: number;
}
export type FeatureKey = keyof FeatureVector;
export const FEATURE_KEYS: FeatureKey[] = ['x', 'y', 'z', 'y_peak', 'body_z'];

export interface TrickRef {
  id: string;
  name: string;
  category: Category;
  detection_mode: DetectionMode;
  difficulty: Difficulty;
  riding?: Exclude<Riding, 'regular' | 'reversed'>;
  base?: string;
  board_angles: { x: number; y: number; z: number };
  y_peak_pitch: number;
  phone_body_z: number;
  special_pattern?: { type: string; x_rewind?: number };
  obstacle_side_sensitive?: boolean;
  rotation_direction?: 'frontside' | 'backside';
  tolerance: FeatureVector;
}

export interface TrickFeatures extends FeatureVector {
  mode: DetectionMode;
  /** Graus de flip que rodaram e voltaram atrás (soma |dX| - |X líquido|). */
  x_rewind: number;
  maxG: number;
  airTime: number;
  contactTime: number;
  /** null quando não havia dados do telemóvel */
  bodyAvailable: boolean;
}

export interface RidingContext {
  probabilities: Record<Riding, number>;
  /** Probabilidade de a prancha andar com o tail à frente */
  tailFirst: number;
  /** Probabilidade de o corpo estar virado ao contrário da calibração */
  bodyOpposite: number;
  travelEvidence: number;
  bodyEvidence: number | null;
}

export interface PersonalSample {
  trickId: string;
  /** Features já normalizadas para base Regular / riding regular */
  features: FeatureVector;
  /** false se a amostra foi gravada sem telemóvel (body_z não foi medido) */
  bodyAvailable?: boolean;
  createdAt?: string;
}

export interface UserProfile {
  id?: string;
  stance: Stance;
  /** Direção do nose da prancha no referencial do telemóvel, medida na calibração (riding regular). */
  phoneMountNose?: Vec3;
  personalSamples?: PersonalSample[];
}

export interface Prediction {
  trickId: string;
  baseTrickId: string;
  name: string;
  riding: Riding;
  probability: number;
  /** Distância normalizada (em sigmas) ao alvo */
  distance: number;
  difficulty: Difficulty;
  category: Category;
}

export interface ReplayFrame {
  /** segundos relativos ao pop */
  t: number;
  q: Quat;
  euler: { x: number; y: number; z: number };
}

export interface ClassificationResult {
  detected: boolean;
  reason?: string;
  mode?: DetectionMode;
  features?: TrickFeatures;
  context?: RidingContext;
  predictions: Prediction[];
  unknownProbability: number;
  warnings: string[];
  replay: ReplayFrame[];
  events?: { popT: number; landT: number; contact?: [number, number] };
}

export interface EngineOptions {
  /** Posição do sensor face ao centro de rotação da prancha (metros, eixos da prancha) */
  mountOffset: Vec3;
  gyroRangeDps: number;
  topN: number;
  replayHz: number;
}

export const DEFAULT_OPTIONS: EngineOptions = {
  mountOffset: [0, 0, -0.02],
  gyroRangeDps: 2000,
  topN: 5,
  replayHz: 60
};
