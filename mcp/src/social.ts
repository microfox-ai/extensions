// Comments, captions and posts on YouTube, Instagram and Facebook: the checks made here before anything reaches the
// browser, and the extension commands that do the work (get-into-zone/lib/social/). Uploads stream local files to
// the extension in pieces, as YouTube uploads do (youtubeUpload.ts sendFile), into the site's own upload dialog.

import { open, stat } from "node:fs/promises"
import { basename, extname, isAbsolute } from "node:path"

import type { Bridge } from "./bridge.js"
import { errorText } from "./youtubeUpload.js"

/** The Browse Hack version that has these commands. */
export const SOCIAL_TOOLS_VERSION = "0.27.0"

export type Platform = "youtube" | "instagram" | "facebook"

const LIMITS: Record<Platform, number> = {
  // YouTube's comment box takes 10,000 characters.
  youtube: 10_000,
  // Instagram holds captions and comments to 2,200.
  instagram: 2_200,
  // Facebook's own limit on a comment is 8,000; a post's text 63,206.
  facebook: 8_000
}
export const FACEBOOK_POST_MAX = 63_206

const NAMES: Record<Platform, string> = { youtube: "YouTube", instagram: "Instagram", facebook: "Facebook" }

async function call<T>(bridge: Bridge, method: string, params: Record<string, unknown>, timeoutMs: number): Promise<T> {
  try {
    return (await bridge.call(method, params, timeoutMs)) as T
  } catch (error) {
    if (/unknown method/i.test(errorText(error))) {
      throw new Error(`This needs Browse Hack ${SOCIAL_TOOLS_VERSION} or later in Chrome. Update it with update_browse_hack, then try again.`)
    }
    throw error
  }
}

/** A comment's or post's text, trimmed and held to the site's limit. */
export function checkText(platform: Platform, value: unknown, what = "text", max = LIMITS[platform]): string {
  const text = String(value ?? "").trim()
  if (!text) throw new Error(`${what} is empty.`)
  if ([...text].length > max) throw new Error(`${what} is ${[...text].length} characters; ${NAMES[platform]} takes ${max} at most.`)
  return text
}

export function checkLimit(value: unknown, fallback: number, max: number) {
  if (value === undefined || value === null) return fallback
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) throw new Error("limit must be a whole number, 1 or more.")
  return Math.min(number, max)
}

// --- YouTube ---

const YOUTUBE_ID = /^[\w-]{11}$/

/** A video id from a link or the id itself. */
export function youtubeVideoOf(value: unknown): string {
  const text = String(value ?? "").trim()
  if (YOUTUBE_ID.test(text)) return text
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    const host = url.hostname.replace(/^(www|m|music)\./, "")
    const id =
      host === "youtu.be"
        ? url.pathname.slice(1, 12)
        : url.searchParams.get("v") || url.pathname.match(/^\/(?:shorts|live|embed|video)\/([\w-]{11})/)?.[1]
    if ((host === "youtube.com" || host === "youtu.be" || host === "studio.youtube.com") && id && YOUTUBE_ID.test(id)) return id
  } catch {
    // Falls through to the error.
  }
  throw new Error("video must be a YouTube link (watch, youtu.be, Shorts, Studio) or the video's 11-character id.")
}

const youtubeCommentOf = (value: unknown, what = "commentId") => {
  const text = String(value ?? "").trim()
  const fromLink = (() => {
    try {
      return new URL(text).searchParams.get("lc") || ""
    } catch {
      return ""
    }
  })()
  const id = fromLink || text
  if (!/^[\w-]{10,}(\.[\w-]+)?$/.test(id)) throw new Error(`${what} must be a YouTube comment id (from youtube_list_comments) or a link with &lc=.`)
  return id
}

export const youtubeListComments = async (
  bridge: Bridge,
  params: { video: string; sort?: "top" | "newest"; limit?: number; replies?: number; mineOnly?: boolean }
) =>
  call(
    bridge,
    "youtube.listComments",
    {
      video: youtubeVideoOf(params.video),
      sort: params.sort ?? "top",
      limit: checkLimit(params.limit, 20, 500),
      replies: params.replies ?? 0,
      mineOnly: params.mineOnly === true
    },
    180_000
  )

export const youtubePostComment = async (bridge: Bridge, params: { video: string; text: string; replyTo?: string; channel?: string }) =>
  call(
    bridge,
    "youtube.postComment",
    {
      video: youtubeVideoOf(params.video),
      text: checkText("youtube", params.text),
      ...(params.replyTo ? { replyTo: youtubeCommentOf(params.replyTo, "replyTo") } : {}),
      ...(params.channel ? { channel: params.channel } : {})
    },
    params.channel ? 240_000 : 120_000
  )

export const youtubeEditComment = async (bridge: Bridge, params: { video: string; commentId: string; text: string; channel?: string }) =>
  call(
    bridge,
    "youtube.editComment",
    {
      video: youtubeVideoOf(params.video),
      commentId: youtubeCommentOf(params.commentId),
      text: checkText("youtube", params.text),
      ...(params.channel ? { channel: params.channel } : {})
    },
    params.channel ? 300_000 : 180_000
  )

export const youtubeDeleteComment = async (bridge: Bridge, params: { video: string; commentId: string; channel?: string }) =>
  call(
    bridge,
    "youtube.deleteComment",
    {
      video: youtubeVideoOf(params.video),
      commentId: youtubeCommentOf(params.commentId),
      ...(params.channel ? { channel: params.channel } : {})
    },
    params.channel ? 300_000 : 180_000
  )

// --- Instagram ---

/** A post or reel link on instagram.com. */
export function instagramPostOf(value: unknown): string {
  const text = String(value ?? "").trim()
  try {
    const url = new URL(text)
    if (/^(www\.)?instagram\.com$/i.test(url.hostname) && /^(?:\/[\w.]+)?\/(?:p|reels?|tv)\/[\w-]{5,}/.test(url.pathname)) {
      return `https://www.instagram.com${url.pathname}`
    }
    if (/^(www\.)?instagram\.com$/i.test(url.hostname) && url.pathname.startsWith("/stories/")) {
      throw new Error("Stories have no comments or caption on the web: give a post or reel link.")
    }
  } catch (error) {
    if (error instanceof Error && /Stories/.test(error.message)) throw error
  }
  throw new Error("url must be an Instagram post or reel link (instagram.com/p/… or instagram.com/reel/…).")
}

const instagramCommentOf = (value: unknown, what = "commentId") => {
  const id = String(value ?? "").trim()
  if (!/^\d{5,25}$/.test(id)) throw new Error(`${what} must be an Instagram comment id (digits, from instagram_list_comments).`)
  return id
}

/** Instagram's caption rules: 2,200 characters, 30 hashtags, 20 @mentions. */
export function checkInstagramCaption(value: unknown, allowEmpty = true): string {
  const text = String(value ?? "").trim()
  if (!text) {
    if (allowEmpty) return ""
    throw new Error("caption is empty.")
  }
  checkText("instagram", text, "caption")
  const hashtags = text.match(/(^|\s)#[^\s#]+/g)?.length ?? 0
  if (hashtags > 30) throw new Error(`caption has ${hashtags} hashtags; Instagram takes 30 at most.`)
  const mentions = text.match(/(^|\s)@[\w.]+/g)?.length ?? 0
  if (mentions > 20) throw new Error(`caption has ${mentions} @mentions; Instagram takes 20 at most.`)
  return text
}

export const instagramListComments = async (bridge: Bridge, params: { url: string; limit?: number; replies?: number; mineOnly?: boolean }) =>
  call(
    bridge,
    "instagram.listComments",
    { url: instagramPostOf(params.url), limit: checkLimit(params.limit, 20, 500), replies: params.replies ?? 0, mineOnly: params.mineOnly === true },
    180_000
  )

export const instagramPostComment = async (bridge: Bridge, params: { url: string; text: string; replyTo?: string }) =>
  call(
    bridge,
    "instagram.postComment",
    {
      url: instagramPostOf(params.url),
      text: checkText("instagram", params.text),
      ...(params.replyTo ? { replyTo: instagramCommentOf(params.replyTo, "replyTo") } : {})
    },
    90_000
  )

export const instagramEditComment = async (bridge: Bridge, params: { url: string; commentId: string; text: string; replace?: boolean }) => {
  if (params.replace !== true) {
    throw new Error(
      "Instagram on the web can't edit a comment. replace: true posts the new text and deletes the old comment, which loses its " +
        "likes and any replies under it: tell the user that and get their yes first."
    )
  }
  return call(
    bridge,
    "instagram.editComment",
    { url: instagramPostOf(params.url), commentId: instagramCommentOf(params.commentId), text: checkText("instagram", params.text), replace: true },
    180_000
  )
}

export const instagramDeleteComment = async (bridge: Bridge, params: { url: string; commentId: string }) =>
  call(bridge, "instagram.deleteComment", { url: instagramPostOf(params.url), commentId: instagramCommentOf(params.commentId) }, 180_000)

export const instagramEditCaption = async (bridge: Bridge, params: { url: string; caption: string }) =>
  call(bridge, "instagram.editCaption", { url: instagramPostOf(params.url), caption: checkInstagramCaption(params.caption) }, 120_000)

// --- Facebook ---

/** A link to one Facebook post, video, reel or photo. */
export function facebookPostOf(value: unknown): string {
  const text = String(value ?? "").trim()
  try {
    const url = new URL(text)
    const host = url.hostname.toLowerCase()
    if (host === "fb.watch" || /(^|\.)facebook\.com$/.test(host)) {
      const path = url.pathname
      const looksLikePost =
        host === "fb.watch" ||
        /\/(posts|videos|reel|photos|permalink\.php|story\.php|photo\.php|photo|watch|share\/[prv])\b/.test(path) ||
        url.searchParams.has("story_fbid") ||
        url.searchParams.has("fbid") ||
        url.searchParams.has("v")
      if (looksLikePost) {
        url.hostname = host === "fb.watch" ? host : "www.facebook.com"
        url.hash = ""
        return url.toString()
      }
    }
  } catch {
    // Falls through to the error.
  }
  throw new Error("post must be a link to one Facebook post, video, reel or photo (its timestamp's link, or Share → Copy link).")
}

const facebookCommentOf = (value: unknown, what = "commentId") => {
  const text = String(value ?? "").trim()
  let id = text
  try {
    const url = new URL(text)
    id = url.searchParams.get("reply_comment_id") || url.searchParams.get("comment_id") || ""
  } catch {
    // An id, not a link.
  }
  if (!/^[\w:=-]{5,}$/.test(id)) throw new Error(`${what} must be a Facebook comment id (from facebook_list_comments) or a comment's link.`)
  return id
}

const pageArg = (page: unknown) => {
  const text = String(page ?? "").trim()
  return text ? { page: text } : {}
}

export const facebookListComments = async (bridge: Bridge, params: { post: string; limit?: number; replies?: boolean; mineOnly?: boolean; page?: string }) =>
  call(
    bridge,
    "facebook.listComments",
    { post: facebookPostOf(params.post), limit: checkLimit(params.limit, 20, 200), replies: params.replies === true, mineOnly: params.mineOnly === true, ...pageArg(params.page) },
    300_000
  )

export const facebookPostComment = async (bridge: Bridge, params: { post: string; text: string; replyTo?: string; page?: string }) =>
  call(
    bridge,
    "facebook.postComment",
    {
      post: facebookPostOf(params.post),
      text: checkText("facebook", params.text),
      ...(params.replyTo ? { replyTo: facebookCommentOf(params.replyTo, "replyTo") } : {}),
      ...pageArg(params.page)
    },
    240_000
  )

export const facebookEditComment = async (bridge: Bridge, params: { post: string; commentId: string; text: string; page?: string }) =>
  call(
    bridge,
    "facebook.editComment",
    { post: facebookPostOf(params.post), commentId: facebookCommentOf(params.commentId), text: checkText("facebook", params.text), ...pageArg(params.page) },
    300_000
  )

export const facebookDeleteComment = async (bridge: Bridge, params: { post: string; commentId: string; page?: string }) =>
  call(bridge, "facebook.deleteComment", { post: facebookPostOf(params.post), commentId: facebookCommentOf(params.commentId), ...pageArg(params.page) }, 300_000)

export const facebookEditPost = async (bridge: Bridge, params: { post: string; text: string; page?: string }) =>
  call(
    bridge,
    "facebook.editPost",
    // Facebook turns Save off when a post's text is cleared, even with a photo on it, so empty text is refused here.
    { post: facebookPostOf(params.post), text: checkText("facebook", params.text, "text", FACEBOOK_POST_MAX), ...pageArg(params.page) },
    300_000
  )

// --- Uploads (Instagram and Facebook) ---

const CHUNK = 1024 * 1024

const MEDIA: Record<"instagram" | "facebook", Record<string, string>> = {
  instagram: { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".mov": "video/quicktime" },
  facebook: {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v"
  }
}
/** Instagram: a carousel holds 10 (20 in some apps; the web takes 10). Facebook's composer takes more, but 20 is plenty. */
const MAX_FILES = { instagram: 10, facebook: 20 }
/** The whole file is held in the site's tab before it goes up. */
const MAX_BYTES = 4 * 1024 ** 3

export type MediaFile = { path: string; name: string; mime: string; size: number }

export async function mediaFiles(platform: "instagram" | "facebook", paths: unknown): Promise<MediaFile[]> {
  const list = Array.isArray(paths) ? paths.map(String) : []
  if (!list.length) throw new Error("files must list at least one image or video (absolute paths).")
  if (list.length > MAX_FILES[platform]) throw new Error(`${NAMES[platform]} takes ${MAX_FILES[platform]} files in one post at most.`)
  const files: MediaFile[] = []
  for (const path of list) {
    if (!isAbsolute(path)) throw new Error(`${path} isn't an absolute path.`)
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) throw new Error(`${path} isn't a file.`)
    const mime = MEDIA[platform][extname(path).toLowerCase()]
    if (!mime) throw new Error(`${basename(path)} isn't a type ${NAMES[platform]} takes here (${Object.keys(MEDIA[platform]).join(", ")}).`)
    if (info.size === 0) throw new Error(`${basename(path)} is empty.`)
    if (info.size > MAX_BYTES) throw new Error(`${basename(path)} is over 4 GB.`)
    files.push({ path, name: basename(path), mime, size: info.size })
  }
  return files
}

export async function streamFile(bridge: Bridge, sessionId: string, fileId: string, file: MediaFile) {
  const total = Math.max(1, Math.ceil(file.size / CHUNK))
  const handle = await open(file.path, "r")
  try {
    const buffer = Buffer.alloc(CHUNK)
    for (let index = 0; index < total; index++) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK, index * CHUNK)
      await call(
        bridge,
        "social.uploadChunk",
        { sessionId, fileId, name: file.name, mime: file.mime, index, total, base64: buffer.subarray(0, bytesRead).toString("base64") },
        60_000
      )
    }
  } finally {
    await handle.close()
  }
}

type Opened = { sessionId: string; tabId: number; as?: string; warnings?: string[] }

/** Opens the site's own Create dialog, streams the files into it, fills the text and (with `share`) posts it. */
export async function uploadPost(
  bridge: Bridge,
  platform: "instagram" | "facebook",
  params: { files: string[]; text?: string; page?: string; share?: boolean; altText?: string[] }
) {
  const files = await mediaFiles(platform, params.files)
  const text = platform === "instagram" ? checkInstagramCaption(params.text) : params.text ? checkText("facebook", params.text, "text", FACEBOOK_POST_MAX) : ""
  const opened = await call<Opened>(
    bridge,
    `${platform}.uploadOpen`,
    { files: files.map((file, index) => ({ fileId: `f${index}`, name: file.name, mime: file.mime, size: file.size })), ...pageArg(params.page) },
    180_000
  )
  try {
    for (const [index, file] of files.entries()) await streamFile(bridge, opened.sessionId, `f${index}`, file)
    const videoMs = files.filter((file) => file.mime.startsWith("video/")).reduce((sum, file) => sum + file.size / 1e6 * 2000, 0)
    const result = await call<Record<string, unknown>>(
      bridge,
      `${platform}.uploadCommit`,
      { sessionId: opened.sessionId, text, share: params.share === true, ...(params.altText ? { altText: params.altText } : {}) },
      300_000 + Math.min(videoMs, 1_500_000)
    )
    return { platform, files: files.map((file) => file.name), ...(opened.as ? { as: opened.as } : {}), ...result, warnings: [...(opened.warnings ?? []), ...((result.warnings as string[]) ?? [])] }
  } catch (error) {
    await bridge.call("social.uploadAbort", { sessionId: opened.sessionId }, 15_000).catch(() => {})
    const posted = params.share === true ? "It may or may not have been posted: check" : "Nothing was posted; see"
    throw new Error(`${errorText(error)} ${posted} the ${NAMES[platform]} tab (${opened.tabId}).`)
  }
}
