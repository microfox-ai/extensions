// YouTube comments for the MCP: list a video's comments, post one or a reply, edit or delete your own. Each step
// is a call to youtube.com's own API (youtubei/v1/next and youtubei/v1/comment/*), made from inside a youtube.com
// tab with the page's sign-in, exactly as the watch page makes it when you use its comment box. The tab is
// Browse Hack's own, in the background, and closed when the command ends.
//
// Comments go up as the channel the profile's YouTube is using; `channel` switches it first (as Studio's Switch
// account does: youtube.switchChannel), which changes it for the whole Chrome profile.
//
// Reading YouTube's answers is in youtubeCommentsParse.ts.

import { openTab, waitForTabLoad } from "../tabs"
import { youtubeStudioCommands } from "../youtubeUploadBridge"
import {
  actionSucceeded,
  commentsPage,
  commentsSectionToken,
  commentsUnavailable,
  createCommentParams,
  deleteAction,
  editToken,
  replyParams,
  sortTokens,
  writeResult,
  youtubeCommentId,
  youtubeVideoId,
  type CommentThread,
  type YoutubeComment
} from "./youtubeCommentsParse"

const HOME = "https://www.youtube.com/"
/** YouTube's own limit on a comment. */
export const COMMENT_MAX = 10_000
/** How many pages (about 20 threads each) a search for one comment reads before it gives up. */
const FIND_PAGES = 30

type ApiAnswer = { ok: boolean; status?: number; data?: any; error?: string; signedIn?: boolean }

// Runs in youtube.com's own page (world MAIN, for ytcfg). Self-contained: executeScript sends only this body.
// Errors come back as values, as executeScript drops a rejection's message.
async function youtubeApiInPage(path: string, body: Record<string, unknown>): Promise<ApiAnswer> {
  try {
    const cfg = (window as any).ytcfg?.data_ ?? {}
    const context = cfg.INNERTUBE_CONTEXT
    if (!context) return { ok: false, error: "YouTube's page isn't ready yet." }
    const cookie = (name: string) =>
      document.cookie
        .split("; ")
        .find((row) => row.startsWith(`${name}=`))
        ?.slice(name.length + 1)
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Origin": location.origin,
      "X-Youtube-Bootstrap-Logged-In": String(!!cfg.LOGGED_IN)
    }
    if (cfg.INNERTUBE_CONTEXT_CLIENT_NAME) headers["X-Youtube-Client-Name"] = String(cfg.INNERTUBE_CONTEXT_CLIENT_NAME)
    if (cfg.INNERTUBE_CONTEXT_CLIENT_VERSION) headers["X-Youtube-Client-Version"] = String(cfg.INNERTUBE_CONTEXT_CLIENT_VERSION)
    if (cfg.VISITOR_DATA) headers["X-Goog-Visitor-Id"] = String(cfg.VISITOR_DATA)
    if (cfg.SESSION_INDEX !== undefined) headers["X-Goog-AuthUser"] = String(cfg.SESSION_INDEX)
    // A brand channel picked in Switch account is a delegated session.
    if (cfg.DELEGATED_SESSION_ID) headers["X-Goog-PageId"] = String(cfg.DELEGATED_SESSION_ID)
    const sapisid = cookie("SAPISID") || cookie("__Secure-3PAPISID")
    if (sapisid) {
      const now = Math.floor(Date.now() / 1000)
      const hash = async (value: string) => {
        const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${now} ${value} ${location.origin}`))
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
      }
      const parts = [`SAPISIDHASH ${now}_${await hash(sapisid)}`]
      const first = cookie("__Secure-1PAPISID")
      const third = cookie("__Secure-3PAPISID")
      if (first) parts.push(`SAPISID1PHASH ${now}_${await hash(first)}`)
      if (third) parts.push(`SAPISID3PHASH ${now}_${await hash(third)}`)
      headers.Authorization = parts.join(" ")
    }
    const key = cfg.INNERTUBE_API_KEY ? `&key=${encodeURIComponent(cfg.INNERTUBE_API_KEY)}` : ""
    const resp = await fetch(`${location.origin}/youtubei/v1/${path}?prettyPrint=false${key}`, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({ context, ...body })
    })
    const text = await resp.text()
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      data = undefined
    }
    if (!resp.ok) {
      const message = data?.error?.message || `YouTube answered ${resp.status}.`
      return { ok: false, status: resp.status, error: message, signedIn: !!cfg.LOGGED_IN, data }
    }
    return { ok: true, status: resp.status, data, signedIn: !!cfg.LOGGED_IN }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Browse Hack's own youtube.com tab for one command (fresh, so it's signed in as the channel picked now). */
async function withYoutubeTab<T>(work: (tabId: number) => Promise<T>): Promise<T> {
  const tab = await openTab(HOME, false, true)
  if (!tab.id) throw new Error("Chrome did not open a YouTube tab.")
  try {
    await waitForTabLoad(tab.id, 30_000).catch(() => {})
    return await work(tab.id)
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {})
  }
}

async function api(tabId: number, path: string, body: Record<string, unknown>, needsSignIn = false): Promise<any> {
  // ytcfg fills in a moment after the page loads.
  for (let attempt = 0; ; attempt++) {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: youtubeApiInPage,
      args: [path, body]
    })
    const answer = injected?.result as ApiAnswer | undefined
    if (answer?.error === "YouTube's page isn't ready yet." && attempt < 20) {
      await sleep(500)
      continue
    }
    if (needsSignIn && answer && answer.signedIn === false) {
      throw new Error("Sign in to YouTube in this Chrome profile first: comments need a signed-in channel.")
    }
    if (!answer?.ok) throw new Error(answer?.error || "YouTube didn't answer.")
    return answer.data
  }
}

function videoOf(video: unknown) {
  const videoId = youtubeVideoId(String(video ?? ""))
  if (!videoId) throw new Error("Give the video as a YouTube link or its 11-character id.")
  return videoId
}

function commentIdOf(value: unknown, what = "commentId") {
  const id = youtubeCommentId(String(value ?? ""))
  if (!id) throw new Error(`${what} must be a YouTube comment id (from youtube_list_comments) or a link with &lc=.`)
  return id
}

function textOf(value: unknown) {
  const text = String(value ?? "").trim()
  if (!text) throw new Error("text is empty.")
  if (text.length > COMMENT_MAX) throw new Error(`text is over YouTube's ${COMMENT_MAX}-character limit.`)
  return text
}

async function switchIfAsked(channel: unknown) {
  const wanted = String(channel ?? "").trim()
  if (!wanted) return undefined
  const switched = (await youtubeStudioCommands["youtube.switchChannel"]({ channel: wanted })) as { name?: string; handle?: string }
  return [switched?.name, switched?.handle].filter(Boolean).join(" ") || wanted
}

/** The first page of a video's comments in the order asked for, with the header (sort menu, comment box). */
async function firstPage(tabId: number, videoId: string, sort: "top" | "newest") {
  const watch = await api(tabId, "next", { videoId })
  const token = commentsSectionToken(watch)
  if (!token) {
    throw new Error(commentsUnavailable(watch) || "This video shows no comments (they may be turned off, or it isn't available).")
  }
  let answer = await api(tabId, "next", { continuation: token })
  const header = answer
  if (sort === "newest") {
    const newest = sortTokens(answer).newest
    if (newest) answer = await api(tabId, "next", { continuation: newest })
  }
  return { header, answer }
}

async function repliesOf(tabId: number, thread: CommentThread, limit: number) {
  const replies = [...thread.replies.replies]
  const tokens = [...thread.replies.tokens]
  while (tokens.length && replies.length < limit) {
    const page = commentsPage(await api(tabId, "next", { continuation: tokens.shift() }))
    replies.push(...page.replies)
    tokens.push(...page.replyTokens, ...(page.nextToken ? [page.nextToken] : []))
  }
  return replies.slice(0, limit)
}

type Found = { comment: YoutubeComment; viewModel: any; entities: Map<string, any>; header: any }

/** YouTube counts a new reply at once but can take a minute to list it (and may list it one time and not the next). */
const REPLY_WAIT_MS = 90_000

/** Finds one comment by id, waiting for a reply YouTube counts but doesn't list yet. */
async function findComment(tabId: number, videoId: string, commentId: string): Promise<Found> {
  const until = Date.now() + REPLY_WAIT_MS
  for (;;) {
    const found = await lookForComment(tabId, videoId, commentId)
    if ("comment" in found) return found
    if (!found.pending || Date.now() > until) {
      throw new Error(
        found.pending
          ? `YouTube isn't listing reply ${commentId} yet: new replies can take a few minutes. Try again then.`
          : `Comment ${commentId.slice(0, commentId.indexOf("."))} has no reply ${commentId} any more.`
      )
    }
    await sleep(5000)
  }
}

/** Looks once for one comment by id: its thread in the Newest order (then Top), and for a reply, in its thread's replies. */
async function lookForComment(tabId: number, videoId: string, commentId: string): Promise<Found | { pending: boolean }> {
  const parentId = commentId.includes(".") ? commentId.slice(0, commentId.indexOf(".")) : commentId
  let header: any
  for (const sort of ["newest", "top"] as const) {
    const first = await firstPage(tabId, videoId, sort)
    header ??= first.header
    let answer = first.answer
    for (let pageNumber = 0; pageNumber < FIND_PAGES; pageNumber++) {
      const page = commentsPage(answer)
      const thread = page.threads.find((candidate) => candidate.comment.commentId === parentId)
      if (thread) {
        if (parentId === commentId) return { comment: thread.comment, viewModel: thread.viewModel, entities: page.entities, header }
        const shown = thread.replies.replies.find((candidate) => candidate.commentId === commentId)
        if (shown) return { comment: shown, viewModel: thread.replies.viewModels.get(commentId), entities: page.entities, header }
        const tokens = [...thread.replies.tokens]
        let seen = thread.replies.replies.length
        while (tokens.length) {
          const replies = commentsPage(await api(tabId, "next", { continuation: tokens.shift() }))
          const reply = replies.replies.find((candidate) => candidate.commentId === commentId)
          if (reply) return { comment: reply, viewModel: replies.replyViewModels.get(commentId), entities: replies.entities, header }
          seen += replies.replies.length
          tokens.push(...replies.replyTokens, ...(replies.nextToken ? [replies.nextToken] : []))
        }
        return { pending: seen < thread.comment.replyCount }
      }
      if (!page.nextToken) break
      answer = await api(tabId, "next", { continuation: page.nextToken })
    }
  }
  throw new Error(`Couldn't find comment ${commentId} on video ${videoId}. It may have been deleted or held for review.`)
}

export const youtubeCommentCommands: Record<string, (params: any) => Promise<unknown>> = {
  /** A video's comments (Top or Newest), each with its id, text, author, likes and reply count, and replies when asked. */
  "youtube.listComments": async ({ video, sort, limit, replies, mineOnly }) => {
    const videoId = videoOf(video)
    const order: "top" | "newest" = sort === "newest" ? "newest" : "top"
    const max = Math.min(Math.max(Number(limit) || 20, 1), 500)
    const perThread = Math.min(Math.max(Number(replies) || 0, 0), 100)
    return withYoutubeTab(async (tabId) => {
      let { answer } = await firstPage(tabId, videoId, order)
      const comments: (YoutubeComment & { replies?: YoutubeComment[] })[] = []
      let more = false
      for (;;) {
        const page = commentsPage(answer)
        for (const thread of page.threads) {
          if (comments.length >= max) {
            more = true
            break
          }
          const threadReplies = perThread && thread.comment.replyCount ? await repliesOf(tabId, thread, perThread) : []
          if (mineOnly === true && !thread.comment.isMine && !threadReplies.some((reply) => reply.isMine)) continue
          comments.push({ ...thread.comment, ...(perThread ? { replies: threadReplies } : {}) })
        }
        if (comments.length >= max || !page.nextToken) {
          more ||= !!page.nextToken
          break
        }
        answer = await api(tabId, "next", { continuation: page.nextToken })
      }
      return { videoId, sort: order, count: comments.length, more, comments }
    })
  },

  /** Posts a comment, or a reply to `replyTo`, as the channel the profile's YouTube is using (or `channel`). */
  "youtube.postComment": async ({ video, text, replyTo, channel }) => {
    const videoId = videoOf(video)
    const body = textOf(text)
    const parent = replyTo ? commentIdOf(replyTo, "replyTo") : undefined
    const switchedTo = await switchIfAsked(channel)
    return withYoutubeTab(async (tabId) => {
      let answer: any
      if (parent) {
        const found = await findComment(tabId, videoId, parent)
        const params = replyParams(found.viewModel, found.entities)
        if (!params) throw new Error("YouTube shows no Reply button on that comment (signed out, or replies are off).")
        answer = await api(tabId, "comment/create_comment_reply", { createReplyParams: params, commentText: body }, true)
      } else {
        const { header } = await firstPage(tabId, videoId, "top")
        const params = createCommentParams(header)
        if (!params) {
          throw new Error("YouTube shows no comment box on this video: sign in to YouTube in this profile, or comments are off.")
        }
        answer = await api(tabId, "comment/create_comment", { createCommentParams: params, commentText: body }, true)
      }
      const result = writeResult(answer)
      if (result.error) throw new Error(`YouTube didn't post it: ${result.error}`)
      return {
        videoId,
        posted: true,
        commentId: result.commentId,
        ...(parent ? { replyTo: parent } : {}),
        text: result.text ?? body,
        ...(result.author ? { as: result.author } : {}),
        ...(switchedTo ? { channel: switchedTo } : {}),
        link: result.commentId ? `https://www.youtube.com/watch?v=${videoId}&lc=${result.commentId}` : undefined
      }
    })
  },

  /** Changes the text of one of your own comments or replies. */
  "youtube.editComment": async ({ video, commentId, text, channel }) => {
    const videoId = videoOf(video)
    const id = commentIdOf(commentId)
    const body = textOf(text)
    await switchIfAsked(channel)
    return withYoutubeTab(async (tabId) => {
      const found = await findComment(tabId, videoId, id)
      const token = editToken(found.viewModel, found.entities)
      if (!token) {
        throw new Error(
          found.comment.isMine
            ? "YouTube shows no Edit on that comment."
            : `That comment is by ${found.comment.author}, not the channel this profile is using: only your own comments can be edited.`
        )
      }
      const answer =
        token.kind === "comment"
          ? await api(tabId, "comment/update_comment", { updateCommentParams: token.updateCommentParams, commentText: body }, true)
          : await api(tabId, "comment/update_comment_reply", { updateReplyParams: token.updateReplyParams, replyText: body }, true)
      const result = writeResult(answer)
      if (result.error) throw new Error(`YouTube didn't save the edit: ${result.error}`)
      return { videoId, commentId: id, edited: true, before: found.comment.text, text: result.text ?? body }
    })
  },

  /** Deletes one of your own comments or replies (the MCP asks for confirmed: true first). */
  "youtube.deleteComment": async ({ video, commentId, channel }) => {
    const videoId = videoOf(video)
    const id = commentIdOf(commentId)
    await switchIfAsked(channel)
    return withYoutubeTab(async (tabId) => {
      const found = await findComment(tabId, videoId, id)
      const action = deleteAction(found.viewModel, found.entities)
      if (!action) {
        throw new Error(
          found.comment.isMine
            ? "YouTube shows no Delete on that comment."
            : `That comment is by ${found.comment.author}, not the channel this profile is using: only your own comments can be deleted.`
        )
      }
      const answer = await api(tabId, "comment/perform_comment_action", { actions: [action] }, true)
      if (!actionSucceeded(answer)) throw new Error("YouTube didn't delete it.")
      return { videoId, commentId: id, deleted: true, text: found.comment.text }
    })
  }
}
