// The text of a Midjourney prompt: its parameters ("--ar 16:9") and the images
// attached to it. On midjourney.com an attached image has a role, set in the
// Attachments and Styles menus below the Imagine bar:
//
//   Edit with prompt     --edit <url> …        up to four, changed to the prompt's instructions
//   Use for inspiration  <url> … before the text, with --iw (it was the image prompt)
//   Extract style        --sref <url or code> … with --sw for the whole mix
//
// With several styles the site shows a slider per style, read as a percentage,
// and writes each as "--sref <style>::<weight>". The roles, limits and weights
// mirror what the site's own code sends (read from its bundle, Dec 2026).

export const hasFlag = (flags: string, name: string) => new RegExp(`(^|\\s)--${name}(\\s|$)`).test(flags)

// Drops a flag and its values, e.g. "--ar 16:9" or "--sref url1 url2".
export const dropFlag = (flags: string, name: string) =>
  flags.replace(new RegExp(`(^|\\s)--${name}(?=\\s|$)((\\s+(?!--)\\S+)*)`, "g"), " ")

export const joinPrompt = (...parts: (string | undefined | false)[]) =>
  parts
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()

// The text before any "--" parameters, and those parameters merged into extraFlags.
export function splitPrompt(prompt: unknown, extraFlags = "") {
  const raw = typeof prompt === "string" ? prompt.trim() : ""
  const at = raw.search(/(^|\s)--\w/)
  const text = (at < 0 ? raw : raw.slice(0, at)).trim()
  if (!text) throw new Error("A text prompt is required.")
  return { text, flags: joinPrompt(at < 0 ? "" : raw.slice(at), extraFlags) }
}

// Edit jobs run on the edit model; the site uses 8.2 unless 8.1 or niji is asked for.
export const EDIT_VERSION = "8.2"
/** "Edit with prompt" takes up to four images. */
export const MAX_EDIT_IMAGES = 4

// The weights under the site's style slider, left to right: 0% is 0.1, 50% is
// 1 (a style as it is) and 100% is 10.
const STYLE_STOPS = [0.1, 0.25, 0.5, 0.75, 1, 3.25, 5.5, 7.75, 10]

/** The weight the site writes for a style slider at this percentage. */
export function styleWeight(percent: number) {
  if (!Number.isFinite(percent)) return 1
  const at = (Math.max(0, Math.min(100, percent)) / 100) * (STYLE_STOPS.length - 1)
  const below = Math.floor(at)
  const from = STYLE_STOPS[below]
  const weight = from + ((STYLE_STOPS[below + 1] ?? from) - from) * (at - below)
  return Math.round(weight * 10) / 10
}

export interface StyleRef {
  /** An uploaded image's URL or a style code. */
  ref: string
  /** Its slider in the mix, 0 to 100. Left out, it is 50: the style as it is. */
  percent?: number
}

/** The value of --sref. One style has nothing to be weighed against, so its percentage is left out, as on the site. */
export function styleRefList(styles: StyleRef[]) {
  const mixed = styles.length > 1
  return styles
    .map(({ ref, percent }) => {
      const weight = mixed && percent != null ? styleWeight(percent) : 1
      return weight === 1 ? ref : `${ref}::${weight}`
    })
    .join(" ")
}

export interface PromptParts {
  text: string
  /** The prompt's own parameters; a role's images replace the same parameter here. */
  flags?: string
  /** "Use for inspiration" images. */
  imagePrompts?: string[]
  /** --iw: how much the inspiration images count against the words. */
  imageWeight?: number
  styles?: StyleRef[]
  /** --sw: the strength of the whole style mix. */
  styleWeight?: number
  omniRefs?: string[]
  /** "Edit with prompt" images. */
  editUrls?: string[]
  /** The first edit image's aspect ratio, used when the prompt names none (as the site does). */
  editAr?: string
}

/** A Create-page prompt with its attached images, as the site writes it. */
export function generatePrompt(parts: PromptParts) {
  const { text, imagePrompts = [], styles = [], omniRefs = [], editUrls = [] } = parts
  if (editUrls.length > MAX_EDIT_IMAGES) {
    throw new Error(`Midjourney edits at most ${MAX_EDIT_IMAGES} images in one prompt, got ${editUrls.length}.`)
  }
  if (editUrls.length && omniRefs.length) {
    throw new Error(
      "Omni references work on V7 only and edit images on V8 and V9, so a prompt can't have both. Pass the subject as an edit image too."
    )
  }

  let flags = parts.flags ?? ""
  if (styles.length) flags = dropFlag(flags, "sref")
  if (omniRefs.length) flags = dropFlag(flags, "oref")
  if (editUrls.length) flags = dropFlag(flags, "edit")
  // A weight is sent only with the images it weighs.
  const imageWeight = imagePrompts.length ? parts.imageWeight : undefined
  const styleStrength = styles.length || hasFlag(flags, "sref") ? parts.styleWeight : undefined
  if (imageWeight != null) flags = dropFlag(flags, "iw")
  if (styleStrength != null) flags = dropFlag(flags, "sw")

  const isEdit = editUrls.length > 0
  const hasAr = hasFlag(flags, "ar") || hasFlag(flags, "aspect")
  const hasVersion = ["v", "version", "niji"].some((name) => hasFlag(flags, name))
  return joinPrompt(
    ...imagePrompts,
    text,
    isEdit && !hasAr && parts.editAr && `--ar ${parts.editAr}`,
    flags,
    imageWeight != null && `--iw ${imageWeight}`,
    styles.length > 0 && `--sref ${styleRefList(styles)}`,
    styleStrength != null && `--sw ${styleStrength}`,
    omniRefs.length > 0 && `--oref ${omniRefs.join(" ")}`,
    isEdit && `--edit ${editUrls.join(" ")}`,
    isEdit && !hasVersion && `--v ${EDIT_VERSION}`
  )
}
