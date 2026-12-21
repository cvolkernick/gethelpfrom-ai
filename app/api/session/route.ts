import { requireIdentity } from "../../../cursor/identity"
import { loadSession, saveSession } from "../../../lib/store.js"
import { ownerKey, privateJson, tooLarge } from "../../../lib/viewer.js"
import { consumeRateLimit } from "../../../lib/rate-limit.js"

export const runtime = "nodejs"

const HOUR_MS = 60 * 60 * 1000

export async function GET(req: Request) {
  const identity = await requireIdentity(req)
  if (identity instanceof Response) return identity
  const owner = ownerKey(identity)
  const id = new URL(req.url).searchParams.get("id") || ""
  const session = await loadSession(id, owner)
  if (!session) return privateJson({ ok: false }, 404)
  return privateJson({ ok: true, session })
}

export async function POST(req: Request) {
  const identity = await requireIdentity(req)
  if (identity instanceof Response) return identity
  const owner = ownerKey(identity)
  const raw = await req.text()
  if (tooLarge(raw)) return privateJson({ ok: false }, 413)
  let body: { session?: { id?: string } }
  try {
    body = JSON.parse(raw)
  } catch {
    return privateJson({ ok: false }, 400)
  }
  const id = body.session?.id
  if (!id || !body.session) return privateJson({ ok: false }, 400)
  const limit = await consumeRateLimit(`session:${owner}`, 600, HOUR_MS)
  if (!limit.ok) return privateJson({ ok: false }, 429)
  try {
    await saveSession(id, body.session, owner)
  } catch {
    return privateJson({ ok: false }, 400)
  }
  return privateJson({ ok: true, id })
}
