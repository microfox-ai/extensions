// Tests for lib/social/youtubeCommentsParse.ts: npm test (Node strips the types). The answers below have the shapes
// youtube.com's youtubei/v1/next and youtubei/v1/comment/* answers had in Dec 2026, cut down to what's read.

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  actionSucceeded,
  commentsPage,
  commentsSectionToken,
  createCommentParams,
  deleteAction,
  editToken,
  replyParams,
  sortTokens,
  writeResult,
  youtubeCommentId,
  youtubeVideoId
} from "./social/youtubeCommentsParse.ts"

const mutation = (entityKey, name, payload) => ({ entityKey, type: "ENTITY_MUTATION_TYPE_REPLACE", payload: { [name]: payload } })

function comment(id, { text = "hi", mine = false, creator = false, replies = "", likes = "3", menu, reply } = {}) {
  const viewModel = {
    commentKey: `k-${id}`,
    commentSurfaceKey: `s-${id}`,
    toolbarSurfaceKey: `t-${id}`,
    commentId: id
  }
  const mutations = [
    mutation(`k-${id}`, "commentEntityPayload", {
      key: `k-${id}`,
      properties: { commentId: id, content: { content: text }, publishedTime: "2 days ago", replyLevel: id.includes(".") ? 1 : 0 },
      author: { channelId: `UC-${id}`, displayName: `@author-${id}`, isCurrentUser: mine, isCreator: creator },
      toolbar: { likeCountNotliked: likes, replyCount: replies }
    }),
    mutation(`s-${id}`, "commentSurfaceEntityPayload", { key: `s-${id}`, menuCommand: menu ?? {} }),
    mutation(`t-${id}`, "engagementToolbarSurfaceEntityPayload", { key: `t-${id}`, replyCommand: reply ?? {} })
  ]
  return { viewModel, mutations }
}

const ownMenu = (id) => ({
  innertubeCommand: {
    menuEndpoint: {
      menu: {
        menuRenderer: {
          items: [
            {
              menuNavigationItemRenderer: {
                text: { runs: [{ text: "Edit" }] },
                navigationEndpoint: { updateCommentDialogEndpoint: { dialog: { updateCommentEndpoint: { updateCommentParams: `edit-${id}` } } } }
              }
            },
            {
              menuServiceItemRenderer: {
                text: { runs: [{ text: "Delete" }] },
                serviceEndpoint: {
                  confirmDialogEndpoint: {
                    content: {
                      confirmDialogRenderer: {
                        confirmButton: { buttonRenderer: { serviceEndpoint: { performCommentActionEndpoint: { action: `delete-${id}` } } } }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      }
    }
  }
})

const creatorMenu = (id) => ({
  innertubeCommand: {
    menuEndpoint: {
      menu: {
        menuRenderer: {
          items: [
            { menuServiceItemRenderer: { text: { runs: [{ text: "Pin" }] }, serviceEndpoint: { performCommentActionEndpoint: { action: `pin-${id}` } } } },
            { menuServiceItemRenderer: { text: { runs: [{ text: "Remove" }] }, serviceEndpoint: { performCommentActionEndpoint: { action: `remove-${id}` } } } }
          ]
        }
      }
    }
  }
})

function page(threads, { next, header } = {}) {
  const items = threads.map(({ viewModel, repliesToken }) => ({
    commentThreadRenderer: {
      commentViewModel: { commentViewModel: viewModel },
      ...(repliesToken
        ? { replies: { commentRepliesRenderer: { contents: [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: repliesToken } } } }] } } }
        : {})
    }
  }))
  if (next) items.push({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: next } } } })
  return {
    onResponseReceivedEndpoints: [
      ...(header ? [{ reloadContinuationItemsCommand: { targetId: "comments-section", continuationItems: [header] } }] : []),
      { reloadContinuationItemsCommand: { targetId: "comments-section", continuationItems: items } }
    ],
    frameworkUpdates: { entityBatchUpdate: { mutations: threads.flatMap((thread) => thread.mutations) } }
  }
}

describe("commentsPage", () => {
  test("reads the replies of a signed-in answer, nested as threads of their own", () => {
    const parent = "UgxAAAAAAAAAA"
    const first = comment(`${parent}.r1`, { text: "a reply", mine: true })
    const nested = comment(`${parent}.r2`, { text: "a reply to it" })
    const token = (value) => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: value } } } })
    const inner = page([nested])
    const outer = page([first], { next: "MORE" })
    const thread = outer.onResponseReceivedEndpoints[0]
    const items = (thread.reloadContinuationItemsCommand ?? thread.appendContinuationItemsAction).continuationItems
    const innerItems = inner.onResponseReceivedEndpoints[0]
    items[0].commentThreadRenderer.replies = {
      commentRepliesRenderer: {
        subThreads: [(innerItems.reloadContinuationItemsCommand ?? innerItems.appendContinuationItemsAction).continuationItems[0], token("DEEPER")]
      }
    }
    outer.frameworkUpdates.entityBatchUpdate.mutations.push(...inner.frameworkUpdates.entityBatchUpdate.mutations)
    const result = commentsPage(outer)
    assert.equal(result.threads.length, 0)
    assert.deepEqual(result.replies.map((reply) => reply.text), ["a reply", "a reply to it"])
    assert.deepEqual([...result.replyViewModels.keys()], [`${parent}.r1`, `${parent}.r2`])
    assert.deepEqual(result.replyTokens, ["DEEPER"])
    assert.equal(result.nextToken, "MORE")
  })

  test("reads each thread's comment, its replies token and the next page", () => {
    const a = comment("UgxAAAAAAAAAA", { text: "first!", replies: "985", likes: "4.8M", creator: true })
    const b = comment("UgxBBBBBBBBBB", { text: "mine", mine: true })
    const answer = page([{ ...a, repliesToken: "R-a" }, b], { next: "P2" })
    const result = commentsPage(answer)
    assert.equal(result.nextToken, "P2")
    assert.deepEqual(
      result.threads.map((thread) => [thread.comment.commentId, thread.comment.text, thread.comment.replyCount, thread.replies.tokens]),
      [
        ["UgxAAAAAAAAAA", "first!", 985, ["R-a"]],
        ["UgxBBBBBBBBBB", "mine", 0, []]
      ]
    )
    assert.equal(result.threads[0].comment.isCreator, true)
    assert.equal(result.threads[0].comment.likes, "4.8M")
    assert.equal(result.threads[1].comment.isMine, true)
    assert.equal(result.threads[1].comment.author, "@author-UgxBBBBBBBBBB")
  })

  test("reads a thread's replies with their parent", () => {
    const r = comment("UgxAAAAAAAAAA.reply1", { text: "a reply" })
    const answer = {
      onResponseReceivedEndpoints: [
        { appendContinuationItemsAction: { continuationItems: [{ commentViewModel: r.viewModel }] } }
      ],
      frameworkUpdates: { entityBatchUpdate: { mutations: r.mutations } }
    }
    const { replies, threads } = commentsPage(answer)
    assert.equal(threads.length, 0)
    assert.deepEqual(
      replies.map((reply) => [reply.commentId, reply.parentId, reply.text]),
      [["UgxAAAAAAAAAA.reply1", "UgxAAAAAAAAAA", "a reply"]]
    )
  })
})

describe("tokens", () => {
  test("the comment section's first token, the sort menu and the comment box", () => {
    const watchNext = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [
                { itemSectionRenderer: { sectionIdentifier: "related" } },
                {
                  itemSectionRenderer: {
                    sectionIdentifier: "comment-item-section",
                    contents: [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: "C1" } } } }]
                  }
                }
              ]
            }
          }
        }
      }
    }
    assert.equal(commentsSectionToken(watchNext), "C1")

    const header = {
      commentsHeaderRenderer: {
        sortMenu: {
          sortFilterSubMenuRenderer: {
            subMenuItems: [
              { title: "Top", serviceEndpoint: { continuationCommand: { token: "TOP" } } },
              { title: "Newest", serviceEndpoint: { continuationCommand: { token: "NEW" } } }
            ]
          }
        },
        createRenderer: {
          commentSimpleboxRenderer: {
            submitButton: { buttonRenderer: { serviceEndpoint: { createCommentEndpoint: { createCommentParams: "CREATE" } } } }
          }
        }
      }
    }
    const answer = page([], { header })
    assert.deepEqual(sortTokens(answer), { top: "TOP", newest: "NEW" })
    assert.equal(createCommentParams(answer), "CREATE")
    assert.equal(createCommentParams(page([])), undefined)
  })

  test("reply, edit and delete come from the comment's own entities", () => {
    const mine = comment("UgxMINEMINEMI", {
      mine: true,
      menu: ownMenu("m"),
      reply: { innertubeCommand: { createCommentReplyDialogEndpoint: { dialog: { createCommentReplyEndpoint: { createReplyParams: "REPLY-m" } } } } }
    })
    const theirs = comment("UgxTHEIRSTHEI", { menu: creatorMenu("t") })
    const { threads, entities } = commentsPage(page([mine, theirs]))
    const [own, other] = threads
    assert.equal(replyParams(own.viewModel, entities), "REPLY-m")
    assert.deepEqual(editToken(own.viewModel, entities), { kind: "comment", updateCommentParams: "edit-m" })
    assert.equal(deleteAction(own.viewModel, entities), "delete-m")
    // A creator's Pin and Remove are never taken for Delete.
    assert.equal(editToken(other.viewModel, entities), undefined)
    assert.equal(deleteAction(other.viewModel, entities), undefined)
  })

  test("a reply's edit token", () => {
    const reply = comment("UgxPARENTPARE.r1", {
      mine: true,
      menu: { innertubeCommand: { updateCommentReplyEndpoint: { updateReplyParams: "EDIT-REPLY" } } }
    })
    const answer = {
      onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { continuationItems: [{ commentViewModel: reply.viewModel }] } }],
      frameworkUpdates: { entityBatchUpdate: { mutations: reply.mutations } }
    }
    const { entities } = commentsPage(answer)
    assert.deepEqual(editToken(reply.viewModel, entities), { kind: "reply", updateReplyParams: "EDIT-REPLY" })
  })
})

describe("answers to writes", () => {
  test("a new comment's id, text and author", () => {
    const made = comment("UgxNEWNEWNEWN", { text: "hello there", mine: true })
    const answer = { actions: [{ runAttestationCommand: {} }], frameworkUpdates: { entityBatchUpdate: { mutations: made.mutations } } }
    assert.deepEqual(writeResult(answer), { commentId: "UgxNEWNEWNEWN", text: "hello there", author: "@author-UgxNEWNEWNEWN" })
  })

  test("a refusal says why", () => {
    const answer = { actionResult: { status: "STATUS_FAILED", feedback: { runs: [{ text: "Comments are turned off." }] } } }
    assert.deepEqual(writeResult(answer), { error: "Comments are turned off." })
    assert.equal(actionSucceeded(answer), false)
    assert.equal(actionSucceeded({ actionResults: [{ actionResult: { status: "STATUS_SUCCEEDED" } }] }), true)
  })
})

describe("ids", () => {
  test("video ids from every kind of link", () => {
    for (const link of [
      "jNQXAC9IVRw",
      "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=4",
      "youtube.com/watch?v=jNQXAC9IVRw",
      "https://youtu.be/jNQXAC9IVRw?si=x",
      "https://www.youtube.com/shorts/jNQXAC9IVRw",
      "https://m.youtube.com/live/jNQXAC9IVRw",
      "https://studio.youtube.com/video/jNQXAC9IVRw/edit"
    ]) {
      assert.equal(youtubeVideoId(link), "jNQXAC9IVRw", link)
    }
    assert.equal(youtubeVideoId("https://vimeo.com/123"), undefined)
    assert.equal(youtubeVideoId("short"), undefined)
  })

  test("comment ids, with ?lc= links and replies", () => {
    assert.equal(youtubeCommentId("UgzuC3zzpRZkjc5Qzsd4AaABAg"), "UgzuC3zzpRZkjc5Qzsd4AaABAg")
    assert.equal(youtubeCommentId("UgzuC3zzpRZkjc5Qzsd4AaABAg.958xaQsh63DAEq9J6Kpgqb"), "UgzuC3zzpRZkjc5Qzsd4AaABAg.958xaQsh63DAEq9J6Kpgqb")
    assert.equal(youtubeCommentId("https://www.youtube.com/watch?v=jNQXAC9IVRw&lc=UgzuC3zzpRZkjc5Qzsd4AaABAg"), "UgzuC3zzpRZkjc5Qzsd4AaABAg")
    assert.equal(youtubeCommentId("not an id!"), undefined)
  })
})
