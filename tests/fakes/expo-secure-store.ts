// Node stand-in for expo-secure-store. The map plays the device keystore, so it outlives an app restart.
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = "WHEN_UNLOCKED_THIS_DEVICE_ONLY"

const items = new Map<string, string>()

export async function getItemAsync(key: string, _options?: unknown) {
  return items.get(key) ?? null
}
export async function setItemAsync(key: string, value: string, _options?: unknown) {
  items.set(key, value)
}
export async function deleteItemAsync(key: string, _options?: unknown) {
  items.delete(key)
}

export const keystore = {
  names: () => [...items.keys()],
  get: (key: string) => items.get(key) ?? null,
  has: (key: string) => items.has(key),
  remove: (key: string) => items.delete(key),
  clear: () => items.clear(),
}
