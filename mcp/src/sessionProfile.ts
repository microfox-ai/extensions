// The Chrome profile a Claude session picked with use_profile, kept on disk so the pick outlives this
// server. The Claude app starts a new copy of the server when a session is resumed (hours later, or
// after a restart of the app), and that copy asked the user for the profile all over again.
//
// The app names the session in the server's environment; where it names none (Claude Desktop's chat),
// nothing is kept and the pick lasts as long as the server, as before. The file holds profile ids and
// their labels only.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

const KEEP_MS = 30 * 24 * 3600_000

export interface SavedPick {
  profileId: string
  label: string
}

type Saved = Record<string, SavedPick & { at: number }>

/** The Claude session this server was started for, or nothing when the app names none. */
export function sessionKey(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.CLAUDE_CODE_SESSION_ID?.trim() || env.CLAUDE_CODE_HOST_SESSION_ID?.trim() || undefined
}

export const sessionProfilesFile = (home = homedir()) => join(home, ".mediamake", "browse-hack-sessions.json")

/** One session's pick. Reading and writing never throw: a tool must not fail over this file. */
export class SessionProfiles {
  constructor(
    /** sessionKey(); with none, nothing is kept. */
    private key: string | undefined,
    private file = sessionProfilesFile(),
    private now: () => number = Date.now
  ) {}

  get(): SavedPick | undefined {
    if (!this.key) return undefined
    const saved = this.read()[this.key]
    return saved ? { profileId: saved.profileId, label: saved.label } : undefined
  }

  set(profileId: string, label: string) {
    if (!this.key) return
    try {
      const all = this.read()
      all[this.key] = { profileId, label, at: this.now() }
      mkdirSync(dirname(this.file), { recursive: true })
      const draft = `${this.file}.${process.pid}.tmp`
      writeFileSync(draft, JSON.stringify(all, null, 2))
      renameSync(draft, this.file)
    } catch {
      // The pick still holds for as long as this server runs.
    }
  }

  /** Every pick younger than 30 days. */
  private read(): Saved {
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.file, "utf8"))
    } catch {
      return {}
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const fresh: Saved = {}
    for (const [key, value] of Object.entries(parsed as Record<string, any>)) {
      if (typeof value?.profileId !== "string" || typeof value.at !== "number") continue
      if (this.now() - value.at > KEEP_MS) continue
      fresh[key] = { profileId: value.profileId, label: typeof value.label === "string" ? value.label : value.profileId, at: value.at }
    }
    return fresh
  }
}
