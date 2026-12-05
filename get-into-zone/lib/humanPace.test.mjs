// Tests for the upload fill's human pace: npm test (Node strips the types).

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { PACE_MS, paceMs } from "./humanPace.ts"

describe("human pace", () => {
  test("every pause is seconds long and inside its step's range", () => {
    for (const [step, [low, high]] of Object.entries(PACE_MS)) {
      assert.ok(low >= 1000, `${step} starts at a second or more`)
      assert.equal(paceMs(step, () => 0), low)
      assert.equal(paceMs(step, () => 0.999999), high)
      const middle = paceMs(step, () => 0.5)
      assert.ok(middle > low && middle < high)
      assert.equal(middle, Math.round(middle))
    }
  })

  test("Ad suitability waits longest", () => {
    const longest = Math.max(...Object.values(PACE_MS).map(([, high]) => high))
    assert.equal(PACE_MS.adRead[1], longest)
  })
})
