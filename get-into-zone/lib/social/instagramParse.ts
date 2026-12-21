// Reads Instagram's own web answers about comments (www.instagram.com/api/v1/...), as instagram.com's post page
// gets them. Pure functions, tested in instagramSocial.test.mjs; the calls themselves are in instagramSocial.ts.

/** Instagram's limits: 2,200 characters, 30 hashtags and 20 @mentions in a caption; a comment is held to the same. */
export const IG_TEXT_MAX = 2200
export const IG_HASHTAGS_MAX = 30
export const IG_MENTIONS_MAX = 20

export type InstagramComment = {
  commentId: string
  /** The comment a reply answers. */
  parentId?: string
  text: string
  author: string
  authorId?: string
  /** Written by the account this Chrome profile is signed in to. */
  isMine: boolean
  createdAt?: string
  likes: number
  replyCount: number
  edited?: boolean
}

type Json = any

const isoTime = (seconds: unknown) => {
  const value = Number(seconds)
  return Number.isFinite(value) && value > 0 ? new Date(value * 1000).toISOString() : undefined
}

/** One comment from Instagram's JSON (a comments list item, a child comment, or an add answer). */
export function igComment(raw: Json, viewerId?: string): InstagramComment | null {
  const commentId = String(raw?.pk ?? raw?.id ?? "")
  if (!/^\d+$/.test(commentId)) return null
  const user = raw?.user ?? raw?.from ?? {}
  const authorId = String(user?.pk ?? user?.id ?? user?.pk_id ?? "") || undefined
  const parent = raw?.parent_comment_id ?? raw?.replied_to_comment_id
  const createdAt = isoTime(raw?.created_at ?? raw?.created_at_utc ?? raw?.created_time)
  return {
    commentId,
    ...(parent ? { parentId: String(parent) } : {}),
    text: String(raw?.text ?? ""),
    author: String(user?.username ?? ""),
    ...(authorId ? { authorId } : {}),
    isMine: !!viewerId && authorId === String(viewerId),
    ...(createdAt ? { createdAt } : {}),
    likes: Number(raw?.comment_like_count ?? raw?.like_count ?? 0) || 0,
    replyCount: Number(raw?.child_comment_count ?? 0) || 0,
    ...(raw?.is_edited === true || raw?.edited === true ? { edited: true } : {})
  }
}

/** A page of a post's comments: GET /api/v1/media/<id>/comments/. */
export function igCommentsPage(answer: Json, viewerId?: string) {
  const comments = (Array.isArray(answer?.comments) ? answer.comments : [])
    .map((raw: Json) => igComment(raw, viewerId))
    .filter(Boolean) as InstagramComment[]
  const next = answer?.next_min_id ?? answer?.next_max_id
  return {
    comments,
    // Instagram pages comments with an opaque JSON cursor.
    next: next ? (typeof next === "string" ? next : JSON.stringify(next)) : undefined,
    total: Number(answer?.comment_count) || undefined,
    commentsOff: answer?.comments_disabled === true || answer?.commenting_disabled_for_viewer === true
  }
}

/** A page of one comment's replies: GET /api/v1/media/<id>/comments/<comment>/child_comments/. */
export function igRepliesPage(answer: Json, viewerId?: string) {
  const replies = (Array.isArray(answer?.child_comments) ? answer.child_comments : [])
    .map((raw: Json) => igComment(raw, viewerId))
    .filter(Boolean) as InstagramComment[]
  const more = answer?.has_more_tail_child_comments === true || answer?.has_more_head_child_comments === true
  const next = answer?.next_max_child_cursor ?? answer?.next_min_child_cursor
  return { replies, next: more && next ? String(next) : undefined }
}

/** Why Instagram refused a write, from its JSON ({ status: "fail", message }) or its feedback fields. */
export function igRefusal(answer: Json): string | undefined {
  if (!answer || typeof answer !== "object") return undefined
  if (answer.status && answer.status !== "ok") {
    return String(answer.feedback_message || answer.message || answer.feedback_title || "Instagram refused it.")
  }
  if (answer.spam === true) return String(answer.feedback_message || "Instagram flagged it as spam.")
  return undefined
}

/** Why Instagram refused a GraphQL mutation: a request error ({ error, errorDescription }), GraphQL errors, a null
 *  answer, or an answer of a type other than …SuccessResponse that carries a message. */
export function igMutationRefusal(answer: Json): string | undefined {
  if (answer?.error) return String(answer.errorDescription || answer.errorSummary || `Instagram refused it (error ${answer.error}).`)
  const error = Array.isArray(answer?.errors) ? answer.errors[0] : undefined
  if (error) return String(error.description || error.summary || error.message || "Instagram refused it.")
  const payload = answer?.data && typeof answer.data === "object" ? Object.values(answer.data as Record<string, Json>)[0] : undefined
  if (payload === undefined || payload === null) return "Instagram didn't say it did it."
  if (/(Error|Failure|Refus)\w*$/i.test(String(payload.__typename ?? ""))) {
    return String(payload.error_message || payload.message || `Instagram refused it (${payload.__typename}).`)
  }
  return undefined
}

/** The text checks Instagram makes before it takes a caption or comment. */
export function igTextProblems(text: string, what: "caption" | "comment"): string[] {
  const problems: string[] = []
  if ([...text].length > IG_TEXT_MAX) problems.push(`The ${what} is over Instagram's ${IG_TEXT_MAX}-character limit.`)
  const hashtags = text.match(/(^|\s)#[^\s#]+/g)?.length ?? 0
  if (hashtags > IG_HASHTAGS_MAX) problems.push(`The ${what} has ${hashtags} hashtags; Instagram takes ${IG_HASHTAGS_MAX} at most.`)
  const mentions = text.match(/(^|\s)@[\w.]+/g)?.length ?? 0
  if (mentions > IG_MENTIONS_MAX) problems.push(`The ${what} has ${mentions} @mentions; Instagram takes ${IG_MENTIONS_MAX} at most.`)
  return problems
}
