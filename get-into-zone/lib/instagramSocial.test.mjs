// Tests for lib/social/instagramParse.ts: npm test (Node strips the types). The answers below have the shapes
// www.instagram.com's /api/v1/media/<id>/comments/ and /api/v1/web/comments/ answers have, cut down to what's read.

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { igComment, igCommentsPage, igMutationRefusal, igRefusal, igRepliesPage, igTextProblems } from "./social/instagramParse.ts"

const VIEWER = "4242"

describe("igCommentsPage", () => {
  test("reads each comment and marks the viewer's own", () => {
    const answer = {
      comment_count: 7,
      next_min_id: { cached_comments_cursor: "17", bifilter_token: "x" },
      comments: [
        {
          pk: "18000000000000001",
          text: "great reel",
          created_at: 1765000000,
          comment_like_count: 3,
          child_comment_count: 2,
          user: { pk: "1001", username: "someone" }
        },
        { pk: "18000000000000002", text: "thanks!", created_at: 1765000100, user: { pk: VIEWER, username: "me" }, is_edited: true },
        { pk: "not-a-comment", text: "?" }
      ]
    }
    const page = igCommentsPage(answer, VIEWER)
    assert.equal(page.total, 7)
    assert.equal(page.next, JSON.stringify(answer.next_min_id))
    assert.deepEqual(
      page.comments.map((comment) => [comment.commentId, comment.author, comment.isMine, comment.likes, comment.replyCount]),
      [
        ["18000000000000001", "someone", false, 3, 2],
        ["18000000000000002", "me", true, 0, 0]
      ]
    )
    assert.equal(page.comments[0].createdAt, new Date(1765000000 * 1000).toISOString())
    assert.equal(page.comments[1].edited, true)
  })

  test("says when comments are off", () => {
    assert.equal(igCommentsPage({ comments: [], comments_disabled: true }).commentsOff, true)
  })
})

describe("igRepliesPage", () => {
  test("reads replies with their parent, and the cursor only while there are more", () => {
    const answer = {
      child_comments: [{ pk: "18000000000000003", parent_comment_id: "18000000000000001", text: "@someone yes", user: { pk: VIEWER, username: "me" } }],
      has_more_tail_child_comments: true,
      next_max_child_cursor: "QVF"
    }
    const page = igRepliesPage(answer, VIEWER)
    assert.equal(page.next, "QVF")
    assert.deepEqual(page.replies[0].parentId, "18000000000000001")
    assert.equal(page.replies[0].isMine, true)
    assert.equal(igRepliesPage({ ...answer, has_more_tail_child_comments: false }).next, undefined)
  })
})

describe("writes", () => {
  test("an add answer is a comment", () => {
    const added = { id: "18000000000000009", from: { id: VIEWER, username: "me" }, text: "hello", created_time: 1765000200, status: "ok" }
    assert.equal(igRefusal(added), undefined)
    assert.deepEqual(igComment(added, VIEWER), {
      commentId: "18000000000000009",
      text: "hello",
      author: "me",
      authorId: VIEWER,
      isMine: true,
      createdAt: new Date(1765000200 * 1000).toISOString(),
      likes: 0,
      replyCount: 0
    })
  })

  test("a refusal says why", () => {
    assert.equal(igRefusal({ status: "fail", message: "feedback_required", feedback_message: "Try again later." }), "Try again later.")
    assert.equal(igRefusal({ status: "ok", spam: true }), "Instagram flagged it as spam.")
    assert.equal(igRefusal({ status: "ok" }), undefined)
  })
})

describe("igMutationRefusal", () => {
  test("a comment that was made or deleted is no refusal", () => {
    const made = { data: { xig_comment_create: { __typename: "XIGCommentCreateMutationSuccessResponse", comment: { pk: "18000000000000009" } } } }
    assert.equal(igMutationRefusal(made), undefined)
    assert.equal(igMutationRefusal({ data: { xig_comment_delete: { __typename: "XIGCommentDeleteResponse" } } }), undefined)
  })

  test("request errors, GraphQL errors, error types and empty answers say why", () => {
    assert.equal(igMutationRefusal({ error: 1357004, errorSummary: "Sorry", errorDescription: "Please reload." }), "Please reload.")
    assert.equal(igMutationRefusal({ errors: [{ message: "Rate limited", description: "Try again later." }], data: null }), "Try again later.")
    assert.equal(igMutationRefusal({ data: { xig_comment_create: { __typename: "XIGCommentCreateMutationErrorResponse", error_message: "Blocked" } } }), "Blocked")
    assert.match(igMutationRefusal({ data: { xig_comment_create: null } }), /didn't say/)
    assert.match(igMutationRefusal({}), /didn't say/)
  })
})

describe("igTextProblems", () => {
  test("Instagram's caption limits", () => {
    assert.deepEqual(igTextProblems("fine #one @two", "caption"), [])
    assert.match(igTextProblems("x".repeat(2201), "caption")[0], /2200-character/)
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ")
    assert.match(igTextProblems(tags, "caption")[0], /31 hashtags/)
    const mentions = Array.from({ length: 21 }, (_, i) => `@u${i}`).join(" ")
    assert.match(igTextProblems(mentions, "comment")[0], /21 @mentions/)
  })
})
