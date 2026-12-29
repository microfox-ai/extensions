---
name: midjourney-style-reference
description: Generate new Midjourney images that borrow the look of an image the user provides (style reference, --sref), optionally also using images as content prompts or a subject reference, through the Browse Hack browser extension. Use when the user says things like "make something in the style of this image", "use this as style inspiration/inspo", "match this aesthetic/palette/mood", or gives an sref code.
---

# Midjourney: generate with a style reference

Creates new images on Midjourney's Create page using the user's image as **style inspiration**. Midjourney takes its colors, medium, texture and mood, not its content. It runs in the user's own Chrome through the `browse-hack` MCP server, on their Midjourney account.

To change the user's image itself (same picture, new style), use the `midjourney-restyle` skill instead.

## Before you start

- The `browse-hack` MCP tools must be available. If a tool says the extension isn't connected, call `get_status` and tell the user to open Chrome with the Browse Hack extension (Settings → "Let Claude use this extension" on).
- If a tool says the extension is connected in several Chrome profiles, ask the user which profile to use by each profile's Google account email (and its name, if it has one), never by its number, which the user doesn't know (from `list_profiles`; it should be the one signed in to Midjourney), call `use_profile` with their answer, then carry on. Don't pick one yourself.
- The user must be signed in to midjourney.com in that Chrome. Every job uses their Midjourney GPU time.

## Steps

1. **Collect the images.** Each one can be:
   - an `https://` URL
   - an **absolute** local path (PNG, JPEG, WebP or GIF, under 20 MB)
   - `mj:<jobId>#<index>` for one of the user's earlier Midjourney results

   If the user only pasted an image into the chat, ask for its file path or URL.
2. **Sort them by role** (every list is optional):
   - `styleReferences`: up to 5 images whose **look** to copy ("Extract style" on the site). Numeric sref codes such as `"2147483647"` work here too. Several are blended. To make one count more or less in the mix, give it a `percent`: `{ "ref": "<image or code>", "percent": 80 }`. It is that style's slider in the site's Styles menu: 50 is the style as it is, 100 the strongest, 0 the weakest. The percentages needn't add up to 100, and one style alone takes none.
   - `imagePrompts`: up to 5 images whose **content or composition** to draw on ("Use for inspiration").
   - `editImages`: up to 4 images whose **subject or character** must be kept in the new image ("Edit with prompt", V8 and V9). On V7 only, `omniReferences` takes 1 such image instead (add `--v 7` in `extraFlags`); a prompt can't have both.
3. **Write the prompt** about the **content** of the new image, for example "a lighthouse on a cliff during a storm". Leave the style words out and let the reference carry them. Parameters go in `extraFlags` or at the end of the prompt:
   - `styleWeight` (0 to 1000, default 100) sets how strongly the styles, all together, shape the result. Use higher values when the user wants it "more like the reference".
   - `imageWeight` (0 to 3, default 1) sets how much the `imagePrompts` count against the words.
   - `--ar 16:9` for the shape. `--stylize`, `--raw` and `--v` are kept as written.
4. **Call `midjourney_generate`** with `prompt` and the lists. It waits up to 4 minutes by default and returns `jobId`, the final `prompt` sent and four `imageUrls`.
   - `mode` defaults to `relaxed`. Use `fast` if the user is in a hurry.
   - If `status` comes back `running` or `starting`, call `midjourney_job_status` with `wait: true`.
5. **Show the results.** Give the user the four image URLs. To save them, call `midjourney_download_images` with the `jobId`.
6. **Iterate.** Adjust `styleWeight`, a style's `percent`, the prompt or the references. To use a result as the next style reference, pass `mj:<jobId>#<index>`.

## Example

User: "Make me a poster of a fox in a forest in the style of ~/Pictures/ref.jpg, wide."

```json
{
  "prompt": "a fox standing in a misty pine forest",
  "styleReferences": ["/Users/<user>/Pictures/ref.jpg"],
  "extraFlags": "--ar 16:9"
}
```

## Errors

| Message | What to do |
| --- | --- |
| "Sign in to midjourney.com" | Ask the user to sign in to Midjourney in that Chrome |
| "moderation rejected" or a `failure` list | Tell the user what Midjourney said. Don't retry unchanged |
| "needs a Midjourney subscription" | Uploads require a paid Midjourney plan |
| A parameter error about `--oref` | Add `--v 7` to `extraFlags`, or drop the omni reference |
