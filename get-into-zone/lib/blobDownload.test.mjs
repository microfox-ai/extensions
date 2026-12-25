// Tests for saving a file the extension fetched itself (Midjourney's CDN
// answers Chrome's download manager with 403): npm test.
// The offscreen document and chrome.downloads are faked.

import assert from "node:assert/strict"
import { beforeEach, describe, test } from "node:test"

import { saveFetched } from "./blobDownload.ts"

const REMOTE = "https://cdn.midjourney.com/job-1/0_0.png?t=1"
const BLOB = "blob:chrome-extension://abc/1"

let calls
let deps

beforeEach(() => {
  calls = []
  deps = {
    toBlobUrl: async (url) => {
      calls.push(["toBlobUrl", url])
      return BLOB
    },
    revoke: async (blobUrl) => {
      calls.push(["revoke", blobUrl])
    },
    download: async (options) => {
      calls.push(["download", options])
      return 7
    },
    finished: async (id) => {
      calls.push(["finished", id])
      return "/Users/me/Downloads/midjourney/job-1_0.png"
    }
  }
})

describe("saveFetched", () => {
  test("hands Chrome the fetched bytes, never the remote URL", async () => {
    const file = await saveFetched(
      { url: REMOTE, filename: "midjourney/job-1_0.png", conflictAction: "uniquify", saveAs: false },
      deps
    )
    assert.equal(file, "/Users/me/Downloads/midjourney/job-1_0.png")
    assert.deepEqual(calls, [
      ["toBlobUrl", REMOTE],
      ["download", { url: BLOB, filename: "midjourney/job-1_0.png", conflictAction: "uniquify", saveAs: false }],
      ["finished", 7],
      ["revoke", BLOB]
    ])
  })

  test("frees the fetched bytes when the download fails", async () => {
    deps.finished = async () => {
      throw new Error("Download failed: FILE_NO_SPACE")
    }
    await assert.rejects(saveFetched({ url: REMOTE, filename: "a.png" }, deps), /FILE_NO_SPACE/)
    assert.deepEqual(calls.at(-1), ["revoke", BLOB])
  })

  test("starts no download when the file can't be fetched", async () => {
    deps.toBlobUrl = async () => {
      throw new Error("Couldn't load the file (403)")
    }
    await assert.rejects(saveFetched({ url: REMOTE, filename: "a.png" }, deps), /403/)
    assert.deepEqual(calls, [])
  })

  test("a failed revoke doesn't fail a saved file", async () => {
    deps.revoke = async () => {
      throw new Error("offscreen document closed")
    }
    assert.equal(
      await saveFetched({ url: REMOTE, filename: "a.png" }, deps),
      "/Users/me/Downloads/midjourney/job-1_0.png"
    )
  })
})
