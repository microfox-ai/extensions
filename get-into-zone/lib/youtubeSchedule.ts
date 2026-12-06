// Reading and writing the schedule's date and time the way YouTube Studio shows them.
// Studio formats the time with Chrome's Intl, which puts a narrow no-break space
// (U+202F) before "pm" ("6:30 pm"), and rewrites whatever is typed into that form,
// so the fields are compared by value (the day, the minutes), never as text.
// Also Studio's dates ("12 Jan 2027", "Nov 3, 2026") and a video's visibility line.

/** A time as minutes after midnight: "18:30", "6:30 pm", "6:30 PM", "6.30 p.m."; null when it isn't one. */
export function timeMinutes(value: string): number | null {
  const match = value.match(/(\d{1,2})[:.](\d{2})(?:\s*([ap])\.?\s*m\.?)?/i)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (minute > 59) return null
  if (match[3]) {
    if (hour < 1 || hour > 12) return null
    return ((hour % 12) + (match[3].toLowerCase() === "p" ? 12 : 0)) * 60 + minute
  }
  return hour > 23 ? null : hour * 60 + minute
}

/** HH:MM written the way `sample` (the box's own value) is: 12-hour with its separator and case, or 24-hour. */
export function timeLike(sample: string, hour: number, minute: number): string {
  const mm = String(minute).padStart(2, "0")
  const twelve = sample.match(/\d{1,2}([:.])\d{2}(\s*)([ap])(\.?)\s*m(\.?)/i)
  if (twelve) {
    const [, colon, space, letter, dot] = twelve
    const upper = letter === letter.toUpperCase()
    const suffix = dot ? (hour < 12 ? "a.m." : "p.m.") : hour < 12 ? "am" : "pm"
    return `${hour % 12 || 12}${colon}${mm}${space}${upper ? suffix.toUpperCase() : suffix}`
  }
  const colon = sample.match(/\d([:.])\d/)?.[1] || ":"
  return `${String(hour).padStart(2, "0")}${colon}${mm}`
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

/** Studio's date column ("12 Jan 2027 Scheduled", "Nov 3, 2026 Published") as YYYY-MM-DD. */
export function studioDay(text: string): string | null {
  const dayFirst = text.match(/(\d{1,2})\s+([A-Za-z]{3,})\.?,?\s+(\d{4})/)
  const monthFirst = text.match(/([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})/)
  const [day, month, year] = dayFirst
    ? [dayFirst[1], dayFirst[2], dayFirst[3]]
    : monthFirst
      ? [monthFirst[2], monthFirst[1], monthFirst[3]]
      : []
  const index = month ? MONTHS.indexOf(month.slice(0, 3).toLowerCase()) : -1
  if (index < 0) return null
  return `${year}-${String(index + 1).padStart(2, "0")}-${String(Number(day)).padStart(2, "0")}`
}

export type VisibilityState = {
  visibility: "private" | "unlisted" | "public" | "scheduled" | "draft" | "top-fans" | null
  /** A schedule's day (YYYY-MM-DD) and time (HH:MM, Studio's time zone). */
  date: string | null
  time: string | null
}

/** What a video's page says under Visibility: "Private", "Scheduled 29 Dec 2026, 6:30 pm"… */
export function readVisibility(shownText: string): VisibilityState {
  const textNow = shownText.replace(/\s+/g, " ").trim()
  const word = textNow.toLowerCase()
  const visibility: VisibilityState["visibility"] = /^schedul/.test(word)
    ? "scheduled"
    : /^public/.test(word)
      ? "public"
      : /^private/.test(word)
        ? "private"
        : /^unlisted/.test(word)
          ? "unlisted"
          : /^draft/.test(word)
            ? "draft"
            : /^(top fans|superfans|members)/.test(word)
              ? "top-fans"
              : null
  if (visibility !== "scheduled") return { visibility, date: null, time: null }
  const minutes = timeMinutes(textNow.replace(/^\D+/, "").replace(/^\d{1,2}\s+[A-Za-z]{3,}\.?,?\s+\d{4}|^[A-Za-z]{3,}\.?\s+\d{1,2},?\s+\d{4}/, ""))
  return { visibility, date: studioDay(textNow), time: hhmm(minutes) }
}

function hhmm(minutes: number | null): string | null {
  return minutes === null ? null : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
}

/** A schedule as the Visibility popup shows it: its date trigger ("7 Dec 2026") and time box ("6:30 PM").
 *  A scheduled video's page says only "Scheduled", so this is where its day and time are. */
export function scheduleShown(dateText: string, timeText: string): { date: string | null; time: string | null } {
  return { date: studioDay(dateText), time: hhmm(timeMinutes(timeText)) }
}

/** A video's visibility in one line: what Studio says, with a schedule's day and time when Studio's words don't have them. */
export function visibilityLine(state: (VisibilityState & { text: string }) | undefined): string | undefined {
  if (!state) return undefined
  if (state.visibility !== "scheduled" || !state.date || studioDay(state.text)) return state.text
  return [state.text || "Scheduled", state.date, state.time].filter(Boolean).join(" ")
}
