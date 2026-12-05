import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import test from "node:test"
import { promisify } from "node:util"
import { checkIssuerSettings } from "../server/issuer-check.ts"
import { issuerFixture } from "./issuer-fixture.ts"

const run = promisify(execFile)
const all = ["google", "azure", "apple", "facebook"]
const messages = (result: Awaited<ReturnType<typeof checkIssuerSettings>>, level: "fail" | "note") =>
  result.findings.filter((finding) => finding.level === level).map((finding) => finding.message)

/**
 * Invariant: an operator cannot mistake an open or half-configured issuer for the closed, operator-provisioned
 * profile. Challenge: each setting that would let a stranger create an account, an app button with no provider
 * behind it, a missing key and an unreachable issuer. Oracle: the verdict and the exact requests the issuer saw.
 */
test("TF7 the issuer check passes only for closed sign-up with exactly the offered providers enabled", async (t) => {
  const issuer = await issuerFixture(t)
  const check = (providers = all, publicKey: string | undefined = "public-key") =>
    checkIssuerSettings({ issuer: issuer.issuer, publicKey, providers })

  const closed = await check()
  assert.equal(closed.ok, true)
  assert.deepEqual(messages(closed, "fail"), [])
  assert.deepEqual(
    issuer.state.settingsRequests,
    [{ apikey: "public-key" }],
    "the key is sent as the apikey header only",
  )

  issuer.state.settings.disable_signup = false
  assert.match(messages(await check(), "fail").join(" "), /Public sign-up is open/)
  issuer.state.settings.disable_signup = true

  issuer.state.settings.external.anonymous_users = true
  assert.match(messages(await check(), "fail").join(" "), /Anonymous/)
  delete issuer.state.settings.external.anonymous_users

  issuer.state.settings.external.apple = false
  const noApple = await check()
  assert.equal(noApple.ok, false)
  assert.deepEqual(messages(noApple, "fail"), ["The apple provider is not enabled at the issuer."])
  assert.equal(
    (await check(["google", "azure", "facebook"])).ok,
    true,
    "a provider the app does not offer may stay off",
  )
  issuer.state.settings.external.apple = true

  issuer.state.settings.external.email = true
  const withEmail = await check(["google"])
  assert.equal(withEmail.ok, true)
  assert.match(messages(withEmail, "note").join(" "), /email method is enabled/)
  assert.match(messages(withEmail, "note").join(" "), /azure provider is enabled at the issuer but not offered/)

  const keyless = await checkIssuerSettings({ issuer: issuer.issuer, publicKey: undefined, providers: all })
  assert.match(messages(keyless, "fail").join(" "), /TEAMFLOW_ISSUER_PUBLIC_KEY/)
  assert.equal(issuer.state.settingsRequests.length > 0, true)
  assert.match(messages(await check(["twitter"]), "fail").join(" "), /Choose providers/)
  assert.match(messages(await check([]), "fail").join(" "), /Choose providers/)
  const unreachable = await checkIssuerSettings({
    issuer: "http://127.0.0.1:9/auth/v1",
    publicKey: "k",
    providers: all,
  })
  assert.equal(unreachable.ok, false)
  assert.match(messages(unreachable, "fail").join(" "), /could not be read/)
  const notJson = await checkIssuerSettings({
    issuer: issuer.issuer,
    publicKey: "k",
    providers: all,
    fetchSettings: async () => "closed",
  })
  assert.equal(notJson.ok, false)
})

test("TF7 the check command exits non-zero for an open issuer and never prints the key", async (t) => {
  const issuer = await issuerFixture(t)
  const env = {
    ...process.env,
    TEAMFLOW_FEDERATION_ISSUER: issuer.issuer,
    TEAMFLOW_ISSUER_PUBLIC_KEY: "sb_publishable_sample",
  }
  const closed = await run(process.execPath, ["tools/check-issuer-settings.ts", "--loopback"], { env })
  assert.match(closed.stdout, /closed, operator-provisioned profile/)
  assert.ok(!closed.stdout.includes("sb_publishable_sample"))

  issuer.state.settings.disable_signup = false
  await assert.rejects(
    run(process.execPath, ["tools/check-issuer-settings.ts", "--loopback"], { env }),
    (error: { code?: number; stdout?: string; stderr?: string }) => {
      assert.equal(error.code, 1)
      assert.match(error.stdout ?? "", /FAIL: Public sign-up is open/)
      assert.ok(!`${error.stdout}${error.stderr}`.includes("sb_publishable_sample"))
      return true
    },
  )
})
