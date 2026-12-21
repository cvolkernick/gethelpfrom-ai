/**
 * Reads the git canon next to this app. No copied question catalog.
 * JSON is imported so the production server bundle still has the canon when
 * the host serves only traced output and the raw files are not on disk.
 */
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import questions from "../questions.json" with { type: "json" }
import scenarios from "../scenarios.json" with { type: "json" }
import scoring from "../scoring.json" with { type: "json" }
import digestSchema from "../digest.schema.json" with { type: "json" }

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const FILES = ["questions.json", "scenarios.json", "scoring.json"]

const ENV_KEYS = {
  "questions.json": "GHF_CANON_SHA_QUESTIONS",
  "scenarios.json": "GHF_CANON_SHA_SCENARIOS",
  "scoring.json": "GHF_CANON_SHA_SCORING",
}

const IMPORTED = {
  "questions.json": questions,
  "scenarios.json": scenarios,
  "scoring.json": scoring,
  "digest.schema.json": digestSchema,
}

export function productRoot() {
  return resolveRoot()
}

function resolveRoot() {
  for (const dir of [process.cwd(), MODULE_ROOT]) {
    if (existsSync(path.join(dir, "questions.json"))) return dir
  }
  return process.cwd()
}

function canonPath(name) {
  const root = resolveRoot()
  const file = path.join(root, name)
  return existsSync(file) ? file : null
}

export function readJson(name) {
  if (IMPORTED[name]) return IMPORTED[name]
  const file = canonPath(name)
  if (!file) throw new Error(`missing canon file ${name}`)
  return JSON.parse(readFileSync(file, "utf8"))
}

export function loadCanon() {
  return {
    questions,
    scenarios,
    scoring,
    digestSchema,
  }
}

export function sha256File(name) {
  const file = canonPath(name)
  if (file) return createHash("sha256").update(readFileSync(file)).digest("hex")
  const imported = IMPORTED[name]
  if (!imported) return ""
  return createHash("sha256").update(JSON.stringify(imported)).digest("hex")
}

export function gitBlob(name) {
  const file = canonPath(name)
  if (!file) return null
  try {
    return execFileSync("git", ["hash-object", file], {
      encoding: "utf8",
    }).trim()
  } catch {
    return null
  }
}

export function canonReport(env = process.env) {
  const canon = loadCanon()
  const versionOf = {
    "questions.json": canon.questions.version,
    "scenarios.json": canon.scenarios.version,
    "scoring.json": canon.scoring.version,
  }
  const files = {}
  let drift = false
  for (const name of FILES) {
    const sha256 = sha256File(name)
    const expected = env[ENV_KEYS[name]]
    const filePresent = Boolean(canonPath(name))
    const mismatched = filePresent && Boolean(expected) && expected !== sha256
    if (mismatched) drift = true
    files[name] = {
      version: versionOf[name],
      sha256,
      git_blob: gitBlob(name),
      drift: mismatched,
    }
  }
  return {
    versions: {
      questions: canon.questions.version,
      scenarios: canon.scenarios.version,
      scoring: canon.scoring.version,
    },
    files,
    drift,
  }
}
