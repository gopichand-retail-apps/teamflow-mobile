export function releaseOrigin(profile: string | undefined, value: string | undefined): URL
export const connectedInputs: { issuer: string; key: string; providers: string; callback: string }
export function androidRelease(env: Record<string, string | undefined>): {
  profile: "rehearsal" | "staging" | "production"
  origin: string
  applicationId: string
  versionCode: number
  previous: number
  /** Present only when the build offers connected sign-in. */
  connected?: { issuer: string; key: string; providers: string; callback: string }
}
