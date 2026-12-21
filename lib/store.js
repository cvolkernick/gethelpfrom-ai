/**
 * Private lead store. Sessions, digests, and 14-day duplicate checks live in
 * the app database (Postgres when published, PGlite locally). auto_accept stays
 * false. Nothing here starts a demo build.
 */
import { sql, withTransaction } from "./db.js"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DAY_MS = 24 * 60 * 60 * 1000

function asJson(value) {
  if (value == null) return null
  if (typeof value === "string") return JSON.parse(value)
  return value
}

export async function saveSession(id, state) {
  if (!UUID.test(id)) throw new Error("bad session id")
  await sql(
    `insert into sessions (id, state, updated_at)
     values ($1, $2::jsonb, now())
     on conflict (id) do update set state = excluded.state, updated_at = now()`,
    [id, JSON.stringify(state)],
  )
}

export async function loadSession(id) {
  if (!UUID.test(String(id || ""))) return null
  const rows = await sql("select state from sessions where id = $1", [id])
  if (!rows.length) return null
  return asJson(rows[0].state)
}

function leadEmail(doc) {
  return String(doc.contact?.email || doc.sessions?.[0]?.contact?.email || "").toLowerCase()
}

function leadTime(doc) {
  const raw = doc.completed_at || doc.sessions?.[0]?.completed_at || 0
  return new Date(raw).getTime()
}

export async function commitLead(digest) {
  const email = String(digest.contact.email || "").toLowerCase()
  const now = new Date(digest.completed_at).getTime()
  return withTransaction(async (query) => {
    const rows = await query(
      "select id, doc, completed_at from leads where email = $1 order by completed_at asc for update",
      [email],
    )
    for (const row of rows) {
      const doc = asJson(row.doc)
      const firstAt = leadTime(doc) || new Date(row.completed_at).getTime()
      if (leadEmail(doc) !== email) continue
      if (!(now - firstAt >= 0 && now - firstAt < 14 * DAY_MS)) continue
      const sessions = Array.isArray(doc.sessions) ? doc.sessions.slice() : [doc]
      sessions.push(digest)
      const next = { ...doc, sessions, deduped: true, auto_accept: false }
      await query("update leads set doc = $1::jsonb, deduped = true, auto_accept = false where id = $2", [
        JSON.stringify(next),
        row.id,
      ])
      return { deduped: true, file: row.id, auto_accept: false }
    }
    const day = String(digest.completed_at).slice(0, 10)
    const id = `${day}-${digest.session_id}`
    const doc = { ...digest, auto_accept: false, sessions: [digest] }
    await query(
      `insert into leads (id, email, completed_at, doc, deduped, auto_accept)
       values ($1, $2, $3::timestamptz, $4::jsonb, false, false)`,
      [id, email, digest.completed_at, JSON.stringify(doc)],
    )
    return { deduped: false, file: id, auto_accept: false }
  })
}

export async function escapeUsed(sessionId) {
  if (!UUID.test(sessionId)) return true
  const rows = await sql("select session_id from escape_marks where session_id = $1", [sessionId])
  return rows.length > 0
}

export async function markEscapeUsed(sessionId) {
  if (!UUID.test(sessionId)) throw new Error("bad session id")
  await sql(
    `insert into escape_marks (session_id, used_at)
     values ($1, now())
     on conflict (session_id) do nothing`,
    [sessionId],
  )
}

export async function resetStore() {
  await sql("delete from escape_marks")
  await sql("delete from leads")
  await sql("delete from sessions")
}
