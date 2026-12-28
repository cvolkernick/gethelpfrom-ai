import { requireIdentity } from "../../../cursor/identity"
import { canonReport } from "../../../lib/canon.js"
import { privateJson } from "../../../lib/viewer.js"

export const runtime = "nodejs"

export async function GET(req: Request) {
  const identity = await requireIdentity(req)
  if (identity instanceof Response) return identity
  return privateJson(canonReport())
}
