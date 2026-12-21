import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { canonReport, loadCanon, productRoot } from "../lib/canon.js"
import { buildDigestFromSession } from "../lib/digest.js"
import { sendOpsSummary } from "../lib/email.js"
import { classifyEscape, ESCAPE_LIMITS, screenEscapeText } from "../lib/escape.js"
import { act, createSession, sampledStage3Ids, STAGE3_CARD_CAP, view } from "../lib/funnel.js"
import { coldStartIds, scoreSession } from "../lib/score.js"
import { canViewAdmin } from "../lib/admin.js"
import { commitLead, listLeads, loadSession, resetStore, saveSession, submissionCounts } from "../lib/store.js"

const MAYA = {
  eob_still_cant_tell_what_we_owe: "thats_me",
  hospital_bill_months_later: "thats_me",
  mom_copay_then_second_bill: "sort_of",
  kids_urgent_care_drawer: "thats_me",
  mystery_streaming_on_joint_card: "thats_me",
  spouse_handles_it_until_they_dont: "thats_me",
  p_msg_never_zero_01: "not_me",
}
const LUIS = {
  facebook_lead_sat_6h: "thats_me",
  google_lsa_silenced_on_install: "thats_me",
  condenser_quote_never_chased: "thats_me",
  p_msg_reply_later_01: "not_me",
}
const PRIYA = {
  p_msg_never_zero_01: "thats_me",
  p_msg_reply_later_01: "thats_me",
  p_msg_reply_later_03: "thats_me",
  p_msg_followup_01: "thats_me",
  p_time_junk_meeting_02: "sort_of",
  eob_still_cant_tell_what_we_owe: "not_me",
}

function pyScore(taps, opts = {}) {
  const script = `
import json, sys
sys.path.insert(0, ".")
from score import score_session
data = json.loads(sys.stdin.read())
print(json.dumps(score_session(
    data["taps"],
    hours=data.get("hours", "3-5"),
    urgency=data.get("urgency", "this_quarter"),
    trust=str(data.get("trust", "3")),
    tools=data.get("tools") or [],
)))
`
  const run = spawnSync("python3", ["-c", script], {
    cwd: productRoot(),
    input: JSON.stringify({ taps, ...opts }),
    encoding: "utf8",
  })
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}

function throughContext(canon, session) {
  let guard = 0
  while (session.cursor.startsWith("ctx:") && guard++ < 30) {
    const id = session.cursor.slice("ctx:".length)
    if (id === "hours") session = act(canon, session, { type: "choose", id: "6-10" })
    if (id === "trust") session = act(canon, session, { type: "choose", id: "3" })
    if (id === "urgency") session = act(canon, session, { type: "choose", id: "weekly_pain" })
    if (id === "hours" || id === "trust" || id === "urgency") {
      session = act(canon, session, { type: "continue" })
    } else {
      session = act(canon, session, { type: "skip" })
    }
  }
  return session
}

test("scorer matches Python for Maya, Luis, Priya, and not-me", () => {
  const canon = loadCanon()
  const cases = [
    [MAYA, { hours: "6-10", urgency: "weekly_pain", trust: "3" }],
    [LUIS, { hours: "10+", urgency: "losing_sleep_or_money", trust: "4", tools: ["jobber"] }],
    [PRIYA, { hours: "6-10", urgency: "weekly_pain", trust: "2" }],
    [{ eob_still_cant_tell_what_we_owe: "not_me" }, {}],
  ]
  for (const [taps, opts] of cases) {
    const js = scoreSession(taps, {
      scoring: canon.scoring,
      scenarios: canon.scenarios.scenarios,
      ...opts,
    })
    assert.deepEqual(js, pyScore(taps, opts))
  }
  const maya = scoreSession(MAYA, {
    scoring: canon.scoring,
    scenarios: canon.scenarios.scenarios,
    hours: "6-10",
    urgency: "weekly_pain",
    trust: "3",
  })
  const top = new Set(maya.shortlist.slice(0, 3).map((r) => r.solution_id))
  assert.ok(top.has("eob_explainer") || top.has("bill_pay_agent"))
  assert.ok(maya.shortlist.length <= 5)
  assert.ok(maya.expanded.length <= 8)
})

test("stage 4 score stays under 300ms without a model", () => {
  const canon = loadCanon()
  const taps = Object.fromEntries(canon.scenarios.scenarios.map((s) => [s.id, "sort_of"]))
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now()
    scoreSession(taps, { scoring: canon.scoring, scenarios: canon.scenarios.scenarios })
    assert.ok(performance.now() - t0 < 300)
  }
})

test("funnel is taps until stage 4, then rank, then email", () => {
  const canon = loadCanon()
  let session = createSession()
  assert.equal(view(canon, session).escape, false)
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "choose", id: "personal" })
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "stage1:personal")
  const buckets = canon.questions.stage1.buckets.personal.map((b) => b.id)
  for (const id of buckets.slice(0, 4)) session = act(canon, session, { type: "toggle-bucket", id })
  assert.equal(session.bucketsByTrack.personal.length, 3)
  session = act(canon, session, { type: "continue" })
  const beforeHours = session.cursor
  assert.equal(beforeHours.startsWith("ctx:"), true)
  session = throughContext(canon, session)
  assert.equal(session.cursor.startsWith("stage2:"), true)
  let stage3 = 0
  let guard = 0
  while (!session.cursor.startsWith("stage3:") && session.cursor !== "analyzing" && guard++ < 20) {
    if (session.cursor.startsWith("stage2:")) {
      const bucket = session.cursor.slice("stage2:".length)
      const sub = canon.questions.stage2.subs[bucket][0]
      session = act(canon, session, { type: "toggle-sub", id: sub.id })
      const group = canon.scenarios.scenarios.filter((s) => s.bucket === bucket && s.sub === sub.id)
      assert.equal(group.length, 4)
    }
    session = act(canon, session, { type: "continue" })
  }
  while ((session.cursor.startsWith("stage3:") || session.cursor === "checkpoint") && guard++ < 80) {
    if (session.cursor === "checkpoint") {
      session = act(canon, session, { type: "keep-refining" })
      continue
    }
    assert.equal(view(canon, session).escape, false)
    const choices = view(canon, session).choices.map((c) => c.id)
    assert.deepEqual(choices, ["thats_me", "sort_of", "not_me"])
    session = act(canon, session, { type: "tap", response: "thats_me" })
    stage3 += 1
  }
  assert.ok(stage3 >= 4)
  assert.equal(stage3 % 4, 0)
  if (session.cursor === "analyzing") session = act(canon, session, { type: "advance" })
  assert.equal(session.cursor, "stage4")
  assert.equal(session.contact.email, "")
  const short = view(canon, session)
  assert.equal(short.escape, true)
  assert.ok(short.cards.length >= 1 && short.cards.length <= 5)
  const expanded = view(canon, act(canon, session, { type: "expand" }))
  assert.ok(expanded.cards.length <= 8)
  assert.ok(expanded.cards.length >= short.cards.length)
  session = act(canon, session, { type: "expand" })
  const kept = view(canon, session).cards.length
  let rejected = session
  for (const card of view(canon, session).cards) {
    rejected = act(canon, rejected, { type: "reject", id: card.id })
  }
  assert.equal(view(canon, rejected).cards.length, 1)
  assert.ok(view(canon, rejected).cards.length <= kept)
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "stage5")
  assert.equal(session.rankings[0].tag, "must_have")
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "contact")
})

test("hours cannot be skipped and both tracks run personal first", () => {
  const canon = loadCanon()
  let session = createSession()
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "choose", id: "both" })
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "stage1:personal")
  session = act(canon, session, { type: "toggle-bucket", id: "messages" })
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "stage1:business")
  session = act(canon, session, { type: "toggle-bucket", id: "leads" })
  session = act(canon, session, { type: "continue" })
  let guard = 0
  while (session.cursor !== "ctx:hours" && guard++ < 15) {
    assert.notEqual(session.cursor, "ctx:hours")
    session = act(canon, session, { type: "skip" })
  }
  assert.equal(session.cursor, "ctx:hours")
  const stuck = act(canon, session, { type: "skip" })
  assert.equal(stuck.cursor, "ctx:hours")
})

test("self-employed can add the business track", () => {
  const canon = loadCanon()
  let session = createSession()
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "choose", id: "personal" })
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "toggle-bucket", id: "messages" })
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "ctx:role")
  session = act(canon, session, { type: "choose", id: "self_employed" })
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "offer-business")
  session = act(canon, session, { type: "offer", accept: true })
  assert.equal(session.cursor, "stage1:business")
})

test("cold start shows three track defaults", () => {
  const canon = loadCanon()
  let session = createSession()
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "choose", id: "business" })
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "toggle-bucket", id: "leads" })
  session = act(canon, session, { type: "continue" })
  session = throughContext(canon, session)
  while (session.cursor.startsWith("stage2:")) session = act(canon, session, { type: "skip" })
  if (session.cursor === "analyzing") session = act(canon, session, { type: "advance" })
  assert.equal(session.cursor, "stage4")
  assert.ok(session.flags.includes("thin_session"))
  assert.deepEqual(
    view(canon, session).cards.map((c) => c.id),
    coldStartIds(["business"]),
  )
})

test("escape hatch re-prompts once and does not replace the shortlist", async () => {
  await resetStore()
  const session = createSession()
  const again = screenEscapeText(session, "too short")
  assert.equal(again.ok, false)
  const kept = screenEscapeText(again.session, "x")
  assert.equal(kept.ok, true)
  const id = session.id
  const env = { XAI_API_KEY: "test" }
  let calls = 0
  const fetchImpl = async (_url, opts) => {
    calls += 1
    const body = JSON.parse(opts.body)
    assert.equal(body.model, "grok-4.5")
    assert.equal(body.max_tokens, ESCAPE_LIMITS.maxTokens)
    assert.equal(ESCAPE_LIMITS.timeoutMs, 8000)
    throw new Error("down")
  }
  const first = await classifyEscape({ text: "None of these fit my shop", sessionId: id, env, fetchImpl })
  assert.equal(first.keptDeterministic, true)
  assert.equal(calls, 1)
  const second = await classifyEscape({ text: "None of these fit my shop", sessionId: id, env, fetchImpl })
  assert.equal(second.reason, "cap")
  assert.equal(calls, 1)
  const quiet = await classifyEscape({
    text: "None of these fit my shop",
    sessionId: crypto.randomUUID(),
    env: {},
  })
  assert.equal(quiet.called, false)
  assert.equal(quiet.reason, "unconfigured")
  assert.equal(quiet.keptDeterministic, true)
})

test("digest validates and emails summary_md once per 14 days", async () => {
  await resetStore()
  const canon = loadCanon()
  const scored = scoreSession(MAYA, {
    scoring: canon.scoring,
    scenarios: canon.scenarios.scenarios,
    hours: "6-10",
    urgency: "weekly_pain",
    trust: "3",
  })
  const session = {
    id: "00000000-0000-4000-8000-000000000621",
    trackChoice: "personal",
    offerBusiness: null,
    context: { hours: "6-10", urgency: "weekly_pain", trust: "3" },
    taps: MAYA,
    rankings: scored.shortlist.map((row, i) => ({
      solution_id: row.solution_id,
      tag: i === 0 ? "must_have" : "nice_to_have",
    })),
    rejected: ["subscription_audit"],
    escapeText: "",
    contact: { name: "Maya Chen", email: "maya@example.com", phone: "", consent: true },
    flags: [],
    scored,
  }
  const built = buildDigestFromSession(canon, session, new Date("2026-09-11T03:40:00Z"))
  assert.equal(built.ok, true, JSON.stringify(built.errors || built.error))
  assert.match(built.digest.summary_md, /No auto-accept/)
  assert.equal(/guaranteed roi|set and forget|automate everything/i.test(built.digest.summary_md), false)
  const first = await commitLead(built.digest)
  const second = await commitLead({
    ...built.digest,
    session_id: "00000000-0000-4000-8000-000000000622",
  })
  assert.equal(first.deduped, false)
  assert.equal(first.auto_accept, false)
  assert.equal(second.deduped, true)
  const calls = []
  const mailed = await sendOpsSummary({
    summaryMd: built.digest.summary_md,
    env: {
      GETHELPFROM_OPS_EMAIL: "ops@example.com",
      GETHELPFROM_FROM_EMAIL: "lists@example.com",
      RESEND_API_KEY: "test-key",
    },
    fetchImpl: async (_url, opts) => {
      calls.push(JSON.parse(opts.body))
      return { ok: true, status: 200 }
    },
  })
  assert.equal(mailed.emailed, true)
  assert.equal(calls[0].text, built.digest.summary_md)
  assert.deepEqual(calls[0].to, ["ops@example.com"])
  const quiet = await sendOpsSummary({ summaryMd: built.digest.summary_md, env: {} })
  assert.equal(quiet.emailed, false)
  const storeSrc = readFileSync(new URL("../lib/store.js", import.meta.url), "utf8")
  assert.equal(storeSrc.includes("auto_accept: true"), false)
  assert.equal(storeSrc.includes("os.tmpdir"), false)
  assert.equal(storeSrc.includes("GETHELPFROM_DATA_DIR"), false)
})

test("session ids cannot escape the store", async () => {
  await resetStore()
  await assert.rejects(() => saveSession("../secrets", { id: "../secrets" }))
  assert.equal(await loadSession("../secrets"), null)
  const id = crypto.randomUUID()
  await saveSession(id, { id, ok: true }, "production:owner-a")
  assert.equal((await loadSession(id, "production:owner-a")).ok, true)
  assert.equal(await loadSession(id, "production:owner-b"), null)
  await assert.rejects(() => saveSession(id, { id, ok: false }, "production:owner-b"))
})

test("canon versions come from the git files", () => {
  const report = canonReport({ GHF_CANON_SHA_QUESTIONS: "deadbeef" })
  assert.equal(report.drift, true)
  const live = canonReport({})
  assert.equal(live.drift, false)
  const root = productRoot()
  for (const name of ["questions.json", "scenarios.json", "scoring.json"]) {
    const git = spawnSync("git", ["hash-object", path.join(root, name)], { encoding: "utf8" })
    assert.equal(git.status, 0, git.stderr)
    assert.equal(live.files[name].git_blob, git.stdout.trim())
  }
  const canonSrc = readFileSync(path.join(root, "lib/canon.js"), "utf8")
  assert.match(canonSrc, /from "\.\.\/questions\.json"/)
  const cfg = readFileSync(path.join(root, "next.config.ts"), "utf8")
  assert.match(cfg, /outputFileTracingIncludes/)
  assert.match(cfg, /questions\.json/)
  const loaded = loadCanon()
  assert.equal(loaded.questions.version, live.versions.questions)
  const ui = [
    readFileSync(path.join(root, "components/Funnel.tsx"), "utf8"),
    readFileSync(path.join(root, "app/page.tsx"), "utf8"),
  ].join("\n")
  assert.equal(ui.includes("Money & bills"), false)
  assert.equal(ui.includes("Which areas feel heaviest"), false)
})

function reachStage3(canon, { track = "personal", bucket = "money_bills", subs = 3 } = {}) {
  let session = createSession()
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "choose", id: track })
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "toggle-bucket", id: bucket })
  session = act(canon, session, { type: "continue" })
  session = throughContext(canon, session)
  while (session.cursor.startsWith("stage2:")) {
    const bucketId = session.cursor.slice("stage2:".length)
    for (const sub of canon.questions.stage2.subs[bucketId].slice(0, subs)) {
      session = act(canon, session, { type: "toggle-sub", id: sub.id })
    }
    session = act(canon, session, { type: "continue" })
  }
  return session
}

test("progress counter is visible and names Stage 3 scenarios", () => {
  const canon = loadCanon()
  let session = createSession()
  const landing = view(canon, session)
  assert.equal(landing.progress.stageLabel, "Start")
  assert.match(landing.progress.counter, /^Step 1 of /)
  session = reachStage3(canon)
  assert.equal(session.cursor.startsWith("stage3:"), true)
  const first = view(canon, session)
  assert.equal(first.progress.stageLabel, "Stage 3 · Scenarios")
  assert.match(first.progress.counter, /^Scenario 1 of \d+$/)
  assert.ok(first.progress.stage3Total >= 8)
  session = act(canon, session, { type: "tap", response: "thats_me" })
  const second = view(canon, session)
  assert.match(second.progress.counter, /^Scenario 2 of \d+$/)
  assert.ok(second.progress.ratio > first.progress.ratio)
  assert.ok(first.progress.ratio > 0)
})

test("mid-flow checkpoint can drill in early or keep refining", () => {
  const canon = loadCanon()
  let session = reachStage3(canon)
  let answered = 0
  let guard = 0
  while (session.cursor.startsWith("stage3:") && guard++ < 40) {
    session = act(canon, session, { type: "tap", response: "thats_me" })
    answered += 1
    if (session.cursor === "checkpoint") break
  }
  assert.equal(session.cursor, "checkpoint")
  assert.ok(answered >= 4)
  const preview = view(canon, session)
  assert.equal(preview.title, "Here's what's already standing out — do any of these sound interesting?")
  assert.deepEqual(
    preview.choices.map((c) => c.label),
    ["Drill into these now", "Keep answering to refine"],
  )
  assert.ok(preview.cards.length >= 1 && preview.cards.length <= 3)
  assert.match(preview.progress.counter, /^Scenario \d+ of \d+$/)

  const drilled = act(canon, session, { type: "drill-in" })
  assert.equal(drilled.cursor, "stage4")
  assert.ok(view(canon, drilled).cards.length >= 1)
  assert.equal(drilled.earlyExit, true)

  let refined = act(canon, session, { type: "keep-refining" })
  assert.equal(refined.cursor.startsWith("stage3:"), true)
  assert.equal(refined.refineMore, true)
  const later = view(canon, refined)
  assert.equal(later.seeShortlist, true)
  refined = act(canon, refined, { type: "see-shortlist" })
  assert.equal(refined.cursor, "stage4")
})

test("business budget labels stay readable without changing option ids", () => {
  const canon = loadCanon()
  const budget = canon.questions.context.items.find((item) => item.id === "budget")
  assert.deepEqual(budget.options, ["<200/mo", "200-750", "750-2k", "2k+", "project"])
  let session = createSession()
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "choose", id: "business" })
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "toggle-bucket", id: "leads" })
  session = act(canon, session, { type: "continue" })
  let guard = 0
  while (session.cursor !== "ctx:budget" && guard++ < 20) {
    if (session.cursor === "ctx:hours") session = act(canon, session, { type: "choose", id: "6-10" })
    session = act(canon, session, { type: session.cursor === "ctx:hours" ? "continue" : "skip" })
  }
  assert.equal(session.cursor, "ctx:budget")
  const labels = Object.fromEntries(view(canon, session).choices.map((c) => [c.id, c.label]))
  assert.equal(labels.project, "One-time project fee")
  assert.equal(labels["<200/mo"], "<$200/mo")
  assert.equal(labels["200-750"], "$200–$750/mo")
  assert.equal(labels["750-2k"], "$750–$2k/mo")
  assert.equal(labels["2k+"], "$2k+/mo")
  session = act(canon, session, { type: "choose", id: "project" })
  assert.equal(session.context.budget, "project")
})

test("stage 5 rank rows use an explicit Must-have / Nice-to-have switch", () => {
  const ui = readFileSync(new URL("../components/Funnel.tsx", import.meta.url), "utf8")
  assert.match(ui, /className="tag-switch"/)
  assert.match(ui, /aria-pressed=\{row\.tag === "must_have"\}/)
  assert.match(ui, /aria-pressed=\{row\.tag === "nice_to_have"\}/)
  assert.match(ui, /Must-have/)
  assert.match(ui, /Nice-to-have/)
  assert.equal(ui.includes('row.tag === "must_have" ? "nice_to_have" : "must_have"'), false)

  const canon = loadCanon()
  let session = reachStage3(canon, { subs: 1 })
  let guard = 0
  while ((session.cursor.startsWith("stage3:") || session.cursor === "checkpoint") && guard++ < 40) {
    if (session.cursor === "checkpoint") {
      session = act(canon, session, { type: "drill-in" })
      break
    }
    session = act(canon, session, { type: "tap", response: "thats_me" })
  }
  if (session.cursor === "analyzing") session = act(canon, session, { type: "advance" })
  assert.equal(session.cursor, "stage4")
  session = act(canon, session, { type: "continue" })
  assert.equal(session.cursor, "stage5")
  const first = view(canon, session).rank[0]
  assert.equal(first.tag, "must_have")
  session = act(canon, session, { type: "tag", id: first.id, tag: "nice_to_have" })
  assert.equal(view(canon, session).rank[0].tag, "nice_to_have")
  for (const row of view(canon, session).rank) {
    session = act(canon, session, { type: "tag", id: row.id, tag: "nice_to_have" })
  }
  const blocked = view(canon, session)
  assert.equal(blocked.canPrimary, false)
  assert.equal(blocked.footnote, "Mark at least one as a must-have to continue.")
  assert.match(ui, /Mark at least one as a must-have to continue\./)
  session = act(canon, session, { type: "tag", id: first.id, tag: "must_have" })
  assert.equal(view(canon, session).rank[0].tag, "must_have")
  assert.equal(view(canon, session).canPrimary, true)
})

test("admin submissions stay locked without a verified owner identity", async () => {
  assert.equal(canViewAdmin({ verified: false, reason: "missing_header" }), false)
  assert.equal(canViewAdmin({ verified: true, kind: "key", appVisibility: "private" }), false)
  assert.equal(canViewAdmin({ verified: true, kind: "person", appVisibility: "public" }), false)
  assert.equal(canViewAdmin({ verified: true, kind: "person", appVisibility: "team", teamRole: "member" }), false)
  assert.equal(canViewAdmin({ verified: true, kind: "person", appVisibility: "private" }), true)
  assert.equal(canViewAdmin({ verified: true, kind: "person", appVisibility: "team", teamRole: "admin" }), true)

  const page = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8")
  const route = readFileSync(new URL("../app/api/admin/submissions/route.ts", import.meta.url), "utf8")
  assert.match(page, /canViewAdmin/)
  assert.match(page, /Submissions are locked/)
  assert.equal(page.includes("ADMIN_PASSWORD"), false)
  assert.equal(page.includes('type="password"'), false)
  assert.match(route, /canViewAdmin/)
  assert.match(route, /401/)

  await resetStore()
  const older = {
    session_id: "00000000-0000-4000-8000-000000000701",
    completed_at: "2026-09-11T03:40:00Z",
    contact: { name: "Older Lead", email: "older@example.com", phone: null, consent: true },
    tracks: ["personal"],
    ranked: [{ rank: 1, solution_id: "eob_explainer", tag: "must_have" }],
  }
  const newer = {
    ...older,
    session_id: "00000000-0000-4000-8000-000000000702",
    completed_at: "2026-09-12T03:40:00Z",
    contact: { name: "Newer Lead", email: "newer@example.com", phone: "555-0100", consent: true },
  }
  await commitLead(older)
  await commitLead(newer)
  await saveSession(older.session_id, { id: older.session_id }, "production:owner")
  const leads = await listLeads()
  assert.equal(leads[0].doc.contact.name, "Newer Lead")
  assert.equal(leads[1].doc.contact.name, "Older Lead")
  const counts = await submissionCounts()
  assert.equal(counts.submissions, 2)
  assert.equal(counts.sessions, 1)
})

test("stage 3 caps at 20 cards and samples across selected sub-areas", () => {
  const canon = loadCanon()
  let session = createSession()
  session = act(canon, session, { type: "continue" })
  session = act(canon, session, { type: "choose", id: "personal" })
  session = act(canon, session, { type: "continue" })
  for (const id of ["money_bills", "home_paper", "time_cal"]) {
    session = act(canon, session, { type: "toggle-bucket", id })
  }
  session = act(canon, session, { type: "continue" })
  session = throughContext(canon, session)
  while (session.cursor.startsWith("stage2:")) {
    const bucketId = session.cursor.slice("stage2:".length)
    for (const sub of canon.questions.stage2.subs[bucketId]) {
      session = act(canon, session, { type: "toggle-sub", id: sub.id })
    }
    session = act(canon, session, { type: "continue" })
  }
  const ids = sampledStage3Ids(canon, session)
  assert.equal(STAGE3_CARD_CAP, 20)
  assert.equal(ids.length, 20)
  const subs = new Set(
    ids.map((id) => canon.scenarios.scenarios.find((sc) => sc.id === id)?.sub).filter(Boolean),
  )
  assert.ok(subs.size >= 6)
  assert.equal(session.cursor.startsWith("stage3:"), true)
  assert.equal(view(canon, session).progress.stage3Total, 20)
  assert.match(view(canon, session).progress.counter, /^Scenario 1 of 20$/)
})

test("pre-launch noindex: X-Robots-Tag header, robots meta, robots.txt disallow", () => {
  const cfg = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8")
  assert.match(cfg, /X-Robots-Tag/)
  assert.match(cfg, /noindex, nofollow/)
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8")
  assert.match(layout, /index: false/)
  const robots = readFileSync(new URL("../app/robots.ts", import.meta.url), "utf8")
  assert.match(robots, /disallow: "\/"/)
})
