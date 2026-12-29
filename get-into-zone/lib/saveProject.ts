// Which MediaMake project the on-page Save buttons save to, and what happens when
// none is picked yet: the save is held, the popup opens on Settings to pick one,
// and the held save goes to that project's media as soon as it is picked.
//
// Held saves live in chrome.storage.session, so they outlast the service worker
// going to sleep while the popup is open, and are gone when Chrome closes.

export const PROJECT_KEY = "selectedProjectId"
export const PENDING_SAVES_KEY = "pendingSaves"
export const POPUP_INTENT_KEY = "popupIntent"
export const LAST_FLUSH_KEY = "pendingSavesFlushed"

// A held save is dropped after this long without a project.
export const PENDING_SAVE_TTL_MS = 10 * 60_000
// How long the popup keeps opening on Settings after a save asked for a project.
export const POPUP_INTENT_TTL_MS = 2 * 60_000

export interface SaveResult {
  success: boolean
  message?: string
  data?: unknown
}

export interface PendingSave {
  id: string
  tabId?: number
  request: Record<string, unknown>
  at: number
}

export interface PopupIntent {
  tab: "settings"
  reason: "pick-project"
  at: number
}

export interface FlushSummary {
  at: number
  projectId: string
  saved: number
  failed: number
  message?: string
}

// The stored project id, or undefined when none is picked. Older versions of the
// popup stored the placeholder "default"; "all" is the Midjourney tab's filter.
export function pickedProject(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const id = value.trim()
  return id && id !== "default" && id !== "all" ? id : undefined
}

export async function savedProjectId(): Promise<string | undefined> {
  const stored = await chrome.storage.local.get(PROJECT_KEY)
  return pickedProject(stored[PROJECT_KEY])
}

async function readPending(now: number): Promise<PendingSave[]> {
  const stored = await chrome.storage.session.get(PENDING_SAVES_KEY)
  const list = Array.isArray(stored[PENDING_SAVES_KEY]) ? stored[PENDING_SAVES_KEY] : []
  return list.filter((save: PendingSave) => now - save.at < PENDING_SAVE_TTL_MS)
}

export async function pendingSaves(now = Date.now()): Promise<PendingSave[]> {
  return readPending(now)
}

export async function holdSave(
  request: Record<string, unknown>,
  tabId?: number,
  now = Date.now()
): Promise<PendingSave> {
  const save: PendingSave = {
    id: `save_${now}_${Math.random().toString(36).slice(2, 8)}`,
    tabId,
    request,
    at: now
  }
  await chrome.storage.session.set({
    [PENDING_SAVES_KEY]: [...(await readPending(now)), save]
  })
  return save
}

// The held saves that are still fresh, removed from the store.
export async function takePendingSaves(now = Date.now()): Promise<PendingSave[]> {
  const fresh = await readPending(now)
  await chrome.storage.session.set({ [PENDING_SAVES_KEY]: [] })
  return fresh
}

export async function readPopupIntent(now = Date.now()): Promise<PopupIntent | undefined> {
  const stored = await chrome.storage.session.get(POPUP_INTENT_KEY)
  const intent = stored[POPUP_INTENT_KEY] as PopupIntent | undefined
  return intent && now - intent.at < POPUP_INTENT_TTL_MS ? intent : undefined
}

export async function clearPopupIntent() {
  await chrome.storage.session.remove(POPUP_INTENT_KEY)
}

// Opens the extension's popup on its Settings tab. Chrome opens the toolbar popup
// only in a focused browser window; when it can't, the popup page opens in a small
// window of its own instead.
export async function askForProject(now = Date.now()) {
  const intent: PopupIntent = { tab: "settings", reason: "pick-project", at: now }
  await chrome.storage.session.set({ [POPUP_INTENT_KEY]: intent })
  try {
    await chrome.action.openPopup()
  } catch {
    await chrome.windows.create({
      url: chrome.runtime.getURL("popup.html"),
      type: "popup",
      width: 440,
      height: 640
    })
  }
}

export const NEEDS_PROJECT_MESSAGE =
  "Pick the project to save to in the Browse Hack popup. This saves as soon as you pick one."

export interface SaveDeps {
  queue: (request: Record<string, unknown>) => Promise<SaveResult>
  ask?: () => Promise<void>
  notifyTab?: (tabId: number, message: Record<string, unknown>) => Promise<unknown>
  now?: () => number
}

// An on-page Save: goes straight to the picked project's media, or is held while
// the popup asks for a project.
export async function saveOrAskForProject(
  request: Record<string, unknown>,
  tabId: number | undefined,
  deps: SaveDeps
): Promise<SaveResult & { needsProject?: boolean; pendingId?: string }> {
  if (await savedProjectId()) return deps.queue(request)
  const held = await holdSave(request, tabId, deps.now?.())
  try {
    await (deps.ask ?? askForProject)()
  } catch {
    // The page still says what to do; the save stays held.
  }
  return {
    success: false,
    needsProject: true,
    pendingId: held.id,
    message: NEEDS_PROJECT_MESSAGE
  }
}

// A project was picked: every held save goes to it, and each page that asked is
// told how its save went.
export async function flushPendingSaves(deps: SaveDeps): Promise<FlushSummary | undefined> {
  const projectId = await savedProjectId()
  if (!projectId) return undefined
  const held = await takePendingSaves(deps.now?.())
  if (!held.length) return undefined
  const summary: FlushSummary = {
    at: deps.now?.() ?? Date.now(),
    projectId,
    saved: 0,
    failed: 0
  }
  for (const save of held) {
    let result: SaveResult
    try {
      result = await deps.queue(save.request)
    } catch (error) {
      result = {
        success: false,
        message: error instanceof Error ? error.message : String(error)
      }
    }
    if (result.success) summary.saved += 1
    else {
      summary.failed += 1
      summary.message = result.message
    }
    if (typeof save.tabId === "number" && deps.notifyTab) {
      await deps
        .notifyTab(save.tabId, {
          action: "pendingSaveResult",
          pendingId: save.id,
          success: result.success,
          message: result.message
        })
        .catch(() => undefined)
    }
  }
  await chrome.storage.session.set({ [LAST_FLUSH_KEY]: summary })
  return summary
}

// Background: held saves go out when a project is picked in the popup.
export function initSaveProject(deps: SaveDeps) {
  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace !== "local" || !changes[PROJECT_KEY]) return
    if (pickedProject(changes[PROJECT_KEY].newValue)) void flushPendingSaves(deps)
  })
}
