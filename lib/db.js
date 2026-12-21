/**
 * Server-only query helper. Postgres when DATABASE_URL is set (published host),
 * PGlite otherwise (local dev and tests). Never log DATABASE_URL.
 */
import { existsSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { PGlite } from "@electric-sql/pglite"
import pg from "pg"

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

function migrationsDir() {
  for (const dir of [path.join(process.cwd(), "migrations"), path.join(MODULE_ROOT, "migrations")]) {
    if (existsSync(dir)) return dir
  }
  return path.join(process.cwd(), "migrations")
}

const databaseUrl = process.env.DATABASE_URL?.trim() ?? ""
const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== ""
const cache = globalThis

export async function sql(text, params = []) {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 })
    return (await cache.dbPool.query(text, params)).rows
  }
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build"
  if (published && !building) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again")
  }
  cache.dbLocal ??= startLocal().catch((error) => {
    cache.dbLocal = undefined
    throw error
  })
  return (await (await cache.dbLocal).query(text, params)).rows
}

export async function withTransaction(fn) {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 })
    const client = await cache.dbPool.connect()
    try {
      await client.query("begin")
      const query = async (text, params = []) => (await client.query(text, params)).rows
      const result = await fn(query)
      await client.query("commit")
      return result
    } catch (error) {
      await client.query("rollback")
      throw error
    } finally {
      client.release()
    }
  }
  const db = await localDb()
  return db.transaction(async (tx) => {
    const query = async (text, params = []) => (await tx.query(text, params)).rows
    return fn(query)
  })
}

async function localDb() {
  cache.dbLocal ??= startLocal().catch((error) => {
    cache.dbLocal = undefined
    throw error
  })
  return cache.dbLocal
}

function useMemory() {
  return (
    process.env.NODE_ENV === "production" ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.env.GETHELPFROM_STORE === "memory" ||
    process.env.npm_lifecycle_event === "test"
  )
}

async function startLocal() {
  const db = new PGlite(useMemory() ? undefined : path.join(process.cwd(), ".pglite"))
  try {
    await db.exec("create table if not exists schema_migrations (name text primary key)")
    const done = new Set((await db.query("select name from schema_migrations")).rows.map((r) => r.name))
    const dir = migrationsDir()
    const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".sql")).sort()
    for (const file of files.filter((f) => !done.has(f))) {
      const migration = await readFile(path.join(dir, file), "utf8")
      await db.transaction(async (tx) => {
        await tx.exec(migration)
        await tx.query("insert into schema_migrations (name) values ($1)", [file])
      })
    }
    return db
  } catch (error) {
    await db.close().catch(() => undefined)
    throw error
  }
}
