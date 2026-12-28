/**
 * /admin is owner-only. Grok Build already signs the viewer in on private and
 * team apps. There is no app password: unverified callers never see lead PII.
 */
export function canViewAdmin(identity) {
  if (!identity || identity.verified !== true) return false
  if (identity.kind && identity.kind !== "person") return false
  if (identity.appVisibility === "private") return true
  if (identity.appVisibility === "team") return identity.teamRole === "admin"
  return false
}
