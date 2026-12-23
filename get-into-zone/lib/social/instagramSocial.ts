// Instagram comments and captions for the MCP: list a post's comments, post a comment or a reply, edit or delete
// replace your own, and change a post's caption. Each step is a call to instagram.com's own web API, made from inside an
// instagram.com tab with the page's sign-in (cookies and CSRF token), as instagram.com's post page makes it. Like
// the download tools, it uses an open instagram.com tab or opens one in the background (closed again after).
//
// Reading Instagram's answers is in instagramParse.ts. Uploads go through Instagram's own Create dialog
// (instagramUpload.ts).

import { mediaIdFor, parseInstagramUrl } from "../instagram"
import { openTab } from "../tabs"
import { igComment, igCommentsPage, igMutationRefusal, igRefusal, igRepliesPage, igTextProblems, type InstagramComment } from "./instagramParse"

const HOME = "https://www.instagram.com/"
const APP_ID = "936619743392459"

/** Instagram's web endpoints, in one place, so a change on Instagram's side is one edit here. */
export const IG_ENDPOINTS = {
  comments: (media: string) => `/api/v1/media/${media}/comments/?can_support_threading=true&permalink_enabled=false`,
  replies: (media: string, comment: string) => `/api/v1/media/${media}/comments/${comment}/child_comments/`,
  info: (media: string) => `/api/v1/media/${media}/info/`,
  editCaption: (media: string) => `/api/v1/media/${media}/edit_media/`,
  feed: (user: string) => `/api/v1/feed/user/${user}/?count=1`
}

/** Posting and deleting comments are GraphQL mutations on instagram.com. Their ids change with Instagram's builds:
 *  the page's own id is used when its module is loaded, these otherwise. */
export const IG_MUTATIONS = {
  createComment: { name: "PolarisPostCommentInputRevampedMutation", docId: "29086430320952860" },
  deleteComment: { name: "usePolarisPostDeleteCommentMutation", docId: "27034318419564986" }
}

type IgAnswer = { ok: boolean; status?: number; data?: any; error?: string; viewerId?: string }

// Runs in an instagram.com page. Self-contained: executeScript sends only this body. Errors come back as values.
async function instagramApiInPage(method: "GET" | "POST", path: string, form: Record<string, string> | null, appId: string): Promise<IgAnswer> {
  try {
    const cookie = (name: string) =>
      decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith(`${name}=`))
          ?.slice(name.length + 1) || ""
      )
    const viewerId = cookie("ds_user_id") || undefined
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-IG-App-ID": appId,
      "X-Requested-With": "XMLHttpRequest",
      "X-ASBD-ID": "129477"
    }
    const csrf = cookie("csrftoken")
    if (csrf) headers["X-CSRFToken"] = csrf
    const claim = sessionStorage.getItem("www-claim-v2")
    if (claim) headers["X-IG-WWW-Claim"] = claim
    let body: string | undefined
    if (form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded"
      body = new URLSearchParams(form).toString()
    }
    const resp = await fetch(new URL(path, location.origin).href, { method, credentials: "include", headers, body })
    const text = await resp.text()
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      data = undefined
    }
    if (resp.status === 401 || resp.status === 403 || resp.redirected || data?.message === "login_required") {
      return { ok: false, status: resp.status, data, viewerId, error: "Log in to Instagram in this Chrome profile first." }
    }
    if (resp.status === 429) return { ok: false, status: 429, viewerId, error: "Instagram is rate-limiting requests; try again in a few minutes." }
    if (!resp.ok || data === undefined) {
      const message = data?.feedback_message || data?.message || `Instagram answered ${resp.status}.`
      return { ok: false, status: resp.status, data, viewerId, error: String(message) }
    }
    return { ok: true, status: resp.status, data, viewerId }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// Runs in an instagram.com page's MAIN world, where the page's own modules are. Self-contained. Sends one of the page's
// mutations the way its Relay network layer does.
async function instagramMutationInPage(name: string, fallbackDocId: string, variables: unknown, appId: string): Promise<IgAnswer> {
  try {
    const load = (module: string): any => {
      try {
        return (window as any).require(module)
      } catch {
        return undefined
      }
    }
    const cookie = (key: string) =>
      decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith(`${key}=`))
          ?.slice(key.length + 1) || ""
      )
    const viewerId = cookie("ds_user_id") || undefined
    if (!viewerId) return { ok: false, error: "Log in to Instagram in this Chrome profile first." }
    const html = () => document.documentElement.innerHTML
    const dtsg = load("DTSGInitialData")?.token || html().match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/)?.[1]
    const lsd = load("LSD")?.token || html().match(/"LSD",\[\],\{"token":"([^"]+)"/)?.[1]
    if (!dtsg || !lsd) return { ok: false, viewerId, error: "Instagram's page isn't ready: reload the Instagram tab and try again." }
    const loaded = load(`${name}_instagramRelayOperation`)
    const docId = /^\d+$/.test(String(loaded ?? "")) ? String(loaded) : fallbackDocId
    const actor = load("CurrentUserInitialData")
    const av = String(actor?.NON_FACEBOOK_USER_ID || actor?.USER_ID || "")
    const body = new URLSearchParams({
      ...(av && av !== "0" ? { av } : {}),
      __a: "1",
      __comet_req: "7",
      fb_dtsg: dtsg,
      jazoest: "2" + [...String(dtsg)].reduce((sum, char) => sum + char.charCodeAt(0), 0),
      lsd,
      fb_api_caller_class: "RelayModern",
      fb_api_req_friendly_name: name,
      variables: JSON.stringify(variables),
      server_timestamps: "true",
      doc_id: docId
    })
    const resp = await fetch("/api/graphql", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-CSRFToken": cookie("csrftoken"),
        "X-FB-Friendly-Name": name,
        "X-FB-LSD": lsd,
        "X-IG-App-ID": appId,
        "X-ASBD-ID": "129477"
      },
      body
    })
    const text = (await resp.text()).replace(/^for \(;;\);/, "")
    let data: any
    try {
      data = JSON.parse(text.split("\n")[0])
    } catch {
      data = undefined
    }
    if (resp.status === 429) return { ok: false, status: 429, viewerId, error: "Instagram is rate-limiting requests; try again in a few minutes." }
    if (!resp.ok || !data) return { ok: false, status: resp.status, viewerId, error: `Instagram answered ${resp.status}${data ? "" : " with a page, not an answer"}.` }
    return { ok: true, status: resp.status, data, viewerId }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const isInstagramTab = (tab?: chrome.tabs.Tab) => 
  // Chrome's Memory Saver unloads idle tabs: they keep their address but have no page to work in.
  tab?.discarded !== true && tab?.status === "complete" && /^https:\/\/(www\.)?instagram\.com\//.test(tab?.url || "")

/** An instagram.com tab: one that's open, else Browse Hack's own in the background (closed when done). */
async function withInstagramTab<T>(work: (tabId: number) => Promise<T>): Promise<T> {
  const [open] = (await chrome.tabs.query({ url: ["https://www.instagram.com/*", "https://instagram.com/*"] })).filter(isInstagramTab)
  if (open?.id) return work(open.id)
  const tab = await openTab(HOME, false, true)
  if (!tab.id) throw new Error("Chrome did not open an Instagram tab.")
  try {
    return await work(tab.id)
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {})
  }
}

async function call(tabId: number, method: "GET" | "POST", path: string, form: Record<string, string> | null = null) {
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    func: instagramApiInPage,
    args: [method, path, form, APP_ID]
  })
  const answer = injected?.result as IgAnswer | undefined
  if (!answer?.ok) throw new Error(answer?.error || "Instagram didn't answer.")
  const refusal = method === "POST" ? igRefusal(answer.data) : undefined
  if (refusal) throw new Error(refusal)
  return { data: answer.data, viewerId: answer.viewerId }
}

async function mutate(tabId: number, mutation: { name: string; docId: string }, variables: unknown) {
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: instagramMutationInPage,
    args: [mutation.name, mutation.docId, variables, APP_ID]
  })
  const answer = injected?.result as IgAnswer | undefined
  if (!answer?.ok) throw new Error(answer?.error || "Instagram didn't answer.")
  const refusal = igMutationRefusal(answer.data)
  if (refusal) throw new Error(refusal)
  return { data: answer.data?.data, viewerId: answer.viewerId }
}

// Runs in an instagram.com page. Self-contained.
function viewerInPage() {
  return document.cookie
    .split("; ")
    .find((row) => row.startsWith("ds_user_id="))
    ?.slice("ds_user_id=".length)
}

/** The newest post of the account a tab is signed in to (for the link of a post just shared). */
export async function latestOwnPost(tabId: number) {
  const [injected] = await chrome.scripting.executeScript({ target: { tabId }, func: viewerInPage })
  const viewerId = injected?.result
  if (!viewerId) return undefined
  const { data } = await call(tabId, "GET", IG_ENDPOINTS.feed(viewerId))
  const item = data?.items?.[0]
  if (!item?.code) return undefined
  return { mediaId: String(item.pk ?? item.id ?? ""), link: `https://www.instagram.com/p/${item.code}/` }
}

/** The media id of a post or reel link (stories have no comments on the web). */
export function igMediaOf(url: unknown) {
  const target = parseInstagramUrl(String(url ?? "").trim())
  if (!target) throw new Error("Give the post as an Instagram post or reel link (instagram.com/p/… or /reel/…).")
  if (target.kind === "story") throw new Error("Stories have no comments or caption on the web: give a post or reel link.")
  const mediaId = mediaIdFor(target)
  if (!mediaId) throw new Error("Couldn't read the post id from that link.")
  return mediaId
}

const commentIdOf = (value: unknown, what = "commentId") => {
  const id = String(value ?? "").trim()
  if (!/^\d{5,25}$/.test(id)) throw new Error(`${what} must be an Instagram comment id (digits, from instagram_list_comments).`)
  return id
}

function textOf(value: unknown, what: "caption" | "comment", allowEmpty = false) {
  const text = String(value ?? "").trim()
  if (!text && !allowEmpty) throw new Error(`The ${what} is empty.`)
  const problems = igTextProblems(text, what)
  if (problems.length) throw new Error(problems.join(" "))
  return text
}

/** Finds one comment (top level, or a reply when parentId is known or searched) to check it's yours. */
async function findComment(tabId: number, mediaId: string, commentId: string, pages = 15): Promise<InstagramComment | undefined> {
  let path = IG_ENDPOINTS.comments(mediaId)
  for (let page = 0; page < pages; page++) {
    const { data, viewerId } = await call(tabId, "GET", path)
    const read = igCommentsPage(data, viewerId)
    const hit = read.comments.find((comment) => comment.commentId === commentId)
    if (hit) return hit
    for (const parent of read.comments.filter((comment) => comment.replyCount > 0)) {
      const replies = await call(tabId, "GET", IG_ENDPOINTS.replies(mediaId, parent.commentId))
      const reply = igRepliesPage(replies.data, viewerId).replies.find((candidate) => candidate.commentId === commentId)
      if (reply) return { ...reply, parentId: reply.parentId ?? parent.commentId }
    }
    if (!read.next) return undefined
    path = `${IG_ENDPOINTS.comments(mediaId)}&min_id=${encodeURIComponent(read.next)}`
  }
  return undefined
}

function ownOrThrow(comment: InstagramComment | undefined, commentId: string, verb: string) {
  if (!comment) throw new Error(`Couldn't find comment ${commentId} on that post. It may have been deleted.`)
  if (!comment.isMine) {
    throw new Error(`That comment is by @${comment.author}, not the account this profile is signed in to: only your own comments can be ${verb}.`)
  }
  return comment
}

async function addComment(tabId: number, mediaId: string, text: string, parent?: string) {
  const { data, viewerId } = await mutate(tabId, IG_MUTATIONS.createComment, {
    // The id goes as text: it's too long for a JavaScript number.
    data: { comment_text: text, media_id: mediaId, ...(parent ? { replied_to_comment_id: parent } : {}) },
    root_connections: []
  })
  const comment = igComment(data?.xig_comment_create?.comment, viewerId)
  if (!comment) throw new Error("Instagram didn't say it posted the comment.")
  return comment
}

export const instagramSocialCommands: Record<string, (params: any) => Promise<unknown>> = {
  /** A post's comments, newest first as Instagram sends them, with replies when asked. */
  "instagram.listComments": async ({ url, limit, replies, mineOnly }) => {
    const mediaId = igMediaOf(url)
    const max = Math.min(Math.max(Number(limit) || 20, 1), 500)
    const perComment = Math.min(Math.max(Number(replies) || 0, 0), 100)
    return withInstagramTab(async (tabId) => {
      const comments: (InstagramComment & { replies?: InstagramComment[] })[] = []
      let path = IG_ENDPOINTS.comments(mediaId)
      let more = false
      let total: number | undefined
      let commentsOff = false
      for (;;) {
        const { data, viewerId } = await call(tabId, "GET", path)
        const page = igCommentsPage(data, viewerId)
        total ??= page.total
        commentsOff ||= page.commentsOff
        for (const comment of page.comments) {
          if (comments.length >= max) {
            more = true
            break
          }
          let threadReplies: InstagramComment[] = []
          if (perComment && comment.replyCount) {
            let cursor: string | undefined
            do {
              const replyPath = `${IG_ENDPOINTS.replies(mediaId, comment.commentId)}${cursor ? `?max_id=${encodeURIComponent(cursor)}` : ""}`
              const replyPage = igRepliesPage((await call(tabId, "GET", replyPath)).data, viewerId)
              threadReplies.push(...replyPage.replies)
              cursor = replyPage.next
            } while (cursor && threadReplies.length < perComment)
            threadReplies = threadReplies.slice(0, perComment)
          }
          if (mineOnly === true && !comment.isMine && !threadReplies.some((reply) => reply.isMine)) continue
          comments.push({ ...comment, ...(perComment ? { replies: threadReplies } : {}) })
        }
        if (comments.length >= max || !page.next) {
          more ||= !!page.next
          break
        }
        path = `${IG_ENDPOINTS.comments(mediaId)}&min_id=${encodeURIComponent(page.next)}`
      }
      return { mediaId, ...(total !== undefined ? { total } : {}), ...(commentsOff ? { commentsOff } : {}), count: comments.length, more, comments }
    })
  },

  /** Posts a comment, or a reply to `replyTo`, as the account this profile is signed in to. */
  "instagram.postComment": async ({ url, text, replyTo }) => {
    const mediaId = igMediaOf(url)
    const body = textOf(text, "comment")
    const parent = replyTo ? commentIdOf(replyTo, "replyTo") : undefined
    return withInstagramTab(async (tabId) => {
      const comment = await addComment(tabId, mediaId, body, parent)
      return { mediaId, posted: true, commentId: comment.commentId, ...(parent ? { replyTo: parent } : {}), text: comment.text, as: comment.author }
    })
  },

  /** Instagram on the web can't edit a comment. With `replace`, posts the new text in its place (as a reply to the
   *  same comment, if it was one) and deletes the old one: it gets a new id, and its likes and replies go. */
  "instagram.editComment": async ({ url, commentId, text, replace }) => {
    const mediaId = igMediaOf(url)
    const id = commentIdOf(commentId)
    const body = textOf(text, "comment")
    if (replace !== true) throw new Error("Instagram on the web can't edit a comment; it can only be replaced (replace: true).")
    return withInstagramTab(async (tabId) => {
      const old = ownOrThrow(await findComment(tabId, mediaId, id), id, "replaced")
      const made = await addComment(tabId, mediaId, body, old.parentId)
      try {
        await mutate(tabId, IG_MUTATIONS.deleteComment, { input: { comment_id: id, media_id: mediaId } })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`The new comment (${made.commentId}) is posted, but the old one (${id}) couldn't be deleted: ${message} Both are on the post now.`)
      }
      return {
        mediaId,
        replaced: true,
        commentId: made.commentId,
        oldCommentId: id,
        ...(old.parentId ? { replyTo: old.parentId } : {}),
        before: old.text,
        text: made.text,
        lost: { likes: old.likes, replies: old.replyCount }
      }
    })
  },

  /** Deletes one of your own comments (the MCP asks for confirmed: true first). */
  "instagram.deleteComment": async ({ url, commentId }) => {
    const mediaId = igMediaOf(url)
    const id = commentIdOf(commentId)
    return withInstagramTab(async (tabId) => {
      const comment = ownOrThrow(await findComment(tabId, mediaId, id), id, "deleted")
      await mutate(tabId, IG_MUTATIONS.deleteComment, { input: { comment_id: id, media_id: mediaId } })
      return { mediaId, commentId: id, deleted: true, text: comment.text }
    })
  },

  /** Replaces a post's caption (your own posts only). */
  "instagram.editCaption": async ({ url, caption }) => {
    const mediaId = igMediaOf(url)
    const text = textOf(caption, "caption", true)
    return withInstagramTab(async (tabId) => {
      const info = await call(tabId, "GET", IG_ENDPOINTS.info(mediaId))
      const media = info.data?.items?.[0]
      if (!media) throw new Error("Instagram didn't return that post.")
      const ownerId = String(media.user?.pk ?? media.owner?.pk ?? media.user?.id ?? "")
      if (!info.viewerId || ownerId !== info.viewerId) {
        throw new Error(`That post is @${media.user?.username ?? "someone else"}'s: only your own posts' captions can be changed.`)
      }
      const before = String(media.caption?.text ?? "")
      await call(tabId, "POST", IG_ENDPOINTS.editCaption(mediaId), { caption_text: text })
      // Read it back: Instagram answers ok even when it trims or holds a caption.
      const check = await call(tabId, "GET", IG_ENDPOINTS.info(mediaId))
      const now = String(check.data?.items?.[0]?.caption?.text ?? "")
      return { mediaId, changed: now === text, before, caption: now, ...(now !== text ? { note: "Instagram shows a different caption than the one sent." } : {}) }
    })
  }
}
