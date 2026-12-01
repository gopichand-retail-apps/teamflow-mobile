import assert from "node:assert/strict"
import test from "node:test"
import { androidRelease, releaseOrigin } from "../config/release.cjs"
import { releaseDatabaseSettings, releaseHttpSettings } from "../server/release-config.ts"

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
