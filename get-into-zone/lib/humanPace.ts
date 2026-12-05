// How long the upload fill pauses between actions on a monetised channel. Studio's
// Monetisation and Ad suitability steps refuse a form filled at machine speed, so
// there the fill waits a few seconds at every step, as a person reading it would.

export type PaceStep = "field" | "step" | "monetization" | "adRead" | "adSubmit" | "schedule"

/** [shortest, longest] pause in ms before each kind of action. */
export const PACE_MS: Record<PaceStep, [number, number]> = {
  /** Between two fields on Details. */
  field: [1500, 4000],
  /** Before Next. */
  step: [4000, 9000],
  /** Inside Monetisation: after its dialog opens, and before Done. */
  monetization: [3000, 6000],
  /** Reading Ad suitability's questions before ticking. */
  adRead: [6000, 12000],
  /** After ticking, before Submit rating. */
  adSubmit: [5000, 9000],
  /** Before the schedule's date and its time. */
  schedule: [2000, 4000]
}

export function paceMs(step: PaceStep, random: () => number = Math.random): number {
  const [low, high] = PACE_MS[step]
  return Math.round(low + (high - low) * random())
}
