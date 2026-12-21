"use client"

import { useState } from "react"

type Ranked = { rank?: number; solution_id?: string; tag?: string }
type LeadDoc = {
  completed_at?: string
  contact?: { name?: string; email?: string; phone?: string | null }
  tracks?: string[]
  ranked?: Ranked[]
  escape_hatch?: { text?: string } | null
  summary_md?: string
  sessions?: LeadDoc[]
}

export default function AdminLead({
  lead,
  labels,
}: {
  lead: { id: string; completed_at: string | Date; doc: LeadDoc }
  labels: Record<string, string>
}) {
  const [open, setOpen] = useState(false)
  const doc = lead.doc ?? {}
  const latest = Array.isArray(doc.sessions) && doc.sessions.length ? doc.sessions[doc.sessions.length - 1] : doc
  const contact = latest.contact ?? doc.contact ?? {}
  const ranked = latest.ranked ?? doc.ranked ?? []
  const escape = latest.escape_hatch?.text || doc.escape_hatch?.text || ""
  const when = String(lead.completed_at || latest.completed_at || "")

  return (
    <article className="card admin-lead">
      <p className="kicker">{when}</p>
      <h2>{contact.name || "Unnamed"}</h2>
      <p>{contact.email || "No email"}</p>
      <p>{contact.phone ? contact.phone : "No phone"}</p>
      <p>{(latest.tracks ?? doc.tracks ?? []).join(" + ") || "No track"}</p>
      <ul className="admin-ranks">
        {ranked.map((row) => (
          <li key={`${row.rank}-${row.solution_id}`}>
            <span>{row.rank}. {labels[row.solution_id || ""] || row.solution_id}</span>
            <span className="badge">{row.tag === "must_have" ? "Must-have" : "Nice-to-have"}</span>
          </li>
        ))}
      </ul>
      {escape ? <p className="why">Escape hatch: {escape}</p> : null}
      <button type="button" className="textish" onClick={() => setOpen((value) => !value)}>
        {open ? "Hide summary" : "Show summary / JSON"}
      </button>
      {open ? (
        <div className="admin-detail">
          {latest.summary_md || doc.summary_md ? <pre>{latest.summary_md || doc.summary_md}</pre> : null}
          <pre>{JSON.stringify(doc, null, 2)}</pre>
        </div>
      ) : null}
    </article>
  )
}
