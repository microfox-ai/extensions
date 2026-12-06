// Tests for the schedule's date and time helpers: npm test (Node strips the types).
// The samples are what YouTube Studio's Visibility step showed on 2026-11-05 (en-IN).

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { scheduleShown, timeLike, timeMinutes, studioDay, visibilityLine } from "./youtubeSchedule.ts"

const NARROW = " "

describe("timeMinutes", () => {
  test("reads Studio's 12-hour time with the narrow no-break space", () => {
    assert.equal(timeMinutes(`6:30${NARROW}pm`), 18 * 60 + 30)
    assert.equal(timeMinutes(`12:00${NARROW}am`), 0)
    assert.equal(timeMinutes("12:15 PM"), 12 * 60 + 15)
    assert.equal(timeMinutes("6.30 p.m."), 18 * 60 + 30)
  })

  test("reads 24-hour times and refuses what isn't a time", () => {
    assert.equal(timeMinutes("18:30"), 18 * 60 + 30)
    assert.equal(timeMinutes("09:05"), 9 * 60 + 5)
    assert.equal(timeMinutes("24:00"), null)
    assert.equal(timeMinutes("13:00 pm"), null)
    assert.equal(timeMinutes(""), null)
  })
})

describe("timeLike", () => {
  test("writes the time in the box's own form", () => {
    assert.equal(timeLike(`6:30${NARROW}pm`, 20, 0), `8:00${NARROW}pm`)
    assert.equal(timeLike(`6:30${NARROW}pm`, 9, 5), `9:05${NARROW}am`)
    assert.equal(timeLike("12:00 AM", 18, 30), "6:30 PM")
    assert.equal(timeLike("6:30pm", 0, 15), "12:15am")
    assert.equal(timeLike("6.30 p.m.", 18, 30), "6.30 p.m.")
    assert.equal(timeLike("18:30", 7, 0), "07:00")
  })

  test("what it writes reads back as the same minutes", () => {
    for (const sample of [`6:30${NARROW}pm`, "12:00 AM", "18:30", "6.30 p.m."]) {
      for (const [h, m] of [[0, 0], [9, 5], [12, 0], [18, 30], [23, 59]]) {
        assert.equal(timeMinutes(timeLike(sample, h, m)), h * 60 + m, `${sample} → ${h}:${m}`)
      }
    }
  })
})

describe("the schedule's date", () => {
  test("Studio's date trigger reads as the day, either order", () => {
    assert.equal(studioDay("6 Nov 2026"), "2026-11-06")
    assert.equal(studioDay("Nov 6, 2026"), "2026-11-06")
  })
})

// A scheduled video's page says only "Scheduled" under Visibility (seen 2026-12-06, en-IN): its day and time
// are in the Visibility popup, on the date trigger and in the time box.
describe("a scheduled video's day and time, from its Visibility popup", () => {
  test("reads the date trigger and the time box", () => {
    assert.deepEqual(scheduleShown("7 Dec 2026", "6:30 PM"), { date: "2026-12-07", time: "18:30" })
    assert.deepEqual(scheduleShown("Dec 7, 2026", `6:30${NARROW}pm`), { date: "2026-12-07", time: "18:30" })
    assert.deepEqual(scheduleShown("7 Dec 2026", "18:05"), { date: "2026-12-07", time: "18:05" })
    assert.deepEqual(scheduleShown("1 Jan 2027", "12:00 AM"), { date: "2027-01-01", time: "00:00" })
  })

  test("leaves out what it can't read", () => {
    assert.deepEqual(scheduleShown("", ""), { date: null, time: null })
    assert.deepEqual(scheduleShown("7 Dec 2026", ""), { date: "2026-12-07", time: null })
  })
})

describe("a video's visibility in one line", () => {
  test("a schedule's day and time go after Studio's word", () => {
    assert.equal(visibilityLine({ text: "Scheduled", visibility: "scheduled", date: "2026-12-07", time: "18:30" }), "Scheduled 2026-12-07 18:30")
    assert.equal(visibilityLine({ text: "Scheduled", visibility: "scheduled", date: "2026-12-07", time: null }), "Scheduled 2026-12-07")
  })

  test("anything else is what Studio says", () => {
    assert.equal(visibilityLine({ text: "Private", visibility: "private", date: null, time: null }), "Private")
    assert.equal(visibilityLine({ text: "Scheduled", visibility: "scheduled", date: null, time: null }), "Scheduled")
    assert.equal(visibilityLine({ text: "Scheduled 29 Dec 2026, 6:30 pm", visibility: "scheduled", date: "2026-12-29", time: "18:30" }), "Scheduled 29 Dec 2026, 6:30 pm")
    assert.equal(visibilityLine(undefined), undefined)
  })
})
