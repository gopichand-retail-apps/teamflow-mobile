import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { verifyModel } from "../src/shared/content.ts"

const source = await readFile(new URL("../public/teamflow.model.json", import.meta.url), "utf8")
const keys = [...source.matchAll(/^\s+"([\w.]+)":/gm)].map((match) => match[1])
assert.equal(new Set(keys).size, keys.length, "Duplicate model key")
assert.equal(verifyModel(JSON.parse(source)), true, "Invalid bundled model")
console.log("TeamFlow content schema and placeholders passed.")
