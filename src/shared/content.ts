import bundled from "../../public/teamflow.model.json" with { type: "json" }

type Key = keyof typeof bundled.locales.en
const dictionaries = bundled.locales
const placeholders = (template: string) =>
  [...template.matchAll(/\{([a-zA-Z]+)\}/g)]
    .map((match) => match[1])
    .sort()
    .join("|")

export function verifyModel(input: unknown) {
  if (
    !input ||
    typeof input !== "object" ||
    !("schemaVersion" in input) ||
    input.schemaVersion !== 1 ||
    !("defaultLocale" in input) ||
    input.defaultLocale !== "en" ||
    !("locales" in input) ||
    !input.locales ||
    typeof input.locales !== "object" ||
    !("en" in input.locales)
  )
    return false
  return Object.values(input.locales).every((dictionary) => {
    if (
      !dictionary ||
      typeof dictionary !== "object" ||
      Object.keys(dictionary).length !== Object.keys(dictionaries.en).length
    )
      return false
    return Object.entries(dictionaries.en).every(([key, source]) => {
      const message: unknown = Reflect.get(dictionary, key)
      return (
        typeof message === "string" && Boolean(message.trim()) && placeholders(message) === placeholders(source)
      )
    })
  })
}

export function text(key: Key, values: Record<string, string | number> = {}) {
  return dictionaries.en[key].replace(/\{([a-zA-Z]+)\}/g, (token: string, name: string) =>
    String(values[name] ?? token),
  )
}

export function errorText(code: string) {
  const key = `error.${code}`
  if (Object.hasOwn(dictionaries.en, key)) return text(key as Key)
  return text("error.DEFAULT")
}
