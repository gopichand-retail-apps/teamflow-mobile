const { isIP } = require("node:net")

function releaseOrigin(profile, value) {
  if (!["rehearsal", "staging", "production"].includes(profile)) {
    throw new Error("Select the TeamFlow rehearsal, staging or production profile.")
  }
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error("Set an approved TeamFlow HTTPS API origin.")
  }
  const local = /^(127\.0\.0\.1|10\.0\.2\.2)$/.test(url.hostname)
  const publicName =
    !isIP(url.hostname) &&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/.test(url.hostname) &&
    !/\.(local|localhost|internal|test|example|invalid)$/.test(url.hostname)
  const scoped = profile === "rehearsal" ? local && Number(url.port) >= 1024 : publicName && !url.port
  if (value !== url.origin || url.protocol !== "https:" || !scoped) {
    throw new Error("TeamFlow API origin does not match the selected HTTPS profile.")
  }
  return url
}

function androidRelease(env) {
  const profile = env.EXPO_PUBLIC_TEAMFLOW_PROFILE
  const origin = releaseOrigin(profile, env.EXPO_PUBLIC_TEAMFLOW_API_ORIGIN).origin
  const applicationId = env.TEAMFLOW_ANDROID_APPLICATION_ID
  const rehearsal = profile === "rehearsal"
  if (
    !/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){2,}$/.test(applicationId ?? "") ||
    applicationId === "com.localportfolio.teamflow.dev" ||
    (rehearsal && applicationId !== "com.localportfolio.teamflow.rehearsal") ||
    (!rehearsal && applicationId.endsWith(".rehearsal")) ||
    (profile === "staging" && !applicationId.endsWith(".staging")) ||
    (profile === "production" && /\.(?:staging|dev|it)$/.test(applicationId))
  ) {
    throw new Error("Set the Android application ID approved for the TeamFlow profile.")
  }
  const versionCode = Number(env.TEAMFLOW_ANDROID_VERSION_CODE)
  const previous = Number(env.TEAMFLOW_ANDROID_PREVIOUS_VERSION_CODE)
  if (
    !/^\d+$/.test(env.TEAMFLOW_ANDROID_PREVIOUS_VERSION_CODE ?? "") ||
    !/^\d+$/.test(env.TEAMFLOW_ANDROID_VERSION_CODE ?? "") ||
    !Number.isInteger(previous) ||
    previous < 0 ||
    !Number.isInteger(versionCode) ||
    versionCode <= previous ||
    versionCode > 2100000000
  ) {
    throw new Error("Set a TeamFlow Android versionCode above the recorded previous versionCode.")
  }
  return { profile, origin, applicationId, versionCode, previous }
}

module.exports = { androidRelease, releaseOrigin }
