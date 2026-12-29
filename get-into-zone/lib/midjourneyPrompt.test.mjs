// Tests for how a Midjourney prompt is written with its attached images: npm test (Node strips the types).
// The weights and the prompt's shape are midjourney.com's own, read from its code on 30 Dec 2026.

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { generatePrompt, splitPrompt, styleRefList, styleWeight } from "./midjourneyPrompt.ts"

const A = "https://cdn.midjourney.com/u/a.png"
const B = "https://cdn.midjourney.com/u/b.png"
const C = "https://cdn.midjourney.com/u/c.png"

describe("style percentages", () => {
  test("the slider's percentage is the weight the site writes", () => {
    // The site's slider stops, left to right.
    const stops = [0.1, 0.3, 0.5, 0.8, 1, 3.3, 5.5, 7.8, 10]
    stops.forEach((weight, i) => assert.equal(styleWeight(i * 12.5), weight))
    assert.equal(styleWeight(60), 2.8)
    assert.equal(styleWeight(40), 0.8)
  })

  test("out of range and unreadable percentages stay inside the slider", () => {
    assert.equal(styleWeight(-20), 0.1)
    assert.equal(styleWeight(250), 10)
    assert.equal(styleWeight(Number.NaN), 1)
  })

  test("several styles carry their weights; 50% and no percentage are the plain style", () => {
    assert.equal(
      styleRefList([{ ref: A, percent: 75 }, { ref: "3808026652", percent: 25 }, { ref: B, percent: 50 }, { ref: C }]),
      `${A}::5.5 3808026652::0.5 ${B} ${C}`
    )
  })

  test("one style has no weight, as the site shows no slider for it", () => {
    assert.equal(styleRefList([{ ref: A, percent: 90 }]), A)
  })
})

describe("generatePrompt", () => {
  test("inspiration images lead the prompt, with their weight", () => {
    assert.equal(
      generatePrompt({ text: "a red fox", flags: "--ar 3:4 --iw 0.5", imagePrompts: [A, B], imageWeight: 2 }),
      `${A} ${B} a red fox --ar 3:4 --iw 2`
    )
  })

  test("a weight with nothing to weigh is left out", () => {
    assert.equal(generatePrompt({ text: "a red fox", imageWeight: 2, styleWeight: 300 }), "a red fox")
    // A style code typed in the prompt still takes the style weight.
    assert.equal(
      generatePrompt({ text: "a red fox", flags: "--sref 123456", styleWeight: 300 }),
      "a red fox --sref 123456 --sw 300"
    )
  })

  test("a style mix replaces the prompt's own --sref and --sw", () => {
    assert.equal(
      generatePrompt({
        text: "a red fox",
        flags: "--sref 111 222 --sw 50 --raw",
        styles: [{ ref: A, percent: 100 }, { ref: "999", percent: 0 }],
        styleWeight: 400
      }),
      `a red fox --raw --sref ${A}::10 999::0.1 --sw 400`
    )
  })

  test("edit images go in --edit, on the edit model, in the first image's frame", () => {
    assert.equal(
      generatePrompt({ text: "put the knight on the horse", editUrls: [A, B], editAr: "91:51" }),
      `put the knight on the horse --ar 91:51 --edit ${A} ${B} --v 8.2`
    )
  })

  test("the prompt's own aspect ratio and version win", () => {
    assert.equal(
      generatePrompt({ text: "as a sketch", flags: "--ar 1:1 --v 8.1 --edit old", editUrls: [A], editAr: "91:51" }),
      `as a sketch --ar 1:1 --v 8.1 --edit ${A}`
    )
    assert.equal(
      generatePrompt({ text: "as a sketch", flags: "--niji 8", editUrls: [A] }),
      `as a sketch --niji 8 --edit ${A}`
    )
  })

  test("edit, inspiration and style together", () => {
    assert.equal(
      generatePrompt({
        text: "pencil sketch of this image",
        imagePrompts: [C],
        styles: [{ ref: B, percent: 75 }, { ref: "2708276657" }],
        editUrls: [A],
        editAr: "3:4"
      }),
      `${C} pencil sketch of this image --ar 3:4 --sref ${B}::5.5 2708276657 --edit ${A} --v 8.2`
    )
  })

  test("more than four edit images, or an omni reference with an edit image, is refused", () => {
    assert.throws(() => generatePrompt({ text: "x", editUrls: [A, B, C, A, B] }), /at most 4 images/)
    assert.throws(() => generatePrompt({ text: "x", editUrls: [A], omniRefs: [B] }), /can't have both/)
  })

  test("an omni reference alone is written as before", () => {
    assert.equal(generatePrompt({ text: "a knight", flags: "--v 7", omniRefs: [A] }), `a knight --v 7 --oref ${A}`)
  })
})

describe("splitPrompt", () => {
  test("parameters in the prompt join the extra flags", () => {
    assert.deepEqual(splitPrompt("a red fox --ar 3:4", "--raw"), { text: "a red fox", flags: "--ar 3:4 --raw" })
    assert.throws(() => splitPrompt("--ar 3:4"), /text prompt is required/)
  })
})
