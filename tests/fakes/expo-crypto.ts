// Node stand-in for the parts of expo-crypto the device outbox uses. It keeps the real contract that matters to
// the outbox: AES-256-GCM, a random nonce per message, and additional data that must match on decryption.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID as nodeUuid } from "node:crypto"

export const CryptoDigestAlgorithm = { SHA256: "SHA-256" } as const
export const CryptoEncoding = { HEX: "hex", BASE64: "base64" } as const
export const randomUUID = () => nodeUuid()
export const getRandomBytesAsync = async (count: number) => new Uint8Array(randomBytes(count))

export async function digestStringAsync(
  _algorithm: string,
  data: string,
  options?: { encoding?: "hex" | "base64" },
) {
  return createHash("sha256")
    .update(data)
    .digest(options?.encoding ?? "hex")
}

export class AESEncryptionKey {
  readonly bytes: Buffer
  constructor(bytes: Buffer) {
    this.bytes = bytes
  }
  static async generate() {
    return new AESEncryptionKey(randomBytes(32))
  }
  static async import(value: string, _encoding: "base64") {
    return new AESEncryptionKey(Buffer.from(value, "base64"))
  }
  async encoded(_encoding: "base64") {
    return this.bytes.toString("base64")
  }
}

export class AESSealedData {
  readonly iv: Buffer
  readonly ciphertext: Buffer
  readonly tag: Buffer
  constructor(iv: Buffer, ciphertext: Buffer, tag: Buffer) {
    this.iv = iv
    this.ciphertext = ciphertext
    this.tag = tag
  }
  static fromCombined(value: string) {
    const all = Buffer.from(value, "base64")
    return new AESSealedData(all.subarray(0, 12), all.subarray(12, all.length - 16), all.subarray(all.length - 16))
  }
  combined(_encoding: "base64") {
    return Buffer.concat([this.iv, this.ciphertext, this.tag]).toString("base64")
  }
}

type Options = { additionalData?: Uint8Array }

export async function aesEncryptAsync(plain: Uint8Array, key: AESEncryptionKey, options: Options = {}) {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key.bytes, iv)
  if (options.additionalData) cipher.setAAD(Buffer.from(options.additionalData))
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  return new AESSealedData(iv, ciphertext, cipher.getAuthTag())
}

export async function aesDecryptAsync(sealed: AESSealedData, key: AESEncryptionKey, options: Options = {}) {
  const decipher = createDecipheriv("aes-256-gcm", key.bytes, sealed.iv)
  if (options.additionalData) decipher.setAAD(Buffer.from(options.additionalData))
  decipher.setAuthTag(sealed.tag)
  return new Uint8Array(Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]))
}
