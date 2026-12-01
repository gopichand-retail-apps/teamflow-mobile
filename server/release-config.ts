import { X509Certificate } from "node:crypto"
import { readFileSync } from "node:fs"
import { isIP } from "node:net"
import { releaseOrigin } from "../config/release.cjs"

type Environment = Record<string, string | undefined>

export function releaseProfile(env: Environment) {
  const profile = env.TEAMFLOW_RELEASE_PROFILE
  if (profile !== "rehearsal" && profile !== "staging" && profile !== "production") {
    throw new Error("Set TEAMFLOW_RELEASE_PROFILE to rehearsal, staging or production.")
  }
  return profile
}

export function releaseDatabaseSettings(env: Environment, purpose: "runtime" | "migration") {
  const profile = releaseProfile(env)
  const key = purpose === "runtime" ? "TEAMFLOW_RELEASE_DATABASE_URL" : "TEAMFLOW_RELEASE_MIGRATION_URL"
  let url: URL
  try {
    url = new URL(env[key] ?? "")
  } catch {
    throw new Error(`Set ${key} for the selected TeamFlow environment.`)
  }
  const rehearsal = profile === "rehearsal"
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost"
  const role = purpose === "runtime" ? "teamflow_app" : "teamflow_migrator"
  if (
    url.protocol !== "postgresql:" ||
    url.pathname !== `/teamflow_${profile}` ||
    url.hostname !== env.TEAMFLOW_RELEASE_DB_HOST ||
    (rehearsal ? !loopback : loopback || !!isIP(url.hostname) || !url.hostname.includes(".")) ||
    !url.port ||
    url.username !== role ||
    !url.password ||
    /[?#]/.test(url.href)
  ) {
    throw new Error(`${key} must use the approved host, environment database, and dedicated ${role} login.`)
  }
  const caFile = env.TEAMFLOW_RELEASE_DB_CA_FILE
  if (rehearsal && !caFile) throw new Error("Provide the TeamFlow rehearsal database CA.")
  return {
    connectionString: url.href,
    ssl: { rejectUnauthorized: true, ...(caFile ? { ca: readPem(caFile, "database CA") } : {}) },
  }
}

function readPem(file: string | undefined, label: string) {
  try {
    return readFileSync(file ?? "", "utf8")
  } catch {
    throw new Error(`Provide the TeamFlow ${label} file.`)
  }
}

export function releaseHttpSettings(env: Environment) {
  const profile = releaseProfile(env)
  const origin = releaseOrigin(profile, env.TEAMFLOW_RELEASE_API_ORIGIN)
  const bind = env.TEAMFLOW_RELEASE_BIND ?? "127.0.0.1"
  const port = Number(env.TEAMFLOW_RELEASE_PORT ?? (origin.port || "443"))
  if (
    !isIP(bind) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    (profile === "rehearsal" && (bind !== "127.0.0.1" || port !== Number(origin.port)))
  ) {
    throw new Error("Set a valid TeamFlow HTTPS listener for the selected environment.")
  }
  const cert = readPem(env.TEAMFLOW_RELEASE_TLS_CERT_FILE, "HTTPS certificate")
  const leaf = new X509Certificate(cert)
  const matches = isIP(origin.hostname) ? leaf.checkIP(origin.hostname) : leaf.checkHost(origin.hostname)
  if (!matches || Date.parse(leaf.validFrom) > Date.now() || Date.parse(leaf.validTo) <= Date.now()) {
    throw new Error("The TeamFlow HTTPS certificate must be current and match the approved API origin.")
  }
  return {
    origin,
    bind,
    port,
    allowBootstrap: env.TEAMFLOW_RELEASE_ALLOW_BOOTSTRAP === "1",
    hsts: profile !== "rehearsal",
    tls: {
      cert,
      key: readPem(env.TEAMFLOW_RELEASE_TLS_KEY_FILE, "HTTPS private key"),
      minVersion: "TLSv1.2" as const,
    },
  }
}
