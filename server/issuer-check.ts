/**
 * Read-only check of the issuer's public settings (GoTrue `/settings`, which Supabase Auth serves). It answers the
 * operator's go-live question: is public sign-up closed, are anonymous users off, and are exactly the providers the app
 * offers switched on? It changes nothing and prints no key.
 */
export type Finding = { level: "fail" | "note"; message: string }
export const knownProviders = ["google", "azure", "apple", "facebook"] as const
type Settings = { external?: Record<string, unknown>; disable_signup?: unknown }

export async function checkIssuerSettings(options: {
  issuer: string
  publicKey: string | undefined
  providers: string[]
  fetchSettings?: (url: string, publicKey: string) => Promise<unknown>
}): Promise<{ ok: boolean; findings: Finding[] }> {
  const findings: Finding[] = []
  const fail = (message: string) => findings.push({ level: "fail", message })
  const unknown = options.providers.filter((name) => !(knownProviders as readonly string[]).includes(name))
  if (unknown.length || !options.providers.length) {
    fail(`Choose providers from ${knownProviders.join(", ")}.`)
  }
  if (!options.publicKey) {
    fail("Set TEAMFLOW_ISSUER_PUBLIC_KEY to the issuer's public (publishable) key. Never use a service key here.")
  }
  let settings: Settings | undefined
  if (options.publicKey) {
    try {
      const body = await (options.fetchSettings ?? fetchSettings)(`${options.issuer}/settings`, options.publicKey)
      settings = typeof body === "object" && body !== null ? (body as Settings) : undefined
    } catch {
      settings = undefined
    }
    if (!settings?.external) fail("The issuer settings could not be read. Check the issuer URL and public key.")
  }
  if (settings?.external) {
    const enabled = settings.external
    if (settings.disable_signup !== true) {
      fail(
        "Public sign-up is open. Turn off new user sign-ups at the issuer so only operator-created users exist.",
      )
    }
    if (enabled.anonymous_users === true) fail("Anonymous sign-ins are on. Turn them off.")
    for (const name of options.providers) {
      if (enabled[name] !== true) fail(`The ${name} provider is not enabled at the issuer.`)
    }
    for (const name of knownProviders) {
      if (enabled[name] === true && !options.providers.includes(name)) {
        findings.push({
          level: "note",
          message: `The ${name} provider is enabled at the issuer but not offered by the app.`,
        })
      }
    }
    for (const name of ["email", "phone"]) {
      if (enabled[name] === true) {
        findings.push({
          level: "note",
          message: `The ${name} method is enabled at the issuer. TeamFlow still grants access only through an explicit link.`,
        })
      }
    }
  }
  return { ok: !findings.some((finding) => finding.level === "fail"), findings }
}

async function fetchSettings(url: string, publicKey: string) {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    headers: { Accept: "application/json", apikey: publicKey },
  })
  if (!response.ok) throw new Error("settings unavailable")
  return (await response.json()) as unknown
}
