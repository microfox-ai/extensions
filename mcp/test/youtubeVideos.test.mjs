// Tests for src/youtubeVideos.ts (the tools for videos already on a channel), run against the built files:
// npm test (builds first). A fake extension bridge records what the server sends.

import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, test } from "node:test"

import {
  deleteVideos,
  fillDrafts,
  listContent,
  moveSchedule,
  setVisibility,
  splitScheduleAt,
  updateDetails
} from "../dist/youtubeVideos.js"

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "browse-hack-videos-"))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function fakeBridge(answers = {}) {
  const calls = []
  return {
    calls,
    called: (method) => calls.filter((call) => call.method === method),
    async call(method, params, timeoutMs) {
      calls.push({ method, params, timeoutMs })
      if (answers[method]) return answers[method](params)
      if (method === "youtube.editOpen") {
        return { sessionId: "e1", tabId: 9, channel: { name: "Get into Zone", handle: "@getintozone" }, fields: Object.keys(params.fields), warnings: [] }
      }
      if (method === "youtube.editCommit") return { ok: true, message: "Saved.", filled: ["Title"], warnings: [] }
      return { ok: true }
    }
  }
}

const VIDEO = "Kt0MlDxb04I"

describe("splitScheduleAt", () => {
  test("splits the date and pads the time", () => {
    assert.deepEqual(splitScheduleAt("2026-12-29T9:05"), { date: "2026-12-29", time: "09:05" })
    assert.deepEqual(splitScheduleAt("2026-12-29 18:30"), { date: "2026-12-29", time: "18:30" })
    assert.deepEqual(splitScheduleAt("2026-12-29"), { date: "2026-12-29" })
  })

  test("refuses anything else", () => {
    assert.throws(() => splitScheduleAt("29 Dec 2026"), /YYYY-MM-DDTHH:MM/)
    assert.throws(() => splitScheduleAt("2026-12-29T25:00"), /HH:MM/)
  })
})

describe("setVisibility", () => {
  test("sends a schedule's date and time apart", async () => {
    const bridge = fakeBridge()
    await setVisibility(bridge, { channel: "@getintozone", videoId: VIDEO, visibility: "scheduled", scheduleAt: "2026-12-29T18:30" })
    assert.deepEqual(bridge.called("youtube.setVisibility")[0].params, {
      channel: "@getintozone",
      videoId: VIDEO,
      visibility: "scheduled",
      date: "2026-12-29",
      time: "18:30"
    })
  })

  test("a schedule needs its day, and only a schedule takes one", async () => {
    const bridge = fakeBridge()
    await assert.rejects(setVisibility(bridge, { channel: "@g", videoId: VIDEO, visibility: "scheduled" }), /needs scheduleAt/)
    await assert.rejects(
      setVisibility(bridge, { channel: "@g", videoId: VIDEO, visibility: "private", scheduleAt: "2026-12-29T18:30" }),
      /scheduled" only/
    )
    assert.equal(bridge.calls.length, 0)
  })

  test("asks for a newer Browse Hack when the extension doesn't know the command", async () => {
    const bridge = fakeBridge({
      "youtube.setVisibility": () => {
        throw new Error("Unknown method: youtube.setVisibility")
      }
    })
    await assert.rejects(setVisibility(bridge, { channel: "@g", videoId: VIDEO, visibility: "private" }), /Browse Hack 0\.26\.0 or later/)
  })
})

describe("moveSchedule", () => {
  test("schedules on the new day, keeping the time unless one is given", async () => {
    const bridge = fakeBridge()
    await moveSchedule(bridge, { channel: "@g", videoId: VIDEO, date: "2027-01-02" })
    await moveSchedule(bridge, { channel: "@g", videoId: VIDEO, date: "2027-01-03", time: "7:00" })
    assert.deepEqual(
      bridge.called("youtube.setVisibility").map((call) => call.params),
      [
        { channel: "@g", videoId: VIDEO, visibility: "scheduled", date: "2027-01-02" },
        { channel: "@g", videoId: VIDEO, visibility: "scheduled", date: "2027-01-03", time: "07:00" }
      ]
    )
    await assert.rejects(moveSchedule(bridge, { channel: "@g", videoId: VIDEO, date: "2 Jan" }), /YYYY-MM-DD/)
  })
})

describe("updateDetails", () => {
  test("opens the video's page with only the fields given, streams the thumbnail, then saves", async () => {
    const image = join(dir, "thumb.png")
    writeFileSync(image, Buffer.alloc(1500 * 1024, 2))
    const bridge = fakeBridge()
    const result = await updateDetails(bridge, { channel: "@g", videoId: VIDEO, fields: { title: "New title", tags: [] }, thumbnail: image })

    assert.deepEqual(bridge.called("youtube.editOpen")[0].params, { channel: "@g", videoId: VIDEO, fields: { title: "New title", tags: [] } })
    const chunks = bridge.called("youtube.uploadChunk").map((call) => call.params)
    assert.deepEqual(
      chunks.map((chunk) => `${chunk.sessionId} ${chunk.fileId} ${chunk.name} ${chunk.mime} ${chunk.index}/${chunk.total}`),
      ["e1 thumbnail thumb.png image/png 0/2", "e1 thumbnail thumb.png image/png 1/2"]
    )
    assert.deepEqual(bridge.called("youtube.editCommit")[0].params, { sessionId: "e1", thumbnailId: "thumbnail" })
    assert.equal(result.ok, true)
    assert.equal(result.channel, "Get into Zone @getintozone")
    assert.deepEqual(result.changed, ["Title"])
    assert.equal(result.tabId, undefined)
  })

  test("a refused save gives the tab that was left open", async () => {
    const bridge = fakeBridge({
      "youtube.editCommit": () => ({ ok: false, message: "Studio didn't save: Title is too long. The tab is left open.", warnings: [], filled: [], tabId: 9 })
    })
    const result = await updateDetails(bridge, { channel: "@g", videoId: VIDEO, fields: { title: "x" } })
    assert.equal(result.ok, false)
    assert.equal(result.tabId, 9)
    assert.equal(bridge.called("youtube.editCommit")[0].params.thumbnailId, undefined)
  })

  test("needs something to change, and an absolute image path", async () => {
    const bridge = fakeBridge()
    await assert.rejects(updateDetails(bridge, { channel: "@g", videoId: VIDEO, fields: {} }), /fields to change/)
    await assert.rejects(updateDetails(bridge, { channel: "@g", videoId: VIDEO, thumbnail: "thumb.png" }), /absolute path/)
    await assert.rejects(updateDetails(bridge, { channel: "@g", videoId: VIDEO, thumbnail: join(dir, "missing.png") }), /isn't in/)
    assert.equal(bridge.calls.length, 0)
  })

  test("aborts the session when streaming fails", async () => {
    const image = join(dir, "thumb.jpg")
    writeFileSync(image, "jpg")
    const bridge = fakeBridge({
      "youtube.uploadChunk": () => {
        throw new Error("The tab closed.")
      }
    })
    await assert.rejects(updateDetails(bridge, { channel: "@g", videoId: VIDEO, thumbnail: image }), /The tab closed\. Nothing was saved; .* tab 9/)
    assert.deepEqual(bridge.called("youtube.uploadAbort")[0].params, { sessionId: "e1" })
    assert.equal(bridge.called("youtube.editCommit").length, 0)
  })
})

describe("the other commands", () => {
  test("listContent passes its filters through", async () => {
    const bridge = fakeBridge()
    await listContent(bridge, { channel: "@g", status: "scheduled", emptyDays: 3, from: "2026-12-10" })
    assert.deepEqual(bridge.called("youtube.listContent")[0].params, { channel: "@g", status: "scheduled", emptyDays: 3, from: "2026-12-10" })
    await assert.rejects(listContent(bridge, { channel: "@g", from: "tomorrow" }), /YYYY-MM-DD/)
  })

  test("deleteVideos gives each video time", async () => {
    const bridge = fakeBridge()
    await deleteVideos(bridge, { channel: "@g", videoIds: [VIDEO, "abcdefghijk"] })
    const [call] = bridge.called("youtube.deleteVideos")
    assert.deepEqual(call.params, { channel: "@g", videoIds: [VIDEO, "abcdefghijk"] })
    assert.equal(call.timeoutMs, 240_000)
  })

  test("fillDrafts fills 5 drafts by default, with time for each", async () => {
    const bridge = fakeBridge()
    await fillDrafts(bridge, { channel: "@g", time: "9:30" })
    const [call] = bridge.called("youtube.fillDrafts")
    assert.deepEqual(call.params, { channel: "@g", time: "09:30", limit: 5, clickSchedule: false })
    assert.equal(call.timeoutMs, 3 * 60_000 + 5 * 11 * 60_000)
  })
})
