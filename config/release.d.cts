export function releaseOrigin(profile: string | undefined, value: string | undefined): URL
export function androidRelease(env: Record<string, string | undefined>): {
  profile: "rehearsal" | "staging" | "production"
  origin: string
  applicationId: string
  versionCode: number
  previous: number
}
