// Live test of the comment, caption and post tools against the real sites, in a Chrome profile kept for testing.
// Not part of npm test: it posts, edits and deletes real comments (and, with uploads on, real posts) as the
// accounts signed in to that profile, and cleans up what it made.
//
//   npm run build
//   BROWSE_HACK_LIVE_PROFILE=browse-hack-test \
//   BROWSE_HACK_LIVE_YOUTUBE_VIDEO=https://youtu.be/<a video on the test channel> \
//   BROWSE_HACK_LIVE_INSTAGRAM_POST=https://www.instagram.com/p/<a post of the test account>/ \
//   BROWSE_HACK_LIVE_FACEBOOK_POST=https://www.facebook.com/<a post of the test account, with text on it> \
//   BROWSE_HACK_LIVE_FACEBOOK_PAGE="<a Page the test account manages>"   (optional) \
//   BROWSE_HACK_LIVE_UPLOAD=1                                             (optional: also makes posts) \
//   node test-live/social.live.mjs [youtube] [instagram] [facebook]
//
// It runs through the Browse Hack MCP server that's already running (as a peer of it, never as an installed MCP
// server), in the profile named, which must have "test" in its name. Each platform whose target isn't set is skipped.

import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { Bridge } from "../dist/bridge.js"
import * as social from "../dist/social.js"

const env = (name) => process.env[`BROWSE_HACK_LIVE_${name}`]?.trim() || ""
const only = new Set(process.argv.slice(2))
const wants = (platform) => !only.size || only.has(platform)
const here = dirname(fileURLToPath(import.meta.url))
const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12)
const marker = `browse-hack live test ${stamp}`

const results = []
let failed = 0

async function step(name, run) {
  const started = Date.now()
  try {
    const value = await run()
    results.push({ step: name, ok: true, ms: Date.now() - started })
    console.log(`  ok    ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
    return value
  } catch (error) {
    failed++
    const message = error instanceof Error ? error.message : String(error)
    results.push({ step: name, ok: false, ms: Date.now() - started, error: message })
    console.log(`  FAIL  ${name}: ${message}`)
    return undefined
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

const bridge = new Bridge(Number(process.env.BROWSE_HACK_PORT) || 17892)

async function useTestProfile() {
  const wanted = env("PROFILE")
  if (!wanted) throw new Error("Set BROWSE_HACK_LIVE_PROFILE to the test Chrome profile's name (it must contain \"test\").")
  const { using } = await bridge.call("bridge.useProfile", { profile: wanted })
  const names = [using.name, using.label].filter(Boolean).join(" ")
  if (!/test/i.test(names)) throw new Error(`Profile "${names}" has no "test" in its name: refusing to post as it.`)
  if (String(using.version || "0").localeCompare(social.SOCIAL_TOOLS_VERSION, undefined, { numeric: true }) < 0) {
    throw new Error(`The test profile runs Browse Hack ${using.version}; load the ${social.SOCIAL_TOOLS_VERSION} build there.`)
  }
  console.log(`Profile: ${names} (Browse Hack ${using.version})`)
}

async function youtube(video) {
  console.log(`\nYouTube: ${video}`)
  const listed = await step("list comments (Top, with replies)", async () => {
    const result = await social.youtubeListComments(bridge, { video, limit: 5, replies: 2 })
    expect(Array.isArray(result.comments), "no comments list")
    return result
  })
  if (!listed) return
  const posted = await step("post a comment", async () => {
    const result = await social.youtubePostComment(bridge, { video, text: `${marker} (comment)` })
    expect(result.commentId, "no commentId came back")
    return result
  })
  if (!posted) return
  await step("it shows in Newest, as mine", async () => {
    const { comments } = await social.youtubeListComments(bridge, { video, sort: "newest", limit: 20 })
    const mine = comments.find((comment) => comment.commentId === posted.commentId)
    expect(mine, "the new comment isn't listed")
    expect(mine.isMine, "the new comment isn't marked isMine")
  })
  const reply = await step("reply to it", async () => {
    const result = await social.youtubePostComment(bridge, { video, text: `${marker} (reply)`, replyTo: posted.commentId })
    expect(result.commentId?.startsWith(`${posted.commentId}.`), `the reply's id ${result.commentId} isn't under the comment`)
    return result
  })
  await step("edit the comment", async () => {
    const result = await social.youtubeEditComment(bridge, { video, commentId: posted.commentId, text: `${marker} (comment, edited)` })
    expect(result.edited, "not edited")
  })
  if (reply) {
    await step("edit the reply", async () => {
      const result = await social.youtubeEditComment(bridge, { video, commentId: reply.commentId, text: `${marker} (reply, edited)` })
      expect(result.edited, "not edited")
    })
  }
  await step("the edits show", async () => {
    // YouTube can take a minute to show a new reply and edits everywhere.
    const until = Date.now() + 90_000
    for (;;) {
      const { comments } = await social.youtubeListComments(bridge, { video, sort: "newest", limit: 20, replies: 5 })
      const mine = comments.find((comment) => comment.commentId === posted.commentId)
      const shown = mine?.replies?.find((candidate) => candidate.commentId === reply?.commentId)
      if (mine?.text === `${marker} (comment, edited)` && (!reply || shown?.text === `${marker} (reply, edited)`)) return
      if (Date.now() > until) throw new Error(`comment text is "${mine?.text}", reply text is "${shown?.text}"`)
      await new Promise((resolve) => setTimeout(resolve, 5000))
    }
  })
  if (reply) await step("delete the reply", () => social.youtubeDeleteComment(bridge, { video, commentId: reply.commentId }))
  await step("delete the comment", () => social.youtubeDeleteComment(bridge, { video, commentId: posted.commentId }))
  await step("they're gone", async () => {
    const { comments } = await social.youtubeListComments(bridge, { video, sort: "newest", limit: 30 })
    expect(!comments.some((comment) => comment.text.includes(marker)), "a test comment is still listed")
  })
  await step("someone else's comment can't be edited", async () => {
    const other = listed.comments.find((comment) => !comment.isMine)
    if (!other) return
    await social.youtubeEditComment(bridge, { video, commentId: other.commentId, text: "should not save" }).then(
      () => {
        throw new Error("it was edited")
      },
      (error) => expect(/only your own/i.test(error.message), error.message)
    )
  })
}

async function instagram(url) {
  console.log(`\nInstagram: ${url}`)
  await step("list comments", () => social.instagramListComments(bridge, { url, limit: 5, replies: 2 }))
  const posted = await step("post a comment", async () => {
    const result = await social.instagramPostComment(bridge, { url, text: `${marker} (comment)` })
    expect(result.commentId, "no commentId")
    return result
  })
  if (posted) {
    const reply = await step("reply to it", () => social.instagramPostComment(bridge, { url, text: `${marker} (reply)`, replyTo: posted.commentId }))
    const replacedReply = await step("replace the reply", async () => {
      const result = await social.instagramEditComment(bridge, { url, commentId: reply.commentId, text: `${marker} (reply, replaced)`, replace: true })
      expect(result.replaced && result.commentId !== reply.commentId && result.replyTo === posted.commentId, JSON.stringify(result))
      return result
    })
    await step("the replacement shows, and the old one is gone", async () => {
      const { comments } = await social.instagramListComments(bridge, { url, limit: 30, replies: 10 })
      const mine = comments.find((comment) => comment.commentId === posted.commentId)
      expect(mine?.isMine, "the comment isn't listed as mine")
      const texts = (mine.replies ?? []).map((candidate) => candidate.text)
      expect(texts.length === 1 && texts[0] === `${marker} (reply, replaced)`, `replies are ${JSON.stringify(texts)}`)
    })
    const lastReply = replacedReply ?? reply
    if (lastReply?.commentId) await step("delete the reply", () => social.instagramDeleteComment(bridge, { url, commentId: lastReply.commentId }))
    await step("delete the comment", () => social.instagramDeleteComment(bridge, { url, commentId: posted.commentId }))
  }
  let original
  await step("change the caption", async () => {
    const result = await social.instagramEditCaption(bridge, { url, caption: `${marker} caption #browsehacktest` })
    original = result.before
    expect(result.changed, `Instagram shows "${result.caption}"`)
  })
  if (original !== undefined) {
    await step("put the caption back", async () => {
      const result = await social.instagramEditCaption(bridge, { url, caption: original })
      expect(result.changed, `Instagram shows "${result.caption}"`)
    })
  }
}

async function facebook(post, page) {
  console.log(`\nFacebook: ${post}${page ? ` as ${page}` : ""}`)
  const as = page ? { page } : {}
  await step("list comments", () => social.facebookListComments(bridge, { post, limit: 5, ...as }))
  const posted = await step("post a comment", async () => {
    const result = await social.facebookPostComment(bridge, { post, text: `${marker} (comment)`, ...as })
    expect(result.commentId, "no commentId")
    return result
  })
  if (posted) {
    const reply = await step("reply to it", () => social.facebookPostComment(bridge, { post, text: `${marker} (reply)`, replyTo: posted.commentId, ...as }))
    await step("edit the comment", () => social.facebookEditComment(bridge, { post, commentId: posted.commentId, text: `${marker} (comment, edited)\nsecond line`, ...as }))
    await step("the edit shows", async () => {
      const { comments } = await social.facebookListComments(bridge, { post, limit: 50, ...as })
      const mine = comments.find((comment) => comment.commentId === posted.commentId)
      expect(mine, "not listed")
      expect(mine.text === `${marker} (comment, edited)\nsecond line`, `text is ${JSON.stringify(mine.text)}`)
    })
    if (reply?.commentId) await step("delete the reply", () => social.facebookDeleteComment(bridge, { post, commentId: reply.commentId, ...as }))
    await step("delete the comment", () => social.facebookDeleteComment(bridge, { post, commentId: posted.commentId, ...as }))
  }
  let original
  await step("change the post's text", async () => {
    const result = await social.facebookEditPost(bridge, { post, text: `${marker} post text\nsecond line`, ...as })
    original = result.before
    expect(result.edited, "not edited")
  })
  if (original) await step("put the post's text back", () => social.facebookEditPost(bridge, { post, text: original, ...as }))
  else if (original === "") console.log("  note  the post had no text, and Facebook won't save an empty one: its test text stays. Use a post with text.")
}

async function uploads() {
  const image = join(here, "fixtures", "test-image.png")
  readFileSync(image)
  console.log("\nUploads (real posts)")
  if (wants("instagram") && env("INSTAGRAM_POST")) {
    await step("Instagram: fill the Create dialog without sharing", () =>
      social.uploadPost(bridge, "instagram", { files: [image], text: `${marker} upload` })
    )
  }
  if (wants("facebook") && env("FACEBOOK_POST")) {
    await step("Facebook: fill the composer without posting", () =>
      social.uploadPost(bridge, "facebook", { files: [image], text: `${marker} upload`, ...(env("FACEBOOK_PAGE") ? { page: env("FACEBOOK_PAGE") } : {}) })
    )
  }
}

try {
  await useTestProfile()
  if (wants("youtube") && env("YOUTUBE_VIDEO")) await youtube(env("YOUTUBE_VIDEO"))
  if (wants("instagram") && env("INSTAGRAM_POST")) await instagram(env("INSTAGRAM_POST"))
  if (wants("facebook") && env("FACEBOOK_POST")) await facebook(env("FACEBOOK_POST"), env("FACEBOOK_PAGE"))
  if (env("UPLOAD") === "1") await uploads()
} catch (error) {
  failed++
  console.log(`FAIL  ${error instanceof Error ? error.message : String(error)}`)
}
console.log(`\n${results.filter((result) => result.ok).length} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
