import type { PlasmoCSConfig } from "plasmo"

import {
  channelMatches,
  type EditableField,
  type YoutubeAbVariant,
  type YoutubeChannel,
  type YoutubeChannelCard,
  type YoutubeFillResult,
  type YoutubeUploadInfo,
  ratingSaved
} from "../lib/youtubeUpload"
import { readVisibility, scheduleShown, studioDay, timeLike, timeMinutes, visibilityLine } from "../lib/youtubeSchedule"
import type { StudioShort } from "../lib/youtubeShorts"
import { thumbnailOnly, thumbnailProblem, thumbnailRefused, uploadErrorMessage, type ThumbnailEvents } from "../lib/youtubeThumbnail"

// YouTube Studio: lists the channels in the account menu, switches between
// them, and fills the upload dialog from info.json: Details, Monetisation, Ad
// suitability and Video elements (end screen, cards) on the way. It stops on the
// Visibility step and never clicks Save, Publish or Schedule.
//
// Content scripts can't read Studio's Polymer data, so everything here goes by
// the page's markup: element ids, radio names and the menus' test-id values.

export const config: PlasmoCSConfig = {
  matches: ["https://studio.youtube.com/*"],
  run_at: "document_idle"
}

type FileStart = { type: "file-start"; id: string; name: string; mime: string; total: number }
// Port messages are JSON, so chunks travel as base64 text.
type FileChunk = { type: "chunk"; id: string; index: number; base64: string }
type FillMsg = {
  type: "fill"
  info: YoutubeUploadInfo
  videoId: string
  thumbnailId?: string
  abThumbnailIds?: string[]
  /** Click Schedule at the end (the popup's choice). */
  finish?: boolean
}
/** Fill a draft that's already uploaded: its row is on this tab's content list. */
type FillDraftMsg = { type: "fill-draft"; info: YoutubeUploadInfo; draftId: string; finish?: boolean }
/** Fill the upload dialog the user opened on this tab (a draft's Edit draft): everything but the video. Its thumbnails come first as files. */
type FillOpenMsg = {
  type: "fill-open"
  info: YoutubeUploadInfo
  thumbnailId?: string
  abThumbnailIds?: string[]
  finish?: boolean
}
/** Change an uploaded video's details on its page (this tab is on it), then Save. Its thumbnail comes first as a file. */
type EditMsg = { type: "edit"; info: YoutubeUploadInfo; fields: EditableField[]; thumbnailId?: string }

const CATEGORY_PREFIX = "CREATOR_VIDEO_CATEGORY_"
const COMMENT_STATE = { on: "COMMENTS_ENABLEMENT_STATE_ON", off: "COMMENTS_ENABLEMENT_STATE_OFF" }
const COMMENT_MODERATION = {
  none: "COMMENTS_MODERATION_TYPE_ALLOW_ALL",
  basic: "COMMENTS_MODERATION_TYPE_AUTOMOD",
  strict: "COMMENTS_MODERATION_TYPE_AUTOMOD_HOLD_MORE",
  "hold-all": "COMMENTS_MODERATION_TYPE_HOLD_ALL"
}
const WHO_CAN_COMMENT = {
  anyone: "ALLOWED_COMMENTER_MODE_ANYONE",
  subscribers: "ALLOWED_COMMENTER_MODE_SUBSCRIBERS_MEMBERS_APPROVED_USERS"
}
const COMMENT_SORT = { top: "VIDEO_COMMENT_SORT_ORDER_TOP", newest: "VIDEO_COMMENT_SORT_ORDER_LATEST" }
const LICENSE = { standard: "VIDEO_LICENSE_STANDARD", "creative-commons": "VIDEO_LICENSE_CREATIVE_COMMONS" }
const REMIXING = {
  "video-and-audio": "REMIX_SOURCE_OPTION_OPT_IN",
  "audio-only": "REMIX_SOURCE_OPTION_VISUAL_OPT_OUT_AND_PERFORM_ACTIONS",
  off: "REMIX_SOURCE_OPTION_OPT_OUT_AND_MUTE_DERIVATIVES"
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.action === "giz-ytstudio-ping") {
    sendResponse({ ok: true, ...pageState() })
    return true
  }
  if (msg?.action === "giz-ytstudio-channels") {
    listChannels().then(
      (channels) => sendResponse({ ok: true, channels }),
      (error) => sendResponse({ ok: false, error: errorText(error) })
    )
    return true
  }
  if (msg?.action === "giz-ytstudio-shorts") {
    listShorts().then(
      (shorts) => sendResponse({ ok: true, shorts }),
      (error) => sendResponse({ ok: false, error: errorText(error) })
    )
    return true
  }
  if (msg?.action === "giz-ytstudio-details") {
    readDetails().then(
      async (fields) => sendResponse({ ok: true, fields, visibility: await pageVisibilityWithSchedule().catch(pageVisibility) }),
      (error) => sendResponse({ ok: false, error: errorText(error) })
    )
    return true
  }
  if (msg?.action === "giz-ytstudio-visibility") {
    changeVisibility(msg.change as VisibilityChange).then(sendResponse, (error) =>
      sendResponse({ ok: false, error: errorText(error) })
    )
    return true
  }
  if (msg?.action === "giz-ytstudio-delete") {
    deleteVideo().then(sendResponse, (error) => sendResponse({ ok: false, error: errorText(error) }))
    return true
  }
  if (msg?.action === "giz-ytstudio-switch") {
    switchChannel(String(msg.channel || "")).then(sendResponse, (error) =>
      sendResponse({ ok: false, error: errorText(error) })
    )
    return true
  }
  return false
})

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "giz-youtube-upload") return
  const bins = new Map<string, { name: string; mime: string; total: number; parts: Uint8Array[] }>()

  const reply = (result: Promise<YoutubeFillResult>) =>
    void result.then(
      (outcome) => port.postMessage({ type: "result", result: outcome }),
      (error) => port.postMessage({ type: "result", result: { ok: false, message: errorText(error), warnings: [], filled: [] } })
    )

  const take = (id?: string) => {
    const bin = id ? bins.get(id) : undefined
    if (!bin || bin.parts.length !== bin.total || bin.parts.some((part) => !part)) return null
    return new File(bin.parts, bin.name, { type: bin.mime })
  }

  port.onMessage.addListener((msg: FileStart | FileChunk | FillMsg | FillDraftMsg | FillOpenMsg | EditMsg) => {
    if (msg.type === "edit") {
      const thumbnail = take(msg.thumbnailId)
      bins.clear()
      const warnings = msg.thumbnailId && !thumbnail ? ["The thumbnail file didn't arrive in full, so it wasn't set."] : []
      reply(editDetails(msg.info, msg.fields || [], thumbnail, warnings))
      return
    }
    if (msg.type === "fill-draft") {
      reply(
        openDraft(msg.draftId).then((opened) =>
          typeof opened === "string"
            ? { ok: false, message: opened, warnings: [], filled: [] }
            : fillForm(opened, msg.info, null, [], !!msg.finish, [`Draft: ${msg.draftId}`], [])
        )
      )
      return
    }
    if (msg.type === "fill-open") {
      const thumbnail = take(msg.thumbnailId)
      const abThumbnails = (msg.abThumbnailIds || []).map((id) => take(id))
      bins.clear()
      const warnings = msg.thumbnailId && !thumbnail ? ["The thumbnail file didn't arrive in full; add it by hand."] : []
      reply(fillOpenDialog(msg.info, thumbnail, abThumbnails, !!msg.finish, warnings))
      return
    }
    if (msg.type === "file-start") {
      bins.set(msg.id, { name: msg.name, mime: msg.mime, total: msg.total, parts: [] })
      return
    }
    if (msg.type === "chunk") {
      const bin = bins.get(msg.id)
      if (bin && typeof msg.base64 === "string") bin.parts[msg.index] = base64ToBytes(msg.base64)
      return
    }
    if (msg.type === "fill") {
      const video = take(msg.videoId)
      const thumbnail = take(msg.thumbnailId)
      const abThumbnails = (msg.abThumbnailIds || []).map((id) => take(id))
      bins.clear()
      reply(fillUpload(msg.info, video, thumbnail, abThumbnails, !!msg.finish))
    }
  })
})

// --- Page helpers ---

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function waitFor<T>(get: () => T | null | undefined | false, ms = 5000): Promise<T | null> {
  const start = Date.now()
  return new Promise((resolve) => {
    const tick = () => {
      const value = get()
      if (value) return resolve(value)
      if (Date.now() - start > ms) return resolve(null)
      setTimeout(tick, 100)
    }
    tick()
  })
}

function shown(el: Element | null | undefined): el is HTMLElement {
  return !!el && !!(el as HTMLElement).offsetParent
}

function firstShown<T extends Element>(selector: string, root: ParentNode = document): T | null {
  return (Array.from(root.querySelectorAll<T>(selector)).find(shown) as T | undefined) ?? null
}

function text(el: Element | null | undefined): string {
  return ((el as HTMLElement | null)?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim()
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * The header's account button, which opens the menu with Switch account. Studio shows one of two:
 * on a channel you own, ytd-topbar-menu-button-renderer with button#avatar-btn; on one you reach
 * through its permissions (any role: manager, editor, viewer), ytcp-topbar-menu-button-renderer
 * labelled "<channel> · You're a manager" (Studio's showNewAccountSwitcher, set by isDelegatedAccess).
 */
function accountButton(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>("#avatar-btn") ||
    document.querySelector<HTMLElement>("#account-button") ||
    document.querySelector<HTMLElement>("ytcp-header ytcp-topbar-menu-button-renderer, ytcp-bare-header ytcp-topbar-menu-button-renderer") ||
    document.querySelector<HTMLElement>("ytcp-header ytd-topbar-menu-button-renderer, ytcp-bare-header ytd-topbar-menu-button-renderer")
  )
}

function pageState() {
  const channelId = location.pathname.match(/\/channel\/(UC[\w-]{22})/)?.[1] || ""
  const channelName = text(document.querySelector("#entity-name"))
  return {
    // Loaded once it names its channel; the account button is only needed to switch channels.
    ready: !!channelName,
    channelId,
    // A channel shared with you through its permissions opens with ?c=<its id>; without it Studio says Oops.
    context: new URLSearchParams(location.search).get("c") || "",
    channelName,
    uploadReady: !!filePicker() || !!dialog()?.querySelector("#title-textarea #textbox"),
    // An upload dialog past its file step is open: a draft the user opened with Edit draft.
    draftOpen: !filePicker() && !!currentStep()
  }
}

function dismissWelcome() {
  const welcome = firstShown<HTMLElement>("ytcp-warm-welcome-dialog #dismiss-button")
  welcome?.click()
}

// --- Channels (avatar menu → Switch account) ---

function accountItems(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("ytd-account-item-renderer")).filter(shown)
}

function readChannel(item: HTMLElement): YoutubeChannel {
  const name = text(item.querySelector("#channel-title"))
  const lines = (item.innerText || "").split("\n").map((line) => line.trim()).filter(Boolean)
  const handleAt = lines.findIndex((line) => line.startsWith("@"))
  const selected = item.querySelector("#selected")
  return {
    name: name || lines[0] || "",
    handle: handleAt >= 0 ? lines[handleAt] : "",
    byline: lines.slice(handleAt >= 0 ? handleAt + 1 : 1).join(" · "),
    selected: !!selected && !selected.hasAttribute("hidden") && shown(selected)
  }
}

const accountMenuOpen = () => accountItems().length > 0 || !!firstShown("ytd-compact-link-renderer")

/** Why a menu may not have shown: Studio draws nothing in a tab Chrome isn't showing. */
function offScreen(): string {
  return document.visibilityState === "hidden"
    ? " Chrome isn't showing this Studio tab (its window is minimized or behind another app), and Studio only draws its menus on screen: bring that Chrome window forward and try again."
    : ""
}

/** The account button toggles the menu; wait out its closing animation. */
async function closeAccountMenu() {
  if (!accountMenuOpen()) return
  accountButton()?.click()
  await waitFor(() => !accountMenuOpen(), 3000)
}

async function openAccountList(): Promise<HTMLElement[]> {
  dismissWelcome()
  const avatar = await waitFor(accountButton, 5000)
  if (!avatar) {
    throw new Error(
      "Couldn't find YouTube Studio's account button (top right, it opens Switch account), so the channel can't be switched. " +
        "Switch to the channel in Studio by hand and try again."
    )
  }
  // Start from a closed menu so the click below opens it.
  await closeAccountMenu()
  avatar.click()
  const switcher = await waitFor(
    () =>
      firstShown<HTMLElement>("ytd-compact-link-renderer[has-secondary]") ||
      Array.from(document.querySelectorAll<HTMLElement>("ytd-compact-link-renderer")).find(
        (link) => shown(link) && /switch account/i.test(text(link))
      )
  )
  if (!switcher) throw new Error(`Couldn't find Switch account in YouTube Studio's account menu.${offScreen()}`)
  ;(switcher.querySelector<HTMLElement>("tp-yt-paper-item") || switcher).click()
  const first = await waitFor(() => accountItems().length > 0, 8000)
  if (!first) throw new Error(`YouTube Studio's channel list didn't open.${offScreen()}`)
  // The list fills in over a moment; wait until it stops growing.
  let count = 0
  for (let i = 0; i < 10 && accountItems().length !== count; i++) {
    count = accountItems().length
    await sleep(300)
  }
  return accountItems()
}

async function listChannels(): Promise<YoutubeChannel[]> {
  try {
    return (await openAccountList()).map(readChannel)
  } finally {
    await closeAccountMenu()
  }
}

async function switchChannel(wanted: string) {
  const items = await openAccountList()
  const channels = items.map(readChannel)
  const index = channels.findIndex((channel) => channelMatches(channel, wanted))
  if (index < 0) {
    await closeAccountMenu()
    return { ok: false, error: `No channel "${wanted}" in this profile's YouTube accounts.`, channels }
  }
  const channel = channels[index]
  if (channel.selected) {
    await closeAccountMenu()
    return { ok: true, already: true, channel }
  }
  // Studio reloads on the chosen channel's dashboard.
  ;(items[index].querySelector<HTMLElement>("tp-yt-paper-icon-item") || items[index]).click()
  return { ok: true, switched: true, channel }
}

// --- Upload dialog ---

/**
 * Where the form being filled lives: the upload dialog, or, while a video that's up already is changed on its
 * own page, that page (or its Visibility popup). The page's fields are the upload dialog's, so the same helpers fill both.
 */
let formRoot: (() => HTMLElement | null) | null = null

function dialog(): HTMLElement | null {
  return formRoot ? formRoot() : document.querySelector<HTMLElement>("ytcp-uploads-dialog")
}

/** The "Select files" step; its file input itself is hidden. */
function filePicker(): HTMLInputElement | null {
  const picker = firstShown("ytcp-uploads-dialog ytcp-uploads-file-picker")
  return picker?.querySelector<HTMLInputElement>("input[type=file]") ?? null
}

function setFile(input: HTMLInputElement, file: File) {
  const transfer = new DataTransfer()
  transfer.items.add(file)
  input.files = transfer.files
  input.dispatchEvent(new Event("change", { bubbles: true }))
}

/** Replaces a contenteditable box's text the way typing would, so Studio's model sees it. */
function setEditable(box: HTMLElement, value: string): boolean {
  box.focus()
  const range = document.createRange()
  range.selectNodeContents(box)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  if (value) document.execCommand("insertText", false, value)
  else document.execCommand("delete")
  box.blur()
  return box.innerText.replace(/\n+$/, "") === value
}

function radio(name: string): HTMLElement | null {
  return dialog()?.querySelector<HTMLElement>(`tp-yt-paper-radio-button[name="${name}"]`) ?? null
}

function chooseRadio(name: string): boolean {
  const button = radio(name)
  if (!button) return false
  if (button.getAttribute("aria-checked") !== "true") button.click()
  return button.getAttribute("aria-checked") === "true"
}

function checkboxState(box: Element): boolean | null {
  const role = box.matches("[role=checkbox]") ? box : box.querySelector("[role=checkbox]")
  const state = role?.getAttribute("aria-checked")
  return state === "true" ? true : state === "false" ? false : null
}

async function setCheckbox(box: HTMLElement | null, want: boolean): Promise<boolean> {
  if (!box) return false
  if (checkboxState(box) !== want) {
    ;(box.querySelector<HTMLElement>("[role=checkbox]") || box).click()
    await sleep(150)
  }
  return checkboxState(box) === want
}

function advancedCheckbox(test: RegExp): HTMLElement | null {
  const boxes = Array.from(
    dialog()?.querySelectorAll<HTMLElement>("ytcp-video-metadata-editor-advanced ytcp-checkbox-lit") || []
  )
  return (
    boxes.find((box) => test.test(box.querySelector("[role=checkbox]")?.getAttribute("aria-label") || text(box))) ||
    null
  )
}

function menuItem(testId: string): HTMLElement | null {
  return firstShown<HTMLElement>(`tp-yt-paper-item[test-id="${CSS.escape(testId)}"]`)
}

/** Opens a Studio dropdown and picks the item with this test-id (or this exact text). */
async function chooseFromDropdown(
  select: Element | null,
  match: { testId?: string; text?: string }
): Promise<boolean> {
  const trigger = select?.querySelector<HTMLElement>("ytcp-text-dropdown-trigger, ytcp-dropdown-trigger")
  if (!trigger) return false
  trigger.click()
  const item = await waitFor(() => {
    if (match.testId) {
      const byId = menuItem(match.testId)
      if (byId) return byId
    }
    if (!match.text) return null
    const want = match.text.toLowerCase()
    return Array.from(document.querySelectorAll<HTMLElement>("tp-yt-paper-item")).find(
      (el) => shown(el) && text(el).toLowerCase() === want
    )
  }, 3000)
  if (!item) {
    trigger.click()
    await sleep(200)
    return false
  }
  item.scrollIntoView({ block: "center" })
  item.click()
  await sleep(300)
  return true
}

async function chooseLanguage(language: string): Promise<boolean> {
  const input = dialog()?.querySelector("ytcp-form-language-input#language-input")
  if (!input) return false
  const code = /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(language) ? language : undefined
  return chooseFromDropdown(input, { testId: code, text: language })
}

/** Sort by has no id; it is the advanced select whose menu offers the sort orders. */
async function chooseCommentSort(testId: string): Promise<boolean> {
  const selects = Array.from(
    dialog()?.querySelectorAll<HTMLElement>("ytcp-video-metadata-editor-advanced ytcp-form-select:not([id])") || []
  ).filter((select) => shown(select) && !select.closest("ytcp-form-language-input"))
  for (const select of selects.reverse()) {
    if (await chooseFromDropdown(select, { testId })) return true
  }
  return false
}

const tagChips = (bar: HTMLElement) => Array.from(bar.querySelectorAll<HTMLElement>("ytcp-chip, ytcp-chip-lit"))

/** Removes every tag already there, with each chip's remove button (or the field's clear-all). False when some stay. */
async function clearTags(bar: HTMLElement): Promise<boolean> {
  const clearAll = Array.from(bar.querySelectorAll<HTMLElement>("#clear-button, ytcp-icon-button, yt-icon-button")).find(
    (button) => !button.closest("ytcp-chip, ytcp-chip-lit") && /clear|delete all|remove all/i.test(button.getAttribute("aria-label") || button.id)
  )
  if (clearAll && tagChips(bar).length) {
    press(clearAll)
    await sleep(300)
  }
  for (let round = 0; round < 3 && tagChips(bar).length; round++) {
    for (const chip of tagChips(bar)) {
      const remove =
        chip.querySelector<HTMLElement>("#delete-icon, #remove-icon, #delete-button, [aria-label^='Remove' i], [aria-label^='Delete' i]") ||
        chip.shadowRoot?.querySelector<HTMLElement>("#delete-icon, #remove-icon, [aria-label^='Remove' i], [aria-label^='Delete' i]") ||
        chip.querySelector<HTMLElement>("yt-icon, ytcp-icon-button")
      remove?.click()
      await sleep(80)
    }
    await sleep(200)
  }
  return tagChips(bar).length === 0
}

async function addTags(tags: string[], replace = false): Promise<number> {
  const bar = dialog()?.querySelector<HTMLElement>("#tags-container")
  const input = bar?.querySelector<HTMLInputElement>("input#text-input")
  if (!bar || !input) return 0
  if (replace && !(await clearTags(bar))) return -1
  if (!tags.length) return 0
  input.focus()
  input.value = tags.join(", ")
  input.dispatchEvent(new Event("input", { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }))
  input.blur()
  await sleep(300)
  return bar.querySelectorAll("ytcp-chip, ytcp-chip-lit").length
}

/** What Studio says about a thumbnail it refused: an error under the thumbnails, or its toast. */
function thumbnailError(): string {
  const near = Array.from(
    dialog()?.querySelectorAll<HTMLElement>("ytcp-video-thumbnail-editor [class*=error], ytcp-video-thumbnail-editor #error-message") || []
  )
  const toasts = Array.from(document.querySelectorAll<HTMLElement>("tp-yt-paper-toast, ytcp-toast, ytcp-app-snackbar, #toast"))
  return [...new Set([...near, ...toasts].filter(shown).map(text).filter(Boolean))].join(" ")
}

/** Asks contents/youtubeStudioPage.ts, in Studio's own page, to act on this element; null if no answer comes. */
function askPage(type: string, target: Element, extra: Record<string, unknown> = {}): Promise<any> {
  const id = Math.random().toString(36).slice(2)
  target.setAttribute("data-browse-hack-target", id)
  return new Promise((resolve) => {
    const done = (answer: any) => {
      clearTimeout(timer)
      window.removeEventListener("message", onMessage)
      target.removeAttribute("data-browse-hack-target")
      resolve(answer)
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data
      if (event.source === window && data?.source === "browse-hack-ytstudio" && data.type === `${type}-done` && data.id === id) done(data)
    }
    const timer = setTimeout(() => done(null), 3000)
    window.addEventListener("message", onMessage)
    window.postMessage({ source: "browse-hack-ytstudio-cs", type, id, ...extra }, location.origin)
  })
}

/** When each thumbnail upload of this fill began: Set test and Next wait for them (waitForThumbnails). */
const thumbnailStarts: number[] = []
/** The least time a thumbnail gets to go up before the form moves on, and the most it is waited for. */
const THUMBNAIL_SETTLE_MS = 15_000
const THUMBNAIL_MAX_MS = 120_000

/**
 * A spinner turning in one of Studio's thumbnail slots: an upload still going. Only a spinning one
 * (its active attribute) counts, so an idle element left on the page can't hold the form up.
 */
function thumbnailBusy(): boolean {
  const slots = ["ytcp-thumbnail-uploader", "ytcp-video-custom-still-editor"]
  const selector = slots.flatMap((slot) => [`${slot} tp-yt-paper-spinner`, `${slot} tp-yt-paper-spinner-lite`]).join(", ")
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).some((spinner) => shown(spinner) && spinner.hasAttribute("active"))
}

/**
 * Holds the form until the thumbnails set so far have gone up: Studio previews a thumbnail at once and
 * uploads it after, and moving on (Next, Set test) while it uploads can lose it. Each gets at least
 * THUMBNAIL_SETTLE_MS from its start and no spinner left in its slot, for up to THUMBNAIL_MAX_MS.
 */
async function waitForThumbnails(warnings: string[]) {
  if (!thumbnailStarts.length) return
  const last = Math.max(...thumbnailStarts)
  thumbnailStarts.length = 0
  const settled = await waitFor(
    () => Date.now() - last >= THUMBNAIL_SETTLE_MS && !thumbnailBusy(),
    Math.max(0, last + THUMBNAIL_MAX_MS - Date.now())
  )
  if (!settled) warnings.push("A thumbnail was still uploading after 2 minutes when Browse Hack went on; check it went in.")
  const late = thumbnailError()
  if (late) warnings.push(`Studio said about a thumbnail: ${late}`)
}

/**
 * Gives one of Studio's thumbnail uploaders (the video's, or an A/B testing slot's) an image, and
 * waits for its upload to start. Studio previews the file at once and uploads it after, so a failure can
 * come a few seconds after the preview; waitForThumbnails holds the form until it is up. Null when it went in.
 */
async function uploadImage(uploader: HTMLElement, file: File): Promise<string | null> {
  const input = uploader.querySelector<HTMLInputElement>("input#file-loader")
  if (!input) return `There's no file input for the thumbnail ${file.name}.`
  const editor = uploader.closest<HTMLElement>("ytcp-video-custom-still-editor")
  const seen: ThumbnailEvents = { started: false, reverted: false, messages: [] }
  const onStart = () => {
    seen.started = true
    thumbnailStarts.push(Date.now())
  }
  const onRevert = () => (seen.reverted = true)
  // Studio fires this with no message at the start of every upload, to clear the last error: only one
  // that says something is a refusal.
  const onError = (event: Event) => {
    const said = uploadErrorMessage((event as CustomEvent).detail)
    if (said) seen.messages.push(said)
  }
  uploader.addEventListener("upload-started", onStart)
  uploader.addEventListener("upload-reverted", onRevert)
  editor?.addEventListener("custom-still-upload-error", onError)
  try {
    // Set from the isolated world, the file previews but its upload fails; set from the page it goes up.
    const set = await askPage("set-file", input, { file })
    // No page script (a tab opened before Browse Hack was updated): set it from here.
    if (!set?.ok) setFile(input, file)
    await waitFor(() => seen.started || thumbnailRefused(seen), 8000)
    if (seen.started && !thumbnailRefused(seen)) await waitFor(() => thumbnailRefused(seen), 5000)
  } finally {
    uploader.removeEventListener("upload-started", onStart)
    uploader.removeEventListener("upload-reverted", onRevert)
    editor?.removeEventListener("custom-still-upload-error", onError)
  }
  // The editor's own error text, which only the page can read: it is empty after an upload Studio took.
  const errors = editor ? ((await askPage("read-errors", editor))?.errors as string[] | undefined) : undefined
  if (errors?.length) seen.messages.push(...errors)
  return thumbnailProblem(file.name, seen, thumbnailRefused(seen) ? thumbnailError() : "")
}

/** The video's own thumbnail. Custom thumbnails need a phone-verified channel. */
async function setThumbnail(file: File): Promise<string | null> {
  const uploader = dialog()?.querySelector<HTMLElement>("ytcp-video-custom-still-editor ytcp-thumbnail-uploader") ||
    dialog()?.querySelector<HTMLElement>("ytcp-thumbnail-uploader")
  if (!uploader) return "There's no thumbnail upload on this page."
  return uploadImage(uploader, file)
}

async function choosePlaylists(names: string[], filled: string[], warnings: string[]) {
  const trigger = dialog()?.querySelector<HTMLElement>("ytcp-video-metadata-playlists ytcp-text-dropdown-trigger")
  if (!trigger) {
    warnings.push("There's no Playlists field on this page.")
    return
  }
  trigger.click()
  const list = await waitFor(() => firstShown<HTMLElement>("ytcp-playlist-dialog #playlists-list") ||
    firstShown<HTMLElement>("ytcp-playlist-dialog tp-yt-paper-dialog"), 5000)
  const pdialog = list?.closest("ytcp-playlist-dialog")
  if (!pdialog) {
    warnings.push("The playlist picker didn't open.")
    return
  }
  await sleep(500)
  const listRoot = pdialog.querySelector("#playlists-list") || pdialog
  const rows = Array.from(listRoot.querySelectorAll<HTMLElement>("ytcp-checkbox-lit")).filter(shown)
  const title = (box: HTMLElement) =>
    box.querySelector("[role=checkbox]")?.getAttribute("aria-label")?.trim() ||
    text(box.closest("li, ytcp-ve, label") || box.parentElement)
  const label = (box: HTMLElement) => title(box).toLowerCase()
  for (const name of names) {
    const want = name.trim().toLowerCase()
    const box = rows.find((row) => label(row) === want) || rows.find((row) => label(row).startsWith(want))
    if (!box) {
      const available = rows.map(title)
      warnings.push(
        `No playlist "${name}" on this channel` +
          (available.length ? ` (it has: ${available.join(", ")}).` : " (it has none).")
      )
      continue
    }
    if (await setCheckbox(box, true)) filled.push(`Playlist: ${name}`)
    else warnings.push(`Couldn't tick the playlist "${name}".`)
  }
  const done =
    Array.from(pdialog.querySelectorAll<HTMLElement>("ytcp-button")).find(
      (button) => shown(button) && (/done/.test(button.className) || /^done$/i.test(text(button)))
    ) || Array.from(pdialog.querySelectorAll<HTMLElement>("ytcp-button")).filter(shown).pop()
  done?.click()
  await sleep(400)
}

// The dialog's steps after Details, by the section Studio shows for each. Channels in the
// Partner Programme get Monetisation, and Ad suitability once monetisation is on.
const STEPS = [
  ["monetization", "ytcp-uploads-monetization"],
  ["ad-suitability", "ytcp-uploads-content-ratings"],
  ["video-elements", "ytcp-uploads-video-elements"],
  ["checks", "ytcp-uploads-checks"],
  ["visibility", "ytcp-uploads-review"]
] as const
type Step = "details" | (typeof STEPS)[number][0]
const STEP_NAMES: Record<Step, string> = {
  details: "Details",
  monetization: "Monetisation",
  "ad-suitability": "Ad suitability",
  "video-elements": "Video elements",
  checks: "Checks",
  visibility: "Visibility"
}

function currentStep(): Step | null {
  for (const [step, tag] of STEPS) if (shown(dialog()?.querySelector(tag))) return step
  return shown(dialog()?.querySelector("#title-textarea #textbox")) ? "details" : null
}

const enabled = (button: HTMLElement | null | undefined): button is HTMLElement =>
  shown(button) && !button.hasAttribute("disabled") && button.getAttribute("aria-disabled") !== "true"

/** Clicks a Studio button where a person's click lands: the <button> inside its ytcp-button. */
function press(button: HTMLElement) {
  ;(button.querySelector<HTMLElement>("button") || button).click()
}

/** Clicks Next and waits for the step after this one; null when Studio stays put. */
async function nextStep(): Promise<Step | null> {
  const from = currentStep()
  const button = await waitFor(() => {
    const next = dialog()?.querySelector<HTMLElement>("#next-button")
    return enabled(next) ? next : null
  }, 10_000)
  if (!button) return null
  press(button)
  return waitFor(() => {
    const step = currentStep()
    return step && step !== from ? step : null
  }, 6000)
}

const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase()

/** The item named exactly this, else the first whose name starts with it. */
function findByName<T extends HTMLElement>(items: T[], name: string, label: (item: T) => string): T | undefined {
  const want = norm(name)
  return items.find((item) => norm(label(item)) === want) || items.find((item) => norm(label(item)).startsWith(want))
}

function shownIn<T extends HTMLElement>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector)).filter(shown)
}

/** Closes the small picker dialog holding this element with its Close or Cancel button. */
async function closePicker(inside: Element | null | undefined) {
  const box = inside?.closest("ytcp-dialog, tp-yt-paper-dialog")
  const close = shownIn<HTMLElement>("ytcp-icon-button, ytcp-button, button", box || document).find((button) =>
    /^(close|cancel)$/i.test(button.getAttribute("aria-label") || text(button))
  )
  if (close) press(close)
  await sleep(400)
}

async function setMonetization(info: YoutubeUploadInfo, filled: string[], warnings: string[]) {
  const on = info.monetization ?? true
  if (info.monetization === null) warnings.push('monetization isn\'t in info.json; turned it On (set "monetization": false for Off).')
  const field = dialog()?.querySelector<HTMLElement>("ytcp-uploads-monetization ytcp-video-monetization")
  const opener = field?.querySelector<HTMLElement>(".clickable") || field?.querySelector<HTMLElement>("ytcp-icon-button")
  if (!opener) {
    warnings.push("There's no monetisation setting on this page.")
    return
  }
  opener.click()
  const name = on ? "ON" : "OFF"
  const choice = await waitFor(
    () => firstShown<HTMLElement>(`ytcp-video-monetization-edit-dialog tp-yt-paper-radio-button[name="${name}"]`),
    5000
  )
  if (!choice) {
    warnings.push("Studio's monetisation dialog didn't open; set it under Monetisation.")
    return
  }
  if (choice.getAttribute("aria-checked") !== "true") choice.click()
  await sleep(200)
  const done = choice.closest("ytcp-video-monetization-edit-dialog")?.querySelector<HTMLElement>("ytcp-button#save-button")
  if (choice.getAttribute("aria-checked") !== "true" || !done) {
    warnings.push(`Couldn't turn monetisation ${on ? "on" : "off"}; set it under Monetisation.`)
    return
  }
  press(done)
  await waitFor(() => !shown(choice), 3000)
  filled.push(`Monetisation: ${on ? "on" : "off"}`)
}

/** How long Ad suitability's Submit rating is pressed again when Studio doesn't take it. */
const RATING_TRIES_MS = 60_000

/** The text of Studio's toast, when one is showing ("Rating saved", "Something went wrong"). */
function studioToast(): string {
  return shownIn<HTMLElement>("tp-yt-paper-toast, ytcp-toast, ytcp-app-snackbar").map(text).filter(Boolean).join(" ")
}

async function answerAdSuitability(info: YoutubeUploadInfo, filled: string[], warnings: string[]) {
  if (info.adSuitability === "skip") {
    warnings.push("Ad suitability is left for you (adSuitability is skip): answer it, click Submit rating, then Next.")
    return
  }
  // Looked up each time: Studio can draw the questions again while the video uploads.
  const section = () => dialog()?.querySelector<HTMLElement>("ytcp-uploads-content-ratings")
  const none = () => section()?.querySelector<HTMLElement>("ytcp-checkbox-lit.all-none-checkbox") ?? null
  const submit = () => section()?.querySelector<HTMLElement>("ytcp-button#submit-questionnaire-button")
  // A draft opened again shows its rating instead of the questions.
  if (!shown(none()) || !shown(submit())) return
  if (info.adSuitability === null) warnings.push('adSuitability isn\'t in info.json; answered None of the above (set "skip" to answer it yourself).')
  if (!(await setCheckbox(none(), true))) {
    warnings.push("Couldn't tick None of the above under Ad suitability.")
    return
  }
  // Studio works out its overall rating ("Safe for ads") first; a Submit pressed before that is ignored.
  await sleep(2500)
  // Studio takes the rating with a "Rating saved" toast and turns Submit off. Submit is off before it has worked out
  // the rating too, so off counts only after a press (the old check read that as taken, and Next then stayed put).
  // Tested 6 Dec 2026, Studio took it at machine speed and mid-upload. A press Studio ignores is pressed again for
  // up to a minute, ticking None of the above again if the questions came back.
  let said = ""
  let pressed = false
  const taken = () => {
    const toast = studioToast()
    if (toast) said = toast
    const box = none()
    return ratingSaved(said) || (pressed && !!box && checkboxState(box) === true && !enabled(submit()))
  }
  const until = Date.now() + RATING_TRIES_MS
  let saved = false
  while (!saved && Date.now() < until) {
    const box = none()
    if (box && checkboxState(box) !== true) await setCheckbox(box, true)
    const button = await waitFor(() => (enabled(submit()) ? submit() : null), 10_000)
    if (button) {
      press(button)
      pressed = true
    }
    saved = !!(await waitFor(taken, 8000))
    // Submit is off while the rating is sent; it comes back on when Studio refuses it.
    if (saved && !ratingSaved(said)) {
      await sleep(1500)
      saved = taken()
    }
  }
  if (!saved) {
    warnings.push(
      "Studio didn't take the Ad suitability rating" + (said ? ` (Studio said: "${said}")` : "") + ": click Submit rating, then Next."
    )
    return
  }
  filled.push("Ad suitability: None of the above")
}

// The end screen and cards editors open over the upload dialog, each in a ytve-modal-host.
const END_SCREEN_EDITOR = "ytve-endscreen-editor-options-panel"
const CARDS_EDITOR = "ytve-info-cards-editor-options-panel"

function editorWith(panel: string): HTMLElement | null {
  return firstShown<HTMLElement>(panel)?.closest<HTMLElement>("ytve-modal-host") ?? null
}

function editorErrors(host: HTMLElement): string {
  return [...new Set(shownIn<HTMLElement>("[class*=error], #error-message", host).map(text).filter(Boolean))].join(" ")
}

/** Saves an open editor and waits for it to close. Without changes to save, Discard closes it. */
async function closeEditor(panel: string, save: boolean, what: string, warnings: string[]): Promise<boolean> {
  const host = editorWith(panel)
  if (!host) return !save
  const button = host.querySelector<HTMLElement>(save ? "ytcp-button#save-button" : "ytcp-button#discard-button")
  if (save && !(await waitFor(() => enabled(button), 5000))) {
    const errors = editorErrors(host)
    warnings.push(`Couldn't save the ${what}: Studio's Save stayed off${errors ? ` (${errors})` : ""}. Finish it in the editor.`)
    return false
  }
  if (button) press(button)
  if (!(await waitFor(() => !editorWith(panel), 15_000))) {
    warnings.push(`The ${what} editor didn't close${save ? " after Save" : ""}; check it.`)
    return false
  }
  return true
}

/** Points the end screen's playlist element (the imported one) at this playlist. */
async function setEndScreenPlaylist(name: string, filled: string[], warnings: string[]) {
  const host = editorWith(END_SCREEN_EDITOR)
  // Timeline rows shorten their labels to fit ("Playlist: ..."); the selected element's panel has the full name.
  const row = shownIn<HTMLElement>("ytve-endscreen-row #element", host || document).find((el) => /^playlist:/i.test(text(el)))
  if (!row) {
    warnings.push(`The imported end screen has no playlist element to point at "${name}".`)
    return
  }
  row.click()
  const select = await waitFor(() => firstShown<HTMLElement>(`${END_SCREEN_EDITOR} #playlist-select`), 3000)
  const trigger = select?.querySelector<HTMLElement>("ytcp-dropdown-trigger") || select
  const playlistOf = (el: HTMLElement) => text(el).replace(/^playlist:\s*/i, "")
  if (!select || !trigger) {
    warnings.push(`Couldn't open the end screen's playlist element to set "${name}".`)
    return
  }
  if (findByName([select], name, playlistOf)) {
    filled.push(`End screen playlist: ${playlistOf(select)}`)
    return
  }
  trigger.click()
  const options = await waitFor(() => {
    const list = shownIn<HTMLElement>("ytcp-playlist-pick-dialog ytcp-entity-card")
    return list.length ? list : null
  }, 5000)
  const option = options && findByName(options, name, text)
  if (!option) {
    warnings.push(
      `No playlist "${name}" for the end screen` +
        (options ? ` (it has: ${options.map(text).join("; ")}).` : " (the playlist picker didn't open).")
    )
    await closePicker(options?.[0])
    return
  }
  option.click()
  const changed = await waitFor(() => {
    const now = firstShown<HTMLElement>(`${END_SCREEN_EDITOR} #playlist-select`)
    return now && findByName([now], name, playlistOf)
  }, 5000)
  if (changed) filled.push(`End screen playlist: ${playlistOf(changed)}`)
  else warnings.push(`The end screen's playlist didn't change to "${name}"; check it.`)
}

async function importEndScreen(spec: NonNullable<YoutubeUploadInfo["endScreen"]>, filled: string[], warnings: string[]) {
  const button = dialog()?.querySelector<HTMLElement>("ytcp-button#import-from-video-button")
  if (!enabled(button)) {
    warnings.push("There's no end screen Import from video on this page; add the end screen by hand.")
    return
  }
  press(button)
  const titleOf = (card: HTMLElement) => (card.getAttribute("aria-label") || text(card)).replace(/, (not )?selected$/i, "")
  const listed = () => shownIn<HTMLElement>("ytcp-video-pick-dialog-contents ytcp-entity-card")
  let cards = await waitFor(() => (listed().length ? listed() : null), 10_000)
  let card = cards && findByName(cards, spec.importFrom, titleOf)
  const search =
    cards &&
    firstShown<HTMLInputElement>(
      "input:not([type]), input[type=text], input[type=search]",
      cards[0].closest("ytcp-video-pick-dialog-contents") || document
    )
  if (cards && !card && search) {
    // Only the latest videos are listed until you search.
    typeText(search, spec.importFrom)
    card = (await waitFor(() => findByName(listed(), spec.importFrom, titleOf), 6000)) || undefined
    cards = listed()
  }
  if (!card) {
    warnings.push(
      `No video "${spec.importFrom}" to import the end screen from` +
        (cards?.length ? ` (Studio lists: ${cards.slice(0, 8).map(titleOf).join("; ")}).` : ".")
    )
    await closePicker(cards?.[0])
    await closeEditor(END_SCREEN_EDITOR, false, "end screen", warnings)
    return
  }
  const from = titleOf(card)
  card.scrollIntoView({ block: "center" })
  card.click()
  // The end screen editor opens with the imported elements on its timeline.
  const rows = await waitFor(() => {
    const list = shownIn("ytve-endscreen-row", editorWith(END_SCREEN_EDITOR) || document)
    return list.length ? list : null
  }, 15_000)
  if (!rows) {
    warnings.push(`Studio didn't import the end screen from "${from}"; add it by hand.`)
    await closeEditor(END_SCREEN_EDITOR, false, "end screen", warnings)
    return
  }
  if (spec.playlist) await setEndScreenPlaylist(spec.playlist, filled, warnings)
  if (await closeEditor(END_SCREEN_EDITOR, true, "end screen", warnings)) {
    filled.push(`End screen: imported from "${from}" (${rows.length} elements)`)
  }
}

/** Types into an input or textarea the way a person would, so Studio's model sees it. */
function typeText(box: HTMLInputElement | HTMLTextAreaElement, value: string): boolean {
  box.focus()
  box.select()
  document.execCommand("insertText", false, value)
  if (box.value !== value) {
    box.value = value
    box.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
  }
  box.dispatchEvent(new Event("change", { bubbles: true }))
  box.blur()
  return box.value === value
}

async function addChannelCard(host: HTMLElement, card: YoutubeChannelCard, warnings: string[]): Promise<boolean> {
  // The editor sometimes opens on "Oops, something went wrong"; Retry brings it back.
  const retry = firstShown<HTMLElement>("ytcp-button#error-retry-button", host)
  if (retry) {
    retry.click()
    await sleep(1500)
  }
  // An empty editor offers the card types as icons; with a card there already, + Card opens them as a menu.
  const channelType = () =>
    firstShown<HTMLElement>('ytcp-icon-button[aria-label*="linking to a channel" i]', host) ||
    shownIn<HTMLElement>("tp-yt-paper-item").find((item) => /^channel$/i.test(text(item)))
  if (!(await waitFor(channelType, 4000))) {
    host.querySelector<HTMLElement>("ytcp-button#add-card-button")?.click()
    await waitFor(channelType, 3000)
  }
  const add = channelType()
  if (!add) {
    warnings.push(`Couldn't find the channel card type to add ${card.channel}.`)
    return false
  }
  add.click()
  const search = await waitFor(() => firstShown<HTMLInputElement>("input#search-any"), 5000)
  if (!search) {
    warnings.push(`The channel search for the card didn't open (${card.channel}).`)
    return false
  }
  const handle = card.channel.startsWith("@") ? norm(card.channel) : ""
  const name = norm(handle ? handle.slice(1).replace(/[-_.]+/g, " ") : card.channel)
  typeText(search, handle ? handle.slice(1) : card.channel)
  const picker = search.closest("tp-yt-paper-dialog") || document
  const results = () => shownIn<HTMLElement>("ytcp-entity-card", picker)
  const result = await waitFor(
    () => results().find((item) => (handle && norm(text(item)).includes(handle)) || norm(text(item)).includes(name)),
    8000
  )
  if (!result) {
    const found = results().map((item) => text(item).slice(0, 40))
    warnings.push(`No channel "${card.channel}" in the card's search` + (found.length ? ` (it found: ${found.join("; ")}).` : "."))
    await closePicker(search)
    return false
  }
  result.click()
  const last = (selector: string) => shownIn<HTMLTextAreaElement>(selector, host).pop()
  const message = await waitFor(() => last("ytve-lightweight-textarea#custom-message textarea"), 5000)
  const teaser = last("ytve-lightweight-textarea#teaser-text textarea")
  if (!message || !teaser) {
    warnings.push(`The channel card for ${card.channel} didn't open its message fields.`)
    return false
  }
  const ok = typeText(message, card.message) && typeText(teaser, card.teaser)
  if (!ok) warnings.push(`The channel card's message or teaser didn't stick (${card.channel}); check it.`)
  return ok
}

async function addCards(cards: YoutubeChannelCard[], filled: string[], warnings: string[]) {
  const button = dialog()?.querySelector<HTMLElement>("ytcp-button#cards-button")
  if (!enabled(button)) {
    warnings.push("There's no Cards Add button on this page; add the cards by hand.")
    return
  }
  press(button)
  const host = await waitFor(() => editorWith(CARDS_EDITOR), 10_000)
  if (!host) {
    warnings.push("Studio's cards editor didn't open; add the cards by hand.")
    return
  }
  const added: YoutubeChannelCard[] = []
  for (const card of cards) if (await addChannelCard(host, card, warnings)) added.push(card)
  if (await closeEditor(CARDS_EDITOR, added.length > 0, "cards", warnings)) {
    for (const card of added) filled.push(`Card: ${card.channel} "${card.message}"`)
  }
}

// Details → A/B testing (beside the title) opens ytcp-creator-experiment-create-dialog. Its chips
// pick what's tested; each of its three slots has a thumbnail uploader and a title box.
const AB_MODES = {
  titles: ["chip-0", /^title only$/i],
  thumbnails: ["chip-1", /^thumbnail only$/i],
  both: ["chip-2", /^title and thumbnail$/i]
} as const

async function setAbTest(variants: YoutubeAbVariant[], files: (File | null)[], filled: string[], warnings: string[]) {
  const titles = variants.every((variant) => variant.title)
  const thumbnails = variants.every((variant) => variant.thumbnail)
  if (thumbnails && variants.some((_, index) => !files[index])) {
    warnings.push("The A/B test's thumbnails didn't all arrive; set the test by hand under A/B testing.")
    return
  }
  const opener =
    dialog()?.querySelector<HTMLElement>("ytcp-button#ab-test-button") ||
    dialog()?.querySelector<HTMLElement>('ytcp-thumbnails-experiment-editor [aria-label="A/B testing"]')
  if (!enabled(opener)) {
    warnings.push("There's no A/B testing on this upload form; set the test on the video's page in Studio.")
    return
  }
  press(opener)
  const create = () => document.querySelector<HTMLElement>("ytcp-creator-experiment-create-dialog")
  const chips = () => shownIn<HTMLElement>("ytcp-static-chip-bar ytcp-chip", create() || document)
  const keep = () => firstShown<HTMLElement>("ytcp-creator-experiment-delete-confirmation-dialog ytcp-button#cancel-button")
  await waitFor(() => keep() || chips().length, 8000)
  const cancel = keep()
  if (cancel) {
    // "Start a new experiment? This deletes your current experiment."
    press(cancel)
    warnings.push("This video already has an A/B test; it was left as it is.")
    return
  }
  const host = create()
  if (!host || !chips().length) {
    warnings.push("Studio's A/B testing didn't open; set the test by hand.")
    return
  }
  const [chipId, label] = titles && thumbnails ? AB_MODES.both : thumbnails ? AB_MODES.thumbnails : AB_MODES.titles
  const chip = chips().find((item) => label.test(text(item))) || chips().find((item) => item.id === chipId)
  if (chip && chip.getAttribute("aria-checked") !== "true") chip.click()
  if (!chip || !(await waitFor(() => chip.getAttribute("aria-checked") === "true", 3000))) {
    warnings.push("Couldn't pick what the A/B test compares; set the test by hand.")
    await closePicker(chips()[0])
    return
  }
  await sleep(500)
  const giveUp = async (problem: string) => {
    warnings.push(`${problem} The A/B test wasn't set; set it by hand.`)
    await closePicker(chips()[0])
  }
  for (const [index, variant] of variants.entries()) {
    if (variant.title) {
      const box = shownIn<HTMLElement>("ytcp-social-suggestion-input #textbox", host)[index]
      if (!box || !setEditable(box, variant.title)) return giveUp(`Title ${index + 1} of the A/B test didn't stick.`)
    }
    const file = files[index]
    if (variant.thumbnail && file) {
      const uploader = Array.from(host.querySelectorAll<HTMLElement>("ytcp-thumbnail-uploader"))[index]
      const problem = uploader ? await uploadImage(uploader, file) : `There's no thumbnail slot ${index + 1} in A/B testing.`
      if (problem) return giveUp(problem)
    }
  }
  await waitForThumbnails(warnings)
  const setTest = () => host.querySelector<HTMLElement>("ytcp-button#set-test-button")
  if (!(await waitFor(() => enabled(setTest()), 8000))) {
    const errors = editorErrors(host)
    return giveUp(`Studio's Set test stayed off${errors ? ` (${errors})` : ""}.`)
  }
  press(setTest()!)
  if (!(await waitFor(() => !chips().length, 10_000))) {
    warnings.push("The A/B testing dialog didn't close after Set test; check it.")
    return
  }
  const what = titles && thumbnails ? "thumbnails with their titles" : thumbnails ? "thumbnails" : "titles"
  filled.push(`A/B test: ${variants.length} ${what}`)
}

function formatLike(sample: string, date: Date): string {
  const lang = document.documentElement.lang || navigator.language
  const formatted = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", year: "numeric" }).format(date)
  // Studio shows "3 Nov 2026"; Intl may add a comma ("3 Nov, 2026") in some locales.
  return /,/.test(sample) ? formatted : formatted.replace(/,/g, "")
}

/**
 * The date picker's box, once its dialog is open. The ytcp-date-picker element itself stays on the page
 * (an inline element in <body>) whether it's open or not, so it always looks shown; its dialog's box
 * is shown only while it's open.
 */
function openDatePickerBox(): HTMLInputElement | null {
  for (const host of Array.from(document.querySelectorAll("ytcp-date-picker"))) {
    const box = Array.from(host.querySelectorAll<HTMLInputElement>("input")).find(shown)
    if (box) return box
  }
  return null
}

/** Closes the date picker if it's still open (its trigger toggles it; Escape would close the whole upload dialog). */
async function closeDatePicker(trigger: HTMLElement) {
  if (!openDatePickerBox()) return
  trigger.click()
  await waitFor(() => !openDatePickerBox(), 2000)
}

/** Clicks the day in the picker's calendar, a month at a time forward until its month is there. */
async function clickCalendarDay(day: Date): Promise<boolean> {
  const lang = document.documentElement.lang || navigator.language
  const label = norm(new Intl.DateTimeFormat(lang, { month: "short", year: "numeric" }).format(day)).replace(/[.,]/g, "")
  for (let step = 0; step < 24; step++) {
    const host = openDatePickerBox()?.closest("ytcp-date-picker")
    if (!host) return false
    const month = Array.from(host.querySelectorAll<HTMLElement>("div.calendar-month")).find(
      (item) => norm(item.getAttribute("aria-label") || "").replace(/[.,]/g, "") === label
    )
    const cell = month
      ? Array.from(month.querySelectorAll<HTMLElement>("span.calendar-day")).find(
          (item) => text(item) === String(day.getDate()) && !item.classList.contains("disabled")
        )
      : undefined
    if (cell) {
      cell.click()
      return true
    }
    if (month) return false
    // Studio labels them "Previous month" and "Next month"; the second is next in any language.
    const buttons = shownIn<HTMLElement>("ytcp-icon-button", host)
    const next = buttons.find((button) => /next/i.test(button.getAttribute("aria-label") || "")) || buttons[1]
    if (!next) return false
    press(next)
    await sleep(300)
  }
  return false
}

/** Sets the schedule's day; null when it's set, else what went wrong. */
async function setScheduleDate(date: string): Promise<string | null> {
  const trigger = await waitFor(() => {
    const found = dialog()?.querySelector<HTMLElement>("#datepicker-trigger")
    return shown(found) ? found : null
  }, 5000)
  if (!trigger) return "the Schedule section didn't open"
  const [y, m, d] = date.split("-").map(Number)
  const day = new Date(y, m - 1, d)
  const isSet = () => {
    const showing = text(trigger)
    return studioDay(showing) === date || norm(showing).replace(/,/g, "") === norm(formatLike(showing, day)).replace(/,/g, "")
  }
  if (isSet()) return null

  // Type it into the picker's box and submit, as pressing Enter does.
  trigger.click()
  const box = await waitFor(openDatePickerBox, 5000)
  if (!box) return "the date picker didn't open"
  // The picker writes the current date into its box as it opens; type after that.
  await sleep(400)
  box.value = formatLike(box.value, day)
  box.dispatchEvent(new Event("input", { bubbles: true }))
  box.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  if (await waitFor(isSet, 2500)) {
    await closeDatePicker(trigger)
    return null
  }

  // Else pick the day in its calendar.
  if (!openDatePickerBox()) {
    trigger.click()
    await waitFor(openDatePickerBox, 3000)
  }
  const clicked = await clickCalendarDay(day)
  const set = clicked && !!(await waitFor(isSet, 2500))
  await closeDatePicker(trigger)
  return set ? null : `Studio shows ${text(trigger) || "no date"}`
}

/** Sets the schedule's time; null when it's set, else what went wrong. */
async function setScheduleTime(time: string): Promise<string | null> {
  const box = await waitFor(() => {
    const found = dialog()?.querySelector<HTMLInputElement>("#time-of-day-container input")
    return shown(found) ? found : null
  }, 5000)
  if (!box) return "there's no time box"
  const [h, min] = time.split(":").map(Number)
  const want = h * 60 + min
  if (timeMinutes(box.value) === want) return null
  // Studio rewrites the time in its own form ("6:30 pm" with a narrow no-break space), so write it that
  // way and compare the minutes.
  box.value = timeLike(box.value, h, min)
  box.dispatchEvent(new Event("input", { bubbles: true }))
  // Studio reads the time when the field loses focus; this works without window focus.
  box.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }))
  if (await waitFor(() => timeMinutes(box.value) === want, 2000)) return null
  return `Studio shows ${box.value || "no time"}`
}

async function setVisibility(info: YoutubeUploadInfo, filled: string[], warnings: string[]) {
  const visibility = info.visibility
  if (!visibility) return
  if (visibility !== "scheduled") {
    const name = visibility.toUpperCase()
    if (chooseRadio(name)) filled.push(`Visibility: ${visibility}`)
    else warnings.push(`Couldn't choose ${visibility} visibility.`)
    if (visibility === "public" && info.premiere !== null) {
      const box = dialog()?.querySelector<HTMLElement>("#enable-premiere-checkbox") ?? null
      if (await setCheckbox(box, info.premiere)) filled.push(`Instant Premiere: ${info.premiere ? "on" : "off"}`)
      else warnings.push("Couldn't set Set as instant Premiere.")
    }
    return
  }
  if (!shown(dialog()?.querySelector("#datepicker-trigger"))) {
    ;(
      dialog()?.querySelector<HTMLElement>("#second-container-expand-button") ||
      dialog()?.querySelector<HTMLElement>("ytcp-video-visibility-select #second-container")
    )?.click()
    // Its date and time fields are only put on the page once Schedule is open.
    await waitFor(() => shown(dialog()?.querySelector("#datepicker-trigger")) || null, 5000)
  }
  if (!info.scheduleAt) return
  const dateProblem = await setScheduleDate(info.scheduleAt.date)
  const timeProblem = await setScheduleTime(info.scheduleAt.time)
  if (!dateProblem && !timeProblem) filled.push(`Schedule: ${info.scheduleAt.date} ${info.scheduleAt.time} (Studio's time zone)`)
  else {
    const problems = [dateProblem && `date: ${dateProblem}`, timeProblem && `time: ${timeProblem}`].filter(Boolean)
    warnings.push(
      `Couldn't set the schedule to ${info.scheduleAt.date} ${info.scheduleAt.time} (${problems.join("; ")}); ` +
        "set it under Visibility → Schedule."
    )
  }
  if (info.premiere !== null) {
    const box = dialog()?.querySelector<HTMLElement>("#schedule-type-checkbox") ?? null
    if (await setCheckbox(box, info.premiere)) filled.push(`Premiere: ${info.premiere ? "on" : "off"}`)
    else warnings.push("Couldn't set Set as Premiere.")
  }
}

// --- A video that's up already, on its own page (studio.youtube.com/video/<id>/edit) ---
// Its fields are the upload dialog's Details; Visibility is a popup (the same component as the dialog's
// Visibility step) closed with Done; nothing sticks until the page's Save.

type VisibilityChange = {
  visibility: "private" | "unlisted" | "public" | "scheduled"
  /** For scheduled: YYYY-MM-DD and HH:MM (Studio's time zone). Without a time a scheduled video keeps its own. */
  date?: string
  time?: string
}

const DRAFT_PAGE = "This video's page has no Visibility: it's probably a draft. Fill drafts with youtube_fill_drafts (or the popup)."

function visibilityField(): HTMLElement | null {
  return firstShown<HTMLElement>("ytcp-video-details-section ytcp-video-metadata-visibility")
}

/** What the page says under Visibility, read into its state and schedule. */
function pageVisibility() {
  const field = visibilityField()
  const shownText = text(field?.querySelector("#content") || field?.querySelector("#visibility-text"))
  return { text: shownText, ...readVisibility(shownText) }
}

function pageErrors(): string[] {
  const near = shownIn<HTMLElement>("ytcp-video-details-section .error-short, ytcp-video-details-section #error-message")
  const toasts = shownIn<HTMLElement>("tp-yt-paper-toast, ytcp-toast, ytcp-app-snackbar")
  return [...new Set([...near, ...toasts].map(text).filter((said) => said && !/saved|changes saved/i.test(said)))]
}

/** Clicks the page's Save and waits for Studio to take it. Unchanged when there was nothing to save. */
async function savePage(): Promise<{ saved: boolean; problem?: string }> {
  const save = () => document.querySelector<HTMLElement>("ytcp-video-details-section ytcp-button#save")
  const button = await waitFor(() => (enabled(save()) ? save() : null), 4000)
  if (!button) return { saved: false }
  press(button)
  if (await waitFor(() => !enabled(save()), 30_000)) return { saved: true }
  const errors = pageErrors()
  return { saved: false, problem: `Studio didn't save the changes${errors.length ? ` (${errors.join(" ")})` : ""}; the tab is left open to check.` }
}

/** The Visibility popup's dialog, opened from the page's Visibility field. */
async function openVisibilityPopup(): Promise<HTMLElement | null> {
  const field = visibilityField()
  const opener = field?.querySelector<HTMLElement>("#select-button")
  if (!opener) return null
  press(opener)
  const select = await waitFor(() => firstShown<HTMLElement>("ytcp-video-visibility-edit-popup ytcp-video-visibility-select"), 5000)
  return select ? select.closest<HTMLElement>("tp-yt-paper-dialog") || select : null
}

function closeWithEscape(target: Element) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, composed: true }))
}

/** The schedule's day and time in an open Visibility popup (a scheduled video's popup opens on Schedule). */
async function popupSchedule(popup: HTMLElement) {
  if (!shown(popup.querySelector("#datepicker-trigger"))) {
    const expand = popup.querySelector<HTMLElement>("#second-container-expand-button")
    if (expand) press(expand)
    await waitFor(() => shown(popup.querySelector("#datepicker-trigger")), 3000)
  }
  // The popup has a second, hidden time box (Premiere's); the shown one is the schedule's.
  const time = shownIn<HTMLInputElement>("#time-of-day-container input", popup)[0]
  return scheduleShown(text(popup.querySelector("#datepicker-trigger")), time?.value || "")
}

/** The page's Visibility with a schedule's day and time. The page says only "Scheduled" (seen 6 Dec 2026), so they're
 *  read from the Visibility popup, which is closed again with Escape: nothing on the page changes. */
async function pageVisibilityWithSchedule() {
  const state = pageVisibility()
  if (state.visibility !== "scheduled" || (state.date && state.time)) return state
  const popup = await openVisibilityPopup()
  if (!popup) return state
  try {
    const schedule = await popupSchedule(popup)
    return { ...state, date: schedule.date ?? state.date, time: schedule.time ?? state.time }
  } finally {
    closeWithEscape(popup)
    await waitFor(() => !shown(popup.querySelector("ytcp-video-visibility-select")), 3000)
  }
}

/** Sets the video's visibility (and schedule) in its Visibility popup, then saves the page. */
async function changeVisibility(change: VisibilityChange) {
  const field = await waitFor(visibilityField, 20_000)
  if (!field) return { ok: false, error: DRAFT_PAGE }
  const before = pageVisibility()
  if (before.visibility === "draft") return { ok: false, error: DRAFT_PAGE, before }
  if (change.visibility === "scheduled") {
    if (!change.date) return { ok: false, error: "A schedule needs its day (YYYY-MM-DD).", before }
    if (!change.time && before.visibility !== "scheduled") {
      return { ok: false, error: `This video is ${before.visibility || before.text || "not scheduled"}, so give the time as well.`, before }
    }
  }
  const popup = await openVisibilityPopup()
  if (!popup) return { ok: false, error: "Studio's Visibility popup didn't open.", before }
  // Its schedule, read before anything changes.
  if (before.visibility === "scheduled" && !before.date) Object.assign(before, await popupSchedule(popup))
  const warnings: string[] = []
  formRoot = () => popup
  try {
    if (change.visibility === "scheduled") {
      if (!shown(popup.querySelector("#datepicker-trigger"))) {
        press(popup.querySelector<HTMLElement>("#second-container-expand-button") || popup.querySelector<HTMLElement>("#second-container")!)
        await waitFor(() => shown(popup.querySelector("#datepicker-trigger")) || null, 5000)
      }
      const dateProblem = await setScheduleDate(change.date!)
      const timeProblem = change.time ? await setScheduleTime(change.time) : null
      if (dateProblem || timeProblem) {
        closeWithEscape(popup)
        const problems = [dateProblem && `date: ${dateProblem}`, timeProblem && `time: ${timeProblem}`].filter(Boolean)
        return { ok: false, error: `Couldn't set the schedule (${problems.join("; ")}). Nothing was saved.`, before }
      }
    } else {
      const name = change.visibility.toUpperCase()
      if (!radio(name)) {
        // A scheduled video opens on Schedule; its first section (the radios) opens with its own button.
        press(popup.querySelector<HTMLElement>("#first-container-expand-button") || popup.querySelector<HTMLElement>("#first-container")!)
        await waitFor(() => radio(name), 3000)
      }
      if (!chooseRadio(name)) {
        closeWithEscape(popup)
        return { ok: false, error: `Couldn't choose ${change.visibility} in Studio's Visibility popup. Nothing was saved.`, before }
      }
    }
    await sleep(300)
    const done = popup.querySelector<HTMLElement>("ytcp-button#save-button")
    if (!enabled(done)) {
      closeWithEscape(popup)
      return { ok: false, error: "The Visibility popup's Done button is off. Nothing was saved.", before }
    }
    press(done)
    if (!(await waitFor(() => !shown(popup.querySelector("ytcp-video-visibility-select")), 8000))) {
      const errors = shownIn<HTMLElement>(".error-short, #error-message, .error", popup).map(text).filter(Boolean)
      closeWithEscape(popup)
      return { ok: false, error: `Studio kept the Visibility popup open${errors.length ? ` (${errors.join(" ")})` : ""}. Nothing was saved.`, before }
    }
  } finally {
    formRoot = null
  }
  const { saved, problem } = await savePage()
  if (problem) return { ok: false, error: problem, before, warnings }
  await sleep(500)
  const after = await pageVisibilityWithSchedule().catch(pageVisibility)
  const asked = change.visibility === "scheduled" ? `scheduled for ${change.date}${change.time ? ` ${change.time}` : ""}` : change.visibility
  const now = visibilityLine(after)
  if (after.visibility && after.visibility !== change.visibility) warnings.push(`Studio now shows "${now}", not ${asked}.`)
  else if (change.visibility === "scheduled" && after.date && after.date !== change.date) warnings.push(`Studio now shows "${now}"; check the day.`)
  else if (change.visibility === "scheduled" && change.time && after.time && after.time !== change.time) warnings.push(`Studio now shows "${now}"; check the time.`)
  return { ok: true, saved, message: saved ? `Saved: ${asked}.` : `Nothing to save: it was already ${asked}.`, before, after, warnings }
}

/** Changes the given fields (and thumbnail) on the video's page, then saves it. */
async function editDetails(info: YoutubeUploadInfo, fields: EditableField[], thumbnail: File | null, warnings: string[]): Promise<YoutubeFillResult> {
  const filled: string[] = []
  const editor = await waitFor(() => firstShown<HTMLElement>("ytcp-video-details-section ytcp-video-metadata-editor"), 20_000)
  if (!editor) return { ok: false, message: "The video's Studio page didn't load.", warnings, filled }
  if (pageVisibility().visibility === "draft") return { ok: false, message: DRAFT_PAGE, warnings, filled }
  thumbnailStarts.length = 0
  formRoot = () => document.querySelector<HTMLElement>("ytcp-video-details-section")
  try {
    const titleBox = firstShown<HTMLElement>("#title-textarea #textbox", editor)
    if (!titleBox) return { ok: false, message: "The video's page has no title box.", warnings, filled }
    const want = new Set<string>([...fields, ...(thumbnail ? ["thumbnail"] : [])])
    await fillDetails(titleBox, info, thumbnail, (field) => want.has(field), true, filled, warnings)
    await waitForThumbnails(warnings)
  } finally {
    formRoot = null
  }
  // A thumbnail was all that was asked for and it didn't go in: nothing to save, and "Saved." would be wrong.
  if (thumbnailOnly(fields, !!thumbnail) && !filled.some((line) => line.startsWith("Thumbnail:"))) {
    return { ok: false, message: "The thumbnail wasn't set, so nothing was saved; the tab is left open to check.", warnings, filled }
  }
  const { saved, problem } = await savePage()
  if (problem) return { ok: false, message: problem, warnings, filled }
  return {
    ok: true,
    message: saved ? "Saved." : "Nothing to save: the page already had these values.",
    warnings,
    filled
  }
}

/** Deletes the video on this page forever: its options menu → Delete → tick "I understand" → Delete forever. */
async function deleteVideo() {
  const menu = await waitFor(() => firstShown<HTMLElement>("ytcp-video-details-section #overflow-menu-button, #overflow-menu-button"), 20_000)
  if (!menu) return { ok: false, error: "The video's page has no options menu, so nothing was deleted." }
  const title = text(firstShown("ytcp-video-details-section #title-textarea #textbox"))
  press(menu)
  const item = await waitFor(() => firstShown<HTMLElement>('tp-yt-paper-item[test-id="VIDEO_DELETE"]'), 5000)
  if (!item) {
    closeWithEscape(document.activeElement || document.body)
    return { ok: false, error: "There's no Delete in the video's options menu, so nothing was deleted." }
  }
  item.click()
  const box = await waitFor(() => firstShown<HTMLElement>("ytcp-video-delete-dialog #confirm-checkbox"), 8000)
  const cancel = () => {
    const button = firstShown<HTMLElement>("ytcp-video-delete-dialog #cancel-button")
    if (button) press(button)
  }
  if (!box) return { ok: false, error: "Studio's delete dialog didn't open, so nothing was deleted." }
  if (!(await setCheckbox(box, true))) {
    cancel()
    return { ok: false, error: "Couldn't tick \"I understand\" in the delete dialog, so nothing was deleted." }
  }
  const confirm = await waitFor(() => {
    const button = firstShown<HTMLElement>("ytcp-video-delete-dialog #confirm-button")
    return enabled(button) ? button : null
  }, 5000)
  if (!confirm) {
    cancel()
    return { ok: false, error: "Delete forever stayed off, so nothing was deleted." }
  }
  press(confirm)
  if (!(await waitFor(() => !firstShown("ytcp-video-delete-dialog #confirm-button"), 30_000))) {
    return { ok: false, error: "Studio didn't finish deleting; check the tab." }
  }
  return { ok: true, title }
}

// --- Shorts: the channel's list, a filled-in short's details, and its drafts ---

function rowVideoId(row: Element): string {
  const link = row.querySelector<HTMLAnchorElement>("a#video-title, a[href*='/video/']")
  return link?.getAttribute("href")?.match(/\/video\/([\w-]{11})/)?.[1] || ""
}

function readRow(row: HTMLElement): StudioShort {
  const visibility = text(row.querySelector(".tablecell-visibility"))
  const editDraft = shownIn<HTMLElement>("ytcp-button, button", row).some((button) => /edit draft/i.test(text(button)))
  const short: StudioShort = {
    videoId: rowVideoId(row),
    title: text(row.querySelector("a#video-title") || row.querySelector("#video-title")),
    visibility,
    date: studioDay(text(row.querySelector(".tablecell-date"))),
    draft: editDraft || /^draft/i.test(visibility)
  }
  // The columns Studio shows for this list (a channel outside the Partner Programme has no revenue).
  const columns = { views: "views", comments: "comments", likes: "likes", revenue: "revenue", notices: "restrictions" } as const
  for (const [key, cell] of Object.entries(columns)) {
    const value = text(row.querySelector(`.tablecell-${cell}`))
    if (value) short[key as keyof typeof columns] = value
  }
  return short
}

const listRows = () => shownIn<HTMLElement>("ytcp-video-row")

/** Turns the content list to its next page; false on the last one. */
async function nextListPage(): Promise<boolean> {
  const next = document.querySelector<HTMLElement>("ytcp-table-footer #navigate-after")
  if (!enabled(next)) return false
  const first = rowVideoId(listRows()[0] || document.body)
  press(next)
  return !!(await waitFor(() => listRows().length && rowVideoId(listRows()[0]) !== first, 10_000))
}

/** Every row of the content list this tab shows (the channel's Shorts tab), page by page. */
async function listShorts(): Promise<StudioShort[]> {
  if (!(await waitFor(() => listRows().length || firstShown("ytcp-video-section-content #empty-state, ytcp-video-list-empty-state"), 20_000))) {
    throw new Error("YouTube Studio's content list didn't load.")
  }
  const shorts = new Map<string, StudioShort>()
  for (let page = 0; page < 20; page++) {
    for (const row of listRows()) {
      const short = readRow(row)
      if (short.videoId) shorts.set(short.videoId, short)
    }
    if (!(await nextListPage())) break
  }
  return [...shorts.values()]
}

/** The playlists ticked in Studio's playlist picker, read and closed without a change. */
async function readPlaylists(): Promise<string[] | null> {
  const trigger = document.querySelector<HTMLElement>("ytcp-video-metadata-playlists ytcp-text-dropdown-trigger")
  if (!trigger) return null
  trigger.click()
  const list = await waitFor(() => firstShown<HTMLElement>("ytcp-playlist-dialog #playlists-list"), 5000)
  if (!list) return null
  await sleep(500)
  const names = shownIn<HTMLElement>("ytcp-checkbox-lit", list)
    .filter((box) => checkboxState(box) === true)
    .map((box) => box.querySelector("[role=checkbox]")?.getAttribute("aria-label")?.trim() || text(box.closest("li, label") || box))
  const pdialog = list.closest("ytcp-playlist-dialog") || document
  const done =
    shownIn<HTMLElement>("ytcp-button", pdialog).find((button) => /done/.test(button.className) || /^done$/i.test(text(button))) ||
    shownIn<HTMLElement>("ytcp-button", pdialog).pop()
  if (done) press(done)
  await sleep(400)
  return names
}

/** A video's details on its Studio page, as info.json fields (only what the page shows). */
async function readDetails(): Promise<Record<string, unknown>> {
  const editor = await waitFor(() => firstShown<HTMLElement>("ytcp-video-metadata-editor"), 20_000)
  if (!editor) throw new Error("YouTube Studio's video details didn't load.")
  const advanced = () => editor.querySelector("ytcp-video-metadata-editor-advanced")
  if (!shown(advanced())) {
    const toggle = editor.querySelector<HTMLElement>("#toggle-button")
    if (toggle) press(toggle)
    await waitFor(() => shown(advanced()), 3000)
  }
  const fields: Record<string, unknown> = {}
  const box = (selector: string) => editor.querySelector<HTMLElement>(selector)
  fields.title = text(box("#title-textarea #textbox"))
  const description = box("#description-textarea #textbox")
  if (description) fields.description = description.innerText.replace(/\n+$/, "")
  const tags = shownIn<HTMLElement>("#tags-container ytcp-chip, #tags-container ytcp-chip-lit", editor).map(text).filter(Boolean)
  if (tags.length) fields.tags = tags

  const checked = (name: string) => editor.querySelector(`tp-yt-paper-radio-button[name="${name}"]`)?.getAttribute("aria-checked") === "true"
  const pair = (yes: string, no: string) => (checked(yes) ? true : checked(no) ? false : undefined)
  fields.madeForKids = pair("VIDEO_MADE_FOR_KIDS_MFK", "VIDEO_MADE_FOR_KIDS_NOT_MFK")
  fields.ageRestricted = pair("VIDEO_AGE_RESTRICTION_SELF", "VIDEO_AGE_RESTRICTION_NONE")
  fields.paidPromotion = pair("VIDEO_PAID_PRODUCT_PLACEMENT_NOTIFY", "VIDEO_PAID_PRODUCT_PLACEMENT_NO")
  fields.alteredContent = pair("VIDEO_HAS_ALTERED_CONTENT_YES", "VIDEO_HAS_ALTERED_CONTENT_NO")
  const remix = Object.entries(REMIXING).find(([, name]) => checked(name))
  if (remix) fields.shortsRemixing = remix[0]

  const flags: [string, HTMLElement | null][] = [
    ["automaticChapters", advancedCheckbox(/chapter/i)],
    ["featuredPlaces", editor.querySelector<HTMLElement>("#has-autoplaces-mentioned-checkbox")],
    ["automaticConcepts", advancedCheckbox(/concept/i)],
    ["allowEmbedding", editor.querySelector<HTMLElement>("#allow-embed ytcp-checkbox-lit")],
    ["notifySubscribers", editor.querySelector<HTMLElement>("#notify-subscribers")],
    ["showLikes", editor.querySelector<HTMLElement>(".allow-ratings ytcp-checkbox-lit") ?? advancedCheckbox(/like/i)]
  ]
  for (const [key, element] of flags) {
    const state = element && shown(element) ? checkboxState(element) : null
    if (state !== null) fields[key] = state
  }

  // A dropdown's text is its label then its value ("Licence Standard YouTube licence").
  const value = (selector: string, label: RegExp) => {
    const trigger = editor.querySelector(`${selector} ytcp-dropdown-trigger, ${selector} ytcp-text-dropdown-trigger`)
    const shownText = text(trigger || editor.querySelector(selector)).replace(label, "").trim()
    return shownText && !/^select$/i.test(shownText) ? shownText : undefined
  }
  fields.category = value("ytcp-form-select#category", /^category\s*/i)
  fields.language = value("ytcp-form-language-input#language-input", /^video language\s*/i)
  fields.license = value("ytcp-form-select#license", /^licen[cs]e\s*/i)
  fields.comments = value("ytcp-select#enablement-state-select", /^comments\s*/i)?.toLowerCase()
  fields.commentModeration = value("ytcp-select#moderation-type-select", /^moderation\s*/i)
  fields.whoCanComment = value("ytcp-select#allowed-commenter-mode-select", /^who can comment\s*/i)
  const sort = shownIn<HTMLElement>("ytcp-video-metadata-editor-advanced ytcp-form-select:not([id])", editor)
    .map((select) => text(select))
    .find((label) => /^sort by/i.test(label))
  if (sort) fields.commentSort = sort.replace(/^sort by\s*/i, "")

  const playlists = await readPlaylists()
  if (playlists?.length) fields.playlists = playlists
  for (const key of Object.keys(fields)) if (fields[key] === undefined) delete fields[key]
  return fields
}

/** Opens a draft from the content list (the channel's Shorts tab) into the upload dialog, turning pages to find it. */
async function openDraft(videoId: string): Promise<HTMLElement | string> {
  const find = () => listRows().find((item) => rowVideoId(item) === videoId)
  if (!(await waitFor(() => listRows().length, 20_000))) return "YouTube Studio's content list didn't load."
  let row = await waitFor(find, 2000)
  for (let page = 1; !row && page < 20 && (await nextListPage()); page++) row = await waitFor(find, 2000)
  if (!row) return `The draft ${videoId} isn't on the channel's content list.`
  const opener =
    shownIn<HTMLElement>("ytcp-button, button", row).find((button) => /edit draft/i.test(text(button))) ||
    row.querySelector<HTMLElement>("a#video-title, a[href*='/video/']")
  if (!opener) return `There's no Edit draft on the draft ${videoId}.`
  opener.scrollIntoView({ block: "center" })
  press(opener)
  const titleBox = await waitFor(() => firstShown<HTMLElement>("ytcp-uploads-dialog #title-textarea #textbox"), 20_000)
  return titleBox || `Studio didn't open the draft ${videoId} in its upload dialog.`
}

function dialogErrors(): string[] {
  return Array.from(
    dialog()?.querySelectorAll<HTMLElement>(".error-short, #error-message, .error-details, ytcp-uploads-dialog-error") || []
  )
    .filter(shown)
    .map(text)
    .filter(Boolean)
}

async function fillUpload(
  info: YoutubeUploadInfo,
  video: File | null,
  thumbnail: File | null,
  abThumbnails: (File | null)[],
  finish = false
): Promise<YoutubeFillResult> {
  const filled: string[] = []
  const warnings: string[] = []
  if (!video) return { ok: false, message: "The video file didn't arrive in full.", warnings, filled }

  dismissWelcome()
  const picker = await waitFor(filePicker, 15_000)
  if (!picker) {
    return { ok: false, message: "YouTube Studio's upload dialog didn't open on this tab.", warnings, filled }
  }
  setFile(picker, video)
  const opened = await waitFor(
    () => firstShown<HTMLElement>("ytcp-uploads-dialog #title-textarea #textbox") || (dialogErrors().length ? "error" : null),
    60_000
  )
  const titleBox = opened === "error" ? null : opened
  if (!titleBox) {
    const errors = dialogErrors()
    return {
      ok: false,
      message: errors.length ? `YouTube didn't take the video: ${errors.join(" ")}` : "YouTube didn't open the Details form for the video.",
      warnings,
      filled
    }
  }
  filled.push(`Video: ${video.name}`)
  return fillForm(titleBox, info, thumbnail, abThumbnails, finish, filled, warnings)
}

/**
 * Fills the upload dialog the user opened on this tab (a draft's Edit draft) from info.json: everything but
 * the video, which is up already. A dialog left on a later step goes Back to Details first.
 */
async function fillOpenDialog(
  info: YoutubeUploadInfo,
  thumbnail: File | null,
  abThumbnails: (File | null)[],
  finish: boolean,
  warnings: string[]
): Promise<YoutubeFillResult> {
  const filled: string[] = []
  const again = "then click Fill the open draft in Browse Hack again."
  if (filePicker()) {
    return { ok: false, message: `This upload dialog has no video yet. Close it, open the draft with its Edit draft button, ${again}`, warnings, filled }
  }
  if (!currentStep()) {
    return { ok: false, message: `No upload dialog is open on this tab. Open the draft in Studio with its Edit draft button, ${again}`, warnings, filled }
  }
  for (let tries = 0; currentStep() !== "details" && tries < 6; tries++) {
    const back = dialog()?.querySelector<HTMLElement>("#back-button")
    if (!enabled(back)) break
    const from = currentStep()
    press(back)
    await waitFor(() => currentStep() !== from || null, 5000)
  }
  const titleBox = firstShown<HTMLElement>("ytcp-uploads-dialog #title-textarea #textbox")
  if (!titleBox) {
    return { ok: false, message: `Couldn't take the dialog back to its Details step. Click Details in the dialog, ${again}`, warnings, filled }
  }
  filled.push(`Draft: ${text(titleBox) || "the open dialog"}`)
  return fillForm(titleBox, info, thumbnail, abThumbnails, finish, filled, warnings)
}

/**
 * Fills the Details fields: the upload dialog's, or (editing) a video's own page. `want` says which fields to touch
 * (an upload wants them all, an edit only those given); a field left null or empty in info is never touched.
 * With `replaceTags`, tags given replace the old ones (an upload has none to replace).
 */
async function fillDetails(
  titleBox: HTMLElement,
  info: YoutubeUploadInfo,
  thumbnail: File | null,
  want: (field: EditableField | "thumbnail") => boolean,
  replaceTags: boolean,
  filled: string[],
  warnings: string[]
) {
  if (want("title")) {
    if (setEditable(titleBox, info.title)) filled.push("Title")
    else warnings.push("The title didn't stick; check it.")
  }

  if (want("description") && info.description !== null) {
    const box = firstShown<HTMLElement>("#description-textarea #textbox", dialog() || document)
    if (box && setEditable(box, info.description)) filled.push("Description")
    else warnings.push("The description didn't stick; check it.")
  }

  let thumbnailProblem: string | null = null
  if (thumbnail && want("thumbnail")) {
    thumbnailProblem = await setThumbnail(thumbnail)
    if (!thumbnailProblem) filled.push(`Thumbnail: ${thumbnail.name}`)
  }

  if (want("playlists") && info.playlists.length) {
    await choosePlaylists(info.playlists, filled, warnings)
  }

  if (want("madeForKids")) {
    if (chooseRadio(info.madeForKids ? "VIDEO_MADE_FOR_KIDS_MFK" : "VIDEO_MADE_FOR_KIDS_NOT_MFK")) {
      filled.push(`Made for Kids: ${info.madeForKids ? "yes" : "no"}`)
    } else warnings.push("Couldn't answer Made for Kids.")
  }
  if (want("ageRestricted") && info.ageRestricted !== null) {
    if (chooseRadio(info.ageRestricted ? "VIDEO_AGE_RESTRICTION_SELF" : "VIDEO_AGE_RESTRICTION_NONE")) {
      filled.push(`Age restriction: ${info.ageRestricted ? "18+" : "none"}`)
    } else warnings.push("Couldn't set the age restriction.")
  }

  // Everything below lives under Show more.
  const advanced = () => dialog()?.querySelector("ytcp-video-metadata-editor-advanced")
  if (!shown(advanced())) {
    dialog()?.querySelector<HTMLElement>("#toggle-button")?.click()
    await waitFor(() => shown(advanced()) || null, 3000)
  }

  const yesNo = (value: boolean) => (value ? "yes" : "no")
  if (want("paidPromotion") && info.paidPromotion !== null) {
    if (chooseRadio(info.paidPromotion ? "VIDEO_PAID_PRODUCT_PLACEMENT_NOTIFY" : "VIDEO_PAID_PRODUCT_PLACEMENT_NO")) {
      filled.push(`Paid promotion: ${yesNo(info.paidPromotion)}`)
    } else warnings.push("Couldn't answer Paid promotion.")
  }
  if (want("alteredContent") && info.alteredContent !== null) {
    if (chooseRadio(info.alteredContent ? "VIDEO_HAS_ALTERED_CONTENT_YES" : "VIDEO_HAS_ALTERED_CONTENT_NO")) {
      filled.push(`AI use (altered or synthetic content): ${yesNo(info.alteredContent)}`)
    } else warnings.push("Couldn't answer AI use.")
  }

  const flags: [EditableField | "notifySubscribers", boolean | null, string, () => HTMLElement | null][] = [
    ["automaticChapters", info.automaticChapters, "Automatic chapters", () => advancedCheckbox(/chapter/i)],
    ["featuredPlaces", info.featuredPlaces, "Automatic places", () =>
      dialog()?.querySelector<HTMLElement>("#has-autoplaces-mentioned-checkbox") ?? advancedCheckbox(/places/i)],
    ["automaticConcepts", info.automaticConcepts, "Automatic concepts", () => advancedCheckbox(/concept/i)],
    ["allowEmbedding", info.allowEmbedding, "Allow embedding", () =>
      dialog()?.querySelector<HTMLElement>("#allow-embed ytcp-checkbox-lit") ?? advancedCheckbox(/embed/i)],
    ["notifySubscribers", info.notifySubscribers, "Notify subscribers", () =>
      dialog()?.querySelector<HTMLElement>("#notify-subscribers") ?? advancedCheckbox(/subscri/i)],
    ["showLikes", info.showLikes, "Show likes", () =>
      dialog()?.querySelector<HTMLElement>(".allow-ratings ytcp-checkbox-lit") ?? advancedCheckbox(/like/i)]
  ]
  for (const [field, value, label, find] of flags) {
    if (value === null || (field !== "notifySubscribers" && !want(field))) continue
    if (await setCheckbox(find(), value)) filled.push(`${label}: ${value ? "on" : "off"}`)
    else warnings.push(`Couldn't set ${label}.`)
  }

  if (want("tags") && info.tags && (info.tags.length || replaceTags)) {
    const count = await addTags(info.tags, replaceTags)
    if (count < 0) warnings.push("Couldn't remove the tags already there, so the tags weren't changed; check Tags.")
    else if (!info.tags.length) filled.push("Tags: cleared")
    else if (count >= info.tags.length) filled.push(`Tags: ${info.tags.length}`)
    else warnings.push(`Only ${count} of ${info.tags.length} tags went in; check Tags.`)
  }
  if (want("language") && info.language) {
    if (await chooseLanguage(info.language)) filled.push(`Language: ${info.language}`)
    else warnings.push(`Studio has no video language "${info.language}".`)
  }
  if (want("license") && info.license) {
    const select = dialog()?.querySelector("ytcp-form-select#license") ?? null
    if (await chooseFromDropdown(select, { testId: LICENSE[info.license] })) filled.push(`Licence: ${info.license}`)
    else warnings.push("Couldn't set the licence.")
  }
  if (want("shortsRemixing") && info.shortsRemixing) {
    if (chooseRadio(REMIXING[info.shortsRemixing])) filled.push(`Shorts remixing: ${info.shortsRemixing}`)
    else warnings.push("Couldn't set Shorts remixing.")
  }
  if (want("category") && info.category) {
    const select = dialog()?.querySelector("ytcp-form-select#category") ?? null
    if (await chooseFromDropdown(select, { testId: CATEGORY_PREFIX + info.category })) {
      filled.push(`Category: ${text(select).replace(/^category\s*/i, "") || info.category}`)
    } else warnings.push(`Couldn't set the category ${info.category}.`)
  }
  const selects: [EditableField, string | null, string, string, Record<string, string>][] = [
    ["comments", info.comments, "Comments", "enablement-state-select", COMMENT_STATE],
    ["commentModeration", info.commentModeration, "Comment moderation", "moderation-type-select", COMMENT_MODERATION],
    ["whoCanComment", info.whoCanComment, "Who can comment", "allowed-commenter-mode-select", WHO_CAN_COMMENT]
  ]
  for (const [field, value, label, id, ids] of selects) {
    if (!value || !want(field)) continue
    const select = dialog()?.querySelector(`ytcp-select#${id}`) ?? null
    if (shown(select) && (await chooseFromDropdown(select, { testId: ids[value] }))) filled.push(`${label}: ${value}`)
    else warnings.push(`Couldn't set ${label} (comments may be off).`)
  }
  if (want("commentSort") && info.commentSort) {
    if (await chooseCommentSort(COMMENT_SORT[info.commentSort])) filled.push(`Comment sort: ${info.commentSort}`)
    else warnings.push("Couldn't set Sort by for comments.")
  }

  if (thumbnail && thumbnailProblem) {
    // One more try once the video's upload is under way.
    thumbnailProblem = await setThumbnail(thumbnail)
    if (thumbnailProblem) warnings.push(`${thumbnailProblem} Add it by hand under Thumbnail → Upload file.`)
    else filled.push(`Thumbnail: ${thumbnail.name} (second try)`)
  }
}

/** Fills the upload dialog from its Details step on: a new upload's, or a draft's. */
async function fillForm(
  titleBox: HTMLElement,
  info: YoutubeUploadInfo,
  thumbnail: File | null,
  abThumbnails: (File | null)[],
  finish: boolean,
  filled: string[],
  warnings: string[]
): Promise<YoutubeFillResult> {
  thumbnailStarts.length = 0
  await sleep(800)

  await fillDetails(titleBox, info, thumbnail, () => true, false, filled, warnings)
  if (info.abTest) await setAbTest(info.abTest, abThumbnails, filled, warnings)
  // Never leave Details while a thumbnail is still going up.
  await waitForThumbnails(warnings)

  // On to Visibility, one step at a time; Checks is left as it is.
  let step: Step | null = "details"
  const seen = new Set<Step>()
  while (step && step !== "visibility" && !seen.has(step)) {
    seen.add(step)
    if (step === "monetization") await setMonetization(info, filled, warnings)
    if (step === "ad-suitability") await answerAdSuitability(info, filled, warnings)
    if (step === "video-elements") {
      if (info.endScreen) await importEndScreen(info.endScreen, filled, warnings)
      if (info.cards.length) await addCards(info.cards, filled, warnings)
    }
    const from: Step = step
    step = await nextStep()
    if (!step) {
      const errors = [...dialogErrors(), studioToast()].filter(Boolean)
      warnings.push(
        `Stayed on ${STEP_NAMES[from]}: Studio wouldn't go on to the next step` + (errors.length ? ` (${errors.join(" ")})` : "") + "."
      )
    }
  }
  if (step === "visibility") await setVisibility(info, filled, warnings)
  else if (step) warnings.push(`Studio went back to ${STEP_NAMES[step]}; check that step and go on from there.`)
  if ((info.endScreen || info.cards.length) && !seen.has("video-elements")) {
    warnings.push("The end screen and cards weren't added: the form didn't reach Video elements.")
  }

  const link = dialog()?.querySelector<HTMLAnchorElement>('a[href*="youtu.be/"], a[href*="youtube.com/shorts/"]')
  const progress = text(dialog()?.querySelector("ytcp-video-upload-progress, .progress-label"))
  if (progress) filled.push(`Upload: ${progress}`)
  const videoUrl = link?.href
  if (finish && step === "visibility") {
    const problem = await scheduleIt(info, warnings)
    if (!problem) {
      return { ok: true, message: `Scheduled for ${info.scheduleAt?.date} ${info.scheduleAt?.time}.`, warnings, filled, videoUrl, scheduled: true }
    }
    warnings.push(problem)
  }
  return {
    ok: true,
    message: "Filled. Nothing was saved or published: review the tab and click Save, Publish or Schedule.",
    warnings,
    filled,
    videoUrl
  }
}

/**
 * Clicks Schedule, when the popup was asked to: only for a schedule that went in (a schedule can
 * be changed later; Save and Publish stay the user's), and closes Studio's "Video scheduled".
 */
async function scheduleIt(info: YoutubeUploadInfo, warnings: string[]): Promise<string | null> {
  if (info.visibility !== "scheduled" || !info.scheduleAt) return "Not scheduled in info.json, so Save or Publish is left for you."
  if (warnings.some((warning) => /schedule/i.test(warning))) return "The schedule didn't all go in, so Schedule is left for you."
  const done = dialog()?.querySelector<HTMLElement>("#done-button")
  if (!enabled(done)) return "Studio's Schedule button is off; check the tab."
  press(done)
  if (!(await waitFor(() => !shown(dialog()?.querySelector("#done-button")), 20_000))) {
    const errors = dialogErrors()
    return `Studio didn't take Schedule${errors.length ? ` (${errors.join(" ")})` : ""}; check the tab.`
  }
  const close = await waitFor(
    () => shownIn<HTMLElement>("ytcp-dialog ytcp-button#close-button").find((button) => !button.closest("ytcp-uploads-dialog")),
    8000
  )
  if (close) press(close)
  return null
}
