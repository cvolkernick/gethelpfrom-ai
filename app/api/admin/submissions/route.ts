import { headers } from "next/headers"
import { getIdentity } from "../../../../cursor/identity"
import { canViewAdmin } from "../../../../lib/admin.js"
import { listLeads, submissionCounts } from "../../../../lib/store.js"
import { privateJson } from "../../../../lib/viewer.js"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  const identity = await getIdentity(await headers())
  if (!canViewAdmin(identity)) return privateJson({ ok: false }, 401)
  const [leads, counts] = await Promise.all([listLeads(), submissionCounts()])
  return privateJson({ ok: true, counts, leads })
}
