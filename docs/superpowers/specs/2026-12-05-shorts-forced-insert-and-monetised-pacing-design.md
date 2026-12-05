# YouTube Studio tools for agents, and a human pace on monetised channels

Approved in conversation on 2026-12-05 (revised the same day: tools instead of a pack field).

## Intent

1. An agent should be able to manage a channel's schedule itself: put a Short on a chosen day and
   move the Short already there to the next empty day, or anything else. The user asked for simple,
   fundamental MCP tools rather than one baked-in "forced insert".
2. On monetised channels (YouTube Partner Programme) the upload fill often fails at Ad suitability.
   When the upload dialog has a Monetisation step, the fill pauses like a person at every step.

## Tools (MCP, each backed by an extension command)

| Tool | What it does in Studio |
| --- | --- |
| `youtube_list_content` | Reads a channel's Shorts, Videos or Live list: id, title, visibility, date, draft, views, comments, likes, revenue, notices; filter by status; the next N empty days from a date. |
| `youtube_get_details` | One video's details as info.json fields, plus its visibility and schedule. |
| `youtube_set_visibility` | Private, unlisted, public or scheduled (with `scheduleAt`) on the video's page, then Save. |
| `youtube_move_schedule` | A scheduled video's new date (its time kept unless given), then Save. |
| `youtube_update_details` | Changes only the given info.json fields (title, description, tags, playlists, category, made for kids, …) and an optional thumbnail, then Save. Tags given replace the old ones; playlists given are added. |
| `youtube_set_thumbnail` | Replaces the thumbnail from a local image, then Save. |
| `youtube_delete_videos` | Deletes videos or drafts forever (options menu → Delete → tick → Delete forever). Needs `confirmed: true`, only after the user named them. |
| `youtube_fill_drafts` | The popup's autofill: fills the channel's Shorts drafts from their closest filled-in Short and schedules each on an empty day. |

A forced insert is then: list the schedule, move the Short on that day to the next empty day,
upload the new Short with `scheduleAt` on the day.

## Also

- `youtube_bulk_upload_shorts`: days the pack itself fixes with `scheduleAt` count as taken when the
  other Shorts get empty days (two Shorts of one pack could land on one day).
- Human pace: randomised pauses of seconds between fields and steps, longest on Monetisation and
  Ad suitability, only when the dialog's stepper has a Monetisation step. Fill timeouts go from 5 to
  10 minutes. The result says the pace was used.

## Non-goals / anti-goals

- No `insertOn` pack field (the user chose tools only). No cascade moves.
- Never delete without `confirmed: true`; never publish unless asked (set_visibility public says so).
- A failed Save leaves the tab open for the user; nothing is retried blindly.

## Studio facts (inspected 2026-12-05 on a private Short's page)

- Page: `ytcp-video-details-section` with the same editor fields as the upload dialog's Details,
  Save `ytcp-button#save`, Undo `#discard`, options `#overflow-menu-button`.
- Visibility: `ytcp-video-metadata-visibility #select-button` opens `ytcp-video-visibility-edit-popup`
  holding `ytcp-video-visibility-select` (radios PRIVATE, UNLISTED, SUPERFANS_ONLY, PUBLIC;
  `#second-container-expand-button` for Schedule with `#datepicker-trigger` and
  `#time-of-day-container input`), Done `#save-button`.
- Delete: options item `tp-yt-paper-item[test-id="VIDEO_DELETE"]` → `ytcp-video-delete-dialog`
  with `#confirm-checkbox`, `#confirm-button` (off until ticked), `#cancel-button`.
- Content list cells: `tablecell-restrictions`, `-visibility`, `-date`, `-views`, `-revenue`, `-comments`.

Versions: extension 0.26.0, MCP 0.22.0.
