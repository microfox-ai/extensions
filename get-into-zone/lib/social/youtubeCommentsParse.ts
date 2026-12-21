// Reads YouTube's own comment answers (youtubei/v1/next and youtubei/v1/comment/*), as youtube.com's watch page gets
// them. Pure functions, so they're tested against recorded answers (youtubeComments.test.mjs); the page calls
// themselves are in youtubeComments.ts.
//
// Since 2024 a comment arrives as a commentViewModel that holds only keys; its text, author and numbers are in
// frameworkUpdates.entityBatchUpdate.mutations, one entity per key:
//   commentKey        → commentEntityPayload            (id, text, author, likes, reply count)
//   commentSurfaceKey → commentSurfaceEntityPayload     (its ⋮ menu: Edit and Delete on your own comments)
//   toolbarSurfaceKey → engagementToolbarSurfaceEntityPayload (its Reply button)
// The write tokens (createCommentParams, createReplyParams, updateCommentParams, a delete action) are looked up by
// endpoint name anywhere under the entity they belong to, so a moved wrapper doesn't break them.

export type YoutubeComment = {
  commentId: string
  /** The top-level comment a reply belongs to. */
  parentId?: string
  text: string
  author: string
  authorChannelId?: string
  /** Written by the channel the signed-in account is using. */
  isMine: boolean
  /** Written by the video's channel. */
  isCreator: boolean
  publishedTime?: string
  likes?: string
  replyCount: number
  pinned?: boolean
}

type Json = any

/** Every value of `key` anywhere under `node`, outermost first. */
export function findAll(node: Json, key: string, out: Json[] = []): Json[] {
  if (!node || typeof node !== "object") return out
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, key, out)
    return out
  }
  if (key in node) out.push(node[key])
  for (const value of Object.values(node)) findAll(value, key, out)
  return out
}

export const findFirst = (node: Json, key: string): Json => findAll(node, key)[0]

/** Text from any of YouTube's text shapes: "x", { content }, { simpleText }, { runs: [{ text }] }. */
export function textOf(value: Json): string {
  if (typeof value === "string") return value
  if (!value || typeof value !== "object") return ""
  if (typeof value.content === "string") return value.content
  if (typeof value.simpleText === "string") return value.simpleText
  if (Array.isArray(value.runs)) return value.runs.map((run: Json) => run?.text ?? "").join("")
  return ""
}

/** The entities of an answer, by key. */
export function entitiesOf(answer: Json): Map<string, Json> {
  const entities = new Map<string, Json>()
  for (const mutation of findAll(answer, "mutations").flat()) {
    if (mutation?.entityKey && mutation.payload) {
      const payload = Object.values(mutation.payload)[0]
      entities.set(String(mutation.entityKey), payload)
    }
  }
  return entities
}

const count = (value: unknown) => {
  const text = String(value ?? "").trim().replace(/,/g, "")
  const [, number, unit] = text.match(/^([\d.]+)\s*([KMB])?/i) || []
  if (!number) return 0
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[String(unit || "").toUpperCase() as "K" | "M" | "B"] ?? 1
  return Math.round(Number(number) * scale)
}

/** One comment from its view model and the answer's entities. */
export function commentOf(viewModel: Json, entities: Map<string, Json>): YoutubeComment | null {
  const entity = entities.get(String(viewModel?.commentKey ?? ""))
  const properties = entity?.properties ?? {}
  const commentId = String(properties.commentId || viewModel?.commentId || "")
  if (!commentId) return null
  const dot = commentId.indexOf(".")
  return {
    commentId,
    ...(dot > 0 ? { parentId: commentId.slice(0, dot) } : {}),
    text: textOf(properties.content),
    author: String(entity?.author?.displayName ?? properties.authorButtonA11y ?? ""),
    ...(entity?.author?.channelId ? { authorChannelId: String(entity.author.channelId) } : {}),
    isMine: entity?.author?.isCurrentUser === true,
    isCreator: entity?.author?.isCreator === true,
    ...(properties.publishedTime ? { publishedTime: String(properties.publishedTime) } : {}),
    ...(entity?.toolbar?.likeCountNotliked !== undefined ? { likes: String(entity.toolbar.likeCountNotliked).trim() || "0" } : {}),
    replyCount: count(entity?.toolbar?.replyCount),
    ...(viewModel?.pinnedText ? { pinned: true } : {})
  }
}

/** The continuation items an answer adds or reloads (comment threads, replies, the next page's button). */
export function continuationItems(answer: Json): Json[] {
  const items: Json[] = []
  for (const endpoint of answer?.onResponseReceivedEndpoints ?? []) {
    const command = endpoint?.reloadContinuationItemsCommand ?? endpoint?.appendContinuationItemsAction
    if (Array.isArray(command?.continuationItems)) items.push(...command.continuationItems)
  }
  return items
}

const tokenOf = (node: Json): string | undefined => {
  const command = findFirst(node, "continuationCommand")
  return typeof command?.token === "string" ? command.token : undefined
}

export type CommentThread = {
  comment: YoutubeComment
  viewModel: Json
  /** Its replies already in the answer, and the continuations that load the others. */
  replies: ReplyList
}

/** Replies read so far, each one's view model by comment id (for its Edit and Delete), and tokens for more. */
export type ReplyList = { replies: YoutubeComment[]; viewModels: Map<string, Json>; tokens: string[] }

export type CommentsPage = {
  threads: CommentThread[]
  /** Replies, when the answer was a thread's replies. */
  replies: YoutubeComment[]
  replyViewModels: Map<string, Json>
  /** Continuations of replies to those replies (YouTube nests them when signed in). */
  replyTokens: string[]
  nextToken?: string
  entities: Map<string, Json>
}

const viewModelOf = (node: Json): Json => node?.commentViewModel?.commentViewModel ?? node?.commentViewModel

/** Reads a list of replies into `list`. Signed out, a reply is a bare commentViewModel; signed in, it's a
 *  commentThreadRenderer of its own, with the replies to it inside. */
function readReplies(items: Json, entities: Map<string, Json>, list: ReplyList) {
  for (const item of Array.isArray(items) ? items : []) {
    const viewModel = viewModelOf(item?.commentThreadRenderer ?? item)
    const comment = viewModel ? commentOf(viewModel, entities) : null
    if (comment) {
      list.replies.push(comment)
      list.viewModels.set(comment.commentId, viewModel)
    }
    const nested = item?.commentThreadRenderer?.replies?.commentRepliesRenderer
    if (nested) readReplies(nested.subThreads ?? nested.contents, entities, list)
    const token = item?.continuationItemRenderer ? tokenOf(item.continuationItemRenderer) : undefined
    if (token) list.tokens.push(token)
  }
  return list
}

const emptyReplies = (): ReplyList => ({ replies: [], viewModels: new Map(), tokens: [] })

/** A page of comments (or of one thread's replies) from a youtubei/v1/next continuation answer. */
export function commentsPage(answer: Json): CommentsPage {
  const entities = entitiesOf(answer)
  const threads: CommentThread[] = []
  const list = emptyReplies()
  let nextToken: string | undefined
  for (const item of continuationItems(answer)) {
    const viewModel = viewModelOf(item?.commentThreadRenderer)
    const comment = viewModel ? commentOf(viewModel, entities) : null
    if (comment && !comment.commentId.includes(".")) {
      const under = item.commentThreadRenderer.replies?.commentRepliesRenderer
      threads.push({ comment, viewModel, replies: readReplies(under?.subThreads ?? under?.contents, entities, emptyReplies()) })
    } else if (item?.continuationItemRenderer) {
      nextToken = tokenOf(item.continuationItemRenderer) ?? nextToken
    } else {
      readReplies([item], entities, list)
    }
  }
  return { threads, replies: list.replies, replyViewModels: list.viewModels, replyTokens: list.tokens, nextToken, entities }
}

/** The comment section's first continuation from a watch page's next answer (or ytInitialData). */
export function commentsSectionToken(watchNext: Json): string | undefined {
  const sections = findAll(watchNext, "itemSectionRenderer").filter(
    (section: Json) => section?.sectionIdentifier === "comment-item-section"
  )
  return tokenOf(sections)
}

/** Why a video's comments can't be read: comments off, or a message in their place. */
export function commentsUnavailable(watchNext: Json): string | undefined {
  const message = findAll(watchNext, "messageRenderer").find((renderer: Json) =>
    /comment/i.test(textOf(renderer?.text))
  )
  return message ? textOf(message.text) : undefined
}

/** The Top and Newest tokens of the comments header's sort menu. */
export function sortTokens(answer: Json): { top?: string; newest?: string } {
  const items = findFirst(answer, "sortFilterSubMenuRenderer")?.subMenuItems ?? []
  const tokens: { top?: string; newest?: string } = {}
  for (const [index, item] of items.entries()) {
    const token = tokenOf(item?.serviceEndpoint)
    const title = String(item?.title ?? "").toLowerCase()
    if (/newest/.test(title) || (!/top/.test(title) && index === 1)) tokens.newest ??= token
    else tokens.top ??= token
  }
  return tokens
}

/** createCommentParams from the header's comment box: only there when signed in and comments are open. */
export function createCommentParams(answer: Json): string | undefined {
  const endpoint = findFirst(answer, "createCommentEndpoint")
  return typeof endpoint?.createCommentParams === "string" ? endpoint.createCommentParams : undefined
}

/** The ⋮ menu entity and the Reply button entity of one comment. */
function surfacesOf(viewModel: Json, entities: Map<string, Json>) {
  return [
    entities.get(String(viewModel?.commentSurfaceKey ?? "")),
    entities.get(String(viewModel?.toolbarSurfaceKey ?? ""))
  ].filter(Boolean)
}

/** createReplyParams from a comment's Reply button. */
export function replyParams(viewModel: Json, entities: Map<string, Json>): string | undefined {
  const endpoint = findFirst(surfacesOf(viewModel, entities), "createCommentReplyEndpoint")
  return typeof endpoint?.createReplyParams === "string" ? endpoint.createReplyParams : undefined
}

/** A menu item's label, whatever its shape (menuServiceItemRenderer, listItemViewModel, menuNavigationItemRenderer). */
function labelOf(node: Json): string {
  return textOf(node?.text) || textOf(node?.title) || textOf(node?.label) || ""
}

/** The menu items under `node` whose label is `label` (case and spaces ignored). */
function menuItems(node: Json, label: RegExp, out: Json[] = []): Json[] {
  if (!node || typeof node !== "object") return out
  if (Array.isArray(node)) {
    for (const item of node) menuItems(item, label, out)
    return out
  }
  if (label.test(labelOf(node).trim())) out.push(node)
  for (const value of Object.values(node)) menuItems(value, label, out)
  return out
}

export type EditToken =
  | { kind: "comment"; updateCommentParams: string }
  | { kind: "reply"; updateReplyParams: string }

/** The Edit token in your own comment's ⋮ menu. */
export function editToken(viewModel: Json, entities: Map<string, Json>): EditToken | undefined {
  const surfaces = surfacesOf(viewModel, entities)
  const comment = findFirst(surfaces, "updateCommentEndpoint")
  if (typeof comment?.updateCommentParams === "string") return { kind: "comment", updateCommentParams: comment.updateCommentParams }
  const reply = findFirst(surfaces, "updateCommentReplyEndpoint")
  if (typeof reply?.updateReplyParams === "string") return { kind: "reply", updateReplyParams: reply.updateReplyParams }
  return undefined
}

/** The Delete action in your own comment's ⋮ menu (the menu item labelled Delete, through its confirm dialog). */
export function deleteAction(viewModel: Json, entities: Map<string, Json>): string | undefined {
  const surfaces = surfacesOf(viewModel, entities)
  for (const item of menuItems(surfaces, /^delete$/i)) {
    const endpoint = findFirst(item, "performCommentActionEndpoint")
    if (typeof endpoint?.action === "string") return endpoint.action
  }
  return undefined
}

/** The comment a create_comment, create_comment_reply or update_comment answer shows, and why it failed if it did. */
export function writeResult(answer: Json): { commentId?: string; text?: string; author?: string; error?: string } {
  const entities = entitiesOf(answer)
  const fromEntity = [...entities.values()].find((payload) => payload?.properties?.commentId)
  const legacy = findFirst(answer, "commentRenderer")
  const commentId = fromEntity?.properties?.commentId ?? legacy?.commentId
  const failed =
    findAll(answer, "status").some((status: Json) => status === "STATUS_FAILED") ||
    findAll(answer, "actionResult").some((result: Json) => result?.status === "STATUS_FAILED")
  const feedback = findAll(answer, "feedback")
    .map(textOf)
    .concat(findAll(answer, "errorMessage").map(textOf))
    .find(Boolean)
  if (failed || (!commentId && feedback)) return { error: feedback || "YouTube didn't take it." }
  return {
    ...(commentId ? { commentId: String(commentId) } : {}),
    ...(fromEntity ? { text: textOf(fromEntity.properties.content), author: fromEntity.author?.displayName } : {})
  }
}

/** Whether a perform_comment_action answer says it worked. */
export function actionSucceeded(answer: Json): boolean {
  const statuses = findAll(answer, "actionResult")
    .map((result: Json) => result?.status)
    .concat(findAll(answer, "status").filter((value: Json) => typeof value === "string"))
  if (statuses.includes("STATUS_FAILED")) return false
  return statuses.includes("STATUS_SUCCEEDED") || !findFirst(answer, "error")
}

/** A video id from a watch, youtu.be, Shorts, live or embed link, or the id itself. */
export function youtubeVideoId(input: string): string | undefined {
  const value = String(input ?? "").trim()
  if (/^[\w-]{11}$/.test(value)) return value
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
  } catch {
    return undefined
  }
  const host = url.hostname.replace(/^(www|m|music)\./, "")
  if (host === "youtu.be") return url.pathname.slice(1).match(/^[\w-]{11}/)?.[0]
  if (host !== "youtube.com" && host !== "studio.youtube.com") return undefined
  const v = url.searchParams.get("v")
  if (v && /^[\w-]{11}$/.test(v)) return v
  return url.pathname.match(/^\/(?:shorts|live|embed|v|video)\/([\w-]{11})/)?.[1]
}

/** A comment id from a link with ?lc=, or the id itself (top-level "Ugx…", a reply "Ugx….abc"). */
export function youtubeCommentId(input: string): string | undefined {
  const value = String(input ?? "").trim()
  if (/^[\w-]{10,}(\.[\w-]+)?$/.test(value)) return value
  try {
    const lc = new URL(value).searchParams.get("lc")
    return lc && /^[\w-]{10,}(\.[\w-]+)?$/.test(lc) ? lc : undefined
  } catch {
    return undefined
  }
}
