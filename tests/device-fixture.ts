import { mkdtemp, rm } from "node:fs/promises"
import { registerHooks } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { keystore } from "./fakes/expo-secure-store.ts"
import { storage } from "./fakes/expo-sqlite.ts"

/**
 * Runs the app's real device-storage and sync modules in Node. Only the three Expo native modules are replaced
 * (see tests/fakes), and the app's local API address is pointed at the test server. Nothing in src/ is changed.
 *
 * The app keeps one database handle per process, as it does on a phone, so one device serves every test in a file.
 * Each test starts from an empty outbox and an empty keystore.
 */
const replaced = new Map(
  ["expo-crypto", "expo-secure-store", "expo-sqlite"].map((name) => [
    name,
    new URL(`./fakes/${name}.ts`, import.meta.url).href,
  ]),
)
const localOrigin = "http://127.0.0.1:5751"
const outboxModule = "../src/data/clock-outbox.ts"
type Outbox = typeof import("../src/data/clock-outbox.ts")

function install() {
  Object.assign(globalThis, { __DEV__: true })
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const url = replaced.get(specifier)
      if (url) return { url, shortCircuit: true }
      try {
        return nextResolve(specifier, context)
      } catch (error) {
        // The app is bundled by Metro, which resolves extensionless imports. Node needs the .ts suffix.
        const relative = specifier.startsWith(".") && !/\.[cm]?[jt]sx?(\?.*)?$/.test(specifier)
        if (relative && (error as { code?: string }).code === "ERR_MODULE_NOT_FOUND") {
          return nextResolve(`${specifier}.ts`, context)
        }
        throw error
      }
    },
  })
}

async function createDevice() {
  install()
  storage.root = await mkdtemp(join(tmpdir(), "teamflow-device-"))
  const outbox: Outbox = await import(outboxModule)
  const sync = await import("../src/data/clock-sync.ts")
  return { outbox, sync }
}

let device: ReturnType<typeof createDevice> | undefined
let restarts = 0

export async function openDevice(t: TestContext, apiOrigin: string) {
  device ??= createDevice()
  const { outbox, sync } = await device
  const realFetch = globalThis.fetch
  globalThis.fetch = (input, init) =>
    realFetch(typeof input === "string" ? input.replace(localOrigin, apiOrigin) : input, init)
  t.after(() => {
    globalThis.fetch = realFetch
  })
  keystore.clear()
  const database = storage.opened[0]
  if (database?.prepare("SELECT 1 FROM sqlite_master WHERE name = 'clock_outbox'").get()) {
    database.exec("DELETE FROM clock_outbox")
  }
  return {
    outbox,
    sync,
    keystore,
    // A new module instance forgets every in-memory value, as a relaunched app does. Files and keys remain.
    restart: () => import(`${outboxModule}?restart=${++restarts}`) as Promise<Outbox>,
    row: (sql: string, ...params: Array<string | number>) => {
      const open = storage.opened[0]
      if (!open) throw new Error("The outbox has not been opened.")
      return open.prepare(sql).all(...params)
    },
  }
}

export async function disposeDevice() {
  for (const database of storage.opened.splice(0)) database.close()
  if (storage.root) await rm(storage.root, { recursive: true, force: true })
}
