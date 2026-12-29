// Tests for src/midjourneyImages.ts, run against the built files: npm test.

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  editImagesOf,
  imageParams,
  requireImageRoles,
  resolveImagePaths,
  usesImageRoles
} from "../dist/midjourneyImages.js"

const A = "https://example.com/a.png"
const B = "https://example.com/b.png"
const JOB = "f77b8322-e954-4a25-93eb-c6fb5a203e01"

/** A bridge to an extension of this version, counting the calls it gets. */
function extension(version) {
  const calls = []
  return {
    calls,
    call: async (method) => {
      calls.push(method)
      if (method === "extension.info") return { version }
      throw new Error(`Unexpected call: ${method}`)
    }
  }
}

describe("imageParams", () => {
  test("what every Browse Hack reads goes out as before, with no version check", async () => {
    const bridge = extension("0.20.0")
    const params = await imageParams(bridge, {
      imagePrompts: [A],
      styleReferences: ["3808026652", `mj:${JOB}#2`],
      editImage: B
    })
    assert.deepEqual(params, {
      imagePrompts: [{ url: A }],
      styleReferences: [{ code: "3808026652" }, { jobId: JOB, index: 2 }],
      omniReferences: [],
      editImage: { url: B }
    })
    assert.deepEqual(bridge.calls, [])
  })

  test("one image in editImages is still sent as editImage", async () => {
    const params = await imageParams(extension("0.20.0"), { editImages: [A] })
    assert.deepEqual(params.editImage, { url: A })
    assert.equal(params.editImages, undefined)
  })

  test("several edit images, style percentages and the weights go to a new enough extension", async () => {
    const bridge = extension("0.29.0")
    const params = await imageParams(bridge, {
      editImages: [A, B],
      imagePrompts: [A],
      imageWeight: 2,
      styleReferences: [{ ref: A, percent: 80 }, { ref: "3808026652", percent: 30 }, B],
      styleWeight: 400
    })
    assert.deepEqual(params, {
      imagePrompts: [{ url: A }],
      styleReferences: [{ url: A, percent: 80 }, { code: "3808026652", percent: 30 }, { url: B }],
      omniReferences: [],
      editImages: [{ url: A }, { url: B }],
      imageWeight: 2,
      styleWeight: 400
    })
    assert.deepEqual(bridge.calls, ["extension.info"])
  })

  test("an older extension is told to update before anything is sent", async () => {
    for (const input of [
      { editImages: [A, B] },
      { imagePrompts: [A], imageWeight: 2 },
      { styleReferences: [A], styleWeight: 300 },
      { styleReferences: [{ ref: A, percent: 80 }, B] }
    ]) {
      await assert.rejects(imageParams(extension("0.28.0"), input), /need Browse Hack 0\.29\.0 or later.*has 0\.28\.0.*update_browse_hack/s)
    }
  })

  test("a percentage on a single style needs nothing new: one style isn't weighed", async () => {
    const bridge = extension("0.28.0")
    const input = { styleReferences: [{ ref: A, percent: 80 }] }
    assert.equal(usesImageRoles(input), false)
    assert.deepEqual((await imageParams(bridge, input)).styleReferences, [{ url: A, percent: 80 }])
    assert.deepEqual(bridge.calls, [])
  })

  test("more than four edit images, or an omni reference with an edit image, is refused", async () => {
    assert.throws(() => editImagesOf({ editImages: [A, B, A, B], editImage: A }), /at most 4 images/)
    await assert.rejects(imageParams(extension("0.29.0"), { editImages: [A], omniReferences: [B] }), /can't have both/)
  })

  test("a style code is only a style", async () => {
    await assert.rejects(imageParams(extension("0.29.0"), { editImages: ["3808026652"] }), /isn't a URL/)
  })
})

describe("requireImageRoles", () => {
  test("a batch is checked once, for the jobs that need it", async () => {
    const plain = extension("0.28.0")
    await requireImageRoles(plain, [{ imagePrompts: [A] }, { editImage: B }])
    assert.deepEqual(plain.calls, [])

    const old = extension("0.28.0")
    await assert.rejects(requireImageRoles(old, [{ imagePrompts: [A] }, { editImages: [A, B] }]), /0\.29\.0/)

    const current = extension("0.29.1")
    await requireImageRoles(current, [{ editImages: [A, B] }])
    await requireImageRoles(current, [{ editImages: [A, B] }])
    assert.deepEqual(current.calls, ["extension.info"])
  })
})

describe("resolveImagePaths", () => {
  test("a jobs file's relative paths are relative to the file, in every role", () => {
    const job = resolveImagePaths(
      {
        name: "one",
        imagePrompts: ["refs/a.png", A],
        styleReferences: ["refs/s.png", { ref: "s2.png", percent: 70 }, "3808026652", { ref: `mj:${JOB}#1` }],
        editImages: ["edit.png", "/abs/edit.png", "~/edit.png"]
      },
      "/batch/jobs.json"
    )
    assert.deepEqual(job, {
      name: "one",
      imagePrompts: ["/batch/refs/a.png", A],
      styleReferences: ["/batch/refs/s.png", { ref: "/batch/s2.png", percent: 70 }, "3808026652", { ref: `mj:${JOB}#1` }],
      editImages: ["/batch/edit.png", "/abs/edit.png", "~/edit.png"]
    })
  })
})
