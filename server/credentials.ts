import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto"

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

export function randomCode() {
  return randomBytes(32).toString("base64url")
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const key = await derive(password, salt)
  return `scrypt-v1:${salt.toString("hex")}:${key.toString("hex")}`
}

export async function verifyPassword(password: string, stored: string | undefined) {
  const [, salt = "", expected = ""] = stored?.split(":") ?? []
  const valid = stored?.startsWith("scrypt-v1:") && /^[0-9a-f]{32}$/.test(salt) && /^[0-9a-f]{128}$/.test(expected)
  const key = await derive(password, valid ? Buffer.from(salt, "hex") : Buffer.alloc(16))
  return Boolean(valid && timingSafeEqual(key, Buffer.from(expected, "hex")))
}
