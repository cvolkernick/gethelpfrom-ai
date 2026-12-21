/**
 * Persistent per-viewer caps. Survives process restarts on the published host.
 */
import { withTransaction } from "./db.js"

export async function consumeRateLimit(bucket, max, windowMs) {
  const key = String(bucket || "").slice(0, 200)
  if (!key) return { ok: false }
  return withTransaction(async (query) => {
    const rows = await query("select window_start, hits from rate_limits where bucket = $1 for update", [key])
    const now = Date.now()
    if (!rows.length) {
      await query("insert into rate_limits (bucket, window_start, hits) values ($1, now(), 1)", [key])
      return { ok: true, remaining: max - 1 }
    }
    const start = new Date(rows[0].window_start).getTime()
    const hits = Number(rows[0].hits) || 0
    if (!(now - start >= 0) || now - start >= windowMs) {
      await query("update rate_limits set window_start = now(), hits = 1 where bucket = $1", [key])
      return { ok: true, remaining: max - 1 }
    }
    if (hits >= max) return { ok: false, remaining: 0 }
    await query("update rate_limits set hits = hits + 1 where bucket = $1", [key])
    return { ok: true, remaining: max - hits - 1 }
  })
}
