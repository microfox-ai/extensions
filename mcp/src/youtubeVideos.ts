// Videos that are up already on a YouTube channel: list them, read one, change its visibility or schedule, edit
// its details or thumbnail, delete it, and fill the channel's Shorts drafts. Each tool is one extension command;
// the thumbnail is read here and streamed, as uploads are (the browser cannot see local paths).

import { dirname, isAbsolute } from "node:path"

import type { Bridge } from "./bridge.js"
import { errorText, IMAGE_MIME, localFile, sendFile, THUMBNAIL_MAX, type LocalFile } from "./youtubeUpload.js"

/** The Browse Hack version that has these commands. */
export const VIDEO_TOOLS_VERSION = "0.26.0"

const DAY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/

async function call<T>(bridge: Bridge, method: string, params: Record<string, unknown>, timeoutMs: number, what: string): Promise<T> {
  try {
    return (await bridge.call(method, params, timeoutMs)) as T
  } catch (error) {
    if (/unknown method/i.test(errorText(error))) {
      throw new Error(`${what} needs Browse Hack ${VIDEO_TOOLS_VERSION} or later. Update it with update_browse_hack, then try again.`)
    }
    throw error
  }
}

function time(value: string): string {
  const [, hours, minutes] = value.trim().match(TIME) || []
  if (!hours) throw new Error('time must be "HH:MM" (24-hour, in the channel\'s time zone).')
  return `${hours.padStart(2, "0")}:${minutes}`
}

/** "YYYY-MM-DDTHH:MM" (or "YYYY-MM-DD", which keeps a scheduled video's time) → the date and the time. */
export function splitScheduleAt(value: string): { date: string; time?: string } {
  const [, date, at] = value.trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2}))?$/) || []
  if (!date) throw new Error('scheduleAt must be "YYYY-MM-DDTHH:MM" in the channel\'s time zone.')
  return { date, ...(at ? { time: time(at) } : {}) }
}

export type ListContentParams = {
  channel: string
  kind?: "shorts" | "videos" | "live"
  status?: "all" | "scheduled" | "drafts" | "public" | "private" | "unlisted"
  limit?: number
  emptyDays?: number
  from?: string
}

export async function listContent(bridge: Bridge, params: ListContentParams) {
  if (params.from && !DAY.test(params.from)) throw new Error('from must be "YYYY-MM-DD".')
  return call(bridge, "youtube.listContent", { ...params }, 240_000, "Listing a channel's videos")
}

export async function getDetails(bridge: Bridge, params: { channel: string; videoId: string }) {
  return call(bridge, "youtube.getDetails", { ...params }, 120_000, "Reading a video's details")
}

export async function setVisibility(
  bridge: Bridge,
  params: { channel: string; videoId: string; visibility: "private" | "unlisted" | "public" | "scheduled"; scheduleAt?: string }
) {
  const { scheduleAt, ...rest } = params
  if (params.visibility === "scheduled" && !scheduleAt) throw new Error('A scheduled video needs scheduleAt ("YYYY-MM-DDTHH:MM").')
  if (params.visibility !== "scheduled" && scheduleAt) throw new Error('scheduleAt goes with visibility "scheduled" only.')
  const when = scheduleAt ? splitScheduleAt(scheduleAt) : {}
  return call(bridge, "youtube.setVisibility", { ...rest, ...when }, 180_000, "Changing a video's visibility")
}

export async function moveSchedule(bridge: Bridge, params: { channel: string; videoId: string; date: string; time?: string }) {
  if (!DAY.test(params.date.trim())) throw new Error('date must be "YYYY-MM-DD".')
  return call(
    bridge,
    "youtube.setVisibility",
    {
      channel: params.channel,
      videoId: params.videoId,
      visibility: "scheduled",
      date: params.date.trim(),
      ...(params.time ? { time: time(params.time) } : {})
    },
    180_000,
    "Moving a video's schedule"
  )
}

type EditOpened = { sessionId: string; tabId: number; channel?: { name?: string; handle?: string }; fields?: string[]; warnings?: string[] }
type EditResult = { ok?: boolean; message?: string; filled?: string[]; warnings?: string[]; tabId?: number }

/** Changes the given info.json fields (and the thumbnail, a local image) on the video's Studio page, then Save. */
export async function updateDetails(
  bridge: Bridge,
  params: { channel: string; videoId: string; fields?: Record<string, unknown>; thumbnail?: string }
) {
  const fields = params.fields && typeof params.fields === "object" && !Array.isArray(params.fields) ? params.fields : {}
  if (!Object.keys(fields).length && !params.thumbnail) throw new Error("Give the fields to change, a thumbnail, or both.")
  let thumbnail: LocalFile | undefined
  if (params.thumbnail) {
    if (!isAbsolute(params.thumbnail)) throw new Error("thumbnail must be an absolute path.")
    thumbnail = await localFile(dirname(params.thumbnail), params.thumbnail, IMAGE_MIME, "The thumbnail")
    if (thumbnail.size > THUMBNAIL_MAX) throw new Error(`${thumbnail.name} is over YouTube's 50 MB thumbnail limit.`)
  }

  const opened = await call<EditOpened>(
    bridge,
    "youtube.editOpen",
    { channel: params.channel, videoId: params.videoId, fields },
    120_000,
    "Editing a video's details"
  )
  let result: EditResult
  try {
    if (thumbnail) await sendFile(bridge, opened.sessionId, "thumbnail", thumbnail)
    result = (await bridge.call(
      "youtube.editCommit",
      { sessionId: opened.sessionId, ...(thumbnail ? { thumbnailId: "thumbnail" } : {}) },
      330_000
    )) as EditResult
  } catch (error) {
    await bridge.call("youtube.uploadAbort", { sessionId: opened.sessionId }, 10_000).catch(() => {})
    throw new Error(`${errorText(error)} Nothing was saved; the video's page is open in tab ${opened.tabId}.`)
  }
  const ok = result.ok !== false
  return {
    videoId: params.videoId,
    channel: [opened.channel?.name, opened.channel?.handle].filter(Boolean).join(" "),
    ok,
    message: result.message,
    changed: result.filled ?? [],
    warnings: [...(opened.warnings ?? []), ...(result.warnings ?? [])],
    // A save Studio refused leaves the tab for the user to look at.
    ...(ok ? {} : { tabId: result.tabId ?? opened.tabId })
  }
}

export async function deleteVideos(bridge: Bridge, params: { channel: string; videoIds: string[] }) {
  return call(
    bridge,
    "youtube.deleteVideos",
    { channel: params.channel, videoIds: params.videoIds },
    60_000 + params.videoIds.length * 90_000,
    "Deleting videos"
  )
}

/** Fill time per draft: up to 10 minutes on a monetised channel, where the form is filled at a person's pace. */
const DRAFT_MS = 11 * 60_000

export async function fillDrafts(
  bridge: Bridge,
  params: { channel: string; time?: string; from?: string; limit?: number; clickSchedule?: boolean }
) {
  if (params.from && !DAY.test(params.from)) throw new Error('from must be "YYYY-MM-DD".')
  const limit = params.limit ?? 5
  return call(
    bridge,
    "youtube.fillDrafts",
    {
      channel: params.channel,
      ...(params.time ? { time: time(params.time) } : {}),
      ...(params.from ? { from: params.from } : {}),
      limit,
      clickSchedule: params.clickSchedule === true
    },
    3 * 60_000 + limit * DRAFT_MS,
    "Filling Shorts drafts"
  )
}
