// Instagram posts from local files, through instagram.com's own Create dialog (Create → Post → Select from computer
// → Next → Next → caption → Share), in Browse Hack's own instagram.com tab, in front while it works. The files are
// streamed into the page (pageFiles.ts) and set on the dialog's file input. Without share, it stops on the caption
// step for the user to look at and click Share.

import { closeStudioTab, inFront } from "../studioFront"
import { openTab } from "../tabs"
import { closeSession, getSession, openSession, setInputFiles } from "./pageFiles"
import { latestOwnPost } from "./instagramSocial"

const HOME = "https://www.instagram.com/"

type Step = { op: "open"; marker: string } | { op: "fill"; caption: string; share: boolean }
type Answer = { ok: true; [key: string]: unknown } | { ok: false; error: string; needsUser?: string }

// Runs in the instagram.com page. Self-contained.
async function instagramCreateInPage(request: Step): Promise<Answer> {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const norm = (value: string | null | undefined) => String(value ?? "").replace(/\s+/g, " ").trim()
  const visible = (el: Element | null): el is HTMLElement => {
    if (!el) return false
    const rect = (el as HTMLElement).getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  async function waitFor<T>(find: () => T | null | undefined | false, timeoutMs = 10_000, every = 250): Promise<T | null> {
    const until = Date.now() + timeoutMs
    for (;;) {
      const found = find()
      if (found) return found
      if (Date.now() > until) return null
      await sleep(every)
    }
  }
  const click = (el: HTMLElement) => {
    el.scrollIntoView({ block: "center" })
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }))
    }
  }
  const dialog = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(visible).pop() ?? null
  const button = (root: ParentNode, label: RegExp) =>
    Array.from(root.querySelectorAll<HTMLElement>('[role="button"], button, a[role="link"], div[tabindex="0"]'))
      .filter(visible)
      .find((el) => label.test(norm(el.innerText)) || label.test(norm(el.getAttribute("aria-label"))))
  const iconButton = (label: RegExp) => {
    const svg = Array.from(document.querySelectorAll<SVGElement>("svg[aria-label]")).find((icon) => label.test(norm(icon.getAttribute("aria-label"))))
    return (svg?.closest('a, [role="button"], [role="link"], button') as HTMLElement | null) ?? null
  }

  try {
    if (/\/accounts\/login/.test(location.pathname) || document.querySelector('input[name="password"]')) {
      return { ok: false, error: "Log in to Instagram in this Chrome profile first.", needsUser: "signin" }
    }
    if (/challenge|checkpoint/.test(location.pathname)) {
      return { ok: false, error: "Instagram is asking for a security check in the tab: complete it there, then try again.", needsUser: "checkpoint" }
    }

    if (request.op === "open") {
      // The sidebar's button has been named New post, Create and Post.
      const create = await waitFor(() => iconButton(/^(New post|Create|Post)$/i) ?? button(document, /^Create$/i), 15_000)
      if (!create) return { ok: false, error: "Couldn't find Instagram's Create button." }
      click(create)
      const fileInput = () => dialog()?.querySelector<HTMLInputElement>('input[type="file"]') ?? document.querySelector<HTMLInputElement>('form input[type="file"][accept*="image"]')
      if (!(await waitFor(fileInput, 3000))) {
        // Some layouts open a small menu first (Post, AI, …).
        const post = Array.from(document.querySelectorAll<SVGElement>('svg[aria-label="Post"]'))
          .map((icon) => icon.closest<HTMLElement>('a, [role="button"], [role="link"], button'))
          .find((el) => el && el !== create && visible(el)) ?? button(document, /^Post$/i)
        if (post && post !== create) click(post)
      }
      const input = await waitFor(fileInput, 10_000)
      if (!input) return { ok: false, error: "Instagram's Create new post dialog didn't open." }
      input.setAttribute("data-browse-hack-input", request.marker)
      return { ok: true }
    }

    // fill: the files are set; go through Crop and Edit to the caption.
    for (let hop = 0; hop < 4; hop++) {
      const current = dialog()
      if (!current) return { ok: false, error: "Instagram's Create dialog closed." }
      // Video posts are shared as reels: Instagram says so once.
      const ok = button(current, /^OK$/i)
      if (ok && /reel/i.test(norm(current.innerText))) {
        click(ok)
        await sleep(800)
        continue
      }
      if (current.querySelector('[contenteditable="true"][aria-label*="caption" i]')) break
      const next = await waitFor(() => button(dialog() ?? document, /^Next$/i), 60_000, 500)
      if (!next) {
        const message = norm(dialog()?.querySelector('[role="alert"], h2, h3')?.textContent)
        return { ok: false, error: message ? `Instagram: ${message}` : "Instagram's Next button never showed (a file may have been refused)." }
      }
      click(next)
      await sleep(1500)
    }
    const box = await waitFor(() => dialog()?.querySelector<HTMLElement>('[contenteditable="true"][aria-label*="caption" i]'), 15_000)
    if (!box) return { ok: false, error: "Instagram's caption box didn't show." }
    if (request.caption) {
      // Instagram's caption box is a Lexical editor, driven by the beforeinput events it listens for (see typeInto in
      // facebookPage.ts). The box is empty: the post is new.
      const input = (inputType: string, data: string | null = null) =>
        box.dispatchEvent(new InputEvent("beforeinput", { inputType, data, bubbles: true, cancelable: true }))
      const plain = (value: string) => value.replace(/\u00a0/g, " ").replace(/[ \t]+$/gm, "").trim()
      box.focus()
      await sleep(250)
      for (const [index, line] of request.caption.split("\n").entries()) {
        if (index) input("insertLineBreak")
        if (line) input("insertText", line)
        await sleep(50)
      }
      await sleep(500)
      if (plain(box.innerText) !== plain(request.caption)) return { ok: false, error: "Instagram's caption box didn't take the caption." }
    }
    if (!request.share) return { ok: true, shared: false, message: "The post is ready in the Instagram tab: look it over and click Share." }
    const share = button(dialog()!, /^Share$/i)
    if (!share) return { ok: false, error: "Instagram's Share button isn't there." }
    click(share)
    const done = await waitFor(
      () => /(post|reel) (has been |was )?shared|your (post|reel) has been shared/i.test(norm(dialog()?.innerText)) || !dialog(),
      900_000,
      1000
    )
    if (!done) return { ok: false, error: "Instagram didn't say the post was shared." }
    const close = iconButton(/^Close$/i)
    if (close) click(close)
    return { ok: true, shared: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function step(tabId: number, request: Step) {
  const [injected] = await inFront(tabId, () => chrome.scripting.executeScript({ target: { tabId }, func: instagramCreateInPage, args: [request] }))
  const answer = injected?.result as Answer | undefined
  if (!answer) throw new Error("Instagram's page didn't answer.")
  if (!answer.ok) {
    if (answer.needsUser) await chrome.tabs.update(tabId, { active: true }).catch(() => {})
    throw new Error(answer.error)
  }
  return answer as Record<string, any>
}

export const instagramUploadCommands: Record<string, (params: any) => Promise<unknown>> = {
  "instagram.uploadOpen": async ({ files }) => {
    if (!Array.isArray(files) || !files.length) throw new Error("No files to post.")
    const tab = await openTab(HOME, false, true)
    if (!tab.id) throw new Error("Chrome did not open an Instagram tab.")
    const marker = crypto.randomUUID()
    try {
      await step(tab.id, { op: "open", marker })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${message} (Instagram tab ${tab.id} is left open.)`)
    }
    return { sessionId: openSession({ tabId: tab.id, platform: "instagram", files: [], params: { marker } }), tabId: tab.id }
  },

  "instagram.uploadCommit": async ({ sessionId, text, share }) => {
    const session = getSession(sessionId)
    if (session.platform !== "instagram") throw new Error("That upload isn't an Instagram one.")
    await inFront(session.tabId, () => setInputFiles(session.tabId, String(session.params.marker), session.files.map((file) => file.fileId)))
    const result = await step(session.tabId, { op: "fill", caption: String(text ?? ""), share: share === true })
    closeSession(sessionId)
    if (!result.shared) return { shared: false, tabId: session.tabId, message: result.message }
    const latest = await latestOwnPost(session.tabId).catch(() => undefined)
    await closeStudioTab(session.tabId)
    return { shared: true, ...(latest ? { link: latest.link, mediaId: latest.mediaId } : {}), message: "Shared." }
  }
}
