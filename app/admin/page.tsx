import { headers } from "next/headers"
import AdminLead from "../../components/AdminLead"
import { getIdentity } from "../../cursor/identity"
import { canViewAdmin } from "../../lib/admin.js"
import { loadCanon } from "../../lib/canon.js"
import { listLeads, submissionCounts } from "../../lib/store.js"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export default async function AdminPage() {
  const identity = await getIdentity(await headers())
  if (!canViewAdmin(identity)) {
    return (
      <main className="shell">
        <p className="kicker">Admin</p>
        <h1>Submissions are locked.</h1>
        <p className="prompt">This page stays closed unless the signed-in owner opens it.</p>
      </main>
    )
  }

  const [leads, counts] = await Promise.all([listLeads(), submissionCounts()])
  const labels = Object.fromEntries(
    Object.entries(loadCanon().scoring.solutions ?? {}).map(([id, meta]) => [
      id,
      (meta as { label?: string }).label || id,
    ]),
  )

  return (
    <main className="shell">
      <p className="kicker">Admin</p>
      <h1>Submissions</h1>
      <p className="prompt">
        {counts.sessions} sessions · {counts.submissions} completed submissions
      </p>
      <div className="cards">
        {leads.length ? (
          leads.map((lead: { id: string; completed_at: string | Date; doc: Record<string, unknown> }) => (
            <AdminLead
              key={lead.id}
              lead={{ id: lead.id, completed_at: lead.completed_at, doc: lead.doc }}
              labels={labels}
            />
          ))
        ) : (
          <p className="footnote">No submissions yet.</p>
        )}
      </div>
    </main>
  )
}
