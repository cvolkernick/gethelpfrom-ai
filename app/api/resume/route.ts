import { requireIdentity } from "../../../cursor/identity"
import { resumeUrl, sendEmail } from "../../../lib/email.js"
import { consumeRateLimit } from "../../../lib/rate-limit.js"
import { loadSession, saveSession } from "../../../lib/store.js"
import { ownerKey, privateJson, tooLarge } from "../../../lib/viewer.js"

export const runtime = "nodejs"

const HOUR_MS = 60 * 60 * 1000

export async function POST(req: Request) {
  const identity = await requireIdentity(req)
  if (identity instanceof Response) return identity
  const owner = ownerKey(identity)
  const raw = await req.text()
  if (tooLarge(raw)) return privateJson({ ok: false }, 413)
  let body: { session?: { id?: string; contact?: { name?: string; email?: string } } }
  try {
    body = JSON.parse(raw)
  } catch {
    return privateJson({ ok: false }, 400)
  }
  const session = body.session
  const email = String(session?.contact?.email ?? "").trim().toLowerCase()
  if (!session?.id || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return privateJson({ ok: false, error: "Email is required." }, 400)
  }
  const limit = await consumeRateLimit(`resume:${owner}`, 3, HOUR_MS)
  if (!limit.ok) return privateJson({ ok: false, error: "Try again later." }, 429)
  try {
    await saveSession(session.id, session, owner)
  } catch {
    return privateJson({ ok: false }, 400)
  }
  const saved = await loadSession(session.id, owner)
  const savedEmail = String(saved?.contact?.email ?? "").trim().toLowerCase()
  if (!saved || savedEmail !== email) {
    return privateJson({ ok: false, error: "Email is required." }, 400)
  }
  const origin = new URL(req.url).origin
  const url = resumeUrl(origin, session.id)
  const sent = await sendEmail({
    to: savedEmail,
    subject: "Your GetHelpFrom list",
    text: `Pick up where you left off:\n${url}\n`,
  })
  return privateJson({ ok: true, url, emailed: sent.emailed })
}
