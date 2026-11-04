# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

S-trick skateboard trick classifier: an engine that turns IMU telemetry (ESP32 + MPU-6050 under the board, plus the phone in the rider's pocket) into ranked trick predictions and a 3D replay series. There is no real recorded data yet, so a physics simulator (`sim/`) generates synthetic telemetry to test the engine. The user writes in European Portuguese; code comments, README and CLI output are in Portuguese.

## Project memory (Obsidian vault)

Cross-session context lives outside the repo in `../Projeto Strick Memória/`.
- At the start of a session, read `indice.md` there, then `decisoes.md` and the latest note in `sessoes/`.
- When an important decision is made, add an entry at the top of `decisoes.md` (date, decisão, motivo), in Portuguese.
- At the end of a work session, copy `sessoes/_modelo.md` to `sessoes/AAAA-MM-DD-tema.md` and fill it in. Add any new note to `indice.md`.
- When you learn something useful for future sessions (architecture, conventions, a solved problem), create or update a short note about it in the vault, on a single subject, and add a line to `indice.md`.
- Keep notes short and don't repeat information that is already in the code.

## Git

Commits and pull requests are authored by the user only. Never add any attribution to Claude: no `Co-Authored-By`, no `Claude-Session`, no "Generated with Claude Code", no line mentioning Claude, in commit messages or PR descriptions.

## Commands

On Windows, Node was installed via winget; a shell opened before that may need PATH refreshed (`$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")` in PowerShell, or prefix `/c/Program Files/nodejs` in Git Bash).

- `npm test` — vitest, all tests (~11 s)
- `npx vitest run tests/stance.test.ts` — one file; add `-t "kickflip e heelflip"` to filter by test name
- `npm run typecheck` — `tsc --noEmit` (no build step; no emit, ESM, `.json` imported via `resolveJsonModule`)
- `npm run sim -- <trickId> [--stance goofy] [--riding fakie|switch|reversed] [--seed N] [--gyro-range 4000] [--no-phone] [--no-calibration] [--csv out.csv]` — simulate one trick and print measured features, riding context and top-3
- `npm run confusion -- [--n 50] [--gyro-range 4000] [--no-phone]` — per-trick accuracy and confusions across the whole catalog; the main tool for checking that a change didn't regress classification

## Architecture

`src/` must stay **pure TypeScript with no Node APIs** — the same engine is meant to run in the React Native app (offline) and in an Express backend. Node-only code (fs, process) belongs in `sim/`.

Pipeline in `classifyWindow` (`src/index.ts`), one trick per window, ~2.4 s of pre-pop data required:
1. `signal.compensateLeverArm` removes ω×(ω×r)+α×r (sensor isn't at the rotation centre); without it free-fall detection fails during flips.
2. `segmentation.segment` finds pop (impact >2.5 g then free fall) → landing; if after the first landing there is a 0.3–3 s vibrating contact followed by another airborne phase, mode becomes `sustained_angle` (grind/slide), else `total_rotation`.
3. `orientation.trackOrientation` integrates gyro into quaternions (Mahony-style gravity correction only when |a|≈1 g) and `EulerTracker` (`math/quaternion.ts`) unwraps them into continuous angles: x = flip (roll), y = pitch (nose elevation, + = nose up), z = shuvit (yaw). Convention: `q = Rz(ψ)·Ry(−θ)·Rx(φ)`. Near θ=±90° (gimbal lock) ψ/φ are held.
4. `features.extractFeatures`: net x/y/z relative to just before the pop, `y_peak` = signed elevation extreme in the **first half** of the air/entry phase, `body_z` from phone yaw about gravity (`phone.ts`), `x_rewind` from raw gyro-x path (hospital flip). Grind mode uses mean angles over the contact window.
5. `context.buildContext` infers riding: travel direction from push accelerations along the nose axis, and "body opposite" by comparing the board-nose direction seen in the phone frame against the calibrated `profile.phoneMountNose` (from `calibratePhoneMount`). Produces probabilities for `regular | fakie | switch | reversed`.
6. `classifier.classifyFeatures`: for each riding hypothesis × base trick, catalog values are sign-flipped via `stance.signsFor` (goofy/switch mirror X, Z, body; reversed flips X, Y; **Y never flips for goofy**), then `d² = Σ((obs−exp)/(tol/2))²`, gated at 2×tol per axis, scored `P(riding)·exp(−d²/2)` plus an "unknown" class. When |y_peak| > 80 it also tests the equivalent Euler reading (ψ±180, ±180−θ, φ±180) — needed for dolphin flip/impossible.
7. `personal.ts`: with ≥5 user-**confirmed** samples (stored normalised to regular stance), targets blend toward the user's mean and tolerances shrink (floor 50%). Predictions must never be used as labels.

`tricks_reference.json` is the source of truth (validated by zod in `reference.ts`). Field is `board_angles` (not `target_angles`). Entries with `riding` + `base` (fakie_ollie, switch_ollie) are **naming variants only**: the classifier always uses the base trick's angles/tolerances and just swaps the displayed id/name.

The simulator (`sim/generator.ts`) builds Euler curves per trick from the same catalog and `signsFor`, derives body-frame gyro by differentiating quaternions, models specific force (0 g in air, impulses at pop/landing, grind vibration, lever arm), noise, bias and gyro clipping. `sim/evaluate.ts` (`runCase`, `accuracyByTrick`) is shared by tests and the confusion script. Its style jitter was chosen to match the JSON tolerances — simulator accuracy measures internal consistency, not real-world accuracy.

## Known constraints

- MPU-6050 saturates at ±2000°/s: triple flips fail (~45%) and emit `gyro_saturated`; tests assert this and assert they pass with `gyroRangeDps: 4000`. Don't "fix" this by loosening tolerances.
- Without phone data, tricks differing only in body rotation (pop shuvit vs 180, tre flip vs bigflip, etc.) are inherently ambiguous; a test asserts this.
- Without calibration, switch can't be detected (`phone_not_calibrated`).
- Boardslide vs lipslide are separated only by `y_peak` sign (`obstacle_side_unknown` warning).
