// The images a Midjourney prompt takes, by the role each has in the site's
// Attachments and Styles menus: edit images ("Edit with prompt", up to four),
// inspiration images ("Use for inspiration", the old image prompts) and style
// references ("Extract style"), each with its slider's percentage when several
// styles are mixed. Turns what the tools accept into what the extension's
// midjourney.generate takes (get-into-zone/lib/midjourneyApi.ts).

import { dirname, isAbsolute, resolve } from "node:path"

import type { Bridge } from "./bridge.js"
import { toSource, type Source } from "./sources.js"
import { isNewer } from "./updates.js"

/** The first Browse Hack that reads several edit images, style percentages and the two weights. */
export const IMAGE_ROLES_VERSION = "0.29.0"
export const MAX_EDIT_IMAGES = 4

/** An image or a style code, or one with its slider in the style mix (0 to 100). */
export type StyleInput = string | { ref: string; percent?: number }

export interface ImageInputs {
  imagePrompts?: string[]
  imageWeight?: number
  styleReferences?: StyleInput[]
  styleWeight?: number
  omniReferences?: string[]
  editImages?: string[]
  editImage?: string
}

const styleOf = (style: StyleInput) => (typeof style === "string" ? { ref: style } : style)

/** The edit images of a prompt: editImages, then the single editImage older calls pass. */
export function editImagesOf(input: ImageInputs) {
  const images = [...(input.editImages ?? []), ...(input.editImage ? [input.editImage] : [])]
  if (images.length > MAX_EDIT_IMAGES) {
    throw new Error(`Midjourney edits at most ${MAX_EDIT_IMAGES} images in one prompt, got ${images.length}.`)
  }
  if (images.length && input.omniReferences?.length) {
    throw new Error(
      "omniReferences work on V7 only and edit images on V8 and V9, so a prompt can't have both. Pass the subject in editImages too."
    )
  }
  return images
}

/** Whether a prompt uses what only Browse Hack 0.29.0 and later send to Midjourney. */
export function usesImageRoles(input: ImageInputs) {
  const styles = (input.styleReferences ?? []).map(styleOf)
  return (
    editImagesOf(input).length > 1 ||
    input.imageWeight != null ||
    input.styleWeight != null ||
    (styles.length > 1 && styles.some((style) => style.percent != null))
  )
}

const checked = new WeakMap<Bridge, number>()
const CHECK_EVERY_MS = 60_000

/** An older extension would drop the new fields and spend the credits on a different prompt. */
export async function requireImageRoles(bridge: Bridge, inputs: ImageInputs[]) {
  if (!inputs.some(usesImageRoles)) return
  if (Date.now() - (checked.get(bridge) ?? 0) < CHECK_EVERY_MS) return
  const info = (await bridge.call("extension.info", {}).catch(() => undefined)) as { version?: string } | undefined
  if (info?.version && isNewer(IMAGE_ROLES_VERSION, info.version)) {
    throw new Error(
      `Several edit images, style percentages, imageWeight and styleWeight need Browse Hack ${IMAGE_ROLES_VERSION} or later ` +
        `in Chrome (it has ${info.version}). Call update_browse_hack, then try again.`
    )
  }
  if (info?.version) checked.set(bridge, Date.now())
}

/** The image fields of midjourney.generate, with local files read. */
export async function imageParams(bridge: Bridge, input: ImageInputs) {
  const edits = editImagesOf(input)
  await requireImageRoles(bridge, [input])
  const styles = (input.styleReferences ?? []).map(styleOf)
  const [imagePrompts, styleReferences, omniReferences, editSources] = await Promise.all([
    Promise.all((input.imagePrompts ?? []).map((v) => toSource(v))),
    Promise.all(
      styles.map(async ({ ref, percent }): Promise<Source & { percent?: number }> => ({
        ...(await toSource(ref, { allowStyleCode: true })),
        ...(percent == null ? {} : { percent })
      }))
    ),
    Promise.all((input.omniReferences ?? []).map((v) => toSource(v))),
    Promise.all(edits.map((v) => toSource(v)))
  ])
  return {
    imagePrompts,
    styleReferences,
    omniReferences,
    // One edit image goes the way every Browse Hack reads it.
    ...(editSources.length === 1 ? { editImage: editSources[0] } : {}),
    ...(editSources.length > 1 ? { editImages: editSources } : {}),
    ...(input.imageWeight == null ? {} : { imageWeight: input.imageWeight }),
    ...(input.styleWeight == null ? {} : { styleWeight: input.styleWeight })
  }
}

const isLocalRelative = (value: string) =>
  !/^(https?:|file:|mj:|~\/)/i.test(value) && !isAbsolute(value) && !/^\d{3,}$/.test(value)

/** A jobs file's image paths, made absolute: relative ones are relative to the file. */
export function resolveImagePaths<T extends ImageInputs>(job: T, file: string): T {
  const fix = (ref: string) => (typeof ref === "string" && isLocalRelative(ref) ? resolve(dirname(file), ref) : ref)
  return {
    ...job,
    ...(job.imagePrompts ? { imagePrompts: job.imagePrompts.map(fix) } : {}),
    ...(job.styleReferences
      ? {
          styleReferences: job.styleReferences.map((style) =>
            typeof style === "string" ? fix(style) : { ...style, ref: fix(style.ref) }
          )
        }
      : {}),
    ...(job.omniReferences ? { omniReferences: job.omniReferences.map(fix) } : {}),
    ...(job.editImages ? { editImages: job.editImages.map(fix) } : {}),
    ...(job.editImage ? { editImage: fix(job.editImage) } : {})
  }
}
