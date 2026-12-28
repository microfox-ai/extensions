// What YouTube Studio did with a thumbnail, read from the events its uploader fires
// (contents/youtubeStudio.ts listens for them). Kept apart from the page so it can be tested.

/** What a thumbnail uploader fired after it was given a file. */
export type ThumbnailEvents = {
  /** upload-started: Studio took the file and is sending it. */
  started: boolean
  /** upload-reverted: Studio took the upload back. */
  reverted: boolean
  /** Studio's own words for refusing it (custom-still-upload-error, or the editor's error text). */
  messages: string[]
}

/**
 * The message of a custom-still-upload-error event. Studio fires one with no message at the start of
 * every upload, to clear the last error: that one is "" here, and is not a refusal.
 */
export function uploadErrorMessage(detail: unknown): string {
  const message = (detail as { message?: unknown } | null | undefined)?.message
  return typeof message === "string" ? message.replace(/\s+/g, " ").trim() : ""
}

/** Whether Studio refused the file: it took the upload back, or said why it won't have it. */
export function thumbnailRefused(seen: ThumbnailEvents): boolean {
  return seen.reverted || seen.messages.some((message) => message.trim())
}

/**
 * The warning for a thumbnail that didn't go in, or null when Studio took it. `shown` is what the page
 * shows near the thumbnails or in its toast: it words a refusal that came with no message, and is never
 * one by itself.
 */
export function thumbnailProblem(name: string, seen: ThumbnailEvents, shown = ""): string | null {
  if (thumbnailRefused(seen)) {
    const said = [...new Set(seen.messages.map((message) => message.trim()).filter(Boolean))].join(" ")
    return `Studio refused the thumbnail ${name}: ${said || shown.trim() || "it showed no reason"}.`
  }
  if (!seen.started) {
    return (
      `Studio didn't take the thumbnail ${name}. Custom thumbnails need a phone-verified channel ` +
      "(youtube.com/verify while on this channel)."
    )
  }
  return null
}

/** An edit that asked for a thumbnail and nothing else: when it doesn't go in, there is nothing to save. */
export function thumbnailOnly(fields: string[], thumbnail: boolean): boolean {
  return thumbnail && !fields.length
}
