import { requireIdentity } from "../../../cursor/identity"
import { loadCanon } from "../../../lib/canon.js"
import { buildDigestFromSession } from "../../../lib/digest.js"
import { sendOpsSummary } from "../../../lib/email.js"
import { consumeRateLimit } from "../../../lib/rate-limit.js"
import { commitLead, saveSession } from "../../../lib/store.js"
import { ownerKey, privateJson, tooLarge } from "../../../lib/viewer.js"

export const runtime = "nodejs"

const HOUR_MS = 60 * 60 * 1000

export async function POST(req: Request) {
  const identity = await requireIdentity(req)
  if (identity instanceof Response) return identity
  const owner = ownerKey(identity)
  const raw = await req.text()
  if (tooLarge(raw, 64000)) return privateJson({ ok: false, error: "Expected JSON." }, 413)
  let body: { session?: Record<string, unknown> }
  try {
    body = JSON.parse(raw)
  } catch {
    return privateJson({ ok: false, error: "Expected JSON." }, 400)
  }
  if (!body.session) return privateJson({ ok: false, error: "Missing session." }, 400)
  const sessionId = String(body.session.id ?? "")
  try {
    await saveSession(sessionId, body.session, owner)
  } catch {
    return privateJson({ ok: false, error: "Missing session." }, 400)
  }
  const limit = await consumeRateLimit(`digest:${owner}`, 8, HOUR_MS)
  if (!limit.ok) return privateJson({ ok: false, error: "Try again later." }, 429)
  const built = buildDigestFromSession(loadCanon(), body.session)
  if (!built.ok || !built.digest) return privateJson(built, 400)
  const digest = built.digest
  const stored = await commitLead(digest)
  const email = stored.deduped
    ? { emailed: false, reason: "deduped" }
    : await sendOpsSummary({ summaryMd: digest.summary_md })
  return privateJson({
    ok: true,
    deduped: stored.deduped,
    auto_accept: false,
    email,
    session_id: digest.session_id,
  })
}
