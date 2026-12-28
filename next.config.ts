import type { NextConfig } from "next"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const appRoot = path.dirname(fileURLToPath(import.meta.url))

function sha(name: string): string {
  const file = path.join(appRoot, name)
  if (!existsSync(file)) return ""
  return createHash("sha256").update(readFileSync(file)).digest("hex")
}

const canonFiles = [
  "./questions.json",
  "./scenarios.json",
  "./scoring.json",
  "./digest.schema.json",
  "./migrations/**/*",
]

const nextConfig: NextConfig = {
  outputFileTracingRoot: appRoot,
  outputFileTracingIncludes: {
    "/*": canonFiles,
  },
  serverExternalPackages: ["@electric-sql/pglite"],
  // Pre-launch: keep every route out of search indexes (meta tag is in layout.tsx).
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }]
  },
  env: {
    GHF_CANON_SHA_QUESTIONS: sha("questions.json"),
    GHF_CANON_SHA_SCENARIOS: sha("scenarios.json"),
    GHF_CANON_SHA_SCORING: sha("scoring.json"),
  },
}

export default nextConfig
