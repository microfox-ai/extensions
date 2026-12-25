// Saves a file the extension fetched itself, for hosts that refuse Chrome's
// download manager. Midjourney's CDN answers chrome.downloads with 403
// (SERVER_FORBIDDEN, since December 2026) while a fetch from the extension
// still gets the file, so the bytes are fetched in the offscreen document
// (a service worker can't make blob: URLs) and Chrome saves that blob.

export interface BlobDownloadDeps {
  /** Fetches the URL and answers with a blob: URL of its bytes. */
  toBlobUrl: (url: string) => Promise<string>
  revoke: (blobUrl: string) => Promise<unknown>
  download: (options: chrome.downloads.DownloadOptions) => Promise<number>
  /** Resolves with the saved file's path once the download finishes. */
  finished: (downloadId: number) => Promise<string>
}

export async function saveFetched(options: chrome.downloads.DownloadOptions, deps: BlobDownloadDeps) {
  const blobUrl = await deps.toBlobUrl(options.url)
  try {
    return await deps.finished(await deps.download({ ...options, url: blobUrl }))
  } finally {
    // The blob has to stay alive until the download is over.
    await deps.revoke(blobUrl).catch(() => {})
  }
}
