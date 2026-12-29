#!/usr/bin/env node
// MCP server that lets Claude use the Browse Hack browser extension.
// Talks to the extension over a local WebSocket (see bridge.ts).

import { fileURLToPath } from "node:url"

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"

import { Bridge } from "./bridge.js"
import { SessionProfiles, sessionKey } from "./sessionProfile.js"
import { fillDistrokidReleases, recordDistrokidPacks, savedDistrokidReleases } from "./distrokid.js"
import { bulkUploadShorts, fillYoutubeUploads } from "./youtubeUpload.js"
import { deleteVideos, fillDrafts, getDetails, listContent, moveSchedule, setVisibility, updateDetails } from "./youtubeVideos.js"
import { downloadMidjourneyImages, instagramDownload, startGoogleImagesBulk, startPinterestBulk, youtubeDownload } from "./downloads.js"
import { saveGoogleAiAnswers } from "./googleAiAnswers.js"
import { batchStatus, pauseBatch, startBatch } from "./midjourneyBatch.js"
import { downloadExplore, exploreMidjourney, exploreMidjourneyStyles } from "./midjourneyExplore.js"
import { imageParams, MAX_EDIT_IMAGES } from "./midjourneyImages.js"
import {
  facebookDeleteComment,
  facebookEditComment,
  facebookEditPost,
  facebookListComments,
  facebookPostComment,
  instagramDeleteComment,
  instagramEditCaption,
  instagramEditComment,
  instagramListComments,
  instagramPostComment,
  uploadPost,
  youtubeDeleteComment,
  youtubeEditComment,
  youtubeListComments,
  youtubePostComment
} from "./social.js"
import { toSource } from "./sources.js"
import { clipIdOf, coverSong, createSongs, downloadSongs, listSongs, rateSongs, sunoStatus } from "./suno.js"
import { pauseSunoBatch, startSunoBatch, sunoBatchStatus } from "./sunoBatch.js"
import {
  DEFAULT_DRAFTS,
  MAX_DRAFTS,
  MAX_WORDS,
  MIN_WORDS,
  humanize as humanizePhrasly,
  phraslySettings,
  phraslyStatus
} from "./phrasly.js"
import { SEARCH_SORTS, THREAD_SORTS, TIMES, redditSearch, redditThread } from "./reddit.js"
import { MAX_GENERATE, downloadModels, generateModels, modelIdOf, tripoStatus } from "./tripo.js"
import { Updater, serverVersion } from "./updates.js"
import { windowMethods } from "./windowLift.js"

// GET_INTO_ZONE_* are the names from before the rename to Browse Hack.
const env = (name: string) => process.env[`BROWSE_HACK_${name}`] || process.env[`GET_INTO_ZONE_${name}`]
const PORT = Number(env("PORT")) || 17892
const bridge = new Bridge(PORT, env("EXTENSION_ID") || undefined, windowMethods(), new SessionProfiles(sessionKey()))
const VERSION = serverVersion()
const updater = new Updater({
  bridge: {
    status: () => bridge.call("bridge.status") as Promise<any>,
    callIn: (profileId, method, params, timeoutMs) => bridge.callIn(profileId, method, params, timeoutMs)
  },
  runningVersion: VERSION,
  runningFrom: fileURLToPath(new URL("..", import.meta.url))
})

const server = new McpServer(
  { name: "browse-hack", version: VERSION },
  {
    instructions:
      "Tools for the Browse Hack browser extension running in the user's Chrome: bulk-download Pinterest pins and Google Images searches (the original full-size images), " +
      "download YouTube videos and Instagram posts, reels and stories, save media to Mediamake, toggle on-page saver overlays, upload Suno tracks, automate Midjourney, " +
      "and fill DistroKid's new-release form from local folders (one tab per release; the user clicks Continue, " +
      "then info.json's useMyOriginals and addLyrics let the extension fill in the Mixea and lyrics pages, which the user submits), " +
      "and upload videos to YouTube Studio from local pack folders, switching to the channel info.json names and filling the " +
      "upload form (the user clicks Save, Publish or Schedule), or a Shorts pack's shorts (shorts-pack.json, youtube_bulk_upload_shorts), " +
      "each on the next day with no short on the channel. " +
      "Videos already on a channel: youtube_list_content reads its Shorts, Videos or Live list (and empty days), " +
      "youtube_get_details reads one video, youtube_set_visibility and youtube_move_schedule change its visibility or day, " +
      "youtube_update_details and youtube_set_thumbnail edit it, youtube_fill_drafts fills its Shorts drafts and " +
      "youtube_delete_videos deletes forever (only videos the user named, with confirmed: true). To put a short on a day " +
      "another short has, move that one first (youtube_move_schedule to an empty day), then upload with scheduleAt. " +
      "Comments, captions and posts: youtube_, instagram_ and facebook_ list_comments, post_comment (a comment or a reply), " +
      "edit_comment and delete_comment work as the account signed in to the Chrome profile (YouTube: the channel it uses or " +
      "`channel`; Facebook: the profile or a Page given as `page`); only that account's own comments can be edited or deleted, " +
      "and deletes need confirmed: true after the user said yes to the comment named. Post comments only with text the user " +
      "asked to post. instagram_edit_caption and facebook_edit_post change a post's text (YouTube's description is " +
      "youtube_update_details). instagram_upload and facebook_upload fill the site's own dialog from local files and stop " +
      "before Share/Post unless share: true, which is only for when the user asked for it to be posted. " +
      "Suno: suno_create and suno_cover fill Suno's own Create form and click Create in Browse Hack's Suno tab (each Create " +
      "makes two songs and spends credits; check suno_status and agree batches with the user). If Suno shows a captcha, the user " +
      "clears it in the tab: never try to solve one. Takes are recorded in MediaMake cloud under the channel's project " +
      "(suno_list_generations); downloads are metered by Suno, so suno_download only the keepers, into MediaMake's library inbox. " +
      "Every tool needs the extension signed in to Mediamake; if a tool says it isn't, call sign_in_to_mediamake and tell the " +
      "user to sign in and click Allow in the window that opens. For more than a few Midjourney prompts, use midjourney_batch_start. " +
      "An image given to midjourney_generate has a role, as in midjourney.com's Attachments and Styles menus: editImages (Edit with " +
      "prompt: up to 4 images changed or combined to the prompt's instructions), imagePrompts (Use for inspiration) or styleReferences " +
      "(Extract style, each with a percent when several are mixed); when the user doesn't say which, ask. " +
      "midjourney_repaint opens a brush tab so the user can erase part of an image by hand; tell them to paint and click Repaint, then call midjourney_repaint_status. " +
      "midjourney_explore searches and browses Midjourney's Explore (what the community publishes) with each image's prompt and style codes; " +
      "its refs work as imagePrompts or styleReferences in midjourney_generate, midjourney_explore_styles finds --sref codes, and " +
      "midjourney_explore_download saves picks into the library inbox as references. " +
      "Tripo (3D models): tripo_generate fills Tripo's own create form and clicks Generate, which spends credits; it reads the price " +
      "and balance first and generates nothing until approvedCredits covers the batch, so agree each batch with the user. " +
      "tripo_download saves any model on Tripo, the user's own or the gallery's, any version: the GLB Tripo's viewer shows, or Tripo's " +
      "own Export where Tripo offers it (free for the user's own models their plan exports; a gallery model's Export costs credits). " +
      "reddit_search and reddit_thread read Reddit's posts and comment threads as JSON from a reddit.com tab in the user's Chrome " +
      "(Reddit blocks plain curl), one request at a time; they never return usernames, so quote comments short and anonymous. " +
      "phrasly_humanize rewrites text with Phrasly's AI humanizer (30 to 5,000 words, 1 to 5 drafts) in Browse Hack's Phrasly tab: " +
      "use the phrasly_ tools only when the user explicitly asks to humanize text or to use Phrasly. If Phrasly shows a captcha, " +
      "the answer says needsUser: tell the user to complete it in the Phrasly tab that came forward, then call again. " +
      "Tools act on the user's real browser tabs; most take an optional tabId (see list_tabs) and default to the active tab. " +
      "Downloads land in the browser's Downloads folder. When MediaMake's media library is set up (~/.mediamake/config.json), " +
      "YouTube, Instagram, Pinterest, Google Images, Midjourney and Tripo downloads go to its inbox with a <file>.source.json beside each, and " +
      "YouTube and Instagram media the library already has comes back as alreadyHave instead of downloading again (force skips that check). " +
      "Call get_status first if a tool says the extension isn't connected. " +
      "The extension may be installed in several Chrome profiles (accounts). When two or more are connected, ask the user which " +
      "profile to use for this session before doing anything else (list_profiles shows them), then call use_profile; every tool " +
      "then runs in that profile only. Never pick a profile on the user's behalf. Name each profile to the user by its Google " +
      "account email (plus its name, if it has one), never by number alone: users don't know their profile numbers. " +
      "Browse Hack keeps itself and its Chrome extension up to date; when the user asks to update Browse Hack, or which " +
      "version they have, call update_browse_hack."
  }
)

const tabId = z.number().int().optional().describe("Browser tab id from list_tabs. Defaults to the active tab.")
const tags = z.array(z.string()).optional().describe("Mediamake tags. Defaults to the tags in the extension's Settings.")
const downloadFolder = (fallback: string) =>
  z.string().optional().describe(`Subfolder of Downloads (a path inside ~/Downloads works too). Default: ${fallback}`)
const force = z.boolean().optional().describe("Download even when MediaMake's media library already has it")

type Shape = Record<string, z.ZodType>
type Params = Record<string, any>

// The first result after a newer MCP was installed says so, once.
const text = (result: unknown) => {
  const notice = updater.notice()
  return [
    { type: "text" as const, text: JSON.stringify(result, null, 2) },
    ...(notice ? [{ type: "text" as const, text: notice }] : [])
  ]
}

function tool(
  name: string,
  description: string,
  inputSchema: Shape,
  method: string,
  options: {
    readOnly?: boolean
    destructive?: boolean
    timeoutMs?: number | ((params: Params) => number)
    // Rewrites the tool's arguments into the extension method's params.
    prepare?: (params: Params) => Promise<Params>
  } = {}
) {
  server.registerTool(
    name,
    {
      description,
      inputSchema,
      annotations: {
        readOnlyHint: options.readOnly ?? false,
        destructiveHint: options.destructive ?? false,
        openWorldHint: true
      }
    },
    async (params: Params) => {
      try {
        const timeoutMs =
          typeof options.timeoutMs === "function" ? options.timeoutMs(params) : options.timeoutMs
        const result = await bridge.call(
          method,
          options.prepare ? await options.prepare(params) : params,
          timeoutMs
        )
        return { content: text(result ?? { ok: true }) }
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }]
        }
      }
    }
  )
}

// Tools that run here (reading local files, batches) instead of in the extension.
function localTool(name: string, description: string, inputSchema: Shape, run: (params: Params) => Promise<unknown>, readOnly = false) {
  server.registerTool(
    name,
    {
      description,
      inputSchema,
      annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: true }
    },
    async (params: Params) => {
      try {
        const result = await run(params)
        return { content: text(result) }
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }]
        }
      }
    }
  )
}

// --- Status, tabs and settings ---

localTool(
  "get_status",
  "Shows whether the extension is connected, the Chrome profiles it's connected in (with each one's Mediamake sign-in " +
    "and extension version), which one this session uses, and Browse Hack's versions: the MCP this session runs, the " +
    "one installed for the next session, the live ones, and the release notes of the last update.",
  {},
  async () => {
    const status = await bridge.call("bridge.status").catch((error: Error) => ({ error: error.message }))
    return { ...(status as object), updates: updater.summary() }
  },
  true
)
localTool(
  "update_browse_hack",
  "Checks now for a newer Browse Hack MCP (MediaMake catalog) and Chrome extension (GitHub Releases) and installs " +
    "them: the MCP for the next Claude session, the extension into its folder, then reloads it in each Chrome profile " +
    "that loads it from there. Returns the versions before and after and the release notes. Browse Hack also does this " +
    "by itself every few hours; autoUpdate turns that on or off. While the extension is busy (downloads, other " +
    "Claude calls) its reload waits; reloadBusy reloads it anyway, only when the user says so. A Chrome profile that " +
    "runs a build from a git checkout is never overwritten: its profile entry has update.commands to pull and rebuild " +
    "it; run them only if the user agrees, then call this again to reload Chrome on the new build.",
  {
    reloadBusy: z.boolean().optional().describe("Reload the extension even while it's busy"),
    autoUpdate: z.boolean().optional().describe("Turn automatic updates on or off (saved in ~/.mediamake/config.json)")
  },
  async ({ reloadBusy, autoUpdate }) => {
    if (typeof autoUpdate === "boolean") updater.setAutoUpdate(autoUpdate)
    const before = updater.summary()
    const after = updater.summary(await updater.check({ force: true, reloadBusy }))
    return {
      ...after,
      before: { mcp: before.mcp.installedVersion, extension: before.extension.installedVersion }
    }
  }
)
tool(
  "list_profiles",
  "Lists the Chrome profiles the extension is connected in: Google account email, name, open tab count and active tab. " +
    "Show these to the user by email when asking which profile to use, never by number alone.",
  {},
  "bridge.profiles",
  { readOnly: true }
)
tool(
  "use_profile",
  "Makes every tool in this session run in one Chrome profile. Call it with the profile the user chose; " +
    "needed whenever the extension is connected in two or more profiles.",
  {
    profile: z
      .union([z.string(), z.number().int()])
      .describe("The profile's email (preferred), name, id or number, as shown by list_profiles")
  },
  "bridge.useProfile"
)
tool(
  "list_tabs",
  "Lists the open browser tabs (id, url, title, active) of this session's Chrome profile so other tools can target one.",
  { urlPattern: z.string().optional().describe('Chrome match pattern, e.g. "*://*.pinterest.com/*"') },
  "tabs.list",
  { readOnly: true }
)
tool(
  "open_tab",
  "Opens a URL in a new browser tab and waits for it to load. Returns the tab, including its id. " +
    "Close it with close_tabs when you're done with it (e.g. a research tab once its Pinterest session is stopped).",
  {
    url: z.string().url(),
    active: z.boolean().optional().describe("Focus the new tab (default true)."),
    waitForLoad: z.boolean().optional().describe("Wait until the page has loaded (default true).")
  },
  "tabs.open"
)
tool(
  "close_tabs",
  "Closes browser tabs that open_tab opened, e.g. research tabs you're done with. Only those: the user's own tabs and " +
    "the tabs Browse Hack keeps for its own work (Suno, YouTube Studio, DistroKid, Midjourney) are never closed, and come " +
    "back under notClosed with the reason. A Pinterest bulk session running in a tab is stopped first (its _session.json " +
    "is written). Needs Browse Hack 0.18.0.",
  { tabIds: z.array(z.number().int()).min(1).describe("Ids of tabs opened with open_tab (see list_tabs)") },
  "tabs.close",
  { destructive: true, timeoutMs: 180_000 }
)
tool(
  "sign_in_to_mediamake",
  "Opens Mediamake's sign-in window in Chrome and waits (up to 10 minutes) for the user to sign in and click Allow. " +
    "Every other tool needs the extension signed in. Tell the user to look for the window before calling it. " +
    "Returns the account it signed in as. Already signed in: returns that, unless force is true (to switch accounts).",
  { force: z.boolean().optional().describe("Sign in again even when already signed in") },
  "auth.signIn",
  { timeoutMs: 10 * 60_000 }
)
tool(
  "get_settings",
  "Reads the extension's settings: the Mediamake URL and account it's signed in to (and whether by sign-in or API key), default tags and default project.",
  {},
  "settings.get",
  { readOnly: true }
)
tool(
  "update_settings",
  "Changes the extension's default tags and default Mediamake project. Only the fields you pass are changed. " +
    "Signing in, API keys and the Mediamake URL are changed by the user in the popup.",
  {
    tags: z.string().optional().describe("Comma-separated default tags"),
    selectedProjectId: z.string().optional().describe("Default Mediamake project id (see list_projects)")
  },
  "settings.update"
)
tool("list_projects", "Lists the Mediamake projects the API key can see.", {}, "projects.list", {
  readOnly: true
})

// --- Mediamake ---

tool(
  "save_media_to_mediamake",
  "Saves an image or video URL to Mediamake (same as the on-page Save button), optionally with AI analysis.",
  {
    sourceUrl: z.string().url().describe("Direct URL of the image or video file"),
    contentType: z.enum(["image", "video"]).optional(),
    mimeType: z.string().optional().describe('e.g. "image/jpeg", "video/mp4"'),
    fileName: z.string().optional(),
    pageUrl: z.string().optional().describe("Page the media was found on"),
    alt: z.string().optional(),
    tags,
    projectId: z.string().optional().describe("Used only when no default project is set in Settings"),
    analyzeImage: z.boolean().optional(),
    generateDescription: z.boolean().optional(),
    generateKeywords: z.boolean().optional()
  },
  "mediamake.save"
)

// --- Pinterest ---

localTool(
  "pinterest_bulk_start",
  "Starts bulk-downloading every pin image (and video) shown in a Pinterest tab. The session keeps saving new pins as the tab " +
    "is scrolled or navigated (pages already visited are skipped) until pinterest_bulk_stop. Scroll or navigate the tab to collect more. " +
    "With MediaMake's media library set up, pins the library already has are skipped, and stopping writes _session.json " +
    "into the folder: every page visited (with its search) and every pin saved or skipped, with the search it came from.",
  {
    tabId: tabId.describe("Pinterest tab id. Defaults to the active tab if it's Pinterest, else the first Pinterest tab."),
    destination: z.enum(["browser", "mediamake"]).default("browser").describe("Browser downloads folder or Mediamake upload"),
    folder: downloadFolder(
      'the library inbox\'s pinterest/<YYYY-MM-DD>-<search> (e.g. "_INBOX/pinterest/2026-11-02-luffy-gear-5"), else "pinterest-YYYY-MM-DD"'
    ),
    includeVideos: z.boolean().optional().describe("Also download video pins (default true)"),
    videoFolder: z.string().optional().describe('Subfolder for videos (default "<folder>/videos")'),
    tags,
    perPageLimit: z.number().int().min(0).optional().describe("Max images, and separately videos, per page; 0 = no limit"),
    force
  },
  (params) => startPinterestBulk(bridge, params)
)
tool(
  "pinterest_bulk_stop",
  "Stops the bulk download session in a Pinterest tab, once its downloads still running are done, and returns what it " +
    "saved. With MediaMake's media library set up, also the path of the session's _session.json. Stop every session " +
    "you're done with: a stopped session keeps only its counts, while one left running holds its list of the library's " +
    "pins in Chrome's storage, and too many of those stop new sessions from starting.",
  {
    tabId,
    closeTab: z
      .boolean()
      .optional()
      .describe(
        "Also close the tab once stopped, if open_tab opened it (the user's own tabs stay open). Needs Browse Hack 0.18.0."
      )
  },
  "pinterest.bulkStop",
  { timeoutMs: 120_000 }
)
tool(
  "pinterest_bulk_status",
  "Shows bulk download sessions: saved images and videos, queued, failed, pages visited.",
  { tabId: z.number().int().optional().describe("Only this tab's session") },
  "pinterest.bulkStatus",
  { readOnly: true }
)

// --- Google Images ---

localTool(
  "google_images_bulk_start",
  "Bulk-downloads the full-size original images behind a Google Images search (not Google's thumbnails), in the order " +
    "Google shows them. Pass a query to open the search in a new background tab, or use a Google Images tab that's open " +
    "(google.com/search?...&udm=2). The session runs in that tab on its own: it reads each result's original image " +
    "address and size from Google's own data, clicks Google's More results when it needs more, skips results smaller " +
    "than minWidth x minHeight, duplicates and images that fail to download (a page instead of an image, a timeout), " +
    "and stops once count images are saved or Google has no more. Follow it with google_images_bulk_status. " +
    "With MediaMake's media library set up, images go to the library inbox's google-images/<YYYY-MM-DD>-<search>, each " +
    "with a <file>.source.json (the image address as ref, the page it is on, its title and the search), and images the " +
    "library already has are skipped. If Google shows its unusual-traffic check, the session stops: the user clears it " +
    "in the tab; never try to solve it.",
  {
    query: z.string().optional().describe("What to search Google Images for. Opens a new background tab (close it with close_tabs or closeTab when done)."),
    tabId: tabId.describe(
      "A Google Images tab to use instead (with query: searched again in that tab). Defaults to the active tab if it's a Google Images search, else the first one open."
    ),
    count: z.number().int().min(1).max(1000).optional().describe("How many images to save (default 50)"),
    minWidth: z.number().int().min(0).optional().describe("Skip results narrower than this, in pixels (Google's own size for the original)"),
    minHeight: z.number().int().min(0).optional().describe("Skip results shorter than this, in pixels"),
    largeOnly: z.boolean().optional().describe("With query: use Google's Size: Large filter"),
    active: z.boolean().optional().describe("With query: open the tab in front (default false: a background tab)"),
    destination: z.enum(["browser", "mediamake"]).default("browser").describe("Browser downloads folder or Mediamake upload"),
    folder: downloadFolder(
      'the library inbox\'s google-images/<YYYY-MM-DD>-<search> (e.g. "_INBOX/google-images/2026-11-11-studio-ghibli-forest"), else "google-images/<YYYY-MM-DD>-<search>"'
    ),
    tags,
    force: z.boolean().optional().describe("Download images even when MediaMake's media library already has them")
  },
  (params) => startGoogleImagesBulk(bridge, params)
)
tool(
  "google_images_bulk_status",
  "Shows Google Images bulk sessions: the search, folder, count asked for, saved, queued, failed (with the last error), " +
    "too small, duplicates, skipped because the library has them, results read, and endReason once it has ended.",
  { tabId: z.number().int().optional().describe("Only this tab's session") },
  "googleImages.bulkStatus",
  { readOnly: true }
)
tool(
  "google_images_bulk_stop",
  "Stops the Google Images bulk session in a tab, once its downloads still running are done, and returns what it saved. " +
    "A session also stops on its own when it has saved count images or Google has no more results.",
  {
    tabId,
    closeTab: z
      .boolean()
      .optional()
      .describe("Also close the tab once stopped, if open_tab or google_images_bulk_start's query opened it (the user's own tabs stay open)")
  },
  "googleImages.bulkStop",
  { timeoutMs: 120_000 }
)

tool(
  "pinterest_analyze_image",
  "Runs Mediamake AI analysis on an image (description, keywords, art style) without saving it.",
  {
    imageUrl: z.string().url(),
    pageUrl: z.string().optional(),
    imageAlt: z.string().optional(),
    prompt: z.string().optional().describe("Extra instructions for the analysis"),
    tags
  },
  "pinterest.analyzeImage",
  { timeoutMs: 180_000 }
)
tool(
  "pinterest_save_analysis",
  "Stores an image analysis in Mediamake (shows up in the extension's Pinterest tab).",
  {
    imageUrl: z.string().url(),
    pageUrl: z.string(),
    imageAlt: z.string().optional(),
    description: z.string(),
    keywords: z.array(z.string()).optional(),
    artStyle: z.array(z.string()).optional(),
    audienceKeywords: z.array(z.string()).optional()
  },
  "pinterest.saveAnalysis"
)
tool(
  "pinterest_list_analyses",
  "Lists saved Pinterest image analyses from Mediamake.",
  { limit: z.number().int().positive().optional(), offset: z.number().int().min(0).optional() },
  "pinterest.listAnalyses",
  { readOnly: true }
)

// --- YouTube ---

const youtubeTarget = {
  url: z.string().optional().describe("YouTube video URL (watch, shorts, youtu.be, live replay)"),
  tabId: z.number().int().optional().describe("A tab playing the video, instead of url")
}

tool(
  "youtube_get_video",
  "Reads a YouTube video's title, channel, length and the download options for each mode " +
    '("both" = MP4 with sound, "video" = picture only, "audio" = sound only), best first.',
  youtubeTarget,
  "youtube.getVideo",
  { readOnly: true, timeoutMs: 90_000 }
)
localTool(
  "youtube_download",
  "Downloads a YouTube video to the browser's Downloads folder (MediaMake's media library inbox when it's set up, with a " +
    "<file>.source.json beside the video). Runs in the background; check youtube_list_downloads for progress and the saved " +
    "file's path. If the library already has the video, nothing is downloaded and alreadyHave gives its path; a maxHeight " +
    "above the library copy's height, or force, downloads it anyway.",
  {
    ...youtubeTarget,
    mode: z.enum(["both", "video", "audio"]).optional().describe('Default "both" (MP4 with sound)'),
    optionId: z.string().optional().describe("Exact option id from youtube_get_video. Default: best quality"),
    maxHeight: z.number().int().positive().optional().describe("Best option at or below this height, e.g. 1080"),
    folder: downloadFolder('the library inbox\'s youtube folder (e.g. "_INBOX/youtube"), else Downloads itself'),
    fileName: z
      .string()
      .optional()
      .describe("File name without the extension, replacing a file of that name. Default: the title and quality"),
    force
  },
  (params) => youtubeDownload(bridge, params)
)
tool(
  "youtube_list_downloads",
  "Lists YouTube downloads with status (downloading, merging, saving, done, error, cancelled), bytes received and, once done, the file's path.",
  {},
  "youtube.listDownloads",
  { readOnly: true }
)
tool("youtube_cancel_download", "Cancels a running YouTube download.", { jobId: z.string() }, "youtube.cancelDownload", {
  destructive: true
})
tool("youtube_clear_finished", "Clears finished downloads from the list (files stay on disk).", {}, "youtube.clearFinished")

// --- Instagram ---

const instagramTarget = {
  url: z.string().optional().describe("Instagram post, reel or story URL (story links need the item id; highlights aren't supported)"),
  tabId: z.number().int().optional().describe("A tab showing the post, instead of url. Default: the active tab")
}

tool(
  "instagram_get_post",
  "Reads an Instagram post, reel or story: author, caption and each photo or video in it (numbered from 1 for carousels). " +
    "Uses the user's logged-in Instagram session from any instagram.com tab; one opens in the background if none is open.",
  instagramTarget,
  "instagram.getPost",
  { readOnly: true, timeoutMs: 60_000 }
)
localTool(
  "instagram_download",
  "Downloads the photos and videos of an Instagram post, reel or story to the browser's Downloads folder at full size " +
    "(MediaMake's media library inbox when it's set up, with a <file>.source.json beside each), and returns each saved " +
    "file's path. Waits until the files are saved. Items the library already has aren't downloaded again: they come " +
    "back in alreadyHave with their paths (force downloads them anyway).",
  {
    ...instagramTarget,
    items: z
      .array(z.number().int().positive())
      .optional()
      .describe("Item numbers from instagram_get_post to save, e.g. [2]. Default: every item"),
    folder: downloadFolder('the library inbox\'s instagram folder (e.g. "_INBOX/instagram"), else Downloads itself'),
    fileName: z
      .string()
      .optional()
      .describe(
        'File name without the extension, replacing a file of that name; carousels add " - <item number>". ' +
          'Default: "<username> - <post code>"'
      ),
    force
  },
  (params) => instagramDownload(bridge, params)
)

// --- Saver overlays ---

const saverTarget = {
  tabId,
  url: z.string().optional().describe("Page URL to check instead of a tab (window scope then unavailable)")
}

tool(
  "saver_get",
  "Shows which on-page overlays (Save button, AI analyse, download buttons, Suno buttons) are on for a tab, and the rules involved.",
  saverTarget,
  "saver.get",
  { readOnly: true }
)
tool(
  "saver_set",
  "Turns an on-page overlay on or off. The narrowest rule wins: page > site > window > everywhere.",
  {
    ...saverTarget,
    feature: z.enum(["all", "save", "ai", "youtube", "suno"]).describe('"all" is the master switch for every overlay'),
    scope: z.enum(["page", "site", "window", "all"]).describe('"all" means everywhere'),
    enabled: z.boolean()
  },
  "saver.set"
)
tool(
  "saver_remove_rule",
  "Removes one overlay rule (as listed by saver_get).",
  {
    feature: z.enum(["all", "save", "ai", "youtube", "suno"]),
    scope: z.enum(["page", "site", "window", "all"]),
    key: z.string()
  },
  "saver.removeRule",
  { destructive: true }
)
tool("saver_reset", "Removes every overlay rule, so all overlays are on everywhere.", {}, "saver.reset", {
  destructive: true
})

// --- Suno ---

const songFields = {
  lyrics: z.string().optional().describe("Lyrics, with [Verse] / [Chorus] tags on their own lines. Leave out for a cover to keep the song's"),
  instrumental: z.boolean().optional().describe("No vocals (the lyrics box is left empty, or [Instrumental] for a cover)"),
  styles: z.string().optional().describe("Suno's Styles box (up to 1000 characters): genre, mood, instruments, vocals"),
  excludeStyles: z.string().optional().describe("Styles to keep out, comma-separated"),
  title: z.string().optional().describe("Song title (up to 100 characters)"),
  model: z
    .string()
    .optional()
    .describe(
      `Model as Suno's menu names it: "v6", "v6-wild" or "v6-mini" (suno_status lists them). Browse Hack picks it, reads the form ` +
        `back and clicks Create only when the form shows it; the finished songs are checked against it too. Default: the form's current one`
    ),
  vocalGender: z.enum(["male", "female"]).optional(),
  weirdness: z.number().min(0).max(100).optional().describe("0-100; the form's default is 50"),
  styleInfluence: z.number().min(0).max(100).optional().describe("0-100; how closely to follow the styles"),
  audioInfluence: z.number().min(0).max(100).optional().describe("0-100; covers only: how close to the source audio"),
  variety: z.number().int().min(0).max(5).optional().describe("The Variety slider's step (1 = Normal)"),
  maxMode: z.boolean().optional().describe("Max Mode (costs more credits)"),
  workspace: z.string().optional().describe("Suno workspace: id or name. Default: the channel's (Browse Hack's Suno tab links them), else Suno's current one"),
  channel: z.string().optional().describe("MediaMake channel (library channel id, e.g. animemusiczone): the songs are recorded under its project and download to its inbox folder"),
  set: z.string().optional().describe("Folder for the downloads under _INBOX/suno/<channel>/. Default: from the song's title"),
  wait: z.boolean().optional().describe("Wait for the songs to finish (default true, up to timeoutMs). False returns the new song ids at once"),
  timeoutMs: z.number().int().min(0).max(1_800_000).optional().describe("How long to wait for the songs (default 360000)"),
  download: z
    .enum(["none", "keepers", "all"])
    .optional()
    .describe('"keepers" (default) and "none" download nothing now: listen first, then suno_download the keepers. "all" downloads every finished take (each uses a Suno download)'),
  waitForUserMs: z
    .number()
    .int()
    .min(0)
    .max(1_800_000)
    .optional()
    .describe("If Suno shows a captcha, how long to wait for the user to clear it in the tab (default 300000)")
}

localTool(
  "suno_status",
  "Shows the Suno account in this Chrome profile (plan, credits left, downloads left this month, models, upload limits), " +
    "MediaMake's channels with the Suno workspace and MediaMake project each is linked to, and the library inbox songs download to. " +
    "Call it first: credits and downloads are spent by the other suno_ tools.",
  {},
  () => sunoStatus(bridge),
  true
)
tool("suno_list_workspaces", "Lists the Suno workspaces (Suno's folders): id, name and song count.", {}, "suno.workspaces", {
  readOnly: true,
  timeoutMs: 120_000
})
localTool(
  "suno_list_songs",
  "Lists songs in Suno, newest first: in a workspace or a channel's workspace, optionally matching a search. Each comes with " +
    "its styles, lyrics, model and settings, parent (for covers and extensions) and link. Pass nextCursor back as cursor for more.",
  {
    workspace: z.string().optional().describe("Workspace id or name"),
    channel: z.string().optional().describe("A MediaMake channel: its linked workspace"),
    search: z.string().optional(),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional().describe("Default 20")
  },
  (params) => listSongs(bridge, params as any),
  true
)
tool(
  "suno_get_songs",
  "Reads Suno songs by id or link: status (complete when done), title, styles, lyrics, model and settings, parent, workspace.",
  { ids: z.array(z.string()).min(1).max(100).describe("Song ids or suno.com/song links") },
  "suno.clips",
  {
    readOnly: true,
    timeoutMs: 120_000,
    prepare: async ({ ids }) => ({ ids: (ids as string[]).map((id) => clipIdOf(id) ?? id) })
  }
)
localTool(
  "suno_create",
  "Makes a song on Suno: fills Suno's own Create form (Advanced) in Browse Hack's Suno tab with the lyrics, styles and settings " +
    "and clicks Create, which makes two songs and spends the account's credits. Ask the user before making more than a few. " +
    "If Suno shows a captcha, the tab comes forward and the user clears it; never try to solve one. Waits for the songs and " +
    "records both takes in MediaMake cloud under the channel's project. Nothing downloads unless download is \"all\": listen, " +
    "then suno_download the keepers.",
  songFields,
  (params) => createSongs(bridge, params as any)
)
localTool(
  "suno_cover",
  "Makes a cover (or an extension, mashup, sample or inspiration) of a song with Suno's own Remix tools and clicks Create " +
    "(two songs, spends credits). from is a Suno song (id or link); a MediaMake library item id (its SHA-256, from `media find`), " +
    "which covers the Suno song it came from or else uploads the file; or an audio file's absolute path, which is uploaded to Suno. " +
    "Uploading needs rightsConfirmed: true once the user has said they own or license the audio, and Suno rejects uploads that " +
    "match copyrighted music. Leave lyrics and styles out to keep the source's. Waits and records like suno_create.",
  {
    from: z.string().describe("Suno song id or link, MediaMake library item id, or an absolute path to an audio file"),
    kind: z.enum(["cover", "extend", "mashup", "sample", "inspo"]).optional().describe('Default "cover"'),
    extendFrom: z.number().min(0).optional().describe("extend: where to continue from, in seconds"),
    rightsConfirmed: z.boolean().optional().describe("The user owns or licenses this audio (needed to upload a file)"),
    ...songFields
  },
  (params) => coverSong(bridge, params as any)
)
localTool(
  "suno_download",
  "Downloads Suno songs into MediaMake's media library inbox (_INBOX/suno/<channel>/<set>/<Title> [<id>].mp3) with a " +
    "<file>.source.json holding the styles, lyrics, model, settings and parent, by clicking each song's own Download on suno.com. " +
    "A song's first download uses one of the account's monthly downloads (suno_status shows how many are left), so download " +
    "only the keepers; a song downloaded before, in any format, downloads again for free. " +
    "Songs the library already has come back in alreadyHave (force downloads them again). Marks them keepers in MediaMake cloud.",
  {
    ids: z.array(z.string()).min(1).max(20).describe("Song ids or links"),
    channel: z.string().optional().describe("MediaMake channel. Default: the one linked to the song's workspace"),
    set: z.string().optional().describe("Folder under the channel. Default: from the song's title"),
    format: z.enum(["mp3", "wav"]).optional().describe("Default: Browse Hack's Suno setting (mp3)"),
    force: z.boolean().optional()
  },
  (params) => downloadSongs(bridge, params as any)
)
tool(
  "suno_list_generations",
  "Searches a channel's Suno takes recorded in MediaMake cloud (every song made through Browse Hack, by anyone on the channel's " +
    "project): by text in the title, styles or lyrics, by rating, model or kind, or the covers of one song (parentRef). " +
    "Use it before writing new prompts, to reuse what worked and avoid repeats.",
  {
    channel: z.string().optional().describe("MediaMake channel (its linked project)"),
    projectId: z.string().optional().describe("Or the MediaMake project id"),
    q: z.string().optional(),
    rating: z.enum(["keeper", "maybe", "reject"]).optional(),
    model: z.string().optional(),
    kind: z.string().optional().describe("create, cover, extend, remaster, reuse or upload"),
    parentRef: z.string().optional().describe("Covers and extensions of this song id"),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().optional()
  },
  "suno.listGenerations",
  { readOnly: true, timeoutMs: 60_000 }
)
localTool(
  "suno_rate",
  "Rates Suno takes in MediaMake cloud: keeper, maybe or reject, with an optional note and the production it was used in. " +
    "With download: true, keepers are also downloaded into the library inbox (uses Suno downloads).",
  {
    ids: z.array(z.string()).min(1).max(50),
    rating: z.enum(["keeper", "maybe", "reject"]).optional(),
    note: z.string().optional(),
    usedIn: z.string().optional().describe("A MediaMake production slug it was used in"),
    download: z.boolean().optional(),
    channel: z.string().optional(),
    set: z.string().optional()
  },
  (params) => rateSongs(bridge, params as any)
)
tool(
  "suno_list_presets",
  "Lists a channel's saved Suno styles (name, styles, exclude styles, settings), kept in MediaMake cloud for the whole team.",
  { channel: z.string().optional(), projectId: z.string().optional() },
  "suno.presets",
  { readOnly: true, timeoutMs: 60_000 }
)
tool(
  "suno_save_preset",
  "Saves a named Suno style for a channel in MediaMake cloud, so the team and the Variations button on suno.com can reuse it.",
  {
    channel: z.string().optional(),
    projectId: z.string().optional(),
    preset: z.object({
      name: z.string().min(1),
      styles: z.string().max(1000),
      excludeStyles: z.string().max(1000).optional(),
      model: z.string().optional(),
      settings: z.record(z.string(), z.unknown()).optional()
    })
  },
  "suno.savePreset",
  { timeoutMs: 60_000 }
)

const sunoJob = z.object({
  name: z.string().describe('Unique in the batch, e.g. "goten-metal-1"'),
  mode: z.enum(["create", "cover", "extend", "mashup", "sample", "inspo"]).optional().describe('Default "create"'),
  from: z.string().optional().describe("For a cover or extension: a Suno song, a library item id or an audio file"),
  extendFrom: z.number().optional(),
  rightsConfirmed: z.boolean().optional(),
  ...songFields
})

localTool(
  "suno_batch_start",
  "Runs many Suno songs or covers in the background with one call: one Create at a time in Browse Hack's Suno tab, a few " +
    "in Suno at once, each recorded in MediaMake cloud (and downloaded with download: \"all\"). Each job's model is read " +
    "back from the form before Create and from the songs after; a job made on another model fails. Every job spends credits: " +
    "agree the list with the user first. Pauses when Suno shows a captcha (the user clears it in the tab) or credits fall " +
    "under minCredits. Starting it again on the same folder resumes it and adds new jobs.",
  {
    folder: z.string().describe("Absolute path of the batch folder: state.json and run.log go here"),
    jobs: z.array(sunoJob).optional(),
    jobsFile: z.string().optional().describe("JSON file with the jobs: an array or { jobs: [...] }"),
    channel: z.string().optional().describe("Default channel for every job"),
    workspace: z.string().optional().describe("Default Suno workspace for every job"),
    download: z.enum(["none", "all"]).optional().describe('Default "none"'),
    concurrency: z.number().int().min(1).max(5).optional().describe("Songs in Suno at once (default 2)"),
    minCredits: z.number().int().min(0).optional().describe("Pause under this many credits (default 200)"),
    retryFailed: z.boolean().optional()
  },
  (params) => startSunoBatch(bridge, params as any)
)
localTool(
  "suno_batch_status",
  "Shows a Suno batch: jobs to do, in Suno, done and failed, the song ids, what it's waiting for, recent errors. waitMs waits for it to finish first.",
  {
    folder: z.string(),
    waitMs: z.number().int().min(0).max(600_000).optional(),
    details: z.boolean().optional()
  },
  (params) => sunoBatchStatus(bridge, params as any),
  true
)
localTool(
  "suno_batch_pause",
  "Pauses a Suno batch: no new songs are sent; the ones in Suno finish and are recorded. Resume with suno_batch_start on the same folder.",
  { folder: z.string() },
  async (params) => pauseSunoBatch(bridge, params as any)
)

tool(
  "suno_upload_track",
  "Sends a Suno track to Mediamake for transcription. Without audioUrl, uses the track open in the suno.com tab.",
  {
    audioUrl: z.string().optional(),
    title: z.string().optional(),
    lyrics: z.string().optional(),
    tags,
    language: z.string().optional().describe('Default "en"')
  },
  "suno.uploadTrack"
)

// --- Tripo (3D models) ---

localTool(
  "tripo_status",
  "Shows the Tripo (studio.tripo3d.ai) account in this Chrome profile: signed in, plan, credits left (and when some expire), " +
    "the Free plan's monthly exports left, which model versions Tripo exports only to paying members, and the current and " +
    "recent generate jobs with their progress. " +
    "Call it first: tripo_generate and gallery exports spend credits.",
  {},
  () => tripoStatus(bridge),
  true
)
tool(
  "tripo_list_models",
  "Lists the user's own Tripo models (the workspace's Assets), newest first: id, title, model version (H3.1…), prompt, " +
    "generation settings (T-pose, texture, PBR…), link, and how tripo_download would save each (download.route: Tripo's " +
    "Export or the viewer's copy; download.export when Tripo's Export is the other way). Pass nextOffset back as offset for more.",
  {
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(20).optional().describe("Default 20")
  },
  "tripo.myModels",
  { readOnly: true, timeoutMs: 120_000 }
)
tool(
  "tripo_search_gallery",
  "Searches Tripo's community gallery: id, title, caption, author, likes, link. tripo_download saves any of them. " +
    "Pass nextPageToken back as pageToken for more.",
  {
    query: z.string().describe("What to look for, as in the gallery's search box"),
    pageToken: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional().describe("Default 20")
  },
  "tripo.search",
  { readOnly: true, timeoutMs: 120_000 }
)
localTool(
  "tripo_download",
  "Downloads Tripo models (GLB) and their preview pictures into MediaMake's library inbox (_INBOX/tripo/<title>-<id>.glb) " +
    "with a <file>.source.json holding the page, author, prompt, model version, settings, how it was saved and licence. " +
    "Any model on Tripo, the user's own or the gallery's, any version (H3.1, P2.0…). via \"auto\" (default) takes Tripo's " +
    "own Export when it costs nothing (the user's own models their plan exports: the full-quality file), else the GLB " +
    "Tripo's viewer shows (meshopt-compressed, free). via \"export\" asks for Tripo's Export where Tripo offers it: a " +
    "gallery model's costs Tripo credits (usually 5), so ask the user and pass approvedCredits for the batch. Models the " +
    "library already has come back as alreadyHave (force downloads again). " +
    "If Tripo shows a captcha, the tab comes forward and the user clears it; never try to solve one.",
  {
    ids: z.array(z.string()).min(1).max(20).describe("Tripo model ids or studio.tripo3d.ai model links"),
    via: z
      .enum(["auto", "viewer", "export"])
      .optional()
      .describe('"auto" (default): Tripo\'s Export when free, else the viewer\'s GLB. "viewer": the viewer\'s GLB. "export": Tripo\'s Export'),
    approvedCredits: z.number().int().min(0).optional().describe("Credits the user agreed Tripo may charge for this batch's exports. Default 0"),
    preview: z.boolean().optional().describe("Also save the preview picture (default true)"),
    folder: downloadFolder("the library inbox's tripo folder"),
    force
  },
  (params) => downloadModels(bridge, params as any)
)
localTool(
  "tripo_generate",
  "Makes 3D models on Tripo: fills Tripo's own create form in Browse Hack's Tripo tab (text or image to 3D, model version, " +
    "T-pose, Geometry & Texture, privacy) and clicks Generate, which spends the account's credits (H3.1 was 55 a model). " +
    "It reads the balance and the price Tripo's Generate button shows first, and refuses when credits are short. Spending " +
    "needs the user's OK on each batch: without approvedCredits (or with less than the total) nothing is generated and it " +
    "returns the price per model and the total to ask the user about. Characters to rig and animate: tPose true (without " +
    "it Tripo may leave out the hands). Waits for each model (Tripo takes 4 to 15 minutes; one at a time on the Free plan) " +
    "and returns it; download: true then saves it like tripo_download. If Tripo shows a captcha, the tab comes forward and " +
    "the user clears it; never try to solve one.",
  {
    prompt: z.string().max(1000).optional().describe("Text to 3D: what to make (up to 1000 characters)"),
    image: z.string().optional().describe("Image to 3D: an absolute path or URL of a JPG, PNG or WebP"),
    model: z.string().optional().describe('Tripo model version: "H3.1" (best), "H3.0", "H2.5". Default: what the form shows'),
    tPose: z.boolean().optional().describe("Text mode: a character in a T-pose, for rigging"),
    texture: z.boolean().optional(),
    textureQuality: z.enum(["2K", "4K", "8K"]).optional().describe("8K is for members"),
    pbr: z.boolean().optional(),
    removeLighting: z.boolean().optional().describe("Remove baked lighting from the texture"),
    topology: z.enum(["quad", "triangle"]).optional(),
    privacy: z.enum(["public", "private"]).optional().describe("Private is for members; Free-plan models are public"),
    count: z.number().int().min(1).max(MAX_GENERATE).optional().describe("Models to make with these settings, one after another. Default 1"),
    approvedCredits: z.number().int().min(0).optional().describe("Credits the user agreed to spend on this batch"),
    wait: z.boolean().optional().describe("Wait for the model to finish (default true)"),
    waitMinutes: z.number().int().min(1).max(60).optional().describe("How long to wait for each model (default 20)"),
    download: z.boolean().optional().describe("Save each finished model into the library inbox")
  },
  (params) => generateModels(bridge, params as any)
)
tool(
  "tripo_job_status",
  "Shows a Tripo generate job's progress by its model (project) id or link: status, percent, seconds left, and the model once it's finished.",
  { id: z.string().describe("The model's id or studio.tripo3d.ai/workspace/generate link, from tripo_generate") },
  "tripo.job",
  {
    readOnly: true,
    timeoutMs: 120_000,
    prepare: async ({ id }) => ({ id: modelIdOf(id) ?? id })
  }
)

// --- Midjourney ---

tool(
  "midjourney_submit_prompts",
  "Types prompts into Midjourney (midjourney.com/imagine) one at a time, waiting while Midjourney's queue is full.",
  {
    prompts: z
      .array(z.union([z.string(), z.object({ prompt: z.string(), tag: z.string().optional() })]))
      .min(1)
      .describe("Prompts; an object's tag is the Midjourney folder for that prompt"),
    folderTag: z.string().optional().describe("Midjourney folder for prompts without their own tag"),
    promptSuffix: z.string().optional().describe('Appended to every prompt, e.g. "--ar 16:9 --v 7"'),
    delayMs: z.number().int().positive().optional().describe("Wait between prompts (default 15000)"),
    maxQueueSize: z.number().int().positive().optional().describe("Wait while Midjourney has this many queued jobs (default 8)"),
    useLastImage: z.boolean().optional()
  },
  "midjourney.submitPrompts"
)
tool(
  "midjourney_scrape",
  "Scrapes the generated images and prompts from the open Midjourney tab.",
  {},
  "midjourney.scrape",
  { readOnly: true, timeoutMs: 180_000 }
)
tool("midjourney_queue_size", "Reads how many jobs Midjourney has queued.", {}, "midjourney.queueSize", {
  readOnly: true
})
const queueFilter = {
  limit: z.number().int().positive().optional().describe("Default 10"),
  projectId: z.string().optional().describe("Default: the project in Settings"),
  allProjects: z.boolean().optional()
}
tool(
  "midjourney_list_queue",
  "Lists pending Midjourney requests in the Mediamake queue, highest priority first.",
  queueFilter,
  "midjourney.listQueue",
  { readOnly: true }
)
tool(
  "midjourney_run_queue",
  "Loads pending requests from the Mediamake queue and submits them to Midjourney in order; their status updates in Mediamake.",
  {
    ...queueFilter,
    folderTag: z.string().optional().describe("Folder for requests without one"),
    overwriteQueueFolder: z.boolean().optional().describe("Use folderTag even for requests that have a folder"),
    delayMs: z.number().int().positive().optional(),
    maxQueueSize: z.number().int().positive().optional(),
    useLastImage: z.boolean().optional()
  },
  "midjourney.runQueue"
)
tool(
  "midjourney_load_prompts",
  "Loads a saved prompt set from Mediamake (to pass to midjourney_submit_prompts).",
  { recordId: z.string().optional().describe('Prompt record id; default "random"') },
  "midjourney.loadPrompts",
  { readOnly: true }
)

// --- Midjourney images (API jobs) ---

const image = (what: string) =>
  z
    .string()
    .describe(
      `${what}: an image URL, an absolute local file path (PNG, JPEG, WebP, GIF), or mj:<jobId>#<index> for a Midjourney result`
    )
const jobParams = {
  mode: z.enum(["relaxed", "fast", "turbo"]).optional().describe('GPU speed; default "relaxed"'),
  private: z.boolean().optional().describe("Stealth mode (Pro and Mega plans)"),
  extraFlags: z
    .string()
    .optional()
    .describe('Other Midjourney parameters, e.g. "--raw --stylize 250 --v 8.2"'),
  wait: z.boolean().optional().describe("Wait for the images (default true). False returns the job id right away"),
  timeoutMs: z
    .number()
    .int()
    .min(0)
    .max(1_800_000)
    .optional()
    .describe("How long to wait for the images (default 240000). On timeout, poll midjourney_job_status")
}
const WAIT_MS = 240_000
const jobTimeout = (p: Params) => (p.wait === false ? 0 : (p.timeoutMs ?? WAIT_MS)) + 120_000
const withWait = (p: Params) => ({ ...p, timeoutMs: p.timeoutMs ?? WAIT_MS })

tool(
  "midjourney_outcrop",
  "Outcrops (outpaints) an image with Midjourney: places it in a larger frame of the given aspect ratio and fills the " +
    "empty area to match the prompt, like the Editor's Move + aspect ratio + Submit edit. Returns 4 images.",
  {
    image: image("The image to extend"),
    prompt: z.string().min(1).describe("What the whole image should look like, e.g. \"anime digital art\""),
    aspectRatio: z.string().describe('New frame, e.g. "16:9", "9:16", "1:1", "3:2" (up to 4:1)'),
    anchor: z
      .enum(["center", "left", "right", "top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"])
      .optional()
      .describe("Where the original sits in the new frame (default center); new content fills the other side"),
    scale: z
      .number()
      .min(0.05)
      .max(1)
      .optional()
      .describe("Shrinks the original inside the frame (default 1 = as large as fits). 0.6 adds new content on every side (zoom out)"),
    offsetX: z.number().int().optional().describe("Nudge in frame pixels after anchoring"),
    offsetY: z.number().int().optional(),
    ...jobParams
  },
  "midjourney.outcrop",
  {
    timeoutMs: jobTimeout,
    prepare: async ({ image: source, offsetX, offsetY, ...p }) => ({
      ...withWait(p),
      source: await toSource(source),
      offset: { x: offsetX ?? 0, y: offsetY ?? 0 }
    })
  }
)
tool(
  "midjourney_repaint",
  "Opens a brush on the image in Chrome so the user can erase the parts Midjourney should repaint. Same Editor job as " +
    "midjourney_outcrop (transparent pixels get painted), but the region has to be brushed by hand. Returns immediately " +
    "with sessionId. Tell the user to brush and click Repaint, then call midjourney_repaint_status. You cannot paint the mask.",
  {
    image: image("The image to edit"),
    prompt: z
      .string()
      .min(1)
      .describe("What the finished image should show, including what replaces the brushed area"),
    mode: jobParams.mode,
    private: jobParams.private,
    extraFlags: jobParams.extraFlags
  },
  "midjourney.repaint",
  {
    prepare: async ({ image: source, ...p }) => ({
      ...p,
      source: await toSource(source)
    })
  }
)
tool(
  "midjourney_repaint_status",
  "After midjourney_repaint, waits for the user to click Repaint and then for Midjourney's images. " +
    "Call it only after you have told the user to brush the parts to change.",
  {
    sessionId: z.string().describe("sessionId from midjourney_repaint"),
    wait: z
      .boolean()
      .optional()
      .describe("Wait for the brush and the images (default true). False returns the current state"),
    paintTimeoutMs: z
      .number()
      .int()
      .min(0)
      .max(1_800_000)
      .optional()
      .describe("How long to wait for the user to click Repaint (default 600000). Then timeoutMs applies to the job"),
    timeoutMs: jobParams.timeoutMs
  },
  "midjourney.repaintStatus",
  {
    timeoutMs: (p) =>
      p.wait === false ? 30_000 : (p.paintTimeoutMs ?? 600_000) + (p.timeoutMs ?? WAIT_MS) + 120_000,
    prepare: async (p) => ({
      ...p,
      paintTimeoutMs: p.paintTimeoutMs ?? 600_000,
      timeoutMs: p.timeoutMs ?? WAIT_MS
    })
  }
)
// The images attached to a prompt, by the role each has on midjourney.com (its Attachments and Styles menus).
const styleReference = z.union([
  z.string(),
  z.object({
    ref: z.string().describe("The image (URL, absolute file path or mj:<jobId>#<index>) or numeric sref code"),
    percent: z
      .number()
      .min(0)
      .max(100)
      .optional()
      .describe(
        "This style's slider in a mix of several styles, as the site shows it: 50 is the style as it is (the default), " +
          "100 the strongest (ten times), 0 the weakest (a tenth). Not a share: the percentages needn't add up to 100"
      )
  })
])
const imageRoles = {
  editImages: z
    .array(z.string())
    .max(MAX_EDIT_IMAGES)
    .optional()
    .describe(
      `"Edit with prompt": up to ${MAX_EDIT_IMAGES} images (URLs, absolute file paths or mj:<jobId>#<index>) that Midjourney changes or ` +
        "combines following the prompt's instructions (--edit). Their subjects and characters are kept. The result takes " +
        "the first image's aspect ratio unless the prompt has --ar"
    ),
  imagePrompts: z
    .array(z.string())
    .max(5)
    .optional()
    .describe(
      '"Use for inspiration" (the old image prompts): images whose content, layout and colours guide a new image. ' +
        "URLs, absolute file paths or mj:<jobId>#<index>"
    ),
  imageWeight: z
    .number()
    .min(0)
    .max(3)
    .optional()
    .describe("How much the inspiration images count against the words (--iw): 0 to 3, default 1 (0 to 2 on Niji)"),
  styleReferences: z
    .array(styleReference)
    .max(5)
    .optional()
    .describe(
      '"Extract style" (--sref): images or numeric sref codes whose look to use, never their content. Several are blended; ' +
        'give each a percent to make it count more or less in the mix, e.g. [{"ref": "/a.png", "percent": 80}, {"ref": "/b.png", "percent": 30}]'
    ),
  styleWeight: z
    .number()
    .min(0)
    .max(1000)
    .optional()
    .describe("How strongly the styles, all together, shape the result (--sw): 0 to 1000, default 100"),
  omniReferences: z
    .array(z.string())
    .max(1)
    .optional()
    .describe("A subject or character to put in the image (--oref). V7 only: on V8 and V9 pass it in editImages")
}

tool(
  "midjourney_generate",
  "Creates images on Midjourney's Create page, optionally from your images. Each image has a role, as in the site's " +
    "Attachments and Styles menus: editImages are edited or combined to the prompt's instructions (Edit with prompt, " +
    "up to 4, V8 and V9), imagePrompts guide content and composition (Use for inspiration), and styleReferences set the " +
    "look (Extract style, --sref), each with a percent when several are mixed. The same image can be in more than one " +
    "role, and the roles can be combined. Returns 4 images.",
  {
    prompt: z
      .string()
      .min(1)
      .describe(
        "Text prompt. With editImages, instructions work (\"make the knight ride the horse\"); otherwise describe the " +
          "image you want. Parameters can go here or in extraFlags"
      ),
    ...imageRoles,
    editImage: z.string().optional().describe("One image to edit: the same as editImages with one image"),
    ...jobParams
  },
  "midjourney.generate",
  {
    timeoutMs: jobTimeout,
    prepare: async ({
      imagePrompts,
      imageWeight,
      styleReferences,
      styleWeight,
      omniReferences,
      editImages,
      editImage,
      ...p
    }) => ({
      ...withWait(p),
      ...(await imageParams(bridge, {
        imagePrompts,
        imageWeight,
        styleReferences,
        styleWeight,
        omniReferences,
        editImages,
        editImage
      }))
    })
  }
)
// --- Midjourney result buttons (vary, upscale, pan, zoom) ---

const resultImage = {
  jobId: z
    .string()
    .describe(
      "The finished job: its id, mj:<jobId>#<index>, or a cdn.midjourney.com/<jobId>/0_<index>.png URL. Must be the user's own job"
    ),
  index: z
    .number()
    .int()
    .min(0)
    .max(3)
    .optional()
    .describe("Which image of the grid (0-3). Default: the index in jobId, else 0")
}
const actionParams = {
  mode: jobParams.mode,
  private: jobParams.private,
  wait: jobParams.wait,
  timeoutMs: jobParams.timeoutMs
}
const actionPrompt = z
  .string()
  .optional()
  .describe(
    "Replaces the parent's prompt, like Remix. Include any parameters to keep. Default: the parent's prompt and parameters"
  )
const action = (prepare?: (p: Params) => Params) => ({
  timeoutMs: jobTimeout,
  prepare: async (p: Params) => withWait(prepare ? prepare(p) : p)
})

tool(
  "midjourney_vary",
  "Makes four new variations of one image from a finished Midjourney job, like its Vary (Subtle) or Vary (Strong) button.",
  {
    ...resultImage,
    strength: z.enum(["subtle", "strong"]).optional().describe('Default "subtle": close to the original. "strong" changes more'),
    ...actionParams
  },
  "midjourney.vary",
  action(({ strength, ...p }) => ({ ...p, strong: strength === "strong" }))
)
tool(
  "midjourney_upscale",
  "Upscales one image from a finished Midjourney job to twice its size, like its Upscale (Subtle) or Upscale (Creative) " +
    "button. Returns 1 image. Works for --v 5 to 8.2 and niji 5 to 7 (not --v 8, --hd or --draft images).",
  {
    ...resultImage,
    kind: z
      .enum(["subtle", "creative"])
      .optional()
      .describe('Default "subtle" keeps the image as it is. "creative" adds detail. On --v 5 images, subtle is 2x and creative 4x'),
    ...actionParams
  },
  "midjourney.upscale",
  action()
)
tool(
  "midjourney_pan",
  "Pans one image from a finished Midjourney job: extends it by half its width or height in one direction and fills " +
    "the new area, like its Pan buttons. Returns 4 images. Works for --v 5 to 8.2 and niji 5 to 7 (not --v 8).",
  {
    ...resultImage,
    direction: z.enum(["left", "right", "up", "down"]).describe("Side to add new content to"),
    prompt: actionPrompt,
    ...actionParams
  },
  "midjourney.pan",
  action()
)
tool(
  "midjourney_zoom_out",
  "Zooms out one image from a finished Midjourney job: shrinks it inside a frame of the same shape and fills around " +
    "it, like its Zoom Out buttons. Returns 4 images. Works for --v 5 to 8.2 and niji 5 to 7 (not --v 8). For a new " +
    "aspect ratio or an image that isn't a Midjourney result, use midjourney_outcrop.",
  {
    ...resultImage,
    zoom: z.number().min(1.1).max(2).optional().describe("How far to zoom out: 1.5 (default) or 2, or anything between"),
    prompt: actionPrompt,
    ...actionParams
  },
  "midjourney.zoomOut",
  action()
)
tool(
  "midjourney_job_status",
  "Checks a Midjourney job started by any midjourney_ image tool (outcrop, repaint, generate, vary, upscale, pan, zoom_out); with wait, waits until its images are ready.",
  {
    jobId: z.string(),
    wait: z.boolean().optional(),
    timeoutMs: jobParams.timeoutMs
  },
  "midjourney.jobStatus",
  { readOnly: true, timeoutMs: jobTimeout, prepare: async (p) => (p.wait ? withWait(p) : p) }
)
localTool(
  "distrokid_fill_releases",
  "Fills DistroKid's upload form at https://distrokid.com/new/ from local release folders, one browser tab per folder. " +
    "Each folder needs info.json, at least one .wav/.m4a/.mp3, and a square JPG, PNG, or GIF cover. " +
    "A parent folder works when each child folder has its own info.json. " +
    "Does not click Continue or submit the release form. The user reviews each tab and clicks Continue. " +
    "After that, in the same tab: with useMyOriginals true in info.json, the extension picks Use my originals ($0) on the " +
    "Mixea page; with addLyrics true, it opens Add your lyrics on the Done page, pastes the folder's distrokid_lyrics.md, " +
    "picks the free Basic plan and ticks the DistroKid Lyric Agreement. The user clicks Continue on the Mixea page and Save lyrics. " +
    "When the release reaches DistroKid's Done page, the extension records it with its folder: the pack's last step is then " +
    "distrokid_record_packs, which writes DistroKid's details (link, UPC, ISRC, dates) back into the folder's info.json.",
  {
    folders: z
      .array(z.string())
      .min(1)
      .describe(
        "Absolute paths. Each path is a release folder, or a parent whose immediate child folders each contain info.json."
      ),
    concurrency: z
      .number()
      .int()
      .min(1)
      .max(6)
      .optional()
      .describe("How many DistroKid tabs to fill at the same time. Default 3.")
  },
  ({ folders, concurrency }) => fillDistrokidReleases(bridge, folders, concurrency ?? 3)
)

localTool(
  "distrokid_record_packs",
  "The last step of a DistroKid pack upload: once the user has submitted the release (Continue through to DistroKid's " +
    "Done page), finds that release on DistroKid and writes its DistroKid-only details into the pack's info.json under " +
    "\"distrokid\": link (the release page), albumUuid, upc, uploadDate, releaseDate, recordLabel, status, each track's ISRC " +
    "(and isrc for a single). The release is the one the Done page recorded for that folder (packs filled with " +
    "distrokid_fill_releases), else the newest release on My Music with the same title (version in brackets) and artist. " +
    "Store links come days later: sync those with distrokid_sync_links. Opens DistroKid in a background tab and closes it.",
  {
    folders: z
      .array(z.string())
      .min(1)
      .describe("Absolute paths: release folders with info.json, or a parent whose child folders each have one."),
    album: z
      .string()
      .optional()
      .describe("The release's DistroKid link (…/dashboard/album/?albumuuid=…) or albumuuid, when the title doesn't find it. One folder only.")
  },
  ({ folders, album }) => recordDistrokidPacks(bridge, folders, { album })
)
tool(
  "distrokid_song_details",
  "Downloads DistroKid song details: for each song its DistroKid UPC, release and upload dates, record label, ISRC, store " +
    "links from Delivered to (Spotify, Apple Music, iTunes, Amazon and the rest), plain lyrics, credits, DistroKid link and " +
    "the primary genre from its Apple Music link, and downloads each song's audio with DistroKid's Download button and the release's cover (3000×3000 when DistroKid has it). One release (album), every release of an artist on My Music (artist; " +
    "it clicks Show all releases first), or all. Saves the audio, the cover and one JSON per song in Downloads/DistroKid/<artist>/ " +
    "unless save is false, and returns the songs. WAVs are large: an artist's whole catalogue can take a while and several GB. Reads them in a background tab that is closed when done; about 3 s per release. " +
    "A release whose page fails (too slow to load, tab gone) is read once more in a fresh tab and the run goes on; its error is listed only if that fails too. " +
    "skipExisting leaves out releases whose JSONs are already in Downloads/DistroKid/<artist>/, so a rerun only fetches the rest.",
  {
    album: z.string().optional().describe("A release link (…/dashboard/album/?albumuuid=…) or its albumuuid: that release only."),
    artist: z.string().optional().describe("Every release of this artist, as My Music names it."),
    all: z.boolean().optional().describe("Every release on My Music."),
    lyrics: z.boolean().optional().describe("Read plain lyrics (default true)."),
    credits: z.boolean().optional().describe("Read credits (default true)."),
    genre: z.boolean().optional().describe("Look up the Apple Music genre (default true)."),
    audio: z
      .boolean()
      .optional()
      .describe("Also download each song's audio with DistroKid's Download button (the file as uploaded, usually WAV). Default true; needs save."),
    artwork: z
      .boolean()
      .optional()
      .describe(
        "Also download each release's cover, the largest DistroKid keeps (3000×3000 when it has one), as <release>.<ext> with the extension of the type DistroKid serves (.jpg, or .png for a PNG). Default true; needs save."
      ),
    save: z.boolean().optional().describe("Save files to Downloads (default true). false only returns the details."),
    skipExisting: z
      .boolean()
      .optional()
      .describe(
        "Leave out releases whose song JSONs are already saved in Downloads/DistroKid/<artist>/ (every track's), so a rerun of an artist or all fetches only the rest. Default false."
      )
  },
  "distrokid.details",
  {
    readOnly: true,
    timeoutMs: (p) => (p.album ? 10 * 60_000 : 120 * 60_000),
    prepare: async ({ skipExisting, ...params }) =>
      skipExisting ? { ...params, skip: await savedDistrokidReleases() } : params
  }
)
tool(
  "distrokid_list_releases",
  "Lists the releases on DistroKid's My Music (title, artist, Single or n tracks, albumUuid, link), all of them after " +
    "Show all releases, optionally only one artist's. Reads My Music in a background tab that is closed again.",
  { artist: z.string().optional() },
  "distrokid.releases",
  { readOnly: true, timeoutMs: 120_000 }
)
tool(
  "distrokid_sync_links",
  "Saves a DistroKid release's store links (and its DistroKid link, UPC and dates in the distrokid group; ISRC and release " +
    "date only where the record has none) to the MediaMake Library Songs records linked to it: records whose distrokid " +
    "group (its link) names the release's albumuuid. Same as the Sync links button in the release page's Delivered to " +
    "section. dryRun lists the linked records without saving; ask the user before saving.",
  {
    album: z.string().describe("The release link (…/dashboard/album/?albumuuid=…) or its albumuuid."),
    dryRun: z.boolean().optional()
  },
  "distrokid.syncLinks",
  { timeoutMs: 120_000 }
)

// --- YouTube Studio ---

tool(
  "youtube_list_channels",
  "Lists the YouTube channels this Chrome profile can switch to in YouTube Studio's account menu: name, @handle, " +
    "subscribers (and \"You're a manager\" for shared channels), and which one is active. Opens a Studio tab in front for a moment (its account menu only draws in a visible tab) and closes it again.",
  {},
  "youtube.channels",
  { readOnly: true, timeoutMs: 90_000 }
)
tool(
  "youtube_switch_channel",
  "Switches this Chrome profile's YouTube channel (Studio's Switch account), so YouTube and YouTube Studio act as that " +
    "channel. Studio tabs already open keep their channel until reloaded. Ask the user first unless they asked for the switch.",
  {
    channel: z
      .string()
      .describe('The channel\'s @handle (e.g. "@anime-music-zone"), its name as Studio lists it, or its UC… channel id')
  },
  "youtube.switchChannel",
  { timeoutMs: 120_000 }
)
localTool(
  "youtube_fill_uploads",
  "Uploads videos to YouTube Studio from local pack folders and fills in the upload form, one Studio tab per folder, " +
    "without saving or publishing: each tab is left on the Visibility step for the user to review and click Save, Publish or Schedule. " +
    "Each folder needs info.json with channel (switched to first), a video file (info.json \"video\", or the only video in the " +
    "folder) and title (or title.txt). It also fills description (or description.txt), thumbnail (or the only image in " +
    "thumbnails/), playlists, madeForKids (default false), ageRestricted, paidPromotion, alteredContent (AI use), automaticChapters, " +
    "featuredPlaces, automaticConcepts, tags, language, license, allowEmbedding, notifySubscribers, shortsRemixing, category, " +
    "comments, commentModeration, whoCanComment, commentSort, showLikes, visibility (private, unlisted, public, scheduled), " +
    "scheduleAt (\"YYYY-MM-DDTHH:MM\" in Studio's time zone) and premiere. On channels in the Partner Programme it also sets " +
    "monetization (default on) and answers Ad suitability (adSuitability: none = None of the above, the default; skip leaves it); " +
    "if Studio doesn't take the rating, Submit rating is pressed again for up to a minute. " +
    "Video elements: endScreen (the title of a video to import the end screen from, or { importFrom, playlist } to also point its " +
    "playlist element at another playlist) and cards (channel cards: [{ channel, message, teaser }], 30 characters each). " +
    "abTest sets up Studio's A/B testing: 2 or 3 variants [{ thumbnail, title }], thumbnails on all, titles on all, or both. " +
    "Other fields left out keep YouTube's defaults. " +
    "Picking the video starts the upload, so each folder leaves a private draft on its channel even if the user never saves it. " +
    "Custom thumbnails only work on phone-verified channels. Folders run one after another; a parent folder works when each " +
    "child folder has its own info.json.",
  {
    folders: z
      .array(z.string())
      .min(1)
      .describe("Absolute paths. Each is an upload folder with info.json, or a parent whose child folders each have one.")
  },
  ({ folders }) => fillYoutubeUploads(bridge, folders)
)

localTool(
  "youtube_bulk_upload_shorts",
  "Uploads every short of a Shorts pack to YouTube Studio, the popup's Bulk Upload Shorts: one Studio tab per short, one " +
    "after another. Each folder needs shorts-pack.json (MediaMake's pack-youtube writes it): channel (switched to first), " +
    "schedule { time \"HH:MM\", from \"YYYY-MM-DD\" (default tomorrow) }, defaults (info.json fields every short shares, e.g. " +
    "descriptionFile, tags, madeForKids, alteredContent, category, language, monetization) and shorts [{ video, title, ... }], " +
    "whose own fields win over the defaults; paths are relative to the folder. A short without scheduleAt goes on the next day " +
    "from schedule.from that has no short on the channel's Shorts tab (nor a short of the pack with its own scheduleAt), at " +
    "schedule.time; one with its own scheduleAt keeps it. " +
    "Every short is checked before anything goes up. Picking each video starts its upload, so every short leaves a draft on the " +
    "channel even if it's never scheduled, and running the pack again uploads the shorts again. Returns each short's day and " +
    "time, tab, what was filled and any warnings.",
  {
    folders: z
      .array(z.string())
      .min(1)
      .describe("Absolute paths. Each is a Shorts pack folder with shorts-pack.json, or a parent whose child folders each have one."),
    clickSchedule: z
      .boolean()
      .optional()
      .describe(
        "Click Schedule in each tab once its short is filled with a day (never Save or Publish). Default false: each short waits " +
          "on the Visibility step for the user to click Schedule. Set true only when the user asked in this conversation for the " +
          "shorts to be scheduled."
      )
  },
  ({ folders, clickSchedule }) => bulkUploadShorts(bridge, folders, { clickSchedule })
)

// --- YouTube Studio: videos already on a channel ---

const channelArg = z.string().describe('The channel\'s @handle (e.g. "@anime-music-zone"), its name as Studio lists it, or its UC… channel id')
const videoIdArg = z.string().describe("The video's id (11 characters, as youtube_list_content gives it) or its YouTube or Studio link")
const switchNote = "It switches this Chrome profile's YouTube to the channel, as an upload does, and opens a Studio tab in front while it works."

localTool(
  "youtube_list_content",
  "Lists a channel's Shorts, Videos or Live as YouTube Studio's Content page shows them: each item's videoId, title, " +
    "visibility, date (YYYY-MM-DD; a scheduled one's day), draft, views, comments, likes, revenue and notices. status keeps only " +
    "scheduled, drafts, public, private or unlisted ones. emptyDays also gives the next N days from `from` (default tomorrow) " +
    "with nothing on that list, the days youtube_bulk_upload_shorts would use. " + switchNote,
  {
    channel: channelArg,
    kind: z.enum(["shorts", "videos", "live"]).optional().describe("Which list (default shorts)"),
    status: z.enum(["all", "scheduled", "drafts", "public", "private", "unlisted"]).optional().describe("Default all"),
    limit: z.number().int().min(1).max(1000).optional().describe("Most items to return (default 200); more says how many were left out"),
    emptyDays: z.number().int().min(1).max(366).optional().describe("Also list this many empty days"),
    from: z.string().optional().describe('First day for emptyDays, "YYYY-MM-DD" (default tomorrow)')
  },
  (params) => listContent(bridge, params as Parameters<typeof listContent>[1]),
  true
)
localTool(
  "youtube_get_details",
  "Reads one video's details on its YouTube Studio page as info.json fields (title, description, tags, playlists, category, " +
    "made for kids, comments, …) and its visibility: private, unlisted, public, scheduled (with date and time) or draft. " + switchNote,
  { channel: channelArg, videoId: videoIdArg },
  (params) => getDetails(bridge, params as Parameters<typeof getDetails>[1]),
  true
)
localTool(
  "youtube_set_visibility",
  "Sets a video's visibility on its YouTube Studio page and clicks Save: private, unlisted, public, or scheduled on scheduleAt. " +
    "Public publishes it at once: use public only when the user asked for this video to go public. Returns the visibility " +
    "before and after. A save Studio refuses leaves the tab open for the user. Drafts (unfinished uploads) can't be " +
    "changed here: finish them with youtube_fill_drafts or in Studio. " + switchNote,
  {
    channel: channelArg,
    videoId: videoIdArg,
    visibility: z.enum(["private", "unlisted", "public", "scheduled"]),
    scheduleAt: z
      .string()
      .optional()
      .describe('With scheduled: "YYYY-MM-DDTHH:MM" in the channel\'s time zone ("YYYY-MM-DD" keeps a scheduled video\'s time)')
  },
  (params) => setVisibility(bridge, params as Parameters<typeof setVisibility>[1])
)
localTool(
  "youtube_move_schedule",
  "Moves a video to another day: its schedule's date (and time, if given; a scheduled video keeps its time otherwise), then " +
    "Save. A private or unlisted video needs a time and becomes scheduled. To free a day for a new short: youtube_list_content " +
    "with emptyDays, move the short on that day to an empty one, then upload with scheduleAt. " + switchNote,
  {
    channel: channelArg,
    videoId: videoIdArg,
    date: z.string().describe('The new day, "YYYY-MM-DD"'),
    time: z.string().optional().describe('"HH:MM" (24-hour, the channel\'s time zone). Default: the time it has')
  },
  (params) => moveSchedule(bridge, params as Parameters<typeof moveSchedule>[1])
)
localTool(
  "youtube_update_details",
  "Changes a video's details on its YouTube Studio page and clicks Save. Only the fields given change: title, description, " +
    "tags (replace the old ones; [] clears them), playlists (added to), madeForKids, ageRestricted, paidPromotion, " +
    "alteredContent, automaticChapters, featuredPlaces, automaticConcepts, language, license, allowEmbedding, shortsRemixing, " +
    "category, comments, commentModeration, whoCanComment, commentSort, showLikes, in info.json's form. thumbnail (a local " +
    "image) replaces the thumbnail. Visibility and the schedule are youtube_set_visibility and youtube_move_schedule. " +
    "Returns what changed; a save Studio refuses leaves the tab open. " + switchNote,
  {
    channel: channelArg,
    videoId: videoIdArg,
    fields: z.record(z.string(), z.unknown()).optional().describe("The info.json fields to change"),
    thumbnail: z.string().optional().describe("Absolute path of a JPG or PNG (under 50 MB; the channel must be phone-verified)")
  },
  (params) => updateDetails(bridge, params as Parameters<typeof updateDetails>[1])
)
localTool(
  "youtube_set_thumbnail",
  "Replaces a video's thumbnail with a local image on its YouTube Studio page, then Save. Custom thumbnails need a " +
    "phone-verified channel. " + switchNote,
  {
    channel: channelArg,
    videoId: videoIdArg,
    thumbnail: z.string().describe("Absolute path of a JPG or PNG, under 50 MB")
  },
  ({ channel, videoId, thumbnail }) => updateDetails(bridge, { channel, videoId, thumbnail })
)
localTool(
  "youtube_fill_drafts",
  "Fills a channel's Shorts drafts (uploads left unfinished), the popup's Autofill drafts: each draft gets the details of " +
    "the filled-in short whose title is most like its own (else the latest), its own title, and the next empty day from " +
    "`from` at `time`. Each draft waits in a Studio tab on Visibility for the user to click Schedule, unless clickSchedule. " +
    switchNote,
  {
    channel: channelArg,
    time: z.string().optional().describe('"HH:MM" (24-hour, the channel\'s time zone). Default 18:30'),
    from: z.string().optional().describe('First day to use, "YYYY-MM-DD" (default tomorrow)'),
    limit: z.number().int().min(1).max(30).optional().describe("Most drafts this run (default 5)"),
    clickSchedule: z
      .boolean()
      .optional()
      .describe("Click Schedule on each filled draft. Default false. Set true only when the user asked in this conversation for them to be scheduled.")
  },
  (params) => fillDrafts(bridge, params as Parameters<typeof fillDrafts>[1])
)
server.registerTool(
  "youtube_delete_videos",
  {
    description:
      "Deletes videos or drafts from a channel forever, in YouTube Studio (the video's options → Delete forever). It can't be " +
      "undone. Use it only for videos the user named in this conversation, after telling them which (title and id) will be " +
      "deleted and getting their yes; then pass confirmed: true. Returns each video's result. " + switchNote,
    inputSchema: {
      channel: channelArg,
      videoIds: z.array(videoIdArg).min(1).max(50),
      confirmed: z.literal(true).describe("true, once the user said yes to deleting these videos")
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  },
  async (params: Params) => {
    try {
      return { content: text(await deleteVideos(bridge, { channel: params.channel, videoIds: params.videoIds })) }
    } catch (error) {
      return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] }
    }
  }
)

// --- Comments, captions and posts on YouTube, Instagram and Facebook ---

function confirmedTool(name: string, description: string, inputSchema: Shape, run: (params: Params) => Promise<unknown>) {
  server.registerTool(
    name,
    { description, inputSchema, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
    async (params: Params) => {
      try {
        return { content: text(await run(params)) }
      } catch (error) {
        return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] }
      }
    }
  )
}

const confirmedArg = z.literal(true).describe("true, once the user said yes to deleting this comment")
const listLimit = z.number().int().min(1).max(500).optional().describe("Most top-level comments to return (default 20)")
const mineOnlyArg = z.boolean().optional().describe("Only comments (or threads with replies) written by the signed-in account")
const ytVideoArg = z.string().describe("The video: a YouTube link (watch, youtu.be, Shorts, Studio) or its 11-character id")
const ytChannelArg = z
  .string()
  .optional()
  .describe("Act as this channel (@handle, name or UC… id): switches this Chrome profile's YouTube to it first, as Studio's Switch account does")
const igPostArg = z.string().describe("The post or reel link (instagram.com/p/… or /reel/…)")
const fbPostArg = z.string().describe("A link to one Facebook post, video, reel or photo (its timestamp's link, or Share → Copy link)")
const fbPageArg = z
  .string()
  .optional()
  .describe("Act as this Facebook Page you manage (its name or link), switching profiles first. Without it: whichever profile Facebook is using now")
const ownNote = "Only comments written by the account (or channel) this Chrome profile is signed in as can be changed."

localTool(
  "youtube_list_comments",
  "Reads a YouTube video's comments as its watch page shows them (Top or Newest): each comment's commentId, text, author, " +
    "whether it's yours (isMine) or the video's creator's, likes, reply count and age, and up to `replies` replies under each. " +
    "Read through youtube.com's own API in a background tab of this Chrome profile; works signed out too, but isMine needs sign-in.",
  {
    video: ytVideoArg,
    sort: z.enum(["top", "newest"]).optional().describe("Top (default) or Newest first"),
    limit: listLimit,
    replies: z.number().int().min(0).max(100).optional().describe("Replies to read under each comment (default 0)"),
    mineOnly: mineOnlyArg
  },
  (params) => youtubeListComments(bridge, params as Parameters<typeof youtubeListComments>[1]),
  true
)
localTool(
  "youtube_post_comment",
  "Posts a comment on a YouTube video, or a reply to one of its comments (replyTo), as the channel this Chrome profile's " +
    "YouTube is using (or `channel`). Posting is public: use it only for text the user asked to post. Returns the new commentId and its link.",
  {
    video: ytVideoArg,
    text: z.string().describe("The comment (10,000 characters at most)"),
    replyTo: z.string().optional().describe("A commentId (or a link with &lc=) to reply to"),
    channel: ytChannelArg
  },
  (params) => youtubePostComment(bridge, params as Parameters<typeof youtubePostComment>[1])
)
localTool(
  "youtube_edit_comment",
  "Changes the text of one of your comments or replies on a YouTube video. " + ownNote + " Returns the text before and after.",
  { video: ytVideoArg, commentId: z.string().describe("The comment's id, from youtube_list_comments or youtube_post_comment"), text: z.string(), channel: ytChannelArg },
  (params) => youtubeEditComment(bridge, params as Parameters<typeof youtubeEditComment>[1])
)
confirmedTool(
  "youtube_delete_comment",
  "Deletes one of your comments or replies on a YouTube video. It can't be undone: tell the user which comment (its text) " +
    "will go and get their yes, then pass confirmed: true. " + ownNote,
  { video: ytVideoArg, commentId: z.string(), channel: ytChannelArg, confirmed: confirmedArg },
  (params) => youtubeDeleteComment(bridge, params as Parameters<typeof youtubeDeleteComment>[1])
)

localTool(
  "instagram_list_comments",
  "Reads an Instagram post's or reel's comments, newest first as Instagram sends them: each comment's commentId, text, " +
    "author, whether it's yours (isMine), likes, reply count and time, and up to `replies` replies under each. Needs Instagram " +
    "signed in in this Chrome profile.",
  {
    url: igPostArg,
    limit: listLimit,
    replies: z.number().int().min(0).max(100).optional().describe("Replies to read under each comment (default 0)"),
    mineOnly: mineOnlyArg
  },
  (params) => instagramListComments(bridge, params as Parameters<typeof instagramListComments>[1]),
  true
)
localTool(
  "instagram_post_comment",
  "Posts a comment on an Instagram post or reel, or a reply to one of its comments (replyTo), as the account this Chrome " +
    "profile is signed in to. Posting is public: use it only for text the user asked to post. Returns the new commentId.",
  {
    url: igPostArg,
    text: z.string().describe("The comment (2,200 characters at most)"),
    replyTo: z.string().optional().describe("A commentId to reply to")
  },
  (params) => instagramPostComment(bridge, params as Parameters<typeof instagramPostComment>[1])
)
localTool(
  "instagram_edit_comment",
  "Changes one of your comments on an Instagram post. Instagram on the web has no comment editing, so this replaces it: posts the " +
    "new text (in the same thread) and deletes the old comment. It gets a new id and date, and loses its likes and any replies " +
    "under it: tell the user that, get their yes, then pass replace: true. " + ownNote,
  {
    url: igPostArg,
    commentId: z.string(),
    text: z.string(),
    replace: z.boolean().optional().describe("true once the user agreed to replace the comment (its likes and replies are lost)")
  },
  (params) => instagramEditComment(bridge, params as Parameters<typeof instagramEditComment>[1])
)
confirmedTool(
  "instagram_delete_comment",
  "Deletes one of your comments on an Instagram post. It can't be undone: tell the user which comment (its text) will go and " +
    "get their yes, then pass confirmed: true. " + ownNote,
  { url: igPostArg, commentId: z.string(), confirmed: confirmedArg },
  (params) => instagramDeleteComment(bridge, params as Parameters<typeof instagramDeleteComment>[1])
)
localTool(
  "instagram_edit_caption",
  "Replaces the caption of one of your Instagram posts or reels (2,200 characters, 30 hashtags and 20 @mentions at most; an " +
    "empty caption clears it). Reads the post back and returns the caption before and after.",
  { url: igPostArg, caption: z.string() },
  (params) => instagramEditCaption(bridge, params as Parameters<typeof instagramEditCaption>[1])
)
localTool(
  "instagram_upload",
  "Makes an Instagram post from local files through instagram.com's own Create dialog: one image or video, or a carousel of up " +
    "to 10, with a caption. It fills the dialog and stops before Share for the user to look at and click, unless share is true. " +
    "Set share true only when the user asked in this conversation for it to be posted. Returns the post's link once shared.",
  {
    files: z.array(z.string()).min(1).max(10).describe("Absolute paths of JPG, PNG, MP4 or MOV files, in order"),
    caption: z.string().optional(),
    share: z.boolean().optional().describe("Click Share. Default false")
  },
  ({ files, caption, share }) => uploadPost(bridge, "instagram", { files, text: caption, share })
)

localTool(
  "facebook_list_comments",
  "Reads a Facebook post's comments as its page shows them (Most relevant first; replies with replies: true): each comment's " +
    "commentId, text, author, whether it's yours (isMine), its age and link. Needs Facebook signed in in this Chrome profile.",
  {
    post: fbPostArg,
    limit: z.number().int().min(1).max(200).optional().describe("Most comments to return (default 20)"),
    replies: z.boolean().optional().describe("Also open and read replies"),
    mineOnly: mineOnlyArg,
    page: fbPageArg
  },
  (params) => facebookListComments(bridge, params as Parameters<typeof facebookListComments>[1]),
  true
)
localTool(
  "facebook_post_comment",
  "Posts a comment on a Facebook post, or a reply to one of its comments (replyTo), as your profile or a Page you manage " +
    "(page). Posting is public: use it only for text the user asked to post. Returns the new comment's id and link.",
  { post: fbPostArg, text: z.string().describe("The comment (8,000 characters at most)"), replyTo: z.string().optional(), page: fbPageArg },
  (params) => facebookPostComment(bridge, params as Parameters<typeof facebookPostComment>[1])
)
localTool(
  "facebook_edit_comment",
  "Changes the text of one of your comments on a Facebook post (Edit in the comment's menu). " + ownNote,
  { post: fbPostArg, commentId: z.string(), text: z.string(), page: fbPageArg },
  (params) => facebookEditComment(bridge, params as Parameters<typeof facebookEditComment>[1])
)
confirmedTool(
  "facebook_delete_comment",
  "Deletes one of your comments on a Facebook post. It can't be undone: tell the user which comment (its text) will go and get " +
    "their yes, then pass confirmed: true. " + ownNote,
  { post: fbPostArg, commentId: z.string(), page: fbPageArg, confirmed: confirmedArg },
  (params) => facebookDeleteComment(bridge, params as Parameters<typeof facebookDeleteComment>[1])
)
localTool(
  "facebook_edit_post",
  "Changes the text (description) of one of your Facebook posts, videos or reels, or a Page's, through the post's Edit post " +
    "dialog, then Save. The text can't be cleared (Facebook won't save that), so text given to a post that had none can only be changed, not removed: say so first. Returns the text before and after.",
  { post: fbPostArg, text: z.string(), page: fbPageArg },
  (params) => facebookEditPost(bridge, params as Parameters<typeof facebookEditPost>[1])
)
localTool(
  "facebook_upload",
  "Makes a Facebook post from local files (photos, or a video) with text, through facebook.com's own composer, as your profile " +
    "or a Page you manage. It fills the composer and stops before Post for the user to look at and click, unless share is true. " +
    "Set share true only when the user asked in this conversation for it to be posted. Returns the post's link once shared.",
  {
    files: z.array(z.string()).min(1).max(20).describe("Absolute paths of JPG, PNG, GIF, WEBP, MP4, MOV or M4V files"),
    text: z.string().optional().describe("The post's text"),
    page: fbPageArg,
    share: z.boolean().optional().describe("Click Post. Default false")
  },
  ({ files, text: postText, page, share }) => uploadPost(bridge, "facebook", { files, text: postText, page, share })
)

// --- Midjourney Explore ---

const explorePaging = {
  page: z.number().int().min(1).optional().describe("Page to start from (1 = first; each has up to 50). Use nextPage for more"),
  pages: z.number().int().min(1).max(5).optional().describe("How many pages to read (default 1)"),
  limit: z.number().int().min(1).max(250).optional().describe("Most results to return (default 30)")
}
localTool(
  "midjourney_explore",
  "Searches or browses Midjourney's Explore: images and videos the community published, each with its prompt rebuilt as a " +
    "command you can reuse (--ar, --sref, --p, --v …), its style codes, maker, a full-size link (url), a small preview, its page " +
    "on midjourney.com and a ref (mj:<jobId>#<index>) that midjourney_generate takes in imagePrompts or styleReferences and " +
    "midjourney_explore_download saves. With query it searches like Explore's search box; without one it reads a feed. Runs in " +
    "a midjourney.com tab: search and every feed but top_month need that tab signed in.",
  {
    query: z.string().optional().describe('What to look for, in words ("kinetic typography poster")'),
    feed: z
      .enum([
        "top_month",
        "top_week",
        "top",
        "hot",
        "new",
        "random",
        "for_you",
        "videos",
        "video_top",
        "video_top_week",
        "video_top_month",
        "video_hot",
        "for_you_video"
      ])
      .optional()
      .describe("Without query: which feed (default top_month)"),
    ...explorePaging
  },
  (params) => exploreMidjourney(bridge, params),
  true
)
localTool(
  "midjourney_explore_styles",
  "Finds Midjourney style codes (--sref) in Explore's Styles tab: by words (\"risograph print\"), by a code (styles like it), " +
    "or from a feed. Returns each code with its --sref flag, its page on midjourney.com and preview pictures in the style. " +
    "Needs the midjourney.com tab signed in.",
  {
    query: z.string().optional().describe('Words, or an sref code ("3808026652") to find styles like it'),
    feed: z
      .enum(["styles_top", "styles_top_week", "styles_top_month", "styles_hot", "styles_random"])
      .optional()
      .describe("Without query: which feed (default styles_top)"),
    ...explorePaging
  },
  (params) => exploreMidjourneyStyles(bridge, params),
  true
)
localTool(
  "midjourney_explore_download",
  "Saves images (PNG) and videos (MP4) from Midjourney's Explore. With MediaMake's media library set up, they go to its inbox " +
    "under midjourney/references/<set> (so they're filed as references, someone else's work) with a <file>.source.json holding " +
    "the prompt, maker, model and the search they came from; ones the library already has come back as alreadyHave. Pass refs " +
    "from midjourney_explore.",
  {
    items: z
      .array(z.string())
      .min(1)
      .max(100)
      .describe('Refs from midjourney_explore ("mj:<jobId>#<index>"), job page links, or job ids'),
    set: z.string().optional().describe("Their folder's name in the inbox. Default: <YYYY-MM-DD>-<the search or feed>"),
    folder: downloadFolder('the library inbox\'s midjourney/references/<set>, else "midjourney-explore/<set>"'),
    force
  },
  (params) => downloadExplore(bridge, params as any)
)

localTool(
  "midjourney_download_images",
  "Saves a Midjourney job's images to the browser's Downloads folder as <folder>/<jobId>_<index>.png, or " +
    "<folder>/<name>-<index>.png with a name (replacing an older file of that name). Returns each file's path. With " +
    "MediaMake's media library set up, they go to its inbox and each gets a <file>.source.json with the job's prompt.",
  {
    jobId: z.string(),
    indexes: z.array(z.number().int().min(0).max(3)).optional().describe("Which images (default all of them: 4, or 1 for an upscale)"),
    folder: downloadFolder(
      'the library inbox\'s midjourney/<set> (e.g. "_INBOX/midjourney/2026-11-02"), else "midjourney"'
    ),
    name: z.string().optional().describe('File name before "-<index>.png", e.g. "pin-001-a"'),
    set: z
      .string()
      .optional()
      .describe("Name of the set these images belong to: their folder in the library inbox. Default: today's date (YYYY-MM-DD)")
  },
  (params) => downloadMidjourneyImages(bridge, params as any)
)

// --- Midjourney batches ---

const batchFolder = z
  .string()
  .describe("Absolute path of the batch folder: images, state.json and run.log go here. It identifies the batch")
const batchJob = z.object({
  name: z.string().describe('Unique; images are saved as <name>-<index>.png, e.g. "pin-001-a"'),
  prompt: z.string().min(1),
  ...imageRoles,
  extraFlags: z.string().optional().describe('Parameters for this job only, e.g. "--ar 2:3"')
})

localTool(
  "midjourney_batch_start",
  "Runs many Midjourney prompts in the background with one call: keeps a few jobs in Midjourney at a time (relaxed " +
    "mode by default), waits for each, and saves its 4 images to the folder as <name>-<index>.png. Returns right away. " +
    "Survives Chrome or the extension going away (it waits and carries on) and keeps the Mac awake while it runs. " +
    "Starting it again on the same folder resumes it (jobs already done are skipped, jobs in Midjourney are picked up) " +
    "and adds any new jobs. Use jobsFile for long lists.",
  {
    folder: batchFolder,
    jobs: z.array(batchJob).optional(),
    jobsFile: z
      .string()
      .optional()
      .describe("JSON file with the jobs: an array or { jobs: [...] }. Relative image paths are relative to it"),
    concurrency: z.number().int().min(1).max(12).optional().describe("Jobs in Midjourney at once (default 6)"),
    mode: z.enum(["relaxed", "fast", "turbo"]).optional().describe('GPU speed; default "relaxed"'),
    private: z.boolean().optional().describe("Stealth mode (Pro and Mega plans)"),
    extraFlags: z.string().optional().describe('Parameters for every job, e.g. "--v 7 --stylize 250"'),
    retryFailed: z.boolean().optional().describe("Send failed jobs again")
  },
  (params) => startBatch(bridge, params as any)
)
localTool(
  "midjourney_batch_status",
  "Shows a batch's progress: jobs to do, in Midjourney, saved and failed, what it's waiting for, and recent errors. " +
    "waitMs waits until the batch finishes (or that long) first, instead of checking again and again.",
  {
    folder: batchFolder,
    waitMs: z.number().int().min(0).max(600_000).optional().describe("Wait up to this long for the batch to finish"),
    details: z.boolean().optional().describe("Include every job")
  },
  (params) => batchStatus(bridge, params as any),
  true
)
localTool(
  "midjourney_batch_pause",
  "Pauses a batch: no new jobs are sent, the ones in Midjourney finish and are saved, then it stops. With now, it " +
    "stops at once (jobs in Midjourney are saved when it resumes). Resume with midjourney_batch_start on the same folder.",
  { folder: batchFolder, now: z.boolean().optional() },
  async (params) => pauseBatch(bridge, params as any)
)

// --- Google AI Mode ---

const answerItem = z.object({
  query: z.string().optional().describe("What to ask Google AI Mode. Opens google.com/search?udm=50&q=<query> in a background tab"),
  tabId: z.number().int().optional().describe("Instead of a query: read the answer already open in this tab (see list_tabs)"),
  file: z.string().describe("Where to save it: an absolute path (or relative to itemsFile), e.g. ~/anime/naruto/naruto-uzumaki-google.md")
})

localTool(
  "google_ai_save_answers",
  "Asks Google AI Mode each query in the user's Chrome and saves the answer to a file exactly as Google shows it " +
    "(Markdown keeping headings, lists, bold and links, plus the cited sources). The answer text is written to disk here " +
    "and is not returned: the result lists each file with its size, source count and whether the answer finished " +
    "streaming. Queries run one at a time; each takes about 10-40 seconds. Existing files are skipped unless overwrite " +
    "is true. If an answer comes back empty or wrong, open one query with saveHtml to see the page and pass a CSS selector.",
  {
    items: z.array(answerItem).optional(),
    itemsFile: z.string().optional().describe("JSON file with the items: an array or { items: [...] }"),
    format: z.enum(["markdown", "text"]).optional().describe('"markdown" (default) or the plain page text'),
    header: z.boolean().optional().describe("Add the query as a title, the page link and a Sources list (default true)"),
    overwrite: z.boolean().optional(),
    saveHtml: z.boolean().optional().describe("Also save the answer's HTML next to each file, for checking what was read"),
    selector: z.string().optional().describe("CSS selector of the answer element, if the built-in ones miss it"),
    timeoutMs: z.number().int().min(10_000).max(300_000).optional().describe("Longest wait for one answer (default 120000)")
  },
  (params) => saveGoogleAiAnswers(bridge, params as any)
)

// --- Reddit ---

const saveTo = z
  .string()
  .optional()
  .describe(
    "Absolute folder (or ~/…) to also save Reddit's raw JSON in, with the request URL, the time and this result, for citing " +
      "later (e.g. a project's research/reddit). The raw JSON is Reddit's answer as it came, usernames included; the result never has them"
  )

localTool(
  "reddit_search",
  "Searches Reddit posts from the user's Chrome, through Reddit's own JSON (search.json) fetched inside a reddit.com tab with " +
    "the user's Reddit session, since plain curl and other browsers get Reddit's bot wall. Returns each post's id, title, " +
    "subreddit, score, upvote ratio, comment count, created date, permalink, link (url, domain) and its text trimmed " +
    "(selftextChars), never the author. Search everything or only some subreddits; sort and time window as on Reddit. " +
    "Read a post's comments with reddit_thread (its id or permalink). Reddit blocks search.json on some networks even " +
    "signed in; then the posts come from old.reddit.com's search page in an old.reddit.com tab, the same fields but no " +
    "upvote ratio (source says which). Requests go one at a time with a pause between them; " +
    "when Reddit answers a block or login page instead of JSON, the error says what the user should clear in Chrome. " +
    "Uses an open reddit.com tab, else opens one in the background (close_tabs closes it). Runs in this session's Chrome " +
    "profile (use_profile). Needs Browse Hack 0.19.0.",
  {
    query: z.string().min(1).describe('What to search for, as in Reddit\'s search box ("jensen huang affair")'),
    subreddits: z
      .array(z.string())
      .optional()
      .describe('Only these subreddits, e.g. ["nvidia", "technology"] (with or without r/). Default: all of Reddit'),
    sort: z.enum(SEARCH_SORTS).optional().describe("relevance (default), top, new, comments (most commented) or hot"),
    time: z.enum(TIMES).optional().describe("Time window: hour, day, week, month, year or all (default)"),
    limit: z.number().int().min(1).max(250).optional().describe("Most posts to return (default 25; over 100 reads several pages)"),
    after: z.string().optional().describe("Continue from an earlier search's after (its next page)"),
    includeNsfw: z.boolean().optional().describe("Include posts marked NSFW (default: Reddit's setting for the account)"),
    selftextChars: z
      .number()
      .int()
      .min(0)
      .max(10_000)
      .optional()
      .describe("Longest post text to return, in characters (default 300; 0 for none)"),
    saveTo
  },
  (params) => redditSearch(bridge, params as any)
)
localTool(
  "reddit_thread",
  "Reads a Reddit post and its comments from the user's Chrome (the thread's .json, fetched inside a reddit.com tab with the " +
    "user's Reddit session). Returns the post (as reddit_search does, with more of its text) and its top comments in the " +
    "sort asked for, each with its top replies: body (trimmed to bodyChars), score, depth, created date, permalink, how many " +
    "direct replies it has, and op when the post's author wrote it. Usernames are never returned: author is a label like " +
    "user-3fa2c1, the same for one person all through the thread and meaningless outside it; quote comments short and " +
    "anonymous. Trimmed to fit: limit top-level comments, replies replies under each, depth levels deep; moderators' pinned " +
    "notes and removed comments with no replies are left out (skipped counts them). A comment's permalink reads that " +
    "comment and its replies. Same politeness, errors, tab and profile as reddit_search. Needs Browse Hack 0.19.0.",
  {
    post: z
      .string()
      .min(1)
      .describe(
        "The post: its permalink (reddit.com/r/<sub>/comments/<id>/…, old.reddit.com too), a comment's permalink, a share link " +
          "(reddit.com/r/<sub>/s/<code>), redd.it/<id>, or its id (\"1abc2de\", \"t3_1abc2de\") from reddit_search"
      ),
    sort: z.enum(THREAD_SORTS).optional().describe("Comment order: top (default), best, controversial, new, old or qa"),
    limit: z.number().int().min(1).max(100).optional().describe("Top-level comments to return (default 25)"),
    replies: z.number().int().min(0).max(20).optional().describe("Replies to return under each comment (default 2; 0 for none)"),
    depth: z
      .number()
      .int()
      .min(0)
      .max(8)
      .optional()
      .describe("Levels of replies under the top-level comments (default 1: their direct replies; 0 for none)"),
    bodyChars: z.number().int().min(0).max(10_000).optional().describe("Longest comment text, in characters (default 400)"),
    selftextChars: z.number().int().min(0).max(20_000).optional().describe("Longest post text, in characters (default 1500)"),
    saveTo
  },
  (params) => redditThread(bridge, params as any)
)

// --- Phrasly (AI humanizer) ---

const ONLY_WHEN_ASKED =
  "Use it only when the user explicitly asks to humanize text or to use Phrasly; never to rewrite text on your own initiative."

localTool(
  "phrasly_humanize",
  `Humanizes text with Phrasly's AI humanizer in the user's Chrome. ${ONLY_WHEN_ASKED} ` +
    `Phrasly takes ${MIN_WORDS} to ${MAX_WORDS} words a run: text outside that is refused here and nothing is sent (send a short ` +
    "span with the sentences around it; split a long text at paragraph breaks). Browse Hack pastes it into its own Phrasly tab " +
    "(signed in as the user), presses Humanize, then Next draft until it has `drafts` different rewrites (1-5, default 3), and " +
    "returns every draft plus the settings used. One Phrasly job runs a minute, so 3 drafts take about 3 minutes. Settings: " +
    "Phrasly's own (read off its page on the first run, see phrasly_settings) unless `settings` overrides one for this run; " +
    "the page's settings are put back after. If Phrasly shows a captcha, the answer is needsUser: \"captcha\" with the drafts so " +
    "far, and Browse Hack's Phrasly tab comes to the front: tell the user to complete the check in that tab (never try to solve " +
    "one), then call again with the same text and settings to carry on. ultraToday counts today's Ultra documents (each draft " +
    "is one): Phrasly may move the plan off Ultra after about 50 a day, and a warning comes from 40. Needs Browse Hack 0.20.0.",
  {
    text: z.string().min(1).describe(`The text to humanize, ${MIN_WORDS} to ${MAX_WORDS} words, paragraphs separated by blank lines`),
    drafts: z
      .number()
      .int()
      .min(1)
      .max(MAX_DRAFTS)
      .optional()
      .describe(`How many different drafts to get (1-${MAX_DRAFTS}, default ${DEFAULT_DRAFTS}); each is a separate rewrite of the whole text`),
    settings: z
      .object({
        model: z.string().optional().describe('The model as Phrasly names it, e.g. "Phrasly Ultra"'),
        mode: z
          .union([z.string(), z.number().int().min(1).max(5)])
          .optional()
          .describe("Ultra's rewrite mode: Gentle, Light, Balanced, Strong or Max (or its step, 1-5)"),
        sentences: z.enum(["Longer", "Shorter", "longer", "shorter"]).optional().describe("Sentence length in Text settings")
      })
      .optional()
      .describe("Overrides for this run only; leave out to use the stored defaults")
  },
  (params) => humanizePhrasly(bridge, params)
)
localTool(
  "phrasly_settings",
  `Shows the Phrasly settings every phrasly_humanize run uses (model, mode, sentence length, and Text settings' switches), ` +
    "as read off Phrasly's humanizer page on the first run, or with refresh: true reads them from the page again and keeps " +
    `those. Never changes Phrasly's own settings. ${ONLY_WHEN_ASKED}`,
  { refresh: z.boolean().optional().describe("Read the settings from Phrasly's page again (opens Browse Hack's Phrasly tab)") },
  (params) => phraslySettings(bridge, params),
  true
)
localTool(
  "phrasly_status",
  "Shows Browse Hack's Phrasly humanizer: whether its Phrasly tab is open and signed in, whether Phrasly is showing a captcha " +
    "(the user completes it in that tab), the run in progress (its step and drafts done) or the last one (resumable when a " +
    "captcha stopped it), seconds until the next job may start, the stored settings, and today's runs and Ultra documents " +
    `(warning from 40; Phrasly may move the plan off Ultra after about 50 a day). ${ONLY_WHEN_ASKED}`,
  {},
  () => phraslyStatus(bridge),
  true
)

await server.connect(new StdioServerTransport())
// Start listening right away so the extension can connect before the first call.
bridge.ensure().catch((error) => console.error("[bridge]", error.message))
updater.start()
