// Tests for the YouTube Studio tab's Shorts helpers: npm test (Node strips the types).

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  emptyDays,
  filterContent,
  parseShortsPack,
  pickReference,
  takenDays,
  titleSimilarity
} from "./youtubeShorts.ts"
import { readVisibility, studioDay } from "./youtubeSchedule.ts"

describe("shorts-pack.json", () => {
  test("merges the defaults into each short, the short winning", () => {
    const { pack, errors } = parseShortsPack({
      channel: "@atomic-rap",
      schedule: { time: "9:05" },
      defaults: { tags: ["deadpool"], madeForKids: false, title: "Deadpool Aura Edit" },
      shorts: [{ video: "shorts/1.mp4" }, { video: "shorts/2.mp4", title: "Wolverine Aura Edit", scheduleAt: "2026-12-01T10:00" }]
    })
    assert.deepEqual(errors, [])
    assert.equal(pack.channel, "@atomic-rap")
    assert.deepEqual(pack.schedule, { time: "09:05", from: null })
    assert.equal(pack.entries[0].title, "Deadpool Aura Edit")
    assert.equal(pack.entries[1].title, "Wolverine Aura Edit")
    assert.equal(pack.entries[1].channel, "@atomic-rap")
    assert.deepEqual(pack.entries[0].tags, ["deadpool"])
  })

  test("says what's missing", () => {
    const { errors } = parseShortsPack({ schedule: { time: "25:00", from: "soon" }, shorts: [{ title: "x" }] })
    assert.equal(errors.length, 4)
    assert.match(errors.join(" "), /no channel/)
    assert.match(errors.join(" "), /schedule.time/)
    assert.match(errors.join(" "), /schedule.from/)
    assert.match(errors.join(" "), /shorts\[0\] has no "video"/)
  })
})

describe("scheduling Shorts on empty days", () => {
  test("skips days that already have a short, across a month end", () => {
    assert.deepEqual(emptyDays(["2026-11-29", "2026-12-01"], 3, "2026-11-29"), ["2026-11-30", "2026-12-02", "2026-12-03"])
  })

  test("reads Studio's date column", () => {
    assert.equal(studioDay("12 Jan 2027 Scheduled"), "2027-01-12")
    assert.equal(studioDay("Nov 3, 2026 Published"), "2026-11-03")
    assert.equal(studioDay("Draft"), null)
  })
})

describe("the short a draft copies", () => {
  const filled = [
    { videoId: "a", title: "Deadpool Aura Edit #deadpool", visibility: "Scheduled", date: "2027-01-12", draft: false },
    { videoId: "b", title: "Breaking Bad Aura Edit #breakingbad #walterwhite", visibility: "Public", date: "2026-11-03", draft: false }
  ]

  test("matches the draft's file-name title to the closest short", () => {
    assert.ok(titleSimilarity("breaking-bad-3.mp4", filled[1].title) > titleSimilarity("breaking-bad-3.mp4", filled[0].title))
    assert.deepEqual(pickReference("breaking-bad-3.mp4", filled), { short: filled[1], similar: true })
  })

  test("falls back to the latest when nothing matches", () => {
    assert.deepEqual(pickReference("VID_20261104.mp4", filled), { short: filled[0], similar: false })
    assert.equal(pickReference("x", []), null)
  })
})

describe("a channel's content list", () => {
  const items = [
    { videoId: "s1", title: "Escanor", visibility: "Scheduled", date: "2026-12-29", draft: false },
    { videoId: "p1", title: "Gogeta", visibility: "Public", date: "2026-12-01", draft: false, views: "1,204" },
    { videoId: "v1", title: "Never Give Up", visibility: "Private", date: "2025-10-24", draft: false },
    { videoId: "u1", title: "Teaser", visibility: "Unlisted", date: "2026-11-30", draft: false },
    { videoId: "d1", title: "VID_2026.mp4", visibility: "Draft", date: null, draft: true }
  ]

  test("filters by status", () => {
    assert.deepEqual(filterContent(items, "scheduled").map((item) => item.videoId), ["s1"])
    assert.deepEqual(filterContent(items, "drafts").map((item) => item.videoId), ["d1"])
    assert.deepEqual(filterContent(items, "public").map((item) => item.videoId), ["p1"])
    assert.deepEqual(filterContent(items, "private").map((item) => item.videoId), ["v1"])
    assert.deepEqual(filterContent(items, "unlisted").map((item) => item.videoId), ["u1"])
    assert.equal(filterContent(items, "all").length, 5)
  })

  test("the days taken are every dated item's but drafts', once each and sorted", () => {
    assert.deepEqual(takenDays([...items, { ...items[0], videoId: "s2" }]), ["2025-10-24", "2026-11-30", "2026-12-01", "2026-12-29"])
  })

  test("extra days count as taken", () => {
    assert.deepEqual(emptyDays([...takenDays(items), "2026-12-30"], 2, "2026-12-29"), ["2026-12-31", "2027-01-01"])
  })
})

describe("a video's visibility on its page", () => {
  test("reads a schedule's day and time", () => {
    assert.deepEqual(readVisibility("Scheduled 29 Dec 2026, 6:30\u202fpm"), { visibility: "scheduled", date: "2026-12-29", time: "18:30" })
    assert.deepEqual(readVisibility("Scheduled\nDec 29, 2026 18:05"), { visibility: "scheduled", date: "2026-12-29", time: "18:05" })
  })

  test("reads the other states", () => {
    assert.deepEqual(readVisibility("Private"), { visibility: "private", date: null, time: null })
    assert.deepEqual(readVisibility("Public"), { visibility: "public", date: null, time: null })
    assert.deepEqual(readVisibility("Unlisted"), { visibility: "unlisted", date: null, time: null })
    assert.deepEqual(readVisibility("Draft"), { visibility: "draft", date: null, time: null })
    assert.deepEqual(readVisibility(""), { visibility: null, date: null, time: null })
  })
})
