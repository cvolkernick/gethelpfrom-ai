# GetHelpFrom.ai

Standalone repo for the pain-point → ranked AI-solution funnel (`cvolkernick/gethelpfrom-ai`).

- Spec: [`SPEC.md`](SPEC.md)
- Canonical JSON: `questions.json`, `scenarios.json`, `scoring.json`
- Scorer: `score.py` (no LLM)
- Digest: `digest.schema.json`
- Persona provenance: `sources/`

```bash
python3 -m unittest discover -s tests -v
npm test
npm run dev
```

The funnel shell is the Next.js app in this repository root. It reads `questions.json`, `scenarios.json`, and `scoring.json` from here. Do not copy them into the UI or a CMS.

## Stage 1 private validation

This first hosted deploy is a **private** Grok Build app for the owner's own validation. Grok Build sign-in is the gate; the app does not add a custom login or password. Pre-launch `noindex` stays on (`X-Robots-Tag: noindex, nofollow`, robots meta, `robots.txt` disallow).

Sessions, lead digests, and the 14-day duplicate check persist in the app's Postgres database (`cursor-app.json` + `migrations/`). Local `npm run dev` and tests use PGlite (in-memory under test; `.pglite/` in development). Nothing is written to the OS temp folder.

`/admin` lists submissions for the signed-in owner. Grok Build supplies a verified identity header on private and team apps, so this page does not use an app password. It fails closed for unsigned, public, API-key, and non-admin team viewers.

Copy `.env.example` for optional preview mail. Ops mail uses `GETHELPFROM_OPS_EMAIL` and Resend. With Resend or `XAI_API_KEY` unset, the 5-stage funnel, session save/resume, shortlist, and digest capture still work: leads are stored, resume links are returned, the escape hatch keeps the deterministic shortlist, and nothing is auto-accepted.

Git files win. Do not copy questions into a CMS.
