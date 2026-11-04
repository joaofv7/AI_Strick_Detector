import { z } from 'zod';
import rawReference from '../tricks_reference.json';
import type { TrickRef } from './types';

const vec = z.object({ x: z.number(), y: z.number(), z: z.number() });

const trickSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(['air_basic', 'flip_trick', 'shuvit', 'advanced_combo', 'grind_slide']),
  detection_mode: z.enum(['total_rotation', 'sustained_angle']),
  difficulty: z.enum(['Beginner', 'Intermediate', 'Advanced', 'Pro']),
  riding: z.enum(['fakie', 'switch']).optional(),
  base: z.string().optional(),
  board_angles: vec,
  y_peak_pitch: z.number(),
  phone_body_z: z.number(),
  special_pattern: z.object({ type: z.string(), x_rewind: z.number().optional() }).optional(),
  obstacle_side_sensitive: z.boolean().optional(),
  rotation_direction: z.enum(['frontside', 'backside']).optional(),
  tolerance: z.object({
    x: z.number().positive(),
    y: z.number().positive(),
    z: z.number().positive(),
    y_peak: z.number().positive(),
    body_z: z.number().positive()
  })
});

const fileSchema = z.object({
  metadata: z.object({ version: z.string() }).passthrough(),
  tricks: z.array(trickSchema).min(1)
});

export interface Reference {
  version: string;
  tricks: TrickRef[];
  byId: Map<string, TrickRef>;
  /** Manobras base (sem riding), por modo de deteção */
  bases: { total_rotation: TrickRef[]; sustained_angle: TrickRef[] };
  /** variants[baseId][riding] = variante com nome próprio (ex.: Fakie Ollie) */
  variants: Map<string, Partial<Record<'fakie' | 'switch', TrickRef>>>;
}

/** Valida e indexa o catálogo. Lança erro com detalhe se o JSON estiver mal formado. */
export function loadReference(json: unknown = rawReference): Reference {
  const parsed = fileSchema.parse(json);
  const tricks = parsed.tricks as TrickRef[];
  const byId = new Map<string, TrickRef>();
  for (const t of tricks) {
    if (byId.has(t.id)) throw new Error(`id repetido no catálogo: ${t.id}`);
    byId.set(t.id, t);
  }
  const variants: Reference['variants'] = new Map();
  for (const t of tricks) {
    if (!t.riding) continue;
    if (!t.base || !byId.has(t.base)) throw new Error(`variante ${t.id} sem base válida`);
    const entry = variants.get(t.base) ?? {};
    entry[t.riding] = t;
    variants.set(t.base, entry);
  }
  const bases = {
    total_rotation: tricks.filter((t) => !t.riding && t.detection_mode === 'total_rotation'),
    sustained_angle: tricks.filter((t) => !t.riding && t.detection_mode === 'sustained_angle')
  };
  return { version: parsed.metadata.version, tricks, byId, bases, variants };
}

let cached: Reference | null = null;
export function defaultReference(): Reference {
  cached ??= loadReference();
  return cached;
}
