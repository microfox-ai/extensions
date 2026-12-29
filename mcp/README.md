# Browse Hack MCP server

Lets Claude (Claude Code, Claude Desktop, or any MCP client) use the [Browse Hack](../get-into-zone) extension running in your browser: bulk-download Pinterest and Google Images searches, download YouTube videos and Instagram posts, save media to Mediamake, switch overlays on or off, make songs and covers on Suno, make and download 3D models on Tripo, and drive Midjourney.

```
Claude ──stdio──▶ MCP server (this folder) ◀──WebSocket 127.0.0.1:17892── extension service worker ──▶ your tabs
```

The extension connects out to the server, so the server never needs browser access of its own. Everything happens in your real browser profile, with your sign-ins.

## Setup

With Claude Code, open this repo and ask Claude to "set up browse-hack": the [`browse-hack-setup`](../.claude/skills/browse-hack-setup/SKILL.md) skill runs the steps below and tells you which ones to do in Chrome.

### Claude Desktop: one-click install

1. Get `browse-hack.mcpb`, or build it yourself (Node 18+):

   ```bash
   cd mcp && npm install && npm run pack:mcpb
   ```

2. Double-click `browse-hack.mcpb`, or drag it into Claude Desktop's **Settings → Extensions**, then click **Install**. The port and an optional extension id can be changed there later. Claude Desktop runs the server with its built-in Node, so nothing else needs installing.

3. Continue with step 3 below to load the browser extension.

### Manual setup (Claude Code, other clients)

1. Build the server (Node 18+):

   ```bash
   cd mcp && npm install && npm run build
   ```

2. Add it to Claude.

   **Claude Code**:

   ```bash
   claude mcp add browse-hack -s user -- node /absolute/path/to/extensions/mcp/dist/index.js
   ```

   **Claude Desktop**: add this to `~/Library/Application Support/Claude/claude_desktop_config.json` (Windows: `%APPDATA%\Claude\claude_desktop_config.json`), then restart Claude Desktop:

   ```json
   {
     "mcpServers": {
       "browse-hack": {
         "command": "node",
         "args": ["/absolute/path/to/extensions/mcp/dist/index.js"]
       }
     }
   }
   ```

3. Load a build of the extension that includes the bridge (version after 0.1.0, or `npm run build` in `get-into-zone/` and load `build/chrome-mv3-prod`). In the popup, **Settings → Let Claude use this extension (MCP)** is on by default and shows **Connected to Claude** once the server runs. The extension looks for the server every 30 seconds, so the first connection can take up to that long.

4. Ask Claude something like "check the browse-hack status", then "download this YouTube video at 1080p: https://youtu.be/…".

Claude Code and Claude Desktop can both use it at once: the first server to start listens on the port and later ones relay through it. If the first one exits, another takes over and the extension reconnects.

The extension can also be connected from several Chrome profiles (accounts) at once. Each Claude session works in one profile only:

- With one profile connected, every tool uses it.
- With two or more connected, tools refuse to run until the session picks one. Claude asks you which profile to use, naming each by its Google account email rather than a number (`list_profiles` shows each one's email, name, open tab count and active tab), then calls `use_profile` with your answer. From then on every tool in that session, `list_tabs` included, runs in that profile only. Another Claude session can pick a different one.
- If the chosen profile disconnects, tools wait up to 35 seconds for it to come back, then ask whether to switch.
- The pick belongs to the Claude session: when the Claude app starts a new copy of this server for the same session (it does when a session is resumed), that copy uses the same profile without asking again. Picks are kept in `~/.mediamake/browse-hack-sessions.json` (profile ids and labels only) for 30 days.

To tell profiles apart, give each one a name in the popup's **Settings → Profile name** (otherwise Claude shows the profile's Google account). The extension asks for the `identity.email` permission to read that account.

## Tools

| Area | Tools |
| --- | --- |
| Status, profiles and sign-in | `get_status`, `list_profiles`, `use_profile`, `sign_in_to_mediamake` |
| Updates | `update_browse_hack` |
| Tabs | `list_tabs`, `open_tab`, `close_tabs` (only tabs `open_tab` opened) |
| Settings | `get_settings`, `update_settings`, `list_projects` |
| Mediamake | `save_media_to_mediamake` |
| Pinterest | `pinterest_bulk_start`, `pinterest_bulk_stop`, `pinterest_bulk_status`, `pinterest_analyze_image`, `pinterest_save_analysis`, `pinterest_list_analyses` |
| Google Images | `google_images_bulk_start`, `google_images_bulk_status`, `google_images_bulk_stop` |
| YouTube | `youtube_get_video`, `youtube_download`, `youtube_list_downloads`, `youtube_cancel_download`, `youtube_clear_finished` |
| Instagram | `instagram_get_post`, `instagram_download`, `instagram_list_comments`, `instagram_post_comment`, `instagram_edit_comment`, `instagram_delete_comment`, `instagram_edit_caption`, `instagram_upload` |
| YouTube comments | `youtube_list_comments`, `youtube_post_comment`, `youtube_edit_comment`, `youtube_delete_comment` |
| Facebook | `facebook_list_comments`, `facebook_post_comment`, `facebook_edit_comment`, `facebook_delete_comment`, `facebook_edit_post`, `facebook_upload` |
| Overlays (Saver tab) | `saver_get`, `saver_set`, `saver_remove_rule`, `saver_reset` |
| Suno | `suno_status`, `suno_list_workspaces`, `suno_list_songs`, `suno_get_songs`, `suno_create`, `suno_cover`, `suno_download`, `suno_list_generations`, `suno_rate`, `suno_list_presets`, `suno_save_preset`, `suno_batch_start`, `suno_batch_status`, `suno_batch_pause`, `suno_upload_track` |
| Tripo (3D models) | `tripo_status`, `tripo_list_models`, `tripo_search_gallery`, `tripo_download`, `tripo_generate`, `tripo_job_status` |
| DistroKid | `distrokid_fill_releases`, `distrokid_record_packs`, `distrokid_song_details`, `distrokid_list_releases`, `distrokid_sync_links` |
| YouTube Studio | `youtube_list_channels`, `youtube_switch_channel`, `youtube_fill_uploads`, `youtube_bulk_upload_shorts`, `youtube_list_content`, `youtube_get_details`, `youtube_set_visibility`, `youtube_move_schedule`, `youtube_update_details`, `youtube_set_thumbnail`, `youtube_fill_drafts`, `youtube_delete_videos` |
| Google AI Mode | `google_ai_save_answers` |
| Reddit | `reddit_search`, `reddit_thread` |
| Phrasly (AI humanizer) | `phrasly_humanize`, `phrasly_settings`, `phrasly_status` |
| Midjourney (prompt automation) | `midjourney_submit_prompts`, `midjourney_scrape`, `midjourney_queue_size`, `midjourney_list_queue`, `midjourney_run_queue`, `midjourney_load_prompts` |
| Midjourney (images) | `midjourney_outcrop`, `midjourney_repaint`, `midjourney_repaint_status`, `midjourney_generate`, `midjourney_vary`, `midjourney_upscale`, `midjourney_pan`, `midjourney_zoom_out`, `midjourney_job_status`, `midjourney_download_images` |
| Midjourney (batches) | `midjourney_batch_start`, `midjourney_batch_status`, `midjourney_batch_pause` |
| Midjourney (Explore) | `midjourney_explore`, `midjourney_explore_styles`, `midjourney_explore_download` |

Tools behave like the matching buttons in the popup; see the [main README](../README.md#use-browse-hack) for what each feature does.

Every tool needs the extension signed in to Mediamake (see [First-time setup](../README.md#first-time-setup)). When it isn't, tools say so; `sign_in_to_mediamake` opens the sign-in window in Chrome for the user to click **Allow**. `get_status` and `list_profiles` show each profile's sign-in.

- **Pinterest bulk download** collects what the tab shows. After `pinterest_bulk_start`, the tab has to be scrolled or navigated to collect more pins. Do that yourself, or let Claude do it with Claude in Chrome (see below).
- **Google Images bulk download** runs on its own: `google_images_bulk_start` with a `query` opens the search in a background tab (or takes an open Google Images tab), saves the original image behind each result in Google's order until it has `count` (default 50, up to 1000), skipping results under `minWidth` x `minHeight`, duplicates and images whose site sends a page instead, and clicks Google's own More results when it needs more. It stops when it has `count` or Google has no more; `google_images_bulk_status` follows it (with the last page read: cards, button, clicks) and `google_images_bulk_stop` ends it early (`closeTab` closes a tab it opened). Needs Browse Hack 0.20.0.
- **YouTube** downloads only need a video URL. The extension uses any open YouTube tab to read the formats, or opens one in the background.
- **Instagram** downloads only need a post, reel or story URL, and you must be logged in to Instagram in that Chrome profile. The extension asks Instagram from any open instagram.com tab, or opens one in the background. Story highlights aren't supported.
- **DistroKid** fills https://distrokid.com/new/ from a release folder (`info.json`, audio, square cover). `distrokid_fill_releases` opens one tab per folder and does not click Continue. After you click it, `"useMyOriginals": true` in `info.json` picks Use my originals on the Mixea page, and `"addLyrics": true` opens Add your lyrics on the Done page, pastes the folder's `distrokid_lyrics.md`, picks the free Basic plan and ticks the agreement. You click Continue and Save lyrics.
- **DistroKid after the upload.** When a filled release reaches DistroKid's Done page, the extension records it with its folder. `distrokid_record_packs` then writes DistroKid's own details into that folder's `info.json` under `"distrokid"`: the release link, albumUuid, UPC, upload and release dates, label, status and each track's ISRC (found by title and artist on My Music when the Done page didn't record it). `distrokid_song_details` downloads songs' details (UPC, dates, ISRC, Delivered to store links, plain lyrics, credits, DistroKid link, Apple Music genre) and the song's audio from DistroKid's Download button and the release's cover for one release, an artist or everything, one JSON per song in `Downloads/DistroKid/<artist>/`. A release whose page fails is read once more in a fresh tab and the run goes on; `skipExisting` leaves out releases already saved there, for a rerun. `distrokid_sync_links` saves a release's store links to the MediaMake Library Songs records linked to it (their `distrokid.link` holds the release link). DistroKid is read in a background tab that is closed again.

- **YouTube Studio** uploads from a pack folder: `youtube_fill_uploads` opens one Studio tab per folder, switches the Chrome profile's YouTube to the channel `info.json` names (its `@handle`, name or `UC…` id), picks the video and fills the upload form, then stops on the Visibility step. You click Save, Publish or Schedule. Picking the video starts the upload, so each folder leaves a private draft on its channel even if you never save it. `youtube_list_channels` lists the channels you can switch to, and `youtube_switch_channel` switches without uploading. See [`info.json` for YouTube uploads](#infojson-for-youtube-uploads).
- **Shorts in bulk:** `youtube_bulk_upload_shorts` does what the popup's Bulk Upload Shorts does, from a folder with `shorts-pack.json`: it reads the channel's Shorts tab for the days that have no short, then uploads each short in its own Studio tab, on the next empty day at the pack's time, and stops on the Visibility step for you to click Schedule (`clickSchedule: true` clicks it, only when you asked). Every short is checked before anything goes up. Needs Browse Hack 0.16.0. See [`shorts-pack.json`](#shorts-packjson-for-bulk-upload-shorts).
- **Monetised channels.** On a channel in the Partner Programme the form also sets Monetisation and answers Ad suitability, at full speed (Browse Hack 0.26.0's slow pace didn't help and is gone in 0.26.1). When Studio doesn't take the Ad suitability rating, Submit rating is pressed again for up to a minute, and the warning quotes what Studio said.
- **Videos already on a channel** (Browse Hack 0.26.0). Each tool switches the profile's YouTube to the channel and works in a Studio tab in front, closed when it's done (left open when Studio refuses a save, for you to look at):
  - `youtube_list_content`: the channel's Shorts, Videos or Live list, each with its `videoId`, title, visibility, date, draft, views, comments, likes, revenue and notices; `status` keeps scheduled, drafts, public, private or unlisted ones, and `emptyDays` adds the next empty days.
  - `youtube_get_details`: one video's details as `info.json` fields, and its visibility and schedule.
  - `youtube_set_visibility`: private, unlisted, public or scheduled (`scheduleAt`), then Save. `youtube_move_schedule`: a new day (and time) for a scheduled video.
  - `youtube_update_details`: changes only the `info.json` fields given (tags given replace the old ones, playlists are added to) and an optional thumbnail, then Save. `youtube_set_thumbnail`: the thumbnail alone.
  - `youtube_fill_drafts`: the popup's Autofill Shorts, 5 drafts a run by default.
  - `youtube_delete_videos`: deletes videos or drafts forever. It takes `confirmed: true`, only after you said yes to the videos named.

  To put a new short on a day another short has: `youtube_list_content` with `emptyDays`, `youtube_move_schedule` the short on that day to an empty one, then upload the new one with `scheduleAt` on the day.


### Comments, captions and posts (YouTube, Instagram, Facebook)

Browse Hack 0.27.0. Each tool works as the account signed in to the Chrome profile: on YouTube the channel its YouTube uses (or `channel`, switched first as Studio's Switch account does), on Facebook your profile or a Page you manage (`page`, switched with Facebook's own profile switcher). Only your own comments can be edited or deleted; for anyone else's the tool says whose it is. Deletes take `confirmed: true`, only after the user said yes to the comment named.

| | Read | Comment / reply | Edit a comment | Delete a comment | Description / caption | New post |
| --- | --- | --- | --- | --- | --- | --- |
| YouTube | `youtube_list_comments` | `youtube_post_comment` | `youtube_edit_comment` | `youtube_delete_comment` | `youtube_update_details` | `youtube_fill_uploads` |
| Instagram | `instagram_list_comments` | `instagram_post_comment` | `instagram_edit_comment` | `instagram_delete_comment` | `instagram_edit_caption` | `instagram_upload` |
| Facebook | `facebook_list_comments` | `facebook_post_comment` | `facebook_edit_comment` | `facebook_delete_comment` | `facebook_edit_post` | `facebook_upload` |

- **YouTube** comments go through youtube.com's own comment API (`youtubei/v1/next` and `youtubei/v1/comment/*`), called from a background youtube.com tab with its sign-in, as the watch page calls it. YouTube can take a minute to list a new reply; editing or deleting one waits up to 90 seconds for it. Reading works signed out; `isMine` and every write need YouTube signed in. A comment id is what `youtube_list_comments` gives (a reply's is `<parent>.<reply>`), or a link with `&lc=`.
- **Instagram** comments and captions go through instagram.com's own web API from an instagram.com tab (an open one, else one in the background). Instagram on the web has no comment editing, so `instagram_edit_comment` replaces the comment instead (posts the new text, deletes the old one), only with `replace: true`: the comment gets a new id and loses its likes and replies. `instagram_upload` fills Instagram's own Create dialog (one image or video, or a carousel of up to 10) in a tab brought forward, and stops on the caption step for you to click Share unless `share: true`.
- **Facebook** has no API Browse Hack calls: every tool uses Facebook's own buttons (the comment box, a comment's "Edit or delete this", a post's "Actions for this post" → Edit post, the composer) in Browse Hack's own facebook.com tab, in front while it works and closed when done. Facebook doesn't save a post with its text cleared, so `facebook_edit_post` can change a text but not remove it. A failure leaves the tab open to show what Facebook said. `facebook_list_comments` switches the post to All comments. `facebook_upload` stops before Post unless `share: true`. Facebook's UI is read in English.
- **Uploads** stream the local files to the extension in 1 MB pieces, as YouTube uploads do; they're held in the site's tab and handed to its own file input.
- **Testing.** `npm run test:live` (in `mcp/`) runs each platform end to end against the real sites: list, post, reply, edit, check, delete, check, and changes a caption or post text and puts it back. It runs only in a Chrome profile whose name contains "test", through the Browse Hack server already running (as a peer, never as an installed MCP server), and skips a platform whose target isn't set:

  ```bash
  BROWSE_HACK_LIVE_PROFILE=browse-hack-test \
  BROWSE_HACK_LIVE_YOUTUBE_VIDEO=https://youtu.be/<a video on the test channel> \
  BROWSE_HACK_LIVE_INSTAGRAM_POST=https://www.instagram.com/p/<a post of the test account>/ \
  BROWSE_HACK_LIVE_FACEBOOK_POST=https://www.facebook.com/<a post of the test account, with text on it> \
  npm run test:live
  ```

- **MediaMake's media library.** When `~/.mediamake/config.json` names a library (`{ "library": { "root": "~/Downloads/_LIBRARY", "inbox": "~/Downloads/_INBOX" } }`), `youtube_download`, `instagram_download`, `pinterest_bulk_start`, `google_images_bulk_start`, `midjourney_download_images` and `tripo_download` save into the inbox (`_INBOX/youtube`, `_INBOX/instagram`, `_INBOX/pinterest/<date>-<search>`, `_INBOX/google-images/<date>-<search>`, `_INBOX/midjourney/<set or date>`, `_INBOX/tripo`) unless you pass a `folder`, and MediaMake's `media` CLI files them into the library from there. Each file gets a `<file>.source.json` beside it (`schema: "mediamake.source/v1"`, `tool`, `ref`, the link, title, author, prompt, height, fps, `downloadedAt`), and a Pinterest session writes `_session.json` into its folder when it stops: every page visited with its search, and every pin saved or skipped with the search it came from. Before downloading, the server asks the library's catalog (`<root>/.catalog/library.db`, read only, Node 22.5 or later) and the inbox: YouTube videos and Instagram items it already has come back as `alreadyHave` with their path, and Pinterest and Google Images skip their pins and images (a Google Images file's `ref` is the image's address, with the page it is on as `pageUrl` and the search as `query`). `force: true` downloads anyway; a YouTube `maxHeight` above the library copy's height does too. Without the config the tools work as before.
- **Google AI Mode** answers are saved word for word: `google_ai_save_answers` asks each query at google.com/search?udm=50 in a background tab, waits for the answer to finish, and writes it to the file you name as Markdown (headings, lists, bold, links) with Google's cited sources at the end. The server writes the file itself, so the answer never passes through Claude. Queries run one at a time; `itemsFile` takes a long list. If a file comes out empty or holds the wrong part of the page, run one query with `saveHtml: true` and pass a CSS `selector`.

### Midjourney image tools

These call midjourney.com's own API from a midjourney.com tab (one opens in the background if none is open), signed in as you. Each job uses your GPU time; `mode` defaults to `relaxed`.

| Tool | What it does | Midjourney equivalent |
| --- | --- | --- |
| `midjourney_outcrop` | Puts an image in a bigger frame (`aspectRatio`, `anchor`, `scale`) and fills the rest | Editor → Move → aspect ratio → Submit edit |
| `midjourney_repaint` | Opens a brush tab. The user erases the parts to change, then clicks Repaint. Call `midjourney_repaint_status` after telling them | Editor → Erase → Submit edit |
| `midjourney_generate` | New images, optionally from your images, each in a role: `editImages` (up to 4, `--edit`), `imagePrompts` with `imageWeight` (`--iw`), `styleReferences` with a `percent` each and `styleWeight` (`--sref`, `--sw`), or `omniReferences` (`--oref`, V7) | Create page: the Attachments menu (Edit with prompt, Use for inspiration) and the Styles menu |
| `midjourney_vary` | Four variations of one result image (`strength` subtle or strong) | Vary (Subtle) / Vary (Strong) |
| `midjourney_upscale` | One result image at twice the size (`kind` subtle or creative) | Upscale (Subtle) / Upscale (Creative) |
| `midjourney_pan` | Extends one result image by half its width or height (`direction`) | Pan ← → ↑ ↓ |
| `midjourney_zoom_out` | Shrinks one result image in a same-shape frame and fills around it (`zoom` 1.1–2) | Zoom Out 1.5x / 2x |
| `midjourney_job_status` | Status of a job; `wait: true` waits for the images | |
| `midjourney_download_images` | Saves a job's images to Downloads | Download |

Images can be an `https://` URL, an absolute local file path (read by the MCP server), or `mj:<jobId>#<index>` for an earlier result. Jobs wait up to 4 minutes by default and return the four image URLs (`https://cdn.midjourney.com/<jobId>/0_<index>.png`). Longer relaxed jobs return their status; poll them with `midjourney_job_status`.

### Midjourney Explore

An image attached to a `midjourney_generate` prompt has a role, as on the site:

| Role on midjourney.com | Parameter | What Midjourney does with it |
| --- | --- | --- |
| Edit with prompt | `editImages` (up to 4; `editImage` for one) | Changes or combines the images following the prompt's instructions, keeping their subjects (`--edit`, V8 and V9). The result takes the first image's aspect ratio unless the prompt has `--ar` |
| Use for inspiration | `imagePrompts`, `imageWeight` (0–3, default 1) | Draws on their content, layout and colours for a new image (the old image prompts, `--iw`) |
| Extract style | `styleReferences`, `styleWeight` (0–1000, default 100) | Takes their look, never their content (`--sref`, `--sw`). Images and numeric sref codes can be mixed |

Several styles are blended. Each can be `{ "ref": "<image or code>", "percent": 80 }`, its slider in the site's Styles menu: 50 is the style as it is, 100 the strongest (ten times), 0 the weakest (a tenth); the percentages needn't add up to 100. They are sent the way the site writes them, `--sref <style>::<weight>`. The roles can be combined, and one image can be in more than one. Several edit images, percentages and the two weights need Browse Hack 0.29.0; with an older extension the tool says so before anything is sent.

`midjourney_explore` reads Midjourney's Explore, what the community publishes, from a midjourney.com tab: a search with `query` (as in Explore's search box), else a feed (`top_month` by default; also `top`, `top_week`, `hot`, `new`, `random`, `for_you`, `videos`, `video_top`, `video_hot`, …), 50 jobs a page (`page`, `pages`, `limit`). Each result has the prompt rebuilt as a command (`--ar`, `--sref`, `--p`, `--v` …), its `srefs` and `personalize` codes, the maker, `url` (the full-size PNG, or a video's MP4), a 384 px `preview`, its `page` on midjourney.com and a `ref` (`mj:<jobId>#<index>`) that `midjourney_generate` takes in `imagePrompts` or `styleReferences`. `midjourney_explore_styles` finds style codes in the Styles tab, by words, by a code or from a feed (`styles_top` by default), with preview pictures. `midjourney_explore_download` saves results: with the media library, into `_INBOX/midjourney/references/<date>-<search>` (so `media ingest` files them as references) with a sidecar holding the prompt, maker, model and search; what the library has comes back as `alreadyHave` (`force: true` saves it anyway). Search, styles and every feed but Top month need the tab signed in to midjourney.com; signed out, Midjourney answers Top month whatever feed is asked for, and the result has a `note` saying so.

### Reddit

`reddit_search` and `reddit_thread` read Reddit through its own JSON (the `.json` version of a search or a thread), fetched inside a reddit.com tab of your Chrome with your Reddit session: an open www.reddit.com or old.reddit.com tab, else one opened in the background (`close_tabs` closes it). From a script or curl, Reddit answers its bot wall instead. Needs Browse Hack 0.19.0.

- `reddit_search`: `query`, optional `subreddits` (`["nvidia", "technology"]`), `sort` (`relevance`, `top`, `new`, `comments`, `hot`), `time` (`hour`, `day`, `week`, `month`, `year`, `all`), `limit` (up to 250; Reddit sends 100 a page), `after` (the next page), `includeNsfw`, `selftextChars`. Each post: `id`, `title`, `subreddit`, `score`, `upvoteRatio`, `numComments`, `createdAt`, `permalink`, `url`, `domain`, `selftext` (trimmed), `flair`.
- `reddit_thread`: `post` (a permalink, a comment's permalink, a share link `reddit.com/r/<sub>/s/<code>`, `redd.it/<id>` or an id from `reddit_search`), `sort` (`top`, `best`, `controversial`, `new`, `old`, `qa`), `limit` top-level comments (default 25), `replies` under each (default 2), `depth` levels of replies (default 1), `bodyChars` (default 400). Returns the post, `commentsInThread`, `commentsShown`, `topLevelNotShown` and the comment tree: `author`, `op`, `body`, `score`, `depth`, `createdAt`, `permalink`, `replies` (direct replies Reddit knows of) and `children`.
- **When `search.json` is blocked.** On some networks Reddit answers its search-type JSON (`search.json`, `by_id`, `subreddits/search`) with "You've been blocked by network security" even when you're signed in, while threads and listings still answer (seen 11 Nov 2026). `reddit_search` then reads old.reddit.com's own search page in an old.reddit.com tab (the results you'd see there, in its order) and says so in `source` and `sourceNote`; the posts have the same fields except `upvoteRatio`. The server remembers the block for 30 minutes and goes straight to the page. With `saveTo`, the page's HTML is saved beside the JSON (`htmlFiles`).
- **No usernames.** Posts have no author. A comment's `author` is `user-` and six characters hashed from the thread and the name: one person keeps one label all through a thread, and it means nothing outside it. Moderators' pinned notes and removed comments with no replies are left out (`skipped` counts them).
- **Politely.** One request at a time per Chrome profile, 1.5 s apart; when Reddit's rate-limit headers say few requests are left, the next one waits for the window to reset (or fails, saying how long, when that's over 90 s). A block page, a login wall or a 429 comes back as an error naming it and what to clear in Chrome.
- **`saveTo`** (an absolute folder, e.g. a project's `research/reddit`) also writes `reddit-search-<query>-<sort>-<time>-<date>.json` or `reddit-thread-<id>-<title>.json`: `schema: "browse-hack.reddit/v1"`, the request URLs, `fetchedAt`, the params, the result and `raw`, Reddit's answer as it came (usernames included, for citing). An existing file is kept; the new one gets `-2`, `-3` ….

### Phrasly

`phrasly_humanize`, `phrasly_settings` and `phrasly_status` drive [Phrasly](https://phrasly.ai)'s AI humanizer in your Chrome, signed in as you. Their descriptions tell Claude to use them **only when you ask** to humanize text or to use Phrasly. Needs Browse Hack 0.20.0 and a Phrasly plan; sign in at phrasly.ai in the same Chrome profile.

- **One tab, one job at a time.** Browse Hack opens its own Phrasly tab on the humanizer (`https://phrasly.ai/dashboard/humanizer`) in the background and reuses it, so your own Phrasly tabs are never touched. A run pastes the text, presses **Humanize**, waits for the output to settle, then presses **Next draft** for each further draft. One job starts a minute at most (each draft is a job) and a job may take 300 s, the pacing the live site taught; 3 drafts take about 3 minutes.
- **`phrasly_humanize`**: `text` (30 to 5,000 words: shorter or longer text is refused before anything is sent), `drafts` (1 to 5, default 3), and optional `settings` overrides for this run: `model` (`"Phrasly Ultra"`), `mode` (`Gentle`, `Light`, `Balanced`, `Strong`, `Max`, or its step 1 to 5) and `sentences` (`Longer` or `Shorter`). Returns `drafts` (`[{ draft, text, words, sameAs? }]`, the page's draft numbers), `wordsIn`, `settingsUsed`, `defaults`, `overridden`, `pageSettingsRestored`, `runsToday`, `ultraToday`, `ultraWarnAt` and, when it applies, `warning`, `resumed`, `incomplete` (fewer drafts than asked, and why) and `notes`.
- **Settings.** The first run reads Phrasly's own settings off its page (the model, the Rewrite approach mode, and sentence length and Text settings' switches from what the page saved in its storage) and keeps them as the defaults every run uses (`phrasly_settings`; `refresh: true` reads them again). A run's overrides are put on the page for that run and put back after it, so Phrasly's own saved settings never change. A model or sentence-length override opens Phrasly's dialogs, which can't finish their animations in a background tab, so the tab is reloaded after such a run.
- **Captchas.** If Phrasly shows a captcha, nothing is pressed: the tab comes to the front and the call answers `needsUser: "captcha"`, a `message` for you, the `tabId` and the drafts made so far. Complete the check in that tab, then ask Claude to carry on: the next call with the same text and settings picks up from those drafts. A signed-out tab answers `needsUser: "signin"` the same way.
- **Ultra documents.** Phrasly may move a plan off Ultra after about 50 Ultra documents in a day (its fair-use terms). Browse Hack counts each draft as one, per local day, and warns from 40 (`phrasly_status`, and `warning` on every run past it). `phrasly_status` also shows whether a captcha is showing, the run in progress or the last one, and the seconds until the next job may start. The popup's **Phrasly** tab shows the same and can read the settings again.
- When Phrasly changes its page: the extension's `phrasly.probe` method describes the humanizer page as it is now (fields, controls, dialogs), read-only, for fixing `get-into-zone/lib/phrasly/selectors.ts`.

### Midjourney batches

For more than a few prompts, `midjourney_batch_start` takes the whole list (`jobs`, or a `jobsFile` for long lists) and a `folder`, and returns at once. In the background it keeps `concurrency` jobs (default 6) in Midjourney, relaxed by default, polls them together, and saves each job's images to the folder as `<name>-<index>.png`. Each job has its own prompt and, like `midjourney_generate`, optional `editImages`, `imagePrompts`, `imageWeight`, `styleReferences` (with a `percent` each), `styleWeight`, `omniReferences` and `extraFlags`; a reference image used by many jobs is uploaded once.

- Progress, saved and failed jobs, and recent errors: `midjourney_batch_status` (`waitMs` waits for the batch to finish). Every step is also in `<folder>/state.json` and `<folder>/run.log`.
- If Chrome closes, the extension restarts or the computer sleeps, calls time out after a few minutes at most and are retried without counting against the job; jobs already in Midjourney are picked up again. On a Mac the batch keeps the computer awake while it runs.
- Moderation refusals fail a job at once with Midjourney's reason; jobs Midjourney errors on are sent again, up to 4 times. `retryFailed` sends failed jobs again.
- `midjourney_batch_pause` stops sending new jobs and lets the ones in Midjourney finish (`now` stops at once). `midjourney_batch_start` on the same folder resumes, also from a new Claude session, and adds any new jobs. A batch runs in the MCP server of the session that started it, so it stops when that session ends; resume it the same way.

### Tripo

Browse Hack works with Tripo (studio.tripo3d.ai) the way you would, in your signed-in Chrome: it reads your account, your models, a model's record and the gallery search through Tripo's own API with the page's sign-in (no token ever leaves the page), and it generates by filling Tripo's create form in a background "Browse Hack" Tripo tab and clicking Generate. Needs Browse Hack 0.22.0.

| Tool | What it does |
| --- | --- |
| `tripo_status` | Signed in, plan, credits (and when some expire), the Free plan's exports left this month, which model versions Tripo exports only to paying members, the current and recent generate jobs |
| `tripo_list_models` | Your own models: version (H3.1…), prompt, T-pose / texture / PBR settings, link, and how each would be saved |
| `tripo_search_gallery` | Tripo's community gallery: id, title, caption, author, likes, link |
| `tripo_download` | Any model's GLB (yours or the gallery's, any version) and preview picture into `_INBOX/tripo/<title>-<id>.glb` with a `<file>.source.json` (`tool: "tripo"`, page, author, prompt, model version, generation settings, `license`). `via`: `auto` (default), `viewer` or `export`. Models the library has come back as `alreadyHave` |
| `tripo_generate` | Text or image to 3D: `prompt` or `image`, `model` (H3.1, H3.0, H2.5), `tPose`, `texture`, `textureQuality`, `pbr`, `removeLighting`, `topology`, `privacy`, `count`; waits for each model and can `download` it |
| `tripo_job_status` | A generate job's status, percent and time left; the model once it's done |

Things to know:
- **Credits need your OK.** `tripo_generate` reads the price on Tripo's own Generate button (H3.1 was 55 credits a model, H2.5 40) and the balance first. Without `approvedCredits` covering the batch it generates nothing and answers with the price per model and the total; with too few credits it refuses. Exporting someone else's gallery model costs credits too (5), capped the same way in `tripo_download`.
- **Any model downloads.** Every Tripo model page loads the model's GLB for its viewer; Browse Hack saves that copy (meshopt-compressed, `-meshopt` in its name; Blender 5.2 imports it as it is) for your models and the gallery's, any version. Where Tripo offers its own Export to your account, that gives the full-quality file: `auto` uses it when it's free (your own models your plan exports; the Free plan exports H2.5, 15 a month), and `via: "export"` asks for it on a gallery model (5 credits). Each file's `license` says how it was saved and, for the viewer's copy, why not Tripo's Export.
- **T-pose for characters** you'll rig: without it Tripo may leave out the hands. Tripo GLBs face +X in Blender.
- **One job at a time** on the Free plan; a model takes 4 to 15 minutes. A captcha brings Tripo's tab forward for you to clear; it's never solved.
- Generate's settings (Geometry & Texture) are Tripo's own and Tripo keeps the last ones used for next time.

### Suno

Browse Hack makes songs the way you would: in a background "Browse Hack" suno.com tab it fills Suno's Create form (Advanced) and clicks Create, so Suno runs its usual checks. Songs, workspaces, credits and downloads left are read through suno.com's own API with your sign-in. It never calls Suno's generate endpoint itself.

| Tool | What it does |
| --- | --- |
| `suno_status` | Plan, credits, downloads left this month, models, upload limits; MediaMake channels with their linked Suno workspace and project; the library inbox |
| `suno_create` | A new song from `lyrics` (or `instrumental`), `styles` and the form's settings: `excludeStyles`, `title`, `model`, `vocalGender`, `weirdness`, `styleInfluence`, `variety`, `maxMode`. Makes two takes |
| `suno_cover` | A cover, extension, mashup, sample or inspiration (`kind`) `from` a Suno song, a MediaMake library item (a song that came from Suno is covered from Suno; any other file is uploaded) or an audio file. Uploading needs `rightsConfirmed: true` |
| `suno_list_songs`, `suno_get_songs`, `suno_list_workspaces` | Your songs (by workspace or channel, with a search), songs by id, your workspaces |
| `suno_download` | Clicks each song's own Download and files it as `_INBOX/suno/<channel>/<set>/<Title> [<id>].mp3` with a `<file>.source.json` (styles, lyrics, model, settings, parent, workspace, channel). Songs the library has come back as `alreadyHave`. Uses one Suno download per song |
| `suno_list_generations`, `suno_rate` | The channel's takes in MediaMake cloud (search by text, rating, model, kind, parent); rate keeper / maybe / reject, optionally downloading keepers |
| `suno_list_presets`, `suno_save_preset` | A channel's saved styles in MediaMake cloud, shared with its team and the Variations button |
| `suno_batch_start`, `suno_batch_status`, `suno_batch_pause` | Many songs or covers in the background, like the Midjourney batches: a few in Suno at once, each recorded, resumable from `<folder>/state.json` |

Things to know:
- **Credits:** each Create spends credits. The tools report them, and a batch stops under `minCredits` (default 200).
- **Captchas:** a captcha brings the tab forward and waits (`waitForUserMs`, default 5 minutes). It's never solved or skipped.
- **Downloads:** they're metered by Suno, so only keepers are downloaded unless `download: "all"`.
- **Recording:** takes are recorded through MediaMake's `/api/generations`. Until a MediaMake deploy has it, recording is skipped and the tools say so.
- **Channels:** the MCP server passes the library's channels (`~/.mediamake/config.json`) to the extension, and the popup's Suno tab links each one to a Suno workspace and a MediaMake project.

The [`suno-songs`](skills/suno-songs/SKILL.md) skill tells Claude how to use these.

The vary, upscale, pan and zoom tools take one of your own finished results (`jobId` plus `index`, or a `cdn.midjourney.com/<jobId>/0_<index>.png` URL) and reuse its prompt. Upscales return one image. On `--v 8.1`/`8.2`, pan and zoom are sent as Editor jobs, as midjourney.com does; older versions use Midjourney's pan and zoom jobs. `--v 8` has no upscale, pan or zoom.

## Updates

Installed through MediaMake (the install prompt from Browse Hack's page, following MediaMake's [install.md](https://github.com/microfox-ai/mediamake/blob/main/install.md)), Browse Hack keeps itself up to date:

- **The MCP server.** A minute after it starts and then every 6 hours, the server asks MediaMake for `mcp/browse-hack`'s live version (`GET /api/catalog/versions`, with the update token the install saved in `~/.mediamake/config.json`). When it's newer than `~/.mediamake/mcp/browse-hack`, it fetches the install plan, downloads the package, checks its sha256, and swaps the new files in. Servers already running keep their code; the next Claude session runs the new one, and the first tool result in a running session says so once.
- **The Chrome extension.** It picks the newest `vX.Y.Z` release here with `browse-hack-chrome.zip`. When that's newer than `~/Extensions/browse-hack-chrome`, it downloads the zip, checks GitHub's sha256 digest, swaps the folder's files (the same folder keeps the extension id and its settings), and calls `extension.reload` in each connected Chrome profile that loads the extension from that folder, then waits for each to reconnect on the new version. A profile is matched by its extension id, which Chrome derives from the folder's path. While a profile is busy (YouTube or Pinterest downloads, other Claude calls in flight, as `extension.status` reports) the update waits and tries again every 15 minutes. Extensions older than 0.10.0 can't reload themselves: the folder is updated and `get_status` asks for one click on the reload icon.
- **Builds in a git checkout, and other folders.** For a profile that loads the extension from anywhere else, the server looks up that extension id in the browser's profile preferences (`extensions.settings.<id>.path`, read only) to find the folder. It never writes to it. When the folder is a build inside a git checkout (such as `get-into-zone/build/chrome-mv3-prod` here) and a newer release is out, `get_status` and `update_browse_hack` say so and give the commands that update it (`git -C <checkout> pull --ff-only`, then `npm install` and `npm run build` in the package); Claude runs them only if you agree. Once a newer build is on disk, the next check reloads Chrome on it. A profile on some other folder is named with the way to switch to MediaMake's folder.
- **One at a time.** Each Claude session runs its own server; the one holding `~/.mediamake/updates/browse-hack.lock` checks, and the result is kept in `~/.mediamake/updates/browse-hack.json` for the others.
- **Versions and release notes.** `get_status` shows the MCP version this session runs, the one installed for the next session, the live versions, each Chrome profile's extension version, and the release notes of the last update. `update_browse_hack` checks and installs right away and reports the versions before and after; `reloadBusy` reloads the extension even while it's busy. The same versions and notes are on Browse Hack's page on MediaMake.
- **Turning it off.** `"autoUpdate": false` in `~/.mediamake/config.json` (or `update_browse_hack` with `autoUpdate: false`, or `BROWSE_HACK_AUTO_UPDATE=0` in the server's environment) stops the automatic checks; asking for an update still works.

MCP servers that weren't installed through MediaMake (Claude Desktop's `.mcpb`, a server run from this checkout) aren't touched; `get_status` says where this session's server runs from. Without an update token (installs from before 0.8.0), saying "update browse hack" once with an install prompt from MediaMake saves one.

Releases: [`CHANGELOG.md`](CHANGELOG.md) holds the release notes; merging to `main` releases the MCP to the catalog (see the [main README](../README.md#releases-are-automatic)).

## Skills

[`skills/`](skills) holds Claude Code skills that tell Claude when and how to use the Midjourney image tools:

| Skill | For requests like |
| --- | --- |
| [`midjourney-outcrop`](skills/midjourney-outcrop/SKILL.md) | "make this 16:9", "extend the background", "zoom out" |
| [`midjourney-repaint`](skills/midjourney-repaint/SKILL.md) | "erase the sign", "change just the jacket", "repaint this face" |
| [`midjourney-style-reference`](skills/midjourney-style-reference/SKILL.md) | "make a poster in the style of this image" |
| [`midjourney-restyle`](skills/midjourney-restyle/SKILL.md) | "turn this photo into anime / watercolor / pixel art" |
| [`midjourney-iterate`](skills/midjourney-iterate/SKILL.md) | "vary the second one", "upscale that", "pan left", "zoom out 2x" |
| [`suno-songs`](skills/suno-songs/SKILL.md) | "make a song on Suno", "cover this song in metal", "3 variations of this", pasted "Suno song:" blocks |

Install them for every project (symlinks into `~/.claude/skills`, so edits here apply right away; `-- --copy` copies instead):

```bash
npm run install-skills
```

## Configuration

| Variable | Default | Use |
| --- | --- | --- |
| `BROWSE_HACK_PORT` | `17892` | Port to listen on. Change the port in the extension's Settings to match. |
| `BROWSE_HACK_EXTENSION_ID` | any | Accept only this extension id (shown on `chrome://extensions`). |

Pass them with `-e NAME=value` in `claude mcp add`, or an `"env"` object in the Desktop config. With the `.mcpb` install, set them in the extension's settings in Claude Desktop.

## Security

- The server listens on `127.0.0.1` only.
- Web pages can open WebSockets to localhost, but the server rejects any connection that carries a web page's `Origin`. Only extensions (`chrome-extension://…`) and local processes get in. Set `BROWSE_HACK_EXTENSION_ID` to accept only this extension.
- Any program on your computer can reach the port, the same as any local process can reach your browser profile. Turn the switch off in Settings when you don't want Claude to use the extension.
- `get_settings` never returns the Mediamake sign-in or API key, only the account and how it's signed in. Claude can't set an API key; the user does that in the popup.
- If the extension goes silent for a minute (Chrome froze, the computer slept), the server drops its connection so pending calls fail instead of hanging, and the extension reconnects.

## Develop

```bash
npm run build     # compile to dist/
npm run inspect   # try the tools in the MCP Inspector
npm run pack:mcpb # build browse-hack.mcpb for Claude Desktop
```

`pack:mcpb` bundles `src/` into a single `server/index.js` with esbuild (no `node_modules` in the bundle), copies [`manifest.json`](manifest.json) with the version from `package.json` and the tool list read from the server itself, and packs it with the [`mcpb`](https://github.com/modelcontextprotocol/mcpb) CLI. New tools show up in the bundle without editing the manifest.

The extension side lives in [`get-into-zone/lib/mcpBridge.ts`](../get-into-zone/lib/mcpBridge.ts): each tool calls a method there (`youtube.download`, `pinterest.bulkStart`, …). To add a tool, add a method to `commands` in that file and a `tool(...)` line in [`src/index.ts`](src/index.ts).

The extension can call the server the other way round, for what only a program on the computer can do. The hub's `welcome` names those methods; today they're `window.lift` and `window.lower` on Windows ([`src/windowLift.ts`](src/windowLift.ts)). Windows doesn't let Chrome take the foreground from the app you're in, and YouTube Studio only draws its menus and upload form in a window that's on screen. So the server lifts the Studio tab's window above that app without taking focus, then puts it back afterwards.

## `info.json` for YouTube uploads

Put it in the upload folder beside the video. Only `channel` and the title are required; a field you leave out keeps YouTube's default. Paths are relative to the folder.

```json
{
  "channel": "@anime-music-zone",
  "video": "Goten Theme.mp4",
  "titleFile": "title.txt",
  "descriptionFile": "description.txt",
  "thumbnail": "thumbnails/goten-A.jpg",
  "playlists": ["OST Tracks"],
  "madeForKids": false,
  "ageRestricted": false,
  "paidPromotion": false,
  "alteredContent": true,
  "tags": ["goten theme", "dragon ball ost"],
  "language": "en",
  "category": "Music",
  "license": "standard",
  "allowEmbedding": true,
  "notifySubscribers": true,
  "shortsRemixing": "video-and-audio",
  "automaticChapters": true,
  "featuredPlaces": true,
  "automaticConcepts": true,
  "comments": "on",
  "commentModeration": "basic",
  "whoCanComment": "anyone",
  "commentSort": "top",
  "showLikes": true,
  "visibility": "scheduled",
  "scheduleAt": "2026-11-09T18:30",
  "premiere": false,
  "monetization": true,
  "adSuitability": "none",
  "endScreen": { "importFrom": "Full Metal Heart - Edward Elric 「 AMZ 」( Lyric Video )", "playlist": "OST Tracks" },
  "cards": [{ "channel": "@get-into-zone", "message": "Music on Get into Zone", "teaser": "Music on Get into Zone" }],
  "abTest": [
    { "thumbnail": "thumbnails/goten-A.jpg", "title": "Goten Theme - Gregorian Chant" },
    { "thumbnail": "thumbnails/goten-B.jpg", "title": "Goten Theme, as a Gregorian Chant" }
  ]
}
```

| Field | What it fills |
| --- | --- |
| `channel` | The channel to switch to: `@handle`, its name as Studio's Switch account lists it, or its `UC…` id |
| `video` | The video file. Default: the only video in the folder |
| `title` / `titleFile` | The title (100 characters at most). Default: the first line of `title.txt` |
| `description` / `descriptionFile` | The description (5000 bytes at most). Default: `description.txt` when it exists |
| `thumbnail` | A JPG or PNG. Default: the only image in `thumbnails/` (unless `abTest` has thumbnails), or `thumbnail.jpg`/`.png`. Needs a phone-verified channel |
| `playlists` | Playlist names to tick; they must exist on the channel |
| `madeForKids` | Audience. Default `false` (No, it's not Made for Kids) |
| `ageRestricted`, `paidPromotion` | `true` or `false` |
| `alteredContent` | Show more → AI use (altered or synthetic content, including AI music that's the focus of the video) |
| `automaticChapters`, `featuredPlaces`, `automaticConcepts`, `allowEmbedding`, `notifySubscribers`, `showLikes` | The Show more checkboxes |
| `tags` | A list, or one comma-separated string (500 characters in all) |
| `language` | Video language: a code (`en`, `te`, `ja`) or its name (`English`) |
| `category` | `Music`, `Entertainment`, `Film and animation`, `Gaming`, `Education`, `People and blogs`… |
| `license` | `standard` or `creative-commons` |
| `shortsRemixing` | `video-and-audio`, `audio-only` or `off` |
| `comments`, `commentModeration`, `whoCanComment`, `commentSort` | `on`/`off`; `none`/`basic`/`strict`/`hold-all`; `anyone`/`subscribers`; `top`/`newest` |
| `visibility` | `private`, `unlisted`, `public` or `scheduled` |
| `scheduleAt` | `YYYY-MM-DDTHH:MM` (24-hour) in the time zone Studio shows; sets visibility to scheduled |
| `premiere` | Set as Premiere (public or scheduled only) |
| `monetization` | The Monetisation step (channels in the Partner Programme): `true` (On) or `false` (Off). Default On |
| `adSuitability` | The Ad suitability step that follows: `none` ticks None of the above and clicks Submit rating; `skip` leaves it to you. Default `none` |
| `endScreen` | Video elements → End screen → Import from video: that video's title, or `{ "importFrom": "<title>", "playlist": "<playlist>" }` to also point the imported playlist element at another playlist |
| `cards` | Video elements → Cards: channel cards, each `{ "channel": "@handle or name", "message": "…", "teaser": "…" }` (30 characters each; the teaser defaults to the message) |
| `abTest` | Details → A/B testing: 2 or 3 variants, each `{ "thumbnail": "<file>", "title": "…" }`. Thumbnails on every variant, titles on every variant, or both (Studio's Thumbnail only, Title only, or Title and thumbnail); it clicks Set test |

Subtitles and the Checks step are left as they are.

## `shorts-pack.json` for Bulk Upload Shorts

The popup's YouTube Studio tab (**Bulk Upload Shorts**) and the `youtube_bulk_upload_shorts` tool upload every short a folder's `shorts-pack.json` lists.
`defaults` holds the `info.json` fields the shorts share; each entry of `shorts` adds its own and wins over them.
Paths are relative to the folder. A short without `scheduleAt` goes on the next day from `schedule.from` (default
tomorrow) that has no short on the channel's Shorts tab, at `schedule.time`. Days the pack's own shorts take with their
`scheduleAt` count as taken too, so two shorts of one pack never share a day.

```json
{
  "channel": "@atomic-rap",
  "schedule": { "time": "18:30", "from": "2026-11-06" },
  "defaults": {
    "descriptionFile": "description.txt",
    "tags": ["deadpool", "aura edit"],
    "madeForKids": false,
    "alteredContent": false,
    "category": "Entertainment",
    "monetization": true,
    "adSuitability": "none"
  },
  "shorts": [
    { "video": "shorts/deadpool-1.mp4", "title": "Deadpool Aura Edit #deadpool" },
    { "video": "shorts/deadpool-2.mp4", "title": "Deadpool Aura Edit #deadpool", "scheduleAt": "2026-11-20T09:00" }
  ]
}
```

The same tab's **Autofill Shorts** needs no file: for each draft on the channel's Shorts tab it copies the details and
title of the most similar short already filled in (by title; else the latest) and schedules it on the next day that has
no short. With **Click Schedule for me** on, the popup clicks Schedule on uploads that have a schedule; off, each waits in
its own tab.
