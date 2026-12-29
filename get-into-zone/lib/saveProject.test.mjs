// Tests for on-page saves that wait for a project to be picked: npm test.
// chrome.storage, chrome.action and chrome.windows are faked.

import assert from "node:assert/strict"
import { beforeEach, describe, test } from "node:test"

let local
let session
let popupOpens
let windowsOpened
let popupFails
let listeners

const area = (read) => ({
  get: async (keys) => {
    const store = read()
    const names = typeof keys === "string" ? [keys] : keys
    return Object.fromEntries(names.filter((key) => key in store).map((key) => [key, structuredClone(store[key])]))
  },
  set: async (items) => {
    Object.assign(read(), structuredClone(items))
  },
  remove: async (key) => {
    delete read()[key]
  }
})

globalThis.chrome = {
  storage: {
    local: area(() => local),
    session: area(() => session),
    onChanged: { addListener: (fn) => listeners.push(fn) }
  },
  action: {
    openPopup: async () => {
      if (popupFails) throw new Error("Could not find an active browser window.")
      popupOpens += 1
    }
  },
  windows: { create: async (options) => windowsOpened.push(options) },
  runtime: { getURL: (path) => `chrome-extension://test/${path}` }
}

const {
  LAST_FLUSH_KEY,
  PENDING_SAVE_TTL_MS,
  POPUP_INTENT_TTL_MS,
  askForProject,
  flushPendingSaves,
  holdSave,
  initSaveProject,
  pendingSaves,
  pickedProject,
  readPopupIntent,
  saveOrAskForProject
} = await import("./saveProject.ts")

const request = { action: "queueSparkboardIndex", sourceUrl: "https://example.com/a.jpg", tags: ["web"] }

beforeEach(() => {
  local = {}
  session = {}
  popupOpens = 0
  windowsOpened = []
  popupFails = false
  listeners = []
})

describe("pickedProject", () => {
  test("a real id is picked; nothing, blanks and the old placeholders are not", () => {
    assert.equal(pickedProject(" 6ae0ab50f6ee367b42bf6bef "), "6ae0ab50f6ee367b42bf6bef")
    for (const none of [undefined, null, "", "   ", "default", "all", 7]) assert.equal(pickedProject(none), undefined)
  })
})

describe("saveOrAskForProject", () => {
  test("with a project picked the save goes straight out and no popup opens", async () => {
    local.selectedProjectId = "p1"
    const queued = []
    const result = await saveOrAskForProject(request, 5, {
      queue: async (r) => (queued.push(r), { success: true })
    })
    assert.deepEqual(result, { success: true })
    assert.equal(queued.length, 1)
    assert.equal(popupOpens, 0)
    assert.deepEqual(await pendingSaves(), [])
  })

  test("with none picked the save is held and the popup opens on Settings", async () => {
    const queued = []
    const result = await saveOrAskForProject(request, 5, {
      queue: async (r) => (queued.push(r), { success: true })
    })
    assert.equal(result.success, false)
    assert.equal(result.needsProject, true)
    assert.equal(queued.length, 0)
    assert.equal(popupOpens, 1)
    const held = await pendingSaves()
    assert.equal(held.length, 1)
    assert.equal(held[0].id, result.pendingId)
    assert.equal(held[0].tabId, 5)
    assert.deepEqual(held[0].request, request)
    assert.equal((await readPopupIntent())?.tab, "settings")
  })

  test('the old "default" placeholder counts as none picked', async () => {
    local.selectedProjectId = "default"
    const result = await saveOrAskForProject(request, 5, { queue: async () => ({ success: true }) })
    assert.equal(result.needsProject, true)
  })

  test("when the toolbar popup can't open, the popup page opens in its own window", async () => {
    popupFails = true
    await askForProject()
    assert.equal(windowsOpened.length, 1)
    assert.equal(windowsOpened[0].url, "chrome-extension://test/popup.html")
    assert.equal(windowsOpened[0].type, "popup")
  })
})

describe("flushPendingSaves", () => {
  test("picking a project sends every held save and tells each tab", async () => {
    await holdSave({ ...request, sourceUrl: "https://example.com/1.jpg" }, 5)
    await holdSave({ ...request, sourceUrl: "https://example.com/2.jpg" }, 6)
    local.selectedProjectId = "p1"
    const queued = []
    const told = []
    const summary = await flushPendingSaves({
      queue: async (r) => (queued.push(r.sourceUrl), { success: true }),
      notifyTab: async (tabId, message) => told.push([tabId, message.action, message.success])
    })
    assert.deepEqual(queued, ["https://example.com/1.jpg", "https://example.com/2.jpg"])
    assert.deepEqual(told, [
      [5, "pendingSaveResult", true],
      [6, "pendingSaveResult", true]
    ])
    assert.equal(summary.saved, 2)
    assert.equal(summary.failed, 0)
    assert.equal(summary.projectId, "p1")
    assert.deepEqual(await pendingSaves(), [])
    assert.equal(session[LAST_FLUSH_KEY].saved, 2)
  })

  test("a save that fails is counted with its reason, and a closed tab stops nothing", async () => {
    await holdSave(request, 5)
    await holdSave(request, 6)
    local.selectedProjectId = "p1"
    let n = 0
    const summary = await flushPendingSaves({
      queue: async () => (++n === 1 ? { success: false, message: "Worker dispatch failed: 500" } : { success: true }),
      notifyTab: async () => {
        throw new Error("No tab with id")
      }
    })
    assert.equal(summary.saved, 1)
    assert.equal(summary.failed, 1)
    assert.equal(summary.message, "Worker dispatch failed: 500")
  })

  test("nothing goes out while no project is picked, and the saves stay held", async () => {
    await holdSave(request, 5)
    const summary = await flushPendingSaves({ queue: async () => assert.fail("must not save") })
    assert.equal(summary, undefined)
    assert.equal((await pendingSaves()).length, 1)
  })

  test("a held save is dropped after ten minutes", async () => {
    await holdSave(request, 5, 1_000)
    assert.equal((await pendingSaves(1_000 + PENDING_SAVE_TTL_MS - 1)).length, 1)
    assert.equal((await pendingSaves(1_000 + PENDING_SAVE_TTL_MS)).length, 0)
  })

  test("the popup stops opening on Settings two minutes after the save asked", async () => {
    await askForProject(1_000)
    assert.ok(await readPopupIntent(1_000 + POPUP_INTENT_TTL_MS - 1))
    assert.equal(await readPopupIntent(1_000 + POPUP_INTENT_TTL_MS), undefined)
  })
})

describe("initSaveProject", () => {
  test("held saves go out when a project is picked in storage", async () => {
    await holdSave(request, 5)
    const queued = []
    initSaveProject({ queue: async (r) => (queued.push(r), { success: true }) })
    local.selectedProjectId = "p1"
    // Not this key, not this area, and not a real project: nothing happens.
    listeners[0]({ tags: { newValue: "a" } }, "local")
    listeners[0]({ selectedProjectId: { newValue: "p1" } }, "session")
    listeners[0]({ selectedProjectId: { newValue: "default" } }, "local")
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(queued.length, 0)
    listeners[0]({ selectedProjectId: { newValue: "p1" } }, "local")
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(queued.length, 1)
  })
})
