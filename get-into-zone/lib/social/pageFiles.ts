// Local files for Instagram's and Facebook's own upload dialogs. The MCP server reads each file and streams it here
// in 1 MB base64 pieces (social.uploadChunk, the same pieces as YouTube uploads); each piece goes straight into the
// site's page and is kept there (world MAIN) until the dialog's file input asks for it. Then the pieces become one
// File, set on the input as if it had been picked in the file chooser.
//
// Set from the page's own world, as YouTube Studio's thumbnail taught (contents/youtubeStudioPage.ts): a file set
// from the extension's isolated world reaches the site's preview but its upload fails.

export type StagedFile = { fileId: string; name: string; mime: string; size: number }

// Runs in the page (world MAIN). Self-contained.
function stageChunkInPage(fileId: string, name: string, mime: string, index: number, total: number, base64: string) {
  const store = ((window as any).__browseHackFiles ??= {}) as Record<string, { name: string; mime: string; total: number; parts: Uint8Array[] }>
  if (index === 0 || !store[fileId]) store[fileId] = { name, mime, total, parts: [] }
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  store[fileId].parts[index] = bytes
  const received = store[fileId].parts.filter(Boolean).length
  return { received, total }
}

// Runs in the page (world MAIN). Sets the staged files on the file input that `marker` names (the attribute
// data-browse-hack-input the automation put on it), and frees them. Self-contained.
function setInputFilesInPage(marker: string, fileIds: string[]) {
  const store = ((window as any).__browseHackFiles ?? {}) as Record<string, { name: string; mime: string; total: number; parts: Uint8Array[] }>
  const input = document.querySelector(`input[type=file][data-browse-hack-input="${marker}"]`) as HTMLInputElement | null
  if (!input) return { ok: false, error: "The upload dialog's file input is gone." }
  const transfer = new DataTransfer()
  for (const id of fileIds) {
    const staged = store[id]
    if (!staged) return { ok: false, error: `File ${id} never arrived.` }
    if (staged.parts.filter(Boolean).length !== staged.total) return { ok: false, error: `${staged.name} arrived incomplete.` }
    transfer.items.add(new File(staged.parts, staged.name, { type: staged.mime, lastModified: Date.now() }))
  }
  input.files = transfer.files
  input.dispatchEvent(new Event("input", { bubbles: true }))
  input.dispatchEvent(new Event("change", { bubbles: true }))
  for (const id of fileIds) delete store[id]
  return { ok: true, count: transfer.files.length }
}

// Runs in the page (world MAIN). Self-contained.
function dropStagedInPage() {
  delete (window as any).__browseHackFiles
}

export async function stageChunk(
  tabId: number,
  piece: { fileId: string; name: string; mime: string; index: number; total: number; base64: string }
) {
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: stageChunkInPage,
    args: [piece.fileId, piece.name, piece.mime, piece.index, piece.total, piece.base64]
  })
  if (!injected?.result) throw new Error("The upload tab didn't take the file.")
  return injected.result as { received: number; total: number }
}

export async function setInputFiles(tabId: number, marker: string, fileIds: string[]) {
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: setInputFilesInPage,
    args: [marker, fileIds]
  })
  const result = injected?.result as { ok: boolean; error?: string; count?: number } | undefined
  if (!result?.ok) throw new Error(result?.error || "Couldn't hand the files to the upload dialog.")
  return result.count ?? fileIds.length
}

export async function dropStaged(tabId: number) {
  await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: dropStagedInPage }).catch(() => {})
}

/** An upload in progress: a tab of the site, waiting for its files. */
export type UploadSession = { tabId: number; platform: "instagram" | "facebook"; files: StagedFile[]; params: Record<string, unknown> }

const sessions = new Map<string, UploadSession>()

export function openSession(session: UploadSession) {
  const sessionId = crypto.randomUUID()
  sessions.set(sessionId, session)
  return sessionId
}

export function getSession(sessionId: unknown) {
  const session = sessions.get(String(sessionId ?? ""))
  if (!session) throw new Error("That upload is no longer open. Start again.")
  return session
}

export function closeSession(sessionId: unknown) {
  const id = String(sessionId ?? "")
  const session = sessions.get(id)
  sessions.delete(id)
  return session
}

export const pageFileCommands: Record<string, (params: any) => Promise<unknown>> = {
  /** One piece of a local file for an open Instagram or Facebook upload. */
  "social.uploadChunk": async ({ sessionId, fileId, name, mime, index, total, base64 }) => {
    const session = getSession(sessionId)
    const id = String(fileId)
    const piece = { fileId: id, name: String(name || "file"), mime: String(mime || ""), index: Number(index) || 0, total: Number(total) || 1, base64: String(base64 || "") }
    const result = await stageChunk(session.tabId, piece)
    if (piece.index === 0 && !session.files.some((file) => file.fileId === id)) {
      session.files.push({ fileId: id, name: piece.name, mime: piece.mime, size: 0 })
    }
    return { ok: true, ...result }
  },

  /** Drops an open upload: the files staged in its tab, and the tab when Browse Hack opened it. */
  "social.uploadAbort": async ({ sessionId }) => {
    const session = closeSession(sessionId)
    if (!session) return { aborted: false }
    await dropStaged(session.tabId)
    return { aborted: true, tabId: session.tabId }
  }
}
