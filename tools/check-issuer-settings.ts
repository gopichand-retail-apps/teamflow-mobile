import { federationSettings } from "../server/federation.ts"
import { checkIssuerSettings } from "../server/issuer-check.ts"

// Usage: node tools/check-issuer-settings.ts [--providers google,azure,apple,facebook] [--loopback]
// Reads TEAMFLOW_FEDERATION_ISSUER and TEAMFLOW_ISSUER_PUBLIC_KEY from the environment. Read-only. Prints no key.
const args = process.argv.slice(2)
const flag = (name: string) => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}
const settings = federationSettings(process.env, { loopbackHttp: args.includes("--loopback") })
const providers = (flag("--providers") ?? "google,azure,apple,facebook").split(",").map((name) => name.trim())
const result = await checkIssuerSettings({
  issuer: settings.issuer,
  publicKey: process.env.TEAMFLOW_ISSUER_PUBLIC_KEY,
  providers,
})
for (const finding of result.findings)
  console.log(`${finding.level === "fail" ? "FAIL" : "note"}: ${finding.message}`)
console.log(
  result.ok ? "Issuer settings match the closed, operator-provisioned profile." : "Issuer settings need changes.",
)
process.exitCode = result.ok ? 0 : 1
