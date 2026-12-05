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

const providerNames = ["google", "azure", "apple", "facebook"]
const connectedInputs = {
  issuer: "EXPO_PUBLIC_TEAMFLOW_ISSUER_URL",
  key: "EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY",
  providers: "EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS",
  callback: "EXPO_PUBLIC_TEAMFLOW_AUTH_CALLBACK",
}

// A role claim in a signed key says whether it is a service key. The build never accepts one.
function serviceRole(key) {
  try {
    return JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString("utf8")).role === "service_role"
  } catch {
    return false
  }
}

/**
 * Connected sign-in inputs are public by design: the issuer origin, its publishable key, the providers to offer and
 * this app's own callback. A release either has none of them or a complete safe set that matches its application ID.
 * Keep these rules the same as parseConnectedSignIn in src/domain/federation.ts. A test runs both on the same inputs.
 */
function connectedRelease(env, applicationId) {
  const values = Object.values(connectedInputs).map((name) => env[name])
  if (values.every((value) => value === undefined || value === "")) return undefined
  const issuer = env[connectedInputs.issuer] ?? ""
  const key = env[connectedInputs.key] ?? ""
  const providers = env[connectedInputs.providers] ?? ""
  const list = providers.split(",").map((name) => name.trim())
  if (
    !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(issuer) ||
    !/^[A-Za-z0-9._-]{20,500}$/.test(key) ||
    key.startsWith("sb_secret_") ||
    serviceRole(key) ||
    !list.length ||
    new Set(list).size !== list.length ||
    list.some((name) => !providerNames.includes(name)) ||
    env[connectedInputs.callback] !== `${applicationId}://auth/callback`
  ) {
    throw new Error(
      "Set a complete connected sign-in: HTTPS issuer, public key, providers and this app's callback.",
    )
  }
  return { issuer, key, providers, callback: env[connectedInputs.callback] }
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
  const connected = connectedRelease(env, applicationId)
  return { profile, origin, applicationId, versionCode, previous, connected }
}

module.exports = { androidRelease, connectedInputs, releaseOrigin }
