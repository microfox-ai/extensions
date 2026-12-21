// Tests for src/social.ts (comments, captions and posts on YouTube, Instagram and Facebook), run against the built
// files: npm test (builds first). A fake extension bridge records what the server sends.

import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, test } from "node:test"

import {
  checkInstagramCaption,
  checkText,
  facebookDeleteComment,
  facebookEditPost,
  facebookPostComment,
  facebookPostOf,
  instagramEditCaption,
  instagramEditComment,
  instagramPostComment,
  instagramPostOf,
  SOCIAL_TOOLS_VERSION,
  uploadPost,
  youtubeDeleteComment,
  youtubeEditComment,
  youtubeListComments,
  youtubePostComment,
  youtubeVideoOf
} from "../dist/social.js"

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "browse-hack-social-"))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function fakeBridge(answers = {}) {
  const calls = []
  return {
    calls,
    called: (method) => calls.filter((call) => call.method === method),
    async call(method, params, timeoutMs) {
      calls.push({ method, params, timeoutMs })
      if (answers[method]) return answers[method](params)
      return { ok: true }
    }
  }
}

const VIDEO = "jNQXAC9IVRw"
const COMMENT = "UgzuC3zzpRZkjc5Qzsd4AaABAg"

describe("YouTube comments", () => {
  test("any kind of video link becomes the id", () => {
    for (const link of [VIDEO, `https://youtu.be/${VIDEO}`, `youtube.com/watch?v=${VIDEO}&t=3`, `https://www.youtube.com/shorts/${VIDEO}`, `https://studio.youtube.com/video/${VIDEO}/edit`]) {
      assert.equal(youtubeVideoOf(link), VIDEO, link)
    }
    assert.throws(() => youtubeVideoOf("https://vimeo.com/1"), /YouTube link/)
  })

  test("list sends the id, order and limits", async () => {
    const bridge = fakeBridge()
    await youtubeListComments(bridge, { video: `https://youtu.be/${VIDEO}`, sort: "newest", limit: 900, replies: 3 })
    assert.deepEqual(bridge.calls[0].params, { video: VIDEO, sort: "newest", limit: 500, replies: 3, mineOnly: false })
    await assert.rejects(youtubeListComments(bridge, { video: VIDEO, limit: 0 }), /limit/)
  })

  test("post trims the text and takes a reply's ?lc= link", async () => {
    const bridge = fakeBridge()
    await youtubePostComment(bridge, { video: VIDEO, text: "  nice  ", replyTo: `https://www.youtube.com/watch?v=${VIDEO}&lc=${COMMENT}` })
    assert.deepEqual(bridge.calls[0].params, { video: VIDEO, text: "nice", replyTo: COMMENT })
    await assert.rejects(youtubePostComment(bridge, { video: VIDEO, text: "   " }), /empty/)
    await assert.rejects(youtubePostComment(bridge, { video: VIDEO, text: "x".repeat(10_001) }), /10000 at most/)
  })

  test("a channel switch gets more time", async () => {
    const bridge = fakeBridge()
    await youtubePostComment(bridge, { video: VIDEO, text: "a" })
    await youtubePostComment(bridge, { video: VIDEO, text: "a", channel: "@getintozone" })
    assert.ok(bridge.calls[1].timeoutMs > bridge.calls[0].timeoutMs)
    assert.equal(bridge.calls[1].params.channel, "@getintozone")
  })

  test("edit and delete need a comment id, a reply's included", async () => {
    const bridge = fakeBridge()
    await youtubeEditComment(bridge, { video: VIDEO, commentId: `${COMMENT}.abc123`, text: "fixed" })
    await youtubeDeleteComment(bridge, { video: VIDEO, commentId: COMMENT })
    assert.deepEqual(bridge.calls.map((call) => [call.method, call.params.commentId]), [
      ["youtube.editComment", `${COMMENT}.abc123`],
      ["youtube.deleteComment", COMMENT]
    ])
    await assert.rejects(youtubeDeleteComment(bridge, { video: VIDEO, commentId: "nope!" }), /comment id/)
  })

  test("an extension without the commands says which version is needed", async () => {
    const bridge = fakeBridge({
      "youtube.postComment": () => {
        throw new Error("Unknown method: youtube.postComment")
      }
    })
    await assert.rejects(youtubePostComment(bridge, { video: VIDEO, text: "hi" }), new RegExp(`Browse Hack ${SOCIAL_TOOLS_VERSION.replace(/\./g, "\\.")}`))
  })
})

describe("Instagram", () => {
  test("posts and reels, not stories or profiles", () => {
    assert.equal(instagramPostOf("https://instagram.com/p/DAbc123xyz/?img_index=2"), "https://www.instagram.com/p/DAbc123xyz/")
    assert.equal(instagramPostOf("https://www.instagram.com/someone/reel/DAbc123xyz/"), "https://www.instagram.com/someone/reel/DAbc123xyz/")
    assert.throws(() => instagramPostOf("https://www.instagram.com/stories/someone/3500000000000000000/"), /Stories/)
    assert.throws(() => instagramPostOf("https://www.instagram.com/someone/"), /post or reel link/)
  })

  test("caption rules", () => {
    assert.equal(checkInstagramCaption("  hello #tag  "), "hello #tag")
    assert.equal(checkInstagramCaption(""), "")
    assert.throws(() => checkInstagramCaption("x".repeat(2201)), /2200 at most/)
    assert.throws(() => checkInstagramCaption(Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ")), /31 hashtags/)
    assert.throws(() => checkInstagramCaption(Array.from({ length: 21 }, (_, i) => `@u${i}`).join(" ")), /21 @mentions/)
  })

  test("a comment and a reply", async () => {
    const bridge = fakeBridge()
    await instagramPostComment(bridge, { url: "https://www.instagram.com/p/DAbc123xyz/", text: "love it", replyTo: "18000000000000001" })
    assert.deepEqual(bridge.calls[0].params, { url: "https://www.instagram.com/p/DAbc123xyz/", text: "love it", replyTo: "18000000000000001" })
    await assert.rejects(instagramPostComment(bridge, { url: "https://www.instagram.com/p/DAbc123xyz/", text: "x", replyTo: "abc" }), /digits/)
  })

  test("a caption can be cleared", async () => {
    const bridge = fakeBridge()
    await instagramEditCaption(bridge, { url: "https://www.instagram.com/p/DAbc123xyz/", caption: "" })
    assert.equal(bridge.calls[0].params.caption, "")
  })
})

describe("Instagram comment edits", () => {
  const comment = { url: "https://www.instagram.com/p/DAbCdEfGhIj/", commentId: "18000000000000009", text: "new text" }

  test("replaces the comment only when told to", async () => {
    const bridge = fakeBridge()
    await assert.rejects(instagramEditComment(bridge, comment), /can't edit a comment.*replace: true/)
    assert.equal(bridge.calls.length, 0)
    await instagramEditComment(bridge, { ...comment, replace: true })
    assert.equal(bridge.called("instagram.editComment")[0].params.replace, true)
  })
})

describe("Facebook", () => {
  test("links to one post, video, reel or photo", () => {
    for (const link of [
      "https://www.facebook.com/someone/posts/pfbid02abc",
      "https://m.facebook.com/story.php?story_fbid=123&id=456",
      "https://www.facebook.com/permalink.php?story_fbid=123&id=456",
      "https://www.facebook.com/watch/?v=123",
      "https://www.facebook.com/reel/123",
      "https://www.facebook.com/photo/?fbid=123",
      "https://www.facebook.com/share/p/1AbCdEf/",
      "https://fb.watch/abcDEF/"
    ]) {
      assert.doesNotThrow(() => facebookPostOf(link), link)
    }
    assert.equal(facebookPostOf("https://m.facebook.com/someone/posts/pfbid02abc#x"), "https://www.facebook.com/someone/posts/pfbid02abc")
    assert.throws(() => facebookPostOf("https://www.facebook.com/someone"), /one Facebook post/)
    assert.throws(() => facebookPostOf("https://example.com/posts/1"), /one Facebook post/)
  })

  test("a comment's link gives its id, and a Page is passed on", async () => {
    const bridge = fakeBridge()
    const post = "https://www.facebook.com/someone/posts/pfbid02abc"
    await facebookPostComment(bridge, { post, text: "hi", replyTo: `${post}?comment_id=Y29tbWVudDox`, page: " My Page " })
    assert.deepEqual(bridge.calls[0].params, { post, text: "hi", replyTo: "Y29tbWVudDox", page: "My Page" })
    await facebookDeleteComment(bridge, { post, commentId: `${post}?comment_id=1&reply_comment_id=Y29tbWVudDoy` })
    assert.equal(bridge.calls[1].params.commentId, "Y29tbWVudDoy")
    assert.equal("page" in bridge.calls[1].params, false)
  })

  test("a post's text has Facebook's own limit", async () => {
    const bridge = fakeBridge()
    await assert.rejects(facebookEditPost(bridge, { post: "https://www.facebook.com/reel/1", text: "x".repeat(63_207) }), /63206 at most/)
    // Facebook won't save a post with its text cleared.
    await assert.rejects(facebookEditPost(bridge, { post: "https://www.facebook.com/reel/1", text: "  " }), /text is empty/)
    assert.throws(() => checkText("facebook", "x".repeat(8001)), /8000 at most/)
  })
})

describe("uploadPost", () => {
  const answers = (overrides = {}) => ({
    "instagram.uploadOpen": () => ({ sessionId: "s1", tabId: 7, as: "@me", warnings: ["w1"] }),
    "facebook.uploadOpen": () => ({ sessionId: "s1", tabId: 7 }),
    "instagram.uploadCommit": () => ({ shared: false, message: "Filled; click Share." }),
    "facebook.uploadCommit": () => ({ shared: true, link: "https://www.facebook.com/x/posts/1" }),
    ...overrides
  })

  test("opens, streams each file in pieces, then fills", async () => {
    const image = join(dir, "a.jpg")
    const video = join(dir, "b.mp4")
    writeFileSync(image, Buffer.alloc(10))
    writeFileSync(video, Buffer.alloc(1024 * 1024 + 5))
    const bridge = fakeBridge(answers())
    const result = await uploadPost(bridge, "instagram", { files: [image, video], text: "cap #x" })
    assert.deepEqual(bridge.called("instagram.uploadOpen")[0].params.files, [
      { fileId: "f0", name: "a.jpg", mime: "image/jpeg", size: 10 },
      { fileId: "f1", name: "b.mp4", mime: "video/mp4", size: 1024 * 1024 + 5 }
    ])
    assert.deepEqual(
      bridge.called("social.uploadChunk").map((call) => [call.params.fileId, call.params.index, call.params.total]),
      [
        ["f0", 0, 1],
        ["f1", 0, 2],
        ["f1", 1, 2]
      ]
    )
    assert.deepEqual(bridge.called("instagram.uploadCommit")[0].params, { sessionId: "s1", text: "cap #x", share: false })
    assert.equal(result.as, "@me")
    assert.deepEqual(result.warnings, ["w1"])
  })

  test("checks every file before opening anything", async () => {
    const bridge = fakeBridge(answers())
    const text = join(dir, "notes.txt")
    writeFileSync(text, "x")
    await assert.rejects(uploadPost(bridge, "instagram", { files: [text] }), /isn't a type Instagram takes/)
    await assert.rejects(uploadPost(bridge, "facebook", { files: ["relative.jpg"] }), /absolute path/)
    await assert.rejects(uploadPost(bridge, "instagram", { files: [] }), /at least one/)
    const many = Array.from({ length: 11 }, (_, i) => {
      const path = join(dir, `${i}.jpg`)
      writeFileSync(path, "x")
      return path
    })
    await assert.rejects(uploadPost(bridge, "instagram", { files: many }), /10 files/)
    assert.equal(bridge.calls.length, 0)
  })

  test("a failure drops the upload and says nothing went up", async () => {
    const image = join(dir, "a.png")
    writeFileSync(image, "x")
    const bridge = fakeBridge(
      answers({
        "facebook.uploadCommit": () => {
          throw new Error("The Post button never showed.")
        }
      })
    )
    await assert.rejects(uploadPost(bridge, "facebook", { files: [image], text: "hi", page: "My Page" }), /Post button never showed\. Nothing was posted; see the Facebook tab \(7\)/)
    assert.equal(bridge.called("social.uploadAbort").length, 1)
    assert.equal(bridge.called("facebook.uploadOpen")[0].params.page, "My Page")
  })
})
