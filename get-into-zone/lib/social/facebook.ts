// Facebook for the MCP: a post's comments (list, post, reply, edit, delete), a post's text (Edit post), and new
// posts from local files through the composer, as your profile or a Page you manage. Everything is done by
// Facebook's own UI in Browse Hack's own facebook.com tab (facebookPage.ts); the tab comes to the front while it
// works, as Facebook, like YouTube Studio, doesn't draw its menus and dialogs in a tab Chrome isn't painting.
//
// A Page is used by switching Facebook's profile to it (Your profile → See all profiles → the Page), which changes
// it for the whole Chrome profile, as Facebook's own switcher does.

import { closeStudioTab, inFront } from "../studioFront"
import { openTab, waitForTabLoad } from "../tabs"
import { facebookInPage, type FacebookAnswer, type FacebookComment, type FacebookOp } from "./facebookPage"
import { closeSession, getSession, openSession, setInputFiles } from "./pageFiles"

const HOME = "https://www.facebook.com/"
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function step(tabId: number, request: FacebookOp): Promise<Record<string, any>> {
  const [injected] = await inFront(tabId, () => chrome.scripting.executeScript({ target: { tabId }, func: facebookInPage, args: [request] }))
  const answer = injected?.result as FacebookAnswer | undefined
  if (!answer) throw new Error("Facebook's page didn't answer.")
  if (!answer.ok) {
    if (answer.needsUser) await chrome.tabs.update(tabId, { active: true }).catch(() => {})
    throw new Error(answer.error)
  }
  return answer
}

async function goTo(tabId: number, url: string) {
  await chrome.tabs.update(tabId, { url })
  await sleep(500)
  await waitForTabLoad(tabId, 45_000).catch(() => {})
  // Facebook draws a post's comments a moment after the page loads.
  await sleep(2500)
}

/** Switches Facebook's profile to `page` (a Page's name, or its link). */
async function switchTo(tabId: number, page: string) {
  let name = page
  if (/^https?:\/\//i.test(page)) {
    await goTo(tabId, page)
    const title = (await chrome.tabs.get(tabId)).title || ""
    name = title.replace(/\s*\|\s*Facebook\s*$/i, "").replace(/^\(\d+\)\s*/, "").trim()
    if (!name) throw new Error("Couldn't read the Page's name from its link: give its name instead.")
  } else {
    await goTo(tabId, HOME)
  }
  const result = await step(tabId, { op: "openSwitcher", page: name })
  if (result.switched) {
    // Facebook reloads into the Page's profile.
    await sleep(1500)
    await waitForTabLoad(tabId, 45_000).catch(() => {})
    await sleep(2500)
  }
  return name
}

/** Browse Hack's own facebook.com tab on `url`, as `page` when given. Closed when the work is done; on a failure
 *  it stays open for the user to see what Facebook showed. */
async function withFacebookTab<T>(url: string, page: string | undefined, work: (tabId: number, as?: string) => Promise<T>): Promise<T> {
  const tab = await openTab(HOME, false, true)
  if (!tab.id) throw new Error("Chrome did not open a Facebook tab.")
  const tabId = tab.id
  try {
    const as = page ? await switchTo(tabId, page) : undefined
    await goTo(tabId, url)
    const result = await work(tabId, as)
    await closeStudioTab(tabId)
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`${message} (Facebook tab ${tabId} is left open.)`)
  }
}

const pageOf = (page: unknown) => {
  const text = String(page ?? "").trim()
  return text || undefined
}

export const facebookCommands: Record<string, (params: any) => Promise<unknown>> = {
  "facebook.listComments": async ({ post, limit, replies, mineOnly, page }) =>
    withFacebookTab(String(post), pageOf(page), async (tabId, as) => {
      const max = Math.min(Math.max(Number(limit) || 20, 1), 200)
      const result = await step(tabId, { op: "listComments", limit: max, replies: replies === true })
      let comments = result.comments as FacebookComment[]
      if (mineOnly === true) comments = comments.filter((comment) => comment.isMine)
      return { post, ...(as ? { as } : {}), count: comments.length, more: result.more === true, comments }
    }),

  "facebook.postComment": async ({ post, text, replyTo, page }) =>
    withFacebookTab(String(post), pageOf(page), async (tabId, switched) => {
      const result = await step(tabId, { op: "postComment", text: String(text), ...(replyTo ? { replyTo: String(replyTo) } : {}) })
      const comment = result.comment as FacebookComment
      return {
        post,
        posted: true,
        commentId: comment.commentId,
        ...(comment.parentId ? { replyTo: comment.parentId } : {}),
        text: comment.text,
        as: result.as ?? switched ?? comment.author,
        link: comment.link
      }
    }),

  "facebook.editComment": async ({ post, commentId, text, page }) =>
    withFacebookTab(String(post), pageOf(page), async (tabId) => {
      const result = await step(tabId, { op: "editComment", commentId: String(commentId), text: String(text) })
      return { post, commentId, edited: true, before: result.before, text: result.text }
    }),

  "facebook.deleteComment": async ({ post, commentId, page }) =>
    withFacebookTab(String(post), pageOf(page), async (tabId) => {
      const result = await step(tabId, { op: "deleteComment", commentId: String(commentId) })
      return { post, commentId, deleted: true, text: result.text }
    }),

  "facebook.editPost": async ({ post, text, page }) =>
    withFacebookTab(String(post), pageOf(page), async (tabId) => {
      const result = await step(tabId, { op: "editPost", text: String(text) })
      return { post, edited: true, before: result.before, text }
    }),

  /** Opens the composer (as `page` when given) with its Photo/video picker, ready for social.uploadChunk. */
  "facebook.uploadOpen": async ({ files, page }) => {
    const list = Array.isArray(files) ? files : []
    const tab = await openTab(HOME, false, true)
    if (!tab.id) throw new Error("Chrome did not open a Facebook tab.")
    const tabId = tab.id
    try {
      const wanted = pageOf(page)
      const as = wanted ? await switchTo(tabId, wanted) : undefined
      if (as) await goTo(tabId, HOME)
      const marker = crypto.randomUUID()
      await step(tabId, { op: "composerOpen", marker, withMedia: list.length > 0 })
      const sessionId = openSession({ tabId, platform: "facebook", files: [], params: { marker } })
      return { sessionId, tabId, ...(as ? { as } : {}) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${message} (Facebook tab ${tabId} is left open.)`)
    }
  },

  /** Hands the streamed files to the composer, types the text and, with share, clicks Post. */
  "facebook.uploadCommit": async ({ sessionId, text, share }) => {
    const session = getSession(sessionId)
    if (session.platform !== "facebook") throw new Error("That upload isn't a Facebook one.")
    const marker = String(session.params.marker)
    if (session.files.length) await inFront(session.tabId, () => setInputFiles(session.tabId, marker, session.files.map((file) => file.fileId)))
    const result = await step(session.tabId, { op: "composerFill", text: String(text ?? ""), share: share === true })
    closeSession(sessionId)
    if (result.shared) await closeStudioTab(session.tabId)
    return { shared: result.shared === true, tabId: result.shared ? undefined : session.tabId, message: result.message ?? (result.shared ? "Posted." : undefined) }
  }
}
