import { calibratePhoneMount, classifyWindow, defaultReference, type ClassificationResult, type Riding, type Stance, type TrickRef, type UserProfile } from '../src/index';
import { createSession, simulateCalibration, simulateTrick, type SimOptions } from './generator';

export interface EvalCase {
  trick: TrickRef;
  stance: Stance;
  riding: Riding;
  seed: number;
  sim?: Partial<SimOptions>;
  calibrate?: boolean;
}

export interface EvalOutcome {
  expectedId: string;
  predictedId: string | null;
  predictedRiding: Riding | null;
  correctTrick: boolean;
  correctRiding: boolean;
  result: ClassificationResult;
}

/** Id esperado: a variante com nome próprio (ex.: fakie_ollie) se existir. */
export function expectedTrickId(trick: TrickRef, riding: Riding): string {
  const ref = defaultReference();
  if (riding === 'fakie' || riding === 'switch') return ref.variants.get(trick.id)?.[riding]?.id ?? trick.id;
  return trick.id;
}

export function runCase(c: EvalCase): EvalOutcome {
  const session = createSession(c.seed, c.stance);
  const profile: UserProfile = { stance: c.stance };
  const withPhone = c.sim?.withPhone ?? true;
  if (withPhone && c.calibrate !== false) {
    const cal = simulateCalibration(session, c.sim);
    profile.phoneMountNose = calibratePhoneMount(cal.board, cal.phone) ?? undefined;
  }
  const sim = simulateTrick(c.trick, session, { ...c.sim, riding: c.riding });
  const result = classifyWindow(sim.board, withPhone ? sim.phone : null, profile, {
    gyroRangeDps: c.sim?.gyroRangeDps ?? 2000
  });
  const top = result.predictions[0];
  const won = top && top.probability > result.unknownProbability;
  const expectedId = expectedTrickId(c.trick, c.riding);
  // fakie e regular têm os mesmos sinais: conta a manobra base como certa
  const predictedId = won ? top.trickId : null;
  return {
    expectedId,
    predictedId,
    predictedRiding: won ? top.riding : null,
    correctTrick: !!won && top.baseTrickId === c.trick.id,
    correctRiding: !!won && top.riding === c.riding,
    result
  };
}

export function accuracyByTrick(tricks: TrickRef[], n: number, make: (t: TrickRef, i: number) => EvalCase) {
  return tricks.map((trick) => {
    let ok = 0;
    const confused = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const out = runCase(make(trick, i));
      if (out.correctTrick) ok++;
      else {
        const key = out.predictedId ? out.result.predictions[0].baseTrickId : out.result.detected ? 'desconhecida' : `não detetada (${out.result.reason})`;
        confused.set(key, (confused.get(key) ?? 0) + 1);
      }
    }
    return { trick, accuracy: ok / n, confused };
  });
}
