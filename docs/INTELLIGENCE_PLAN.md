# Sales OS v2: becoming operational intelligent software

What the Palantir material (AIP, Ontology, Orchestrator, DevCon 4/5) teaches, mapped onto our app.
Everything here respects SPEC §0: no schema changes unless Bisara approves one by name.

## The one idea

A dashboard ends in a chart. Operational software ends in an **action**.

```
real data  →  objects (Prospect, Call, Lead, Deal, Person)
           →  formulas on objects (score, chance, value)       ← deterministic, explainable
           →  AI proposes an action (message, call, reschedule) ← text and judgment only
           →  a person approves                                 ← human in the loop
           →  the app writes it back, and logs who/what decided ← provenance
           →  the outcome feeds the formulas again               ← the loop closes
```

Golden rule from Palantir's Workflow Builder: **maths, thresholds and routing are code; the LLM only
writes and judges.** The AI is handed numbers; it never computes them.

## Where we are

| Layer | Palantir name | Sales OS today | Status |
|---|---|---|---|
| Data | "South of the Ontology" | Supabase tables, RLS per person, paged reads | ✅ Live |
| Objects | Ontology | Prospect / Call / Lead / Deal joined in `useProspectViews` (by business name) | ⚠️ Name join, no foreign key |
| Formulas | Functions on Objects | `lib/intel.ts`: priority score 0–100, chance of interest, expected value, each with reasons | ✅ Built (this branch) |
| Learning | Model calibration | Chance learned from our own call history per situation, smoothed, shown on **Signals** | ✅ Built (this branch) |
| AI actions | AIP Logic / Agents | AI WhatsApp drafts; "Plan my day" proposals; scores passed in as facts | ✅ Built (this branch) |
| Approval | Human-in-the-loop | Every AI proposal needs a tap; writes reuse existing mutations | ✅ Built (this branch) |
| Security | Provenance / governance | `/api/ai` checks the Supabase session; model and prompts fixed on the server | ✅ Built (this branch) |
| Audit | Immutable provenance | Nothing records "AI proposed → person approved" | ❌ Needs a table |
| Orchestration | Automate / Orchestrator | Nothing runs on a schedule | ❌ Not started |
| Evals | AIP Evals | No test set for AI drafts | ❌ Not started |

## The formulas (built)

**Chance of interest.** For each situation (last outcome × number of calls), count past prospects
in that situation and how many later said Interested. Calls under 14 days old with nothing after
them are skipped (they haven't played out). Small samples are pulled toward the overall rate
(weight 10), so one lucky call can't fake a sure thing.

**Priority score (0–100)** = chance points (max 55, relative to the best situation)
+ package value points (max 25; unknown package counts as 40%)
+ urgency points (max 20: overdue 20, due today 16, cooling 8–21 days 14, warm 10, never called 8).
Every point is listed under the score in the prospect panel.

**Expected value** = chance × package value. Shown as potential (dashed, faded), never as revenue.

Where you see them: Today rows (`Score 72`), Prospects sort **Best chance first**, the prospect
panel's **Priority score** block, the **Signals** page (managers), and inside every AI plan request.

## Next phases

### Phase A: Close the loop (needs 1 schema decision)
1. **`ai_events` table**: who asked, what the AI proposed, what the person approved or dismissed,
   what was written. Without it we can't measure whether AI helps. *Decision needed.*
2. **Outcome tracking**: did the approved WhatsApp lead to a reply/Interested within 7 days?
   Join `ai_events` to later calls. This becomes the AI's own scorecard on Signals.

### Phase B: Stronger objects
3. **`calls.prospect_id`** foreign key, backfilled by name match, kept in sync by the app.
   Ends orphaned calls and duplicate-name confusion. *Decision needed.*
4. Typed object layer in code (`src/ontology/`): one definition per object with its links and
   allowed actions, so every page and the AI read the same shape.

### Phase C: More formulas (no schema change)
5. **Best time to call**: connect rate by hour and weekday from `calls.createdat`.
6. **Close probability** for Interested leads, once `closed_deals` has enough wins (today: none).
7. **Pace forecast**: calls and interested leads this month vs. the person's own run rate.

### Phase D: Orchestration
8. **Morning brief** (Vercel cron, 7:30 Colombo): each person's top 5 by score, pushed as a
   Messages item. Uses existing tables if Messages can hold system posts; else needs a decision.
9. **Escalation**: follow-up overdue more than 7 days → manager sees it on Signals with one-tap reassign.
10. Retries and status for every AI step, so one timeout never stalls a whole run (Eaton lesson).

### Phase E: Quality and cost
11. **Eval set**: 20 real past situations with a good human-written message each; re-run drafts on
    every prompt change and compare before shipping.
12. **Per-person daily AI cap** and a usage line on Signals.
13. **Secure v1 `/api/claude`** on `master` (still an open relay of the Anthropic key).

## Decisions for Bisara

| # | Decision | Why it matters |
|---|---|---|
| 1 | Approve an `ai_events` table | Without it, AI impact can't be measured or audited |
| 2 | Approve `calls.prospect_id` | Fixes the root cause of orphaned calls (~10% of history) |
| 3 | Secure `master`'s `/api/claude` now | Anyone with the URL can spend the API key today |
