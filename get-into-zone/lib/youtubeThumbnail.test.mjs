// Tests for reading what YouTube Studio did with a thumbnail from the events it fires: npm test.
// The samples are what Studio's video page fired on 2026-12-28, for a good JPEG and for a broken one.

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { thumbnailOnly, thumbnailProblem, uploadErrorMessage } from "./youtubeThumbnail.ts"

describe("uploadErrorMessage", () => {
  test("is empty for the event Studio fires to clear the last error, at the start of every upload", () => {
    assert.equal(uploadErrorMessage({ message: null }), "")
    assert.equal(uploadErrorMessage({ message: "" }), "")
    assert.equal(uploadErrorMessage({ message: "   " }), "")
  })

  test("is Studio's own words for a file it refused", () => {
    assert.equal(uploadErrorMessage({ message: "File is corrupted" }), "File is corrupted")
    assert.equal(uploadErrorMessage({ message: "  Image is\n too large " }), "Image is too large")
  })

  test("is empty when the event carries nothing readable", () => {
    assert.equal(uploadErrorMessage(null), "")
    assert.equal(uploadErrorMessage(undefined), "")
    assert.equal(uploadErrorMessage("File is corrupted"), "")
    assert.equal(uploadErrorMessage({ message: 404 }), "")
  })
})

describe("thumbnailProblem", () => {
  test("a good file: the clearing event, then the upload starts", () => {
    const messages = [uploadErrorMessage({ message: null })].filter(Boolean)
    assert.equal(thumbnailProblem("thumb.jpg", { started: true, reverted: false, messages }), null)
  })

  test("a broken file: Studio's message, and no upload", () => {
    assert.equal(
      thumbnailProblem("thumb.jpg", { started: false, reverted: false, messages: ["File is corrupted"] }),
      "Studio refused the thumbnail thumb.jpg: File is corrupted."
    )
  })

  test("an upload Studio took back", () => {
    assert.equal(
      thumbnailProblem("thumb.jpg", { started: true, reverted: true, messages: [] }, "Something went wrong"),
      "Studio refused the thumbnail thumb.jpg: Something went wrong."
    )
    assert.equal(
      thumbnailProblem("thumb.jpg", { started: true, reverted: true, messages: [] }),
      "Studio refused the thumbnail thumb.jpg: it showed no reason."
    )
  })

  test("a message after the upload started is still a refusal, said once", () => {
    assert.equal(
      thumbnailProblem("thumb.jpg", { started: true, reverted: false, messages: ["Too large", "Too large"] }),
      "Studio refused the thumbnail thumb.jpg: Too large."
    )
  })

  test("nothing happened: the channel can't set custom thumbnails", () => {
    assert.match(
      thumbnailProblem("thumb.jpg", { started: false, reverted: false, messages: [] }),
      /^Studio didn't take the thumbnail thumb\.jpg\. Custom thumbnails need a phone-verified channel/
    )
  })

  test("what the page shows elsewhere is never a refusal by itself", () => {
    assert.equal(thumbnailProblem("thumb.jpg", { started: true, reverted: false, messages: [] }, "Changes saved"), null)
  })
})

describe("thumbnailOnly", () => {
  test("an edit that asked for a thumbnail and nothing else", () => {
    assert.equal(thumbnailOnly([], true), true)
    assert.equal(thumbnailOnly(["title"], true), false)
    assert.equal(thumbnailOnly([], false), false)
  })
})
