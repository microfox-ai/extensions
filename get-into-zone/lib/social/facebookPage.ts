// What Browse Hack does inside a facebook.com page, by Facebook's own UI: its comment box, a comment's "Edit or
// delete this" menu, a post's "Actions for this post" menu (Edit post), the composer, and the profile switcher.
// Facebook's markup is generated and its class names change every build, so everything here goes by what a screen
// reader would read: roles, aria-labels and visible text (English UI). Facebook's internal API changes even more
// often, which is why none of it is called directly.
//
// facebookInPage is injected with executeScript (self-contained: only its body is sent). It answers values, never
// throws, because executeScript drops a rejection's message.

export type FacebookComment = {
  commentId: string
  parentId?: string
  text: string
  author: string
  /** The menu on it is "Edit or delete this": written by the profile or Page Facebook is using. */
  isMine: boolean
  age?: string
  link?: string
}

export type FacebookOp =
  | { op: "whoami" }
  | { op: "listComments"; limit: number; replies: boolean }
  | { op: "postComment"; text: string; replyTo?: string }
  | { op: "editComment"; commentId: string; text: string }
  | { op: "deleteComment"; commentId: string }
  | { op: "editPost"; text: string }
  | { op: "openSwitcher"; page: string }
  | { op: "composerOpen"; marker: string; withMedia: boolean }
  | { op: "composerFill"; text: string; share: boolean }

export type FacebookAnswer = { ok: true; [key: string]: unknown } | { ok: false; error: string; needsUser?: string }

export async function facebookInPage(request: FacebookOp): Promise<FacebookAnswer> {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const norm = (value: string | null | undefined) => String(value ?? "").replace(/\s+/g, " ").trim()
  const visible = (el: Element | null): el is HTMLElement => {
    if (!el) return false
    const rect = (el as HTMLElement).getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el as HTMLElement).visibility !== "hidden"
  }
  async function waitFor<T>(find: () => T | null | undefined | false, timeoutMs = 10_000, every = 200): Promise<T | null> {
    const until = Date.now() + timeoutMs
    for (;;) {
      const found = find()
      if (found) return found
      if (Date.now() > until) return null
      await sleep(every)
    }
  }
  const byLabel = (root: ParentNode, label: RegExp, selector = '[role="button"],[role="menuitem"],[role="link"],a,button,div[aria-label],span[aria-label]') =>
    Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
      (el) => label.test(norm(el.getAttribute("aria-label"))) || label.test(norm(el.innerText))
    )
  const firstVisible = (list: HTMLElement[]) => list.find(visible) ?? null
  const click = (el: HTMLElement) => {
    el.scrollIntoView({ block: "center" })
    for (const type of ["pointerover", "pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }))
    }
  }
  const hover = (el: HTMLElement) => {
    for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter", "mousemove"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }))
    }
  }
  const boxText = (box: HTMLElement) => box.innerText.replace(/\u00a0/g, " ").replace(/[ \t]+$/gm, "").trim()
  /** Replaces what's in a Lexical editor (Facebook's comment and post boxes). It's driven by the beforeinput events
   *  Lexical itself listens for: it ignores execCommand's delete, and loses the text before an execCommand line break. */
  async function typeInto(box: HTMLElement, text: string) {
    const input = (inputType: string, data: string | null = null) =>
      box.dispatchEvent(new InputEvent("beforeinput", { inputType, data, bubbles: true, cancelable: true }))
    box.focus()
    await sleep(150)
    for (let attempt = 0; boxText(box) && attempt < 5; attempt++) {
      const all = document.createRange()
      all.selectNodeContents(box)
      getSelection()?.removeAllRanges()
      getSelection()?.addRange(all)
      // Lexical hears of the new selection a moment later.
      await sleep(250)
      input("deleteContentBackward")
      await sleep(250)
    }
    // Never mix the new text with the old.
    if (boxText(box)) return false
    for (const [index, line] of text.split("\n").entries()) {
      // A line break, as Shift+Enter makes (Enter alone would send a comment).
      if (index) input("insertLineBreak")
      if (line) input("insertText", line)
      await sleep(50)
    }
    await sleep(300)
    return boxText(box) === text.replace(/[ \t]+$/gm, "").trim()
  }
  const pressEnter = (box: HTMLElement) => {
    for (const type of ["keydown", "keypress", "keyup"]) {
      box.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }))
    }
  }
  const signedOut = () => !!document.querySelector('form[action*="login"], input[name="email"][type="text"], #login_form')
  const checkpoint = () => /checkpoint|two_step_verification/.test(location.pathname) || !!document.querySelector('[aria-label*="captcha" i]')

  // --- Comments ---

  const COMMENT = '[role="article"][aria-label^="Comment by"], [role="article"][aria-label^="Reply by"]'
  // Facebook keeps a hidden second copy of a post's comments in the page.
  const commentEls = () => Array.from(document.querySelectorAll<HTMLElement>(COMMENT)).filter(visible)
  const dialogs = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(visible)
  const boxIn = (root: ParentNode) => firstVisible(Array.from(root.querySelectorAll<HTMLElement>('[contenteditable="true"][role="textbox"]')))
  /** The number of a saved comment from a link's id: digits, or base64 of "comment:<post>_<comment>". A comment just
   *  sent has a temporary id, which has none, until Facebook saves it. */
  const savedId = (id: string) => {
    if (/^\d+$/.test(id)) return id
    try {
      return atob(id).match(/^comment:\d+_(\d+)$/)?.[1] ?? null
    } catch {
      return null
    }
  }
  /** The post's own address (its id parameters only) with the comment on it. */
  const commentLink = (comment: string, reply: string | null) => {
    const here = new URL(location.href)
    const clean = new URL(here.origin + here.pathname)
    for (const name of ["story_fbid", "id", "fbid", "v", "set"]) {
      const value = here.searchParams.get(name)
      if (value) clean.searchParams.set(name, value)
    }
    clean.searchParams.set("comment_id", comment)
    if (reply) clean.searchParams.set("reply_comment_id", reply)
    return clean.href
  }
  const idsOf = (article: HTMLElement) => {
    // The timestamp's link says which comment a reply answers; the author's links only name the comment itself.
    const links = Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href*="comment_id="]'))
    const isTime = (link: HTMLAnchorElement) => /view comment$/i.test(norm(link.getAttribute("aria-label")))
    for (const link of [...links.filter(isTime), ...links.filter((candidate) => !isTime(candidate))]) {
      try {
        const url = new URL(link.href)
        const reply = savedId(url.searchParams.get("reply_comment_id") ?? "")
        const comment = savedId(url.searchParams.get("comment_id") ?? "")
        if (comment) {
          const link = commentLink(comment, reply)
          return reply ? { commentId: reply, parentId: comment, link } : { commentId: comment, link }
        }
      } catch {
        // Not a link Facebook made.
      }
    }
    return null
  }
  const menuButtonOf = (article: HTMLElement) =>
    article.querySelector<HTMLElement>('[aria-label="Edit or delete this"], [aria-label^="Edit or delete"]') ??
    article.querySelector<HTMLElement>('[aria-label="Hide or report this"], [aria-label^="Hide or report"], [aria-label^="Remove or report"]')
  const commentText = (article: HTMLElement) => {
    // The body is the dir="auto" blocks that aren't the author's name or the footer's links.
    const author = norm(article.querySelector("a[role='link'] span, a span")?.textContent)
    const blocks = Array.from(article.querySelectorAll<HTMLElement>('div[dir="auto"]')).filter((block) => !block.closest("a") && norm(block.innerText) !== author)
    const text = blocks.map((block) => block.innerText).join("\n").trim()
    return text
  }
  function readComment(article: HTMLElement): FacebookComment | null {
    const ids = idsOf(article)
    if (!ids) return null
    // "Comment by <name> <age>", "Reply by <name> to <name>'s comment <age>"; the age is words ("a few seconds ago").
    const label = norm(article.getAttribute("aria-label")).replace(/^(Comment|Reply) by\s+/i, "")
    const age = label.match(/\s((?:about |over |almost )?(?:an?|\d+)(?: few)? \w+ ago|just now|yesterday)$/i)?.[1]
    const author = (age ? label.slice(0, -age.length) : label).replace(/\s+to\s+.+$/i, "").trim()
    const menu = menuButtonOf(article)
    return {
      ...ids,
      text: commentText(article),
      author,
      ...(age ? { age } : {}),
      isMine: /^Edit or delete/i.test(norm(menu?.getAttribute("aria-label")))
    }
  }
  const findArticle = (commentId: string) =>
    commentEls().find((article) => {
      const ids = idsOf(article)
      return ids?.commentId === commentId
    }) ?? null
  /** Loads more comments (and replies, when asked) until `want` are shown or there are no more. */
  async function loadComments(want: number, replies: boolean, untilId?: string) {
    // Facebook draws a post's comments a moment after the post.
    await waitFor(() => (untilId ? findArticle(untilId) : commentEls().length), untilId ? 6000 : 3000)
    for (let round = 0; round < 60; round++) {
      if (untilId && findArticle(untilId)) return
      if (!untilId && commentEls().length >= want) return
      const more = firstVisible(byLabel(document, /^(View more comments|View previous comments|See more comments|View \d+ more comments?)$/i))
      const replyButtons = replies || untilId ? byLabel(document, /^(View (all )?\d+ repl(y|ies)|View \d+ more repl(y|ies)|\d+ repl(y|ies)|View reply)$/i).filter(visible) : []
      const next = more ?? replyButtons[0]
      if (!next) return
      click(next)
      await sleep(1200)
    }
  }
  /** Facebook shows a post's comments as "Most relevant" by default; "All comments" shows every one, newest first. */
  async function showAllComments() {
    const filter = firstVisible(byLabel(document, /^(Most relevant|Top comments|Newest|All comments)$/i, '[role="button"]'))
    if (!filter || /All comments/i.test(norm(filter.innerText))) return
    click(filter)
    const all = await waitFor(() => firstVisible(byLabel(document, /^All comments/i, '[role="menuitem"],[role="menuitemradio"],[role="option"]')), 4000)
    if (all) {
      click(all)
      await sleep(1500)
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    }
  }
  const commentBox = (scope: ParentNode = document) =>
    firstVisible(
      Array.from(scope.querySelectorAll<HTMLElement>('[contenteditable="true"][role="textbox"]')).filter((box) =>
        /^(Write a (public )?comment|Comment as|Write a reply|Reply as|Answer as)/i.test(norm(box.getAttribute("aria-label")))
      )
    )
  async function openMenu(article: HTMLElement) {
    hover(article)
    await sleep(300)
    const button = await waitFor(() => menuButtonOf(article), 4000)
    if (!button) return null
    click(button)
    // A closed menu can stay in the page, hidden.
    return waitFor(() => Array.from(document.querySelectorAll<HTMLElement>('[role="menu"]')).find((menu) => visible(menu) && norm(menu.innerText)), 4000)
  }
  /** Waits for a comment we just sent to show with an id: it has the text and it's ours. */
  async function newComment(text: string, before: Set<string>, parentId?: string) {
    return waitFor(
      () => {
        for (const article of commentEls()) {
          const read = readComment(article)
          if (!read || before.has(read.commentId)) continue
          if (parentId && read.parentId !== parentId) continue
          if (norm(read.text) === norm(text) || norm(read.text).startsWith(norm(text).slice(0, 40))) return read
        }
        return null
      },
      20_000,
      500
    )
  }

  try {
    if (signedOut()) return { ok: false, error: "Log in to Facebook in this Chrome profile first.", needsUser: "signin" }
    if (checkpoint()) return { ok: false, error: "Facebook is asking for a security check in the tab: complete it there, then try again.", needsUser: "checkpoint" }

    switch (request.op) {
      case "whoami": {
        const box = commentBox()
        const as = norm(box?.getAttribute("aria-label")).match(/^(?:Comment|Reply|Answer) as (.+)$/i)?.[1]
        const profile = document.querySelector<HTMLElement>('[aria-label="Your profile"], [aria-label^="Your profile"]')
        return { ok: true, as: as ?? null, profileMenu: !!profile, url: location.href }
      }

      case "listComments": {
        await showAllComments()
        await loadComments(request.limit, request.replies)
        const comments = commentEls()
          .map(readComment)
          .filter((comment): comment is FacebookComment => !!comment)
          .filter((comment) => request.replies || !comment.parentId)
        const unique = [...new Map(comments.map((comment) => [comment.commentId, comment])).values()]
        const more = !!firstVisible(byLabel(document, /^(View more comments|View previous comments|See more comments)$/i))
        return { ok: true, comments: unique.slice(0, request.limit + (request.replies ? 1000 : 0)), more }
      }

      case "postComment": {
        const before = new Set(commentEls().map((article) => idsOf(article)?.commentId).filter(Boolean) as string[])
        let box: HTMLElement | null
        if (request.replyTo) {
          await showAllComments()
          await loadComments(0, false, request.replyTo)
          const parent = findArticle(request.replyTo)
          if (!parent) return { ok: false, error: `Couldn't find comment ${request.replyTo} on the post.` }
          const replyButton = firstVisible(byLabel(parent, /^Reply$/i, '[role="button"]'))
          if (!replyButton) return { ok: false, error: "That comment has no Reply button (replies may be off)." }
          click(replyButton)
          box = await waitFor(() => {
            const boxes = Array.from(document.querySelectorAll<HTMLElement>('[contenteditable="true"][role="textbox"]')).filter(visible)
            return boxes.find((candidate) => /^(Reply|Write a reply)/i.test(norm(candidate.getAttribute("aria-label")))) ?? boxes.find((candidate) => document.activeElement === candidate)
          }, 6000)
        } else {
          box = await waitFor(() => commentBox(), 10_000)
          if (!box) {
            const open = firstVisible(byLabel(document, /^(Leave a comment|Comment)$/i, '[role="button"]'))
            if (open) {
              click(open)
              box = await waitFor(() => commentBox(), 6000)
            }
          }
        }
        if (!box) return { ok: false, error: "Facebook shows no comment box on this post (comments may be off, or limited to some people)." }
        const as = norm(box.getAttribute("aria-label")).match(/^(?:Comment|Reply|Answer) as (.+)$/i)?.[1]
        if (!(await typeInto(box, request.text))) return { ok: false, error: "Facebook's comment box didn't take the text." }
        pressEnter(box)
        const parentId = request.replyTo ? (findArticle(request.replyTo) ? idsOf(findArticle(request.replyTo)!)?.commentId : request.replyTo) : undefined
        const made = await newComment(request.text, before, parentId)
        if (!made) {
          const alert = norm(document.querySelector('[role="alert"], [role="alertdialog"]')?.textContent)
          return { ok: false, error: alert ? `Facebook said: ${alert}` : "The comment didn't show up on the post after sending it. It may be pending or blocked." }
        }
        return { ok: true, comment: made, as: as ?? null }
      }

      case "editComment":
      case "deleteComment": {
        await showAllComments()
        await loadComments(0, true, request.commentId)
        const article = findArticle(request.commentId)
        if (!article) return { ok: false, error: `Couldn't find comment ${request.commentId} on the post. It may have been deleted.` }
        const before = readComment(article)
        if (!before?.isMine) {
          return { ok: false, error: `That comment is by ${before?.author || "someone else"}: only comments by the profile or Page Facebook is using can be changed.` }
        }
        const menu = await openMenu(article)
        if (!menu) return { ok: false, error: "The comment's menu didn't open." }
        const item = firstVisible(byLabel(menu, request.op === "editComment" ? /^Edit$/i : /^Delete$/i, '[role="menuitem"],[role="button"]'))
        if (!item) return { ok: false, error: `The comment's menu has no ${request.op === "editComment" ? "Edit" : "Delete"}.` }
        const open = new Set(dialogs())
        click(item)
        if (request.op === "deleteComment") {
          // The confirm dialog is one that wasn't open before (the post itself may be in a dialog).
          const confirm = await waitFor(() => {
            for (const dialog of dialogs().filter((el) => !open.has(el))) {
              const button = firstVisible(byLabel(dialog, /^Delete$/i, '[role="button"]'))
              if (button) return button
            }
            return null
          }, 6000)
          if (!confirm) return { ok: false, error: "Facebook didn't ask to confirm the delete." }
          // On a slow page the dialog can ignore a click made before it's ready: click again while it's still open.
          let clickedAt = 0
          const gone = await waitFor(() => {
            if (!findArticle(request.commentId)) return true
            if (Date.now() - clickedAt > 4000 && confirm.isConnected && visible(confirm) && confirm.getAttribute("aria-disabled") !== "true") {
              click(confirm)
              clickedAt = Date.now()
            }
            return false
          }, 30_000, 400)
          return gone ? { ok: true, deleted: true, text: before.text } : { ok: false, error: "The comment is still there after Delete." }
        }
        const box = await waitFor(() => {
          const boxes = Array.from(document.querySelectorAll<HTMLElement>('[contenteditable="true"][role="textbox"]')).filter(visible)
          return boxes.find((candidate) => norm(candidate.innerText) === norm(before.text)) ?? boxes.find((candidate) => document.activeElement === candidate)
        }, 6000)
        if (!box) return { ok: false, error: "The comment didn't open for editing." }
        if (!(await typeInto(box, request.text))) return { ok: false, error: "The edit box didn't take the text." }
        pressEnter(box)
        const saved = await waitFor(() => {
          const now = findArticle(request.commentId)
          return now && norm(readComment(now)?.text).startsWith(norm(request.text).slice(0, 40)) ? readComment(now) : null
        }, 15_000, 400)
        return saved ? { ok: true, edited: true, before: before.text, text: saved.text } : { ok: false, error: "The edit didn't show on the comment." }
      }

      case "editPost": {
        // Facebook may open the post in a dialog over the profile or feed, whose own posts are still in the page: only the
        // dialog's menu is this post's. Without a dialog, more than one menu means this isn't one post's page.
        const menus = (root: ParentNode) => byLabel(root, /^Actions for this post\b/i, '[role="button"]').filter(visible)
        const found = await waitFor(() => {
          const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter((el) => visible(el) && menus(el).length)
          const list = menus(dialogs[dialogs.length - 1] ?? document)
          return list.length ? list : null
        }, 10_000)
        if (found && found.length > 1) {
          return { ok: false, error: "That link shows several posts: open the post itself (its timestamp's link) so the right one is edited." }
        }
        const actions = found?.[0]
        if (!actions) return { ok: false, error: "This post has no actions menu here: open the post itself (its timestamp's link)." }
        click(actions)
        const edit = await waitFor(() => firstVisible(byLabel(document, /^Edit( post| video| reel)?$/i, '[role="menuitem"]')), 6000)
        if (!edit) {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
          return { ok: false, error: "The post's menu has no Edit post: it's not yours, or not editable as the profile Facebook is using." }
        }
        // The post may itself be in a dialog, whose text box is the comment box: only a dialog that opens now is Edit post.
        const open = new Set(dialogs())
        click(edit)
        const dialog = await waitFor(() => dialogs().find((el) => !open.has(el) && boxIn(el)), 15_000)
        if (!dialog) return { ok: false, error: "The Edit post dialog didn't open." }
        const box = boxIn(dialog)!
        const before = box.innerText.trim()
        if (!(await typeInto(box, request.text))) return { ok: false, error: "The Edit post box didn't take the text." }
        const save = await waitFor(() => {
          const button = firstVisible(byLabel(dialog, /^(Save|Done|Update)$/i, '[role="button"]'))
          return button && button.getAttribute("aria-disabled") !== "true" ? button : null
        }, 6000)
        if (!save) return { ok: false, error: "Edit post's Save stayed off (Facebook doesn't save a post with its text cleared, or with nothing changed)." }
        click(save)
        const closed = await waitFor(() => !document.body.contains(dialog) || !visible(dialog), 20_000, 400)
        return closed ? { ok: true, edited: true, before } : { ok: false, error: "The Edit post dialog didn't close after Save." }
      }

      case "openSwitcher": {
        // Your profile (the avatar, top right) → See all profiles → the Page.
        const avatar = firstVisible(byLabel(document, /^(Account, )?your profile$/i, '[role="button"],[role="link"],div[aria-label]'))
        if (!avatar) return { ok: false, error: "Couldn't find Facebook's account menu (Your profile)." }
        click(avatar)
        const all = await waitFor(() => firstVisible(byLabel(document, /^See all profiles$/i)), 5000)
        if (all) click(all)
        const wanted = request.page.toLowerCase()
        const choice = await waitFor(() => {
          const items = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] [role="button"], [role="dialog"] [role="radio"], [role="menu"] [role="menuitem"], [role="list"] [role="listitem"] [role="button"]')).filter(visible)
          return items.find((item) => norm(item.innerText).toLowerCase() === wanted) ?? items.find((item) => norm(item.innerText).toLowerCase().startsWith(wanted))
        }, 6000)
        if (!choice) {
          const names = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] [role="button"], [role="menu"] [role="menuitem"]')).map((item) => norm(item.innerText)).filter((name) => name && name.length < 80)
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
          return { ok: false, error: `No profile or Page named "${request.page}" in Facebook's profile switcher.`, ...(names.length ? { seen: names.slice(0, 20) } : {}) } as FacebookAnswer
        }
        if (/\bcurrent\b|✓/i.test(choice.getAttribute("aria-label") || "") || choice.getAttribute("aria-checked") === "true") {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
          return { ok: true, switched: false }
        }
        click(choice)
        return { ok: true, switched: true }
      }

      case "composerOpen": {
        // The composer: "What's on your mind?" on the home page, a profile or a Page.
        const opener = await waitFor(
          () => firstVisible(byLabel(document, /^(What's on your mind|Create a post|Write something)/i, '[role="button"]')),
          12_000
        )
        if (!opener) return { ok: false, error: "Couldn't find Facebook's composer (What's on your mind?)." }
        const open = new Set(dialogs())
        click(opener)
        const dialog = await waitFor(() => dialogs().find((el) => !open.has(el) && boxIn(el)), 15_000)
        if (!dialog) return { ok: false, error: "The Create post dialog didn't open." }
        dialog.setAttribute("data-browse-hack-composer", request.marker)
        if (request.withMedia) {
          let input = dialog.querySelector<HTMLInputElement>('input[type="file"]')
          if (!input) {
            const media = firstVisible(byLabel(dialog, /^Photo\/video$/i))
            if (media) click(media)
            input = await waitFor(() => dialog.querySelector<HTMLInputElement>('input[type="file"]'), 6000)
          }
          if (!input) return { ok: false, error: "The Create post dialog has no Photo/video picker." }
          input.setAttribute("data-browse-hack-input", request.marker)
        }
        return { ok: true }
      }

      case "composerFill": {
        // Facebook may redraw the dialog when media is added.
        const dialog = await waitFor(() => dialogs().find((el) => el.hasAttribute("data-browse-hack-composer") && boxIn(el)) ?? dialogs().reverse().find((el) => boxIn(el)), 8000)
        if (!dialog) return { ok: false, error: "The Create post dialog closed." }
        const box = boxIn(dialog)!
        if (request.text && !(await typeInto(box, request.text))) return { ok: false, error: "The composer didn't take the text." }
        const post = await waitFor(
          () => {
            const button = firstVisible(byLabel(dialog, /^(Post|Next|Share now|Publish)$/i, '[role="button"]'))
            return button && button.getAttribute("aria-disabled") !== "true" ? button : null
          },
          // Media must finish processing in the dialog before Post turns on.
          600_000,
          1000
        )
        if (!post) return { ok: false, error: "Post never turned on (the media may still be processing, or Facebook refused a file)." }
        if (!request.share) return { ok: true, shared: false, message: "The post is ready in the Facebook tab: look it over and click Post." }
        click(post)
        if (/^Next$/i.test(norm(post.innerText))) {
          // Some composers have a second step (audience, Page settings) before Post.
          const final = await waitFor(() => firstVisible(byLabel(document, /^(Post|Publish|Share now)$/i, '[role="button"]')), 8000)
          if (final) click(final)
        }
        const closed = await waitFor(() => !document.body.contains(dialog) || !visible(dialog), 600_000, 1000)
        return closed ? { ok: true, shared: true } : { ok: false, error: "The Create post dialog didn't close after Post." }
      }
    }
    return { ok: false, error: "Unknown Facebook step." }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
