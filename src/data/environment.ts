const profile = process.env.EXPO_PUBLIC_TEAMFLOW_PROFILE ?? "local"
const endpoint = process.env.EXPO_PUBLIC_TEAMFLOW_API_ORIGIN
export const workspaceNoticeKey =
  profile === "production" ? undefined : profile === "staging" ? "app.staging" : "app.local"

// The Gradle release gate compares these Metro inputs with the generated native profile.
export const apiOrigin =
  profile === "local"
    ? __DEV__
      ? "http://127.0.0.1:5751"
      : undefined
    : endpoint?.startsWith("https://") && ["rehearsal", "staging", "production"].includes(profile)
      ? endpoint
      : undefined

// Preserve the original development credential and encryption namespace across local upgrades.
export const environmentScope = profile === "local" ? "teamflow.local" : `teamflow.${profile}:${apiOrigin}`
export const sessionStorageKey =
  profile === "local"
    ? "teamflow-local-session-v1"
    : `teamflow-session-v1.${profile}.${apiOrigin?.slice(8).replace(":", "_")}`
