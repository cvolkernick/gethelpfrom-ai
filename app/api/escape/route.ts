import { requireIdentity } from "../../../cursor/identity"
import { classifyEscape } from "../../../lib/escape.js"
import { consumeRateLimit } from "../../../lib/rate-limit.js"
import { loadSession } from "../../../lib/store.js"
import { ownerKey, privateJson, tooLarge } from "../../../lib/viewer.js"

export const runtime = "nodejs"

const HOUR_MS = 60 * 60 * 1000

export async function POST(req: Request) {
  const identity = await requireIdentity(req)
  if (identity instanceof Response) return identity
  const owner = ownerKey(identity)
  const raw = await req.text()
  if (tooLarge(raw, 8000)) return privateJson({ ok: false }, 413)
  let body: { sessionId?: string; text?: string }
  try {
    body = JSON.parse(raw)
  } catch {
    return privateJson({ ok: false }, 400)
  }
  const text = String(body.text ?? "").trim()
  if (text.length < 12) {
    return privateJson({ ok: true, called: false, keptDeterministic: true, reason: "short" })
  }
  const sessionId = String(body.sessionId ?? "")
  const owned = await loadSession(sessionId, owner)
  const existing = await loadSession(sessionId)
  if (existing && !owned) {
    return privateJson({ ok: true, called: false, keptDeterministic: true, text, reason: "cap" })
  }
  const limit = await consumeRateLimit(`escape-route:${owner}`, 10, HOUR_MS)
  if (!limit.ok) {
    return privateJson({ ok: true, called: false, keptDeterministic: true, text, reason: "cap" })
  }
  const result = await classifyEscape({ text, sessionId, ownerKey: owner })
  return privateJson({ ok: true, ...result })
}
