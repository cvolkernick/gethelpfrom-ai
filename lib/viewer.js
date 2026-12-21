/**
 * Signed-in viewer key for private/team publishes. Preview and production
 * stay in separate buckets so a preview visit cannot read live leads.
 */
export function ownerKey(identity) {
  const stage = identity?.stage === "preview" ? "preview" : "production"
  const sub = String(identity?.sub || "")
  if (!sub) return ""
  return `${stage}:${sub}`
}

export function tooLarge(text, max = 32000) {
  return String(text ?? "").length > max
}

export function privateJson(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store" },
  })
}
