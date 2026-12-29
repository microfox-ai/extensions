import { useEffect, useState } from "react"

import { authorizedFetch, signOut } from "../lib/mediamakeAuth"
import {
  clearPopupIntent,
  LAST_FLUSH_KEY,
  PENDING_SAVES_KEY,
  pendingSaves,
  pickedProject,
  readPopupIntent,
  type FlushSummary
} from "../lib/saveProject"
import { McpBridgeSettings } from "./McpBridgeSettings"
import { useAuthState } from "./SignInScreen"

const fileCount = (n: number) => `${n} save${n === 1 ? "" : "s"}`

export function SettingsTab() {
  const auth = useAuthState()
  const apiEndpoint = auth?.endpoint
  const [tags, setTags] = useState("")
  const [projects, setProjects] = useState<
    { id: string; displayName: string; personal?: boolean }[]
  >([])
  const [projectsLoading, setProjectsLoading] = useState(false)
  // "" until a project is picked: saves go to a project's media, never nowhere.
  const [selectedProjectId, setSelectedProjectId] = useState<string>("")
  // An on-page Save opened the popup here to pick a project.
  const [asked, setAsked] = useState(false)
  const [waiting, setWaiting] = useState(0)
  const [flushed, setFlushed] = useState<FlushSummary>()

  useEffect(() => {
    chrome.storage.local.get(["tags", "selectedProjectId"], (result) => {
      if (typeof result.tags === "string") {
        setTags(result.tags)
      }
      setSelectedProjectId(pickedProject(result.selectedProjectId) ?? "")
    })
    readPopupIntent().then((intent) => setAsked(Boolean(intent)))
    pendingSaves().then((held) => setWaiting(held.length))

    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      namespace: string
    ) => {
      if (namespace !== "session") return
      if (changes[PENDING_SAVES_KEY]) {
        pendingSaves().then((held) => setWaiting(held.length))
      }
      if (changes[LAST_FLUSH_KEY]?.newValue) {
        setFlushed(changes[LAST_FLUSH_KEY].newValue as FlushSummary)
      }
    }
    chrome.storage.onChanged.addListener(onChanged)
    return () => chrome.storage.onChanged.removeListener(onChanged)
  }, [])

  useEffect(() => {
    if (!apiEndpoint) return

    setProjectsLoading(true)
    authorizedFetch(`${apiEndpoint}/api/project`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) {
          setProjects(
            data.map((p: any) => ({
              id: p.id,
              displayName: p.displayName,
              personal: p.personal === true
            }))
          )
        } else {
          setProjects([])
        }
      })
      .catch((err) => {
        console.error("Failed to load projects:", err)
        setProjects([])
      })
      .finally(() => {
        setProjectsLoading(false)
      })
  }, [apiEndpoint])

  const saveSettings = () => {
    chrome.storage.local.set({ tags }, () => {
      console.log("Settings saved")
    })
  }

  const pickProject = (value: string) => {
    setSelectedProjectId(value)
    if (!value) return
    // The background sends every waiting save to this project when this changes.
    chrome.storage.local.set({ selectedProjectId: value })
    void clearPopupIntent()
  }

  // A stored project this account can't open (deleted, or another account's)
  // shows as not picked, so the list never looks picked when it isn't.
  const known = projects.some((p) => p.id === selectedProjectId)
  const needsProject = !projectsLoading && !known
  const pickedName = projects.find((p) => p.id === selectedProjectId)?.displayName
  const flushedName =
    flushed && (projects.find((p) => p.id === flushed.projectId)?.displayName ?? "the project")

  return (
    <div>
      <h2>Settings</h2>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: 10,
          background: "#f3f4f6",
          borderRadius: 6,
          fontSize: 12
        }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div>
            Signed in to Mediamake{auth?.account ? <> as <b>{auth.account}</b></> : null}
            {auth?.via === "api-key" ? " with an API key" : ""}
          </div>
          <div style={{ color: "#6b7280", overflow: "hidden", textOverflow: "ellipsis" }}>
            {apiEndpoint}
          </div>
        </div>
        <button onClick={() => signOut()} style={{ padding: "6px 10px" }}>
          Sign out
        </button>
      </div>

      <div
        style={{
          marginTop: 10,
          padding: 10,
          borderRadius: 6,
          border: `1px solid ${needsProject && (asked || waiting > 0) ? "#f59e0b" : "#e5e7eb"}`,
          background: needsProject && (asked || waiting > 0) ? "#fffbeb" : "transparent"
        }}>
        <label htmlFor="bh-save-project" style={{ fontWeight: 600 }}>
          Save to project
        </label>
        {needsProject && (asked || waiting > 0) && (
          <div role="status" style={{ marginTop: 4, fontSize: 12, color: "#92400e" }}>
            Pick the project your saves go to.
            {waiting > 0
              ? ` ${fileCount(waiting)} ${waiting === 1 ? "is" : "are"} waiting and ${waiting === 1 ? "goes" : "go"} to its media as soon as you pick.`
              : ""}
          </div>
        )}
        <select
          id="bh-save-project"
          value={known ? selectedProjectId : ""}
          onChange={(e) => pickProject(e.target.value)}
          disabled={projectsLoading || projects.length === 0}
          autoFocus={asked}
          style={{
            width: "100%",
            padding: "8px",
            boxSizing: "border-box",
            marginTop: "6px"
          }}>
          {projectsLoading ? (
            <option value="">Loading projects...</option>
          ) : projects.length === 0 ? (
            <option value="">No projects found</option>
          ) : (
            <>
              <option value="" disabled>
                Select a project…
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}
                  {p.personal ? " (personal)" : ""}
                </option>
              ))}
            </>
          )}
        </select>
        {flushed ? (
          <div
            role="status"
            style={{
              marginTop: 6,
              fontSize: 12,
              color: flushed.failed ? "#b91c1c" : "#15803d"
            }}>
            {flushed.saved > 0 ? `${fileCount(flushed.saved)} sent to ${flushedName}'s media. ` : ""}
            {flushed.failed > 0
              ? `${fileCount(flushed.failed)} could not be sent${flushed.message ? `: ${flushed.message}` : "."}`
              : ""}
          </div>
        ) : (
          <div style={{ marginTop: 6, fontSize: 12, color: "#6b7280" }}>
            {known
              ? `Save buttons on pages add to ${pickedName}'s media in MediaMake.`
              : "Save buttons on pages add to this project's media in MediaMake."}
          </div>
        )}
      </div>

      <div style={{ marginTop: 10 }}>
        <label>Tags (comma-separated):</label>
        <input
          type="text"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="e.g., art, design, inspiration"
          style={{
            width: "100%",
            padding: "8px",
            boxSizing: "border-box",
            marginTop: "4px"
          }}
        />
      </div>
      <button
        onClick={saveSettings}
        style={{ marginTop: "10px", width: "100%", padding: "10px" }}>
        Save Settings
      </button>
      <McpBridgeSettings />
      <p style={{ marginTop: 16, fontSize: "12px", color: "#666" }}>
        Turn the on-page Save and AI overlays on or off from the Saver tab.
      </p>
    </div>
  )
}
