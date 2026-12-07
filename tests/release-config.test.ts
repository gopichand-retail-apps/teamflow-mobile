import assert from "node:assert/strict"
import test from "node:test"
import { androidRelease, connectedInputs, releaseOrigin } from "../config/release.cjs"
import { parseConnectedSignIn } from "../src/domain/federation.ts"
import {
  localIdentitySettings,
  releaseDatabaseSettings,
  releaseHttpSettings,
  releaseIdentitySettings,
} from "../server/release-config.ts"

const android = {
  EXPO_PUBLIC_TEAMFLOW_PROFILE: "production",
  EXPO_PUBLIC_TEAMFLOW_API_ORIGIN: "https://workforce.example.org",
  TEAMFLOW_ANDROID_APPLICATION_ID: "org.example.workforce",
  TEAMFLOW_ANDROID_PREVIOUS_VERSION_CODE: "6",
  TEAMFLOW_ANDROID_VERSION_CODE: "7",
}

test("Android release requires the correct TLS origin, identity and next version", () => {
  assert.equal(androidRelease(android).origin, "https://workforce.example.org")
  for (const invalid of [
    "http://workforce.example.org",
    "https://workforce.example.org:8443",
    "https://workforce.example.org/",
    "https://workforce.example.org/any-path",
    "https://workforce.example.org?x",
    "https://workforce.example.org#x",
    "https://user@workforce.example.org",
    "https://workforce.local",
    "https://127.0.0.1:5756",
  ]) {
    assert.throws(() => releaseOrigin("production", invalid), /HTTPS profile/)
  }
  assert.throws(() => releaseOrigin("local", android.EXPO_PUBLIC_TEAMFLOW_API_ORIGIN), /Select/)
  assert.throws(() => releaseOrigin("staging", undefined), /approved/)
  assert.throws(() => androidRelease({ ...android, TEAMFLOW_ANDROID_PREVIOUS_VERSION_CODE: "" }), /versionCode/)
  assert.throws(() => androidRelease({ ...android, TEAMFLOW_ANDROID_VERSION_CODE: "6" }), /versionCode/)
  assert.throws(() => androidRelease({ ...android, TEAMFLOW_ANDROID_VERSION_CODE: "2100000001" }), /versionCode/)
  assert.throws(
    () => androidRelease({ ...android, TEAMFLOW_ANDROID_APPLICATION_ID: "org.example.workforce.dev" }),
    /ID/,
  )
  const rehearsal = androidRelease({
    ...android,
    EXPO_PUBLIC_TEAMFLOW_PROFILE: "rehearsal",
    EXPO_PUBLIC_TEAMFLOW_API_ORIGIN: "https://10.0.2.2:5756",
    TEAMFLOW_ANDROID_APPLICATION_ID: "com.localportfolio.teamflow.rehearsal",
  })
  assert.equal(rehearsal.profile, "rehearsal")
  assert.equal(releaseOrigin("staging", "https://stage.example.org").hostname, "stage.example.org")
})

/**
 * Invariant: a release carries no connected sign-in or a complete safe set, and the build check and the app's own
 * reader never disagree about which sets are safe, because the app reads the same values the build validated.
 */
const sample = (kind: string) => `sb_${kind}_${"AbCdEfGhIj".repeat(3)}`

test("connected sign-in inputs are all-or-nothing, public-only and match the application ID", () => {
  const callback = "org.example.workforce://auth/callback"
  const inputs = {
    EXPO_PUBLIC_TEAMFLOW_ISSUER_URL: "https://abcdefghij.supabase.co",
    EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY: sample("publishable"),
    EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS: "google,azure,apple,facebook",
    EXPO_PUBLIC_TEAMFLOW_AUTH_CALLBACK: callback,
  }
  assert.equal(androidRelease(android).connected, undefined)
  assert.deepEqual(androidRelease({ ...android, ...inputs }).connected, {
    issuer: inputs.EXPO_PUBLIC_TEAMFLOW_ISSUER_URL,
    key: inputs.EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY,
    providers: inputs.EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS,
    callback,
  })
  assert.deepEqual(Object.values(connectedInputs).sort(), Object.keys(inputs).sort())

  const role = (value: string) =>
    `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ role: value })).toString("base64url")}.signature-part-0123456789`
  const sets: Array<[string, Partial<typeof inputs>]> = [
    ["a partial set", { EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY: undefined }],
    ["an HTTP issuer", { EXPO_PUBLIC_TEAMFLOW_ISSUER_URL: "http://abcdefghij.supabase.co" }],
    ["an issuer with a path", { EXPO_PUBLIC_TEAMFLOW_ISSUER_URL: "https://abcdefghij.supabase.co/auth/v1" }],
    ["an issuer with a port", { EXPO_PUBLIC_TEAMFLOW_ISSUER_URL: "https://abcdefghij.supabase.co:8443" }],
    ["an IP issuer", { EXPO_PUBLIC_TEAMFLOW_ISSUER_URL: "https://10.0.0.5" }],
    ["a service secret key", { EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY: sample("secret") }],
    ["a service-role token", { EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY: role("service_role") }],
    ["a short key", { EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY: "short" }],
    ["no providers", { EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS: "" }],
    ["an unknown provider", { EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS: "google,twitter" }],
    ["a repeated provider", { EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS: "google,google" }],
    ["a web callback", { EXPO_PUBLIC_TEAMFLOW_AUTH_CALLBACK: "https://app.example.com/auth/callback" }],
  ]
  for (const [name, change] of sets) {
    assert.throws(() => androidRelease({ ...android, ...inputs, ...change }), /connected sign-in/, name)
    // The app's reader refuses the same sets, so a value the build rejects can never be read by the app.
    const read = () =>
      parseConnectedSignIn({
        issuer: change.EXPO_PUBLIC_TEAMFLOW_ISSUER_URL ?? inputs.EXPO_PUBLIC_TEAMFLOW_ISSUER_URL,
        key:
          "EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY" in change
            ? change.EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY
            : inputs.EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY,
        providers: change.EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS ?? inputs.EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS,
        callback: change.EXPO_PUBLIC_TEAMFLOW_AUTH_CALLBACK ?? callback,
      })
    assert.throws(read, /Connected sign-in/, name)
  }
  // A callback that is well formed but belongs to another application is refused only by the build, which knows the ID.
  assert.throws(
    () =>
      androidRelease({
        ...android,
        ...inputs,
        EXPO_PUBLIC_TEAMFLOW_AUTH_CALLBACK: "org.example.other://auth/callback",
      }),
    /connected sign-in/,
  )
  // A public anon token is a public key.
  assert.ok(androidRelease({ ...android, ...inputs, EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY: role("anon") }).connected)
})

test("release server and database reject cross-profile settings before connecting", () => {
  const dbHost = "teamflow-staging-db.example.org"
  const staged = {
    TEAMFLOW_RELEASE_PROFILE: "staging",
    TEAMFLOW_RELEASE_DB_HOST: dbHost,
    TEAMFLOW_RELEASE_DATABASE_URL: `postgresql://teamflow_app:placeholder@${dbHost}:5432/teamflow_staging`,
    TEAMFLOW_RELEASE_MIGRATION_URL: `postgresql://teamflow_migrator:placeholder@${dbHost}:5432/teamflow_staging`,
  }
  assert.deepEqual(releaseDatabaseSettings(staged, "runtime").ssl, { rejectUnauthorized: true })
  assert.deepEqual(releaseDatabaseSettings(staged, "migration").ssl, { rejectUnauthorized: true })
  assert.throws(() => releaseDatabaseSettings({}, "runtime"), /TEAMFLOW_RELEASE_PROFILE/)
  assert.throws(
    () => releaseDatabaseSettings({ TEAMFLOW_RELEASE_PROFILE: "staging" }, "migration"),
    /MIGRATION_URL/,
  )
  for (const bad of [
    staged.TEAMFLOW_RELEASE_MIGRATION_URL,
    staged.TEAMFLOW_RELEASE_DATABASE_URL.replace("teamflow_staging", "teamflow_production"),
    staged.TEAMFLOW_RELEASE_DATABASE_URL.replace(dbHost, "another.example.org"),
    `${staged.TEAMFLOW_RELEASE_DATABASE_URL}?sslmode=disable`,
  ]) {
    assert.throws(
      () => releaseDatabaseSettings({ ...staged, TEAMFLOW_RELEASE_DATABASE_URL: bad }, "runtime"),
      (error) =>
        error instanceof Error && /dedicated/.test(error.message) && !error.message.includes("placeholder"),
    )
  }
  assert.throws(() => releaseHttpSettings(staged), /approved/)
  assert.throws(
    () => releaseHttpSettings({ ...staged, TEAMFLOW_RELEASE_API_ORIGIN: "https://stage.example.org" }),
    /certificate file/,
  )
  assert.throws(
    () =>
      releaseHttpSettings({
        TEAMFLOW_RELEASE_PROFILE: "rehearsal",
        TEAMFLOW_RELEASE_API_ORIGIN: "https://10.0.2.2:5756",
        TEAMFLOW_RELEASE_BIND: "0.0.0.0",
      }),
    /HTTPS listener/,
  )
})

test("a release must choose password or connected sign-in, and a connected release needs an approved HTTPS issuer", () => {
  const issuer = "https://abcdefghij.supabase.co/auth/v1"
  const base = { TEAMFLOW_RELEASE_PROFILE: "production" }
  assert.throws(() => releaseIdentitySettings(base), /TEAMFLOW_RELEASE_IDENTITY/)
  assert.throws(
    () => releaseIdentitySettings({ ...base, TEAMFLOW_RELEASE_IDENTITY: "both" }),
    /TEAMFLOW_RELEASE_IDENTITY/,
  )
  assert.deepEqual(releaseIdentitySettings({ ...base, TEAMFLOW_RELEASE_IDENTITY: "password" }), {
    passwords: true,
  })
  assert.throws(
    () =>
      releaseIdentitySettings({
        ...base,
        TEAMFLOW_RELEASE_IDENTITY: "password",
        TEAMFLOW_FEDERATION_ISSUER: issuer,
      }),
    /Remove TEAMFLOW_FEDERATION_ISSUER/,
  )
  const connected = releaseIdentitySettings({
    ...base,
    TEAMFLOW_RELEASE_IDENTITY: "federated",
    TEAMFLOW_FEDERATION_ISSUER: issuer,
  })
  assert.equal(connected.passwords, false)
  assert.equal(connected.federation?.audience, "authenticated")
  assert.equal(connected.federation?.jwksUrl, `${issuer}/.well-known/jwks.json`)
  assert.throws(() => releaseIdentitySettings({ ...base, TEAMFLOW_RELEASE_IDENTITY: "federated" }), /issuer/)
  const loopback = "http://127.0.0.1:5800/auth/v1"
  for (const profile of ["staging", "production"]) {
    assert.throws(
      () =>
        releaseIdentitySettings({
          TEAMFLOW_RELEASE_PROFILE: profile,
          TEAMFLOW_RELEASE_IDENTITY: "federated",
          TEAMFLOW_FEDERATION_ISSUER: loopback,
        }),
      /issuer/,
    )
  }
  const rehearsal = releaseIdentitySettings({
    TEAMFLOW_RELEASE_PROFILE: "rehearsal",
    TEAMFLOW_RELEASE_IDENTITY: "federated",
    TEAMFLOW_FEDERATION_ISSUER: loopback,
  })
  assert.equal(rehearsal.federation?.issuer, loopback)
  assert.deepEqual(localIdentitySettings({}), { passwords: true })
  assert.equal(localIdentitySettings({ TEAMFLOW_FEDERATION_ISSUER: loopback }).passwords, true)
  assert.equal(localIdentitySettings({ TEAMFLOW_FEDERATION_ISSUER: loopback }).federation?.issuer, loopback)
})
