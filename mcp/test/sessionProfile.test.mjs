// Tests for src/sessionProfile.ts (the Chrome profile a Claude session picked, kept across a restart
// of this server), run against the built files: npm test (builds first). Each test gets its own file.

import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, test } from "node:test"

import { SessionProfiles, sessionKey } from "../dist/sessionProfile.js"

const DAY = 24 * 3600_000
const A = { id: "a", label: "a@example.com" }
const B = { id: "b", label: "b@example.com" }

let dir, file

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bh-session-"))
  file = join(dir, "nested", "sessions.json")
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("sessionKey", () => {
  test("is the Claude session's id, which a restarted server gets again", () => {
    assert.equal(sessionKey({ CLAUDE_CODE_SESSION_ID: "s1", CLAUDE_CODE_HOST_SESSION_ID: "local_1" }), "s1")
    assert.equal(sessionKey({ CLAUDE_CODE_HOST_SESSION_ID: "local_1" }), "local_1")
  })

  test("is nothing where the app names no session", () => {
    assert.equal(sessionKey({}), undefined)
    assert.equal(sessionKey({ CLAUDE_CODE_SESSION_ID: "  " }), undefined)
  })
})

describe("SessionProfiles", () => {
  test("a new server of the same session reads the pick back", () => {
    new SessionProfiles("s1", file).set(A.id, A.label)
    assert.deepEqual(new SessionProfiles("s1", file).get(), { profileId: "a", label: "a@example.com" })
  })

  test("another session has no pick, and each keeps its own", () => {
    new SessionProfiles("s1", file).set(A.id, A.label)
    assert.equal(new SessionProfiles("s2", file).get(), undefined)
    new SessionProfiles("s2", file).set(B.id, B.label)
    assert.equal(new SessionProfiles("s1", file).get().profileId, "a")
    assert.equal(new SessionProfiles("s2", file).get().profileId, "b")
  })

  test("picking again replaces the pick", () => {
    const store = new SessionProfiles("s1", file)
    store.set(A.id, A.label)
    store.set(B.id, B.label)
    assert.equal(new SessionProfiles("s1", file).get().profileId, "b")
  })

  test("without a session id nothing is kept", () => {
    const store = new SessionProfiles(undefined, file)
    store.set(A.id, A.label)
    assert.equal(store.get(), undefined)
    assert.throws(() => readFileSync(file))
  })

  test("a pick older than 30 days is forgotten, and dropped from the file on the next save", () => {
    let now = 1_000_000
    new SessionProfiles("old", file, () => now).set(A.id, A.label)
    now += 31 * DAY
    assert.equal(new SessionProfiles("old", file, () => now).get(), undefined)
    new SessionProfiles("new", file, () => now).set(B.id, B.label)
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8"))), ["new"])
  })

  test("a broken file is read as empty and written over", () => {
    new SessionProfiles("s1", file).set(A.id, A.label)
    writeFileSync(file, "{ not json")
    const store = new SessionProfiles("s1", file)
    assert.equal(store.get(), undefined)
    store.set(B.id, B.label)
    assert.equal(store.get().profileId, "b")
  })

  test("the file holds profile ids and labels only", () => {
    new SessionProfiles("s1", file, () => 5).set(A.id, A.label)
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { s1: { profileId: "a", label: "a@example.com", at: 5 } })
  })
})
