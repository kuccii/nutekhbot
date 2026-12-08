# Nutekh Conversation-Aware Humanized Replies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make DM replies conversation-aware (never re-ask what the customer already answered, end with a next step when no question is needed), humanized (strip chatbot residue and AI-word tells), and backed by per-customer qualification-fact memory — with zero new LLM calls and zero new npm dependencies.

**Architecture:** `src/usermem.js` gains a persisted `facts` field per jid with `facts(jid)` and `mergeFacts(jid, lead)`. `src/replyguard.js` gains `QUESTION_TOPICS` (five topic regexes), `RESIDUE_RE`, and `coveredTopics(history, facts)`; `guardDMReply(reply, customerText, opts = {})` strips residue sentences unconditionally and drops covered questions *before* spending the one-question slot. `src/brain.js` threads `minKnown` through the extractor (`extractSystem(minKnown)`, `normalizeLeadCandidate(obj, minKnown)`, `buildExtractMessages(text, history, minKnown)`), returns `factUpdate` from `answerDM`, injects a `factsBlock` into the dm system prompt, replaces SALES FLOW step 2 and appends two DM_REPLY_RULES lines and a `WRITE LIKE A PERSON TEXTING` block, and pins declarative fallback copy. `bot.js` passes `facts: usermem.facts(jid)` into `answerDM` and calls `usermem.mergeFacts(jid, factUpdate)` on return.

**Tech Stack:** Node.js CommonJS, `node:test` + `node:assert/strict`, existing LLM stub via `require.cache[require.resolve('../src/llm')]`. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-nutekh-conversation-aware-humanized-replies-design.md`

## Global Constraints

- CommonJS only; no new npm dependencies; offline tests only.
- Zero new LLM calls on the DM path (spec §3.6): fact memory reuses the existing fallback extraction pass only.
- Guard invariants unchanged: max 3 lines (`MAX_LINES`), one question per reply, 320-char cap; the guard stays pure and idempotent; `CANNED_RE` / `NEXT_STEP_RE` behavior preserved.
- First-contact greeting copy in `src/greeting.js` is unchanged. Group path and `[[SKIP]]` are unchanged. `recordLead` is called exactly as today, only on `lead`.
- Non-English residue detection is out of scope (spec §5) — `RESIDUE_RE` is English-only; the prompt covers the rest.
- The fallback extraction pass stays gated by `shouldExtract` (≥50 chars or ≥2 user turns); partial facts below that stay unrecorded (documented limitation).
- Baseline: 172 tests green on `fix/greeting-token-replies`, with four files modified but uncommitted (`src/lang.js`, `src/replyguard.js`, `tests/lang.test.js`, `tests/replyguard.test.js`). Task 0 lands them first so later task commits stay clean.
- Expected final count: **196 pass, 0 fail** (172 + 4 usermem + 10 replyguard + 7 brain/wiring Task 3 + 3 brain Task 4).
- Repo: `G:/nutekhbot-sync`, branch `fix/greeting-token-replies`. Shell is PowerShell — use `;` separators, never `&&`.
- VPS deployment (owner permission, separate step): staged tar + rsync **without** `--delete`; preserve `.env`, `auth/`, `data/`, `documents/`, `media/`, `logs/`, `node_modules/`.

## Review Focus

These are the spec-implied inputs most likely to break if a task is done literally but carelessly. Each has a pinning test in the owning task.

1. **Stripping a covered first question must not spend the one-question slot** — a covered question dropped, then a fresh question kept, in the same reply — pinned in Task 2.
2. **Residue strip is unconditional** — it fires even when `NEXT_STEP_RE` matched the customer text (canned CTAs are allowed there, residue never is) — pinned in Task 2.
3. **Legacy `dm-memory.json` records without a `facts` key** must behave as `{}` and survive a subsequent `mergeFacts` + save — pinned in Task 1.
4. **`minKnown` default stays 3** (existing extractor tests unchanged) while `minKnown: 1` surfaces partial facts as `factUpdate` **without** creating a lead — pinned in Task 3.
5. **Fallback copy loses its `?` everywhere** (DM + rw/fr/sw) without breaking language repair or the group path — pinned in Task 4 and re-verified in Task 6.

---

### Task 0: Land the in-flight language and hallucination fixes

**Files:**
- Commit (no edits): `src/lang.js`, `tests/lang.test.js`, `src/replyguard.js`, `tests/replyguard.test.js` (already modified in the working tree)

**Interfaces:** none new. This task only commits verified work so Task 2's commit of `src/replyguard.js` is clean.

- [ ] **Step 1: Verify the baseline**

Run: `node --test`
Expected: `tests 172`, `pass 172`, `fail 0`.

- [ ] **Step 2: Commit the two logical changes separately**

```bash
git add src/lang.js tests/lang.test.js
git commit -m "fix(lang): widen Kinyarwanda marker coverage for agglutinated words"
git add src/replyguard.js tests/replyguard.test.js
git commit -m "fix(guard): strip sentences that invent the customer's products"
```

---

### Task 1: Per-customer fact memory in `src/usermem.js`

**Files:**
- Modify: `src/usermem.js`
- Create: `tests/usermem.test.js`

**Interfaces:**
- Consumes: existing `get(jid)` / `save()` in `src/usermem.js`.
- Produces: record literal gains `facts: {}`; lazy backfill for legacy records; exports `facts(jid)` (never undefined) and `mergeFacts(jid, lead)` (no-op on null/non-object; non-empty trimmed fields only, newest wins; persists via `save()`).

- [ ] **Step 1: Write the failing tests**

Create `tests/usermem.test.js` (DATA_DIR must be set before the require — `usermem` resolves `FILE` at load time):

```js
const test = require('node:test')
const assert = require('node:assert/strict')
const { tmpDataDir } = require('./helpers')

process.env.DATA_DIR = tmpDataDir()
process.env.LLM_API_KEY = 'test'

const usermem = require('../src/usermem')

test('a record without a facts key behaves as empty and survives a merge', () => {
  const jid = 'legacy:+250700000001'
  const m = usermem.get(jid)
  delete m.facts
  assert.deepEqual(usermem.facts(jid), {})
  usermem.mergeFacts(jid, { business: 'Salon' })
  assert.equal(usermem.facts(jid).business, 'Salon')
})

test('mergeFacts merges non-empty fields, newest wins, empties never overwrite', () => {
  const jid = 'merge:+250700000003'
  usermem.mergeFacts(jid, { business: 'Cafe Kigali', contact: '', need: '  POS  ' })
  assert.deepEqual(usermem.facts(jid), { business: 'Cafe Kigali', need: 'POS' })
  usermem.mergeFacts(jid, { business: 'Bakery', contact: '' })
  assert.deepEqual(usermem.facts(jid), { business: 'Bakery', need: 'POS' })
})

test('mergeFacts ignores null or non-object leads', () => {
  const jid = 'nullsafe:+250700000002'
  usermem.get(jid)
  assert.doesNotThrow(() => usermem.mergeFacts(jid, null))
  assert.doesNotThrow(() => usermem.mergeFacts(jid, 'nope'))
  assert.deepEqual(usermem.facts(jid), {})
})

test('facts persist to disk and load on a fresh require', () => {
  const jid = 'persist:+250700000004'
  usermem.mergeFacts(jid, { business: 'Bakery', location: 'Kigali' })
  delete require.cache[require.resolve('../src/usermem')]
  const fresh = require('../src/usermem')
  assert.equal(fresh.facts(jid).business, 'Bakery')
  assert.equal(fresh.facts(jid).location, 'Kigali')
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/usermem.test.js`
Expected: all four tests fail with `TypeError: usermem.facts is not a function`.

- [ ] **Step 3: Implement fact memory in `src/usermem.js`**

Rewrite `get` (line 16) so new records carry `facts` and legacy records are backfilled:

```js
function get(jid) {
  if (!store[jid]) store[jid] = { notes: '', history: [], count: 0, first: Date.now(), last: Date.now(), facts: {} }
  const m = store[jid]
  if (!m.facts) m.facts = {}
  return m
}
```

Add after `notes(jid)`:

```js
const FACT_KEYS = ['business', 'contact', 'need', 'location', 'budget', 'timeline']
function facts(jid) { return get(jid).facts }
function mergeFacts(jid, lead) {
  if (!lead || typeof lead !== 'object') return
  const m = get(jid)
  for (const k of FACT_KEYS) {
    const v = String(lead[k] == null ? '' : lead[k]).trim()
    if (v) m.facts[k] = v
  }
  save()
}
```

Add `facts, mergeFacts` to `module.exports` (line 57).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/usermem.test.js`
Expected: all 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/usermem.js tests/usermem.test.js
git commit -m "feat(memory): persist per-customer qualification facts"
```

---

### Task 2: Conversation-aware + residue guard in `src/replyguard.js`

**Files:**
- Modify: `src/replyguard.js`
- Modify: `tests/replyguard.test.js` (extend the require at the top to also pull `coveredTopics`; append tests)

**Interfaces:**
- Consumes: existing `guardDMReply` loop, `HALLUCINATION_RE`, `MAX_LINES`, `capReply`.
- Produces: `guardDMReply(reply, customerText, opts = {})` with `opts = { history = [], facts = {} }` (third arg optional/defaulted — all existing call sites and tests keep working); exported `coveredTopics(history, facts) -> Set`; internal `QUESTION_TOPICS`, `FACT_TOPIC`, `RESIDUE_RE`, `isCoveredQuestion`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/replyguard.test.js`:

```js
test('strips a residue opener from the reply', () => {
  const out = guardDMReply('Great question! We build websites.', 'how much for a website?')
  assert.equal(out, 'We build websites.')
})

test('strips residue closers wherever they appear', () => {
  const out = guardDMReply('I hope this helps! Is there anything else? We can start Monday.', 'okay')
  assert.equal(out, 'We can start Monday.')
})

test('strips residue even when the customer asks for next steps', () => {
  const out = guardDMReply('Feel free to reach out anytime. Shall I book you in?', 'how do I book the audit?')
  assert.equal(out, 'Shall I book you in?')
})

test('strips a covered first question without spending the one-question slot', () => {
  const history = [
    { role: 'assistant', text: 'What type of business do you run?' },
    { role: 'user', text: 'A bakery in Kigali' },
  ]
  const out = guardDMReply('Nice. What kind of business is it? What is your timeline?', 'a bakery', { history, facts: {} })
  assert.equal(out, 'Nice. What is your timeline?')
})

test('keeps a fresh question and passes replies through with no context', () => {
  assert.equal(guardDMReply('What is your timeline?', 'hello there'), 'What is your timeline?')
})

test('strips a question whose topic is already in facts', () => {
  const out = guardDMReply('Great. Where is your shop located? We serve all of Rwanda.', 'we are in Kigali', { facts: { location: 'Kigali' } })
  assert.equal(out, 'Great. We serve all of Rwanda.')
})

test('only the last four assistant turns count as history', () => {
  const history = [
    { role: 'assistant', text: 'What is your budget range?' },
    { role: 'assistant', text: 'First filler.' },
    { role: 'assistant', text: 'Second filler.' },
    { role: 'assistant', text: 'Third filler.' },
    { role: 'assistant', text: 'Fourth filler.' },
  ]
  assert.equal(coveredTopics(history, {}).size, 0)
  assert.equal(coveredTopics(history.slice(0, 4), {}).has('budget'), true)
})

test('facts alone mark their topics covered', () => {
  const covered = coveredTopics([], { business: 'Cafe', budget: '', timeline: 'next month' })
  assert.deepEqual([...covered].sort(), ['business', 'timeline'])
})

test('guard invariants hold with the new strips in force', () => {
  const reply = 'First line about pricing.\nSecond line about websites.\nThird line about support.\nFourth line. What is your budget? Where are you located?'
  const opts = { history: [{ role: 'assistant', text: 'What is your timeline?' }], facts: {} }
  const out = guardDMReply(reply, 'hello there', opts)
  assert.ok(out.length <= 320)
  assert.ok(out.split(/\r?\n/).length <= 3)
  assert.ok((out.match(/\?/g) || []).length <= 1)
})

test('is idempotent with history and facts opts', () => {
  const opts = { history: [{ role: 'assistant', text: 'What is your timeline?' }], facts: { location: 'Kigali' } }
  const reply = 'Where are you located? What is your budget range?'
  assert.equal(
    guardDMReply(guardDMReply(reply, 'how much does it cost?', opts), 'how much does it cost?', opts),
    guardDMReply(reply, 'how much does it cost?', opts)
  )
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/replyguard.test.js`
Expected: the ten new tests fail (residue sentences kept, covered questions kept, `coveredTopics` not a function); the nine existing tests still pass.

- [ ] **Step 3: Implement the conversation-aware guard in `src/replyguard.js`**

After `HALLUCINATION_RE` (line 10), add:

```js
const QUESTION_TOPICS = {
  business: /\b(?:what (?:kind|type) of (?:business|company|shop|store)|what (?:do|is) (?:your|the) (?:business|company|shop|store)|what do you (?:run|sell)|do you (?:run|own) (?:a|your) (?:business|shop|store|company)|kind of (?:business|company|shop|store))\b/i,
  tools: /\b(?:current tools|what (?:tools|software|platforms?|systems?)|which (?:tools|software|platforms?|systems?))\b/i,
  budget: /\bbudget\b/i,
  timeline: /\b(?:timeline|deadlines?|how soon|by when|when do you (?:want|need|hope|plan))\b/i,
  location: /\b(?:locations?|where (?:are you|is your|do you (?:operate|work|live)))\b/i,
}

const FACT_TOPIC = { business: 'business', need: 'business', tools: 'tools', budget: 'budget', timeline: 'timeline', location: 'location' }

const RESIDUE_RE = /(?:\b(?:great|awesome|excellent|lovely)\s+question\b|\bi hope this helps\b|\bdon'?t hesitate\b|\bfeel free to (?:reach out|contact|get in touch|let us know)\b|\blet me know if you\b|\bshould you (?:need|have|wish)\b|\bis there anything else\b)/i

function coveredTopics(history = [], facts = {}) {
  const covered = new Set()
  const recent = (history || []).filter((h) => h && h.role === 'assistant').slice(-4)
  for (const turn of recent) {
    for (const [topic, re] of Object.entries(QUESTION_TOPICS)) {
      if (re.test(turn.text || '')) covered.add(topic)
    }
  }
  for (const [field, topic] of Object.entries(FACT_TOPIC)) {
    if (typeof facts[field] === 'string' && facts[field].trim()) covered.add(topic)
  }
  return covered
}

function isCoveredQuestion(question, covered) {
  for (const topic of covered) {
    if (QUESTION_TOPICS[topic].test(question)) return true
  }
  return false
}
```

Change the signature and first line of `guardDMReply` (line 34) to:

```js
function guardDMReply(reply, customerText, opts = {}) {
  const wantsNextStep = NEXT_STEP_RE.test(String(customerText || ''))
  const covered = coveredTopics(opts.history, opts.facts)
```

In the per-sentence loop, add the residue strip directly after the hallucination strip (unconditional, like `HALLUCINATION_RE`):

```js
      if (HALLUCINATION_RE.test(sentence)) continue
      if (RESIDUE_RE.test(sentence)) continue
```

In the question branch, check coverage **before** the `questionSeen` mark so a stripped first question leaves the slot open:

```js
      const questionAt = sentence.indexOf('?')
      if (questionAt !== -1) {
        const q = sentence.slice(0, questionAt + 1)
        if (isCoveredQuestion(q, covered)) continue
        if (questionSeen) continue
        questionSeen = true
        sentence = q
      }
      keptTokens.push(sentence)
```

Change the export line to `module.exports = { guardDMReply, coveredTopics }`. Do not touch `capReply`, `MAX_LINES`, or the line-loop logic.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/replyguard.test.js`
Expected: all 19 tests pass (9 existing + 10 new), including the pre-existing idempotency and multi-`?` cap tests.

- [ ] **Step 5: Commit**

```bash
git add src/replyguard.js tests/replyguard.test.js
git commit -m "feat(guard): skip covered questions and strip chatbot residue"
```

---

### Task 3: `minKnown` extraction and `factUpdate` in `src/brain.js`

**Files:**
- Modify: `src/brain.js` (`EXTRACT_SYSTEM` at 187, `buildExtractMessages` at 198, `extractLead` at 216, `answerDM` at 301, exports at 365)
- Test: `tests/brain.test.js` (append 3), `tests/reply-wiring.test.js` (append 4)

**Interfaces:**
- `extractSystem(minKnown = 3)` replaces the `EXTRACT_SYSTEM` const — the "at least three of…" sentence becomes "at least ${minKnown} of…".
- `normalizeLeadCandidate(obj, minKnown = 3)` — the `known >= 3` gate becomes `known >= minKnown`.
- `buildExtractMessages(text, history = [], minKnown = 3)` uses `extractSystem(minKnown)`.
- `extractLead(text, history = [], opts = {})` passes `opts.minKnown` to both (undefined → default 3, so existing tests are unchanged).
- `answerDM` returns `factUpdate` (spec §3.5): the marker lead normalized with `minKnown: 1` when a marker was present, otherwise the fallback candidate when it has ≥1 known field, else `null`. `lead` semantics unchanged.

- [ ] **Step 1: Write the failing tests**

Append to `tests/brain.test.js`:

```js
test('extractLead honours minKnown when qualifying a candidate', async () => {
  const out = await extractLead(DETAILED, [], {
    minKnown: 1,
    json: async () => ({ type: 'sales', business: 'hardware shop' }),
  })
  assert.equal(out.business, 'hardware shop')
  assert.equal(out.need, '')
})

test('extractLead still requires three fields by default', async () => {
  const out = await extractLead(DETAILED, [], { json: async () => ({ business: 'a', contact: 'b' }) })
  assert.equal(out, null)
})

test('extractLead asks the extractor for at least minKnown fields', async () => {
  let seen = null
  await extractLead(DETAILED, [], {
    minKnown: 1,
    json: async (messages) => { seen = messages; return { type: 'sales', business: 'x' } },
  })
  assert.match(seen[0].content, /at least 1 of/)
})
```

Append to `tests/reply-wiring.test.js` (the `jsonReply` module variable is the extractor mock — assign it directly; `reset()` nulls it):

```js
test('answerDM returns factUpdate from a partial fallback extraction while lead stays null', async () => {
  reset(['I can help with that.'])
  jsonReply = { type: 'sales', business: 'bakery', need: 'simple website' }
  const res = await answerDM('I run a bakery in Kigali and I need a simple website for orders', [], '')
  assert.equal(res.lead, null)
  assert.equal(res.leadSource, null)
  assert.equal(res.factUpdate.business, 'bakery')
  assert.equal(res.factUpdate.need, 'simple website')
})

test('answerDM returns both lead and factUpdate for a fully qualified marker', async () => {
  reset(['Happy to help. [[LEAD: {"type":"sales","business":"Bakery","contact":"+250788123456","need":"website"}]]'])
  const res = await answerDM('I run a bakery and need a website, my number is +250788123456', [], '')
  assert.equal(res.leadSource, 'marker')
  assert.equal(res.lead.business, 'Bakery')
  assert.equal(res.factUpdate.business, 'Bakery')
  assert.equal(res.factUpdate.need, 'website')
})

test('answerDM keeps a placeholder-only marker lead but records no facts', async () => {
  reset(['Sure. [[LEAD: {"type":"sales","business":"unknown","contact":"unknown","need":"unknown","location":"unknown","budget":"unknown","timeline":"unknown"}]]'])
  const res = await answerDM('okay thanks', [], '')
  assert.equal(res.factUpdate, null)
  assert.equal(res.lead.business, 'unknown')
})

test('answerDM returns null factUpdate when extraction finds nothing', async () => {
  reset(['I can help with that.'])
  const res = await answerDM('I run a bakery in Kigali and I need a simple website for orders', [], '')
  assert.equal(res.lead, null)
  assert.equal(res.factUpdate, null)
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/brain.test.js; node --test tests/reply-wiring.test.js`
Expected: the seven new tests fail (one-field candidate rejected as `null`; `res.factUpdate` undefined); all existing tests still pass.

- [ ] **Step 3: Implement in `src/brain.js`**

1. Rename the `EXTRACT_SYSTEM` const (line 187) to a function, parameterizing the threshold line:

```js
function extractSystem(minKnown = 3) {
  return `You extract structured lead data from a WhatsApp conversation for Nutekh, a digital transformation agency in Kigali, Rwanda.

Return ONLY a JSON object with these keys: type, business, contact, need, location, budget, timeline, notes.
- type: "sales" for a new enquiry, "support" for an existing client issue.
- Use ONLY facts the customer actually stated. Never invent, guess, or infer a value.
- Use an empty string "" for anything the customer did not say.
- contact is the phone number, email, or handle the customer gave for follow-up.
- notes: one short sentence of extra context, or "".
- Return a lead ONLY if at least ${minKnown} of business, contact, need, location, budget, timeline are genuinely known. Otherwise return {}.
No prose, no markdown, no code fences.`
}
```

2. `normalizeLeadCandidate(obj)` → `normalizeLeadCandidate(obj, minKnown = 3)`; final gate becomes `return known >= minKnown ? out : null`.
3. `buildExtractMessages(text, history = [], minKnown = 3)` — system entry becomes `{ role: 'system', content: extractSystem(minKnown) }`.
4. In `extractLead`, thread the option through:

```js
    const raw = await call(buildExtractMessages(text, history, opts.minKnown), {
      max_tokens: 400,
      label: 'lead',
      priority: opts.priority || 'low',
    })
    return normalizeLeadCandidate(raw, opts.minKnown)
```

5. In `answerDM`, add `factUpdate: null` to the first-contact return object (line 306).
6. In the main path, pass context to both guard calls (lines 321 and 323):

```js
  reply = guardDMReply(reply, text, { history, facts: opts.facts }) || DM_FALLBACK
```

(Leave the two first-contact-branch guard calls at lines 303/305 unchanged — first contact has no history or facts.)

7. Replace the lead section (lines 325–329) and the return:

```js
  let lead = parsed.lead
  let leadSource = lead ? 'marker' : null
  let factUpdate = null
  if (lead) {
    factUpdate = normalizeLeadCandidate(lead, 1)
  } else {
    const candidate = await extractLead(text, history, { minKnown: 1 })
    lead = candidate ? normalizeLeadCandidate(candidate) : null
    if (lead) leadSource = 'fallback'
    factUpdate = candidate
  }

  return { reply, lead, leadSource, factUpdate, doc: parsed.doc, skipped: false, sources: rows.length }
```

The `shouldExtract` gate inside `extractLead` still limits when the fallback pass fires — no new LLM calls.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/brain.test.js; node --test tests/reply-wiring.test.js`
Expected: all tests pass in both files.

- [ ] **Step 5: Commit**

```bash
git add src/brain.js tests/brain.test.js tests/reply-wiring.test.js
git commit -m "feat(brain): qualify lead extraction by minKnown and return fact updates"
```

---

### Task 4: Prompt rules, facts block, fallback copy, exports, pins in `src/brain.js`

**Files:**
- Modify: `src/brain.js` (fallbacks at 12–18, PERSONA at 64–70, DM_REPLY_RULES at 117–132, `systemPrompt` at 134–145, exports at 365)
- Test: `tests/brain.test.js` (append 3; update pins at 159, 244, 257, 267), `tests/reply-wiring.test.js` (update pin at line 106 — do **not** touch the mock fixtures at 124/134/141)

**Interfaces:**
- `factsBlock(facts) -> string` (internal): fixed order business, contact, need, location, budget, timeline; `- Label: value` bullets, first-char-uppercased labels, non-empty only; whole block omitted when nothing is non-empty; wrapped in `=== FACTS THE CUSTOMER HAS ALREADY TOLD US — NEVER RE-ASK THESE ===` … `===` (spec §3.5).
- `systemPrompt('dm', notes, opts)` inserts `factsBlock(opts.facts)` after the notes block, before `DM_REPLY_RULES`.

- [ ] **Step 1: Write the failing tests and update the stale pins**

Append to `tests/brain.test.js`:

```js
test('systemPrompt dm mode carries the conditional-question and humanizer rules', () => {
  const s = systemPrompt('dm', '', {})
  assert.match(s, /Ask a qualifying question ONLY when it advances the conversation/)
  assert.match(s, /When no question is needed, close with a short statement or next step\./)
  assert.match(s, /WRITE LIKE A PERSON TEXTING/)
  assert.match(s, /Great question!/)
  assert.match(s, /delve/)
})

test('systemPrompt dm mode injects the facts block between notes and DM rules', () => {
  const withFacts = systemPrompt('dm', 'Prefers WhatsApp.', { facts: { business: 'Bakery', budget: 'RWF 2M' } })
  assert.match(withFacts, /=== FACTS THE CUSTOMER HAS ALREADY TOLD US — NEVER RE-ASK THESE ===/)
  assert.ok(withFacts.includes('=== FACTS THE CUSTOMER HAS ALREADY TOLD US — NEVER RE-ASK THESE ===\n- Business: Bakery\n- Budget: RWF 2M\n==='))
  assert.ok(withFacts.indexOf('WHAT YOU ALREADY KNOW') < withFacts.indexOf('=== FACTS'))
  assert.ok(withFacts.indexOf('=== FACTS') < withFacts.indexOf('DM REPLY RULES'))

  const withoutFacts = systemPrompt('dm', '', {})
  assert.ok(!withoutFacts.includes('FACTS THE CUSTOMER HAS ALREADY TOLD US'))
})

test('fallback copy is declarative and ends without a question', () => {
  assert.doesNotMatch(DM_FALLBACK, /\?/)
  for (const v of Object.values(LANG_FALLBACKS)) assert.doesNotMatch(v, /\?/)
  assert.equal(DM_FALLBACK, "I'm here to help with Nutekh's services, packages, and support.")
  assert.equal(LANG_FALLBACKS.rw, 'Nshobora kugufasha ku serivisi za Nutekh.')
  assert.equal(LANG_FALLBACKS.fr, 'Je peux vous aider avec les services de Nutekh.')
  assert.equal(LANG_FALLBACKS.sw, 'Ninaweza kukusaidie na huduma za Nutekh.')
})
```

Update the four fallback pins in `tests/brain.test.js` (lines 159, 244, 257 use the en copy; line 267 the rw copy) to:

```js
  assert.equal(out, "I'm here to help with Nutekh's services, packages, and support.")
```
```js
  assert.equal(out, 'Nshobora kugufasha ku serivisi za Nutekh.')
```

Update the fr pin in `tests/reply-wiring.test.js` line 106 to:

```js
  assert.equal(res.reply, 'Je peux vous aider avec les services de Nutekh.')
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/brain.test.js; node --test tests/reply-wiring.test.js`
Expected: the three new tests and the four updated pins fail; everything else passes.

- [ ] **Step 3: Implement in `src/brain.js`**

1. Fallbacks (lines 12–18) — drop every trailing question:

```js
const DM_FALLBACK = "I'm here to help with Nutekh's services, packages, and support."
const LANG_FALLBACKS = {
  en: DM_FALLBACK,
  rw: 'Nshobora kugufasha ku serivisi za Nutekh.',
  fr: 'Je peux vous aider avec les services de Nutekh.',
  sw: 'Ninaweza kukusaidie na huduma za Nutekh.',
}
```

2. In `PERSONA`, replace SALES FLOW step 2 (lines 66–67) with the spec §3.1 text, verbatim:

```
2. Ask a qualifying question ONLY when it advances the conversation: business type,
   current tools, what is slowing them down, budget range, or timeline. Never ask
   about anything the customer already gave in the conversation. If nothing is
   missing to help them, do not ask a question — end with a clear next step instead.
```

3. Append the two spec §3.1 lines to `DM_REPLY_RULES` (after the "- At most one question." bullet):

```
- Do not end with a question unless it asks for something the customer has not
  already given in the RECENT CONVERSATION. Never re-ask what the assistant already
  asked or the customer already answered.
- When no question is needed, close with a short statement or next step.
```

4. Insert the spec §3.2 sub-block at the end of the STYLE section of `PERSONA`, after "- End with a clear next step." and before "SALES FLOW":

```
WRITE LIKE A PERSON TEXTING
- No chatbot residue: never open with "Great question!" or close with "I hope this
  helps!" or "Don't hesitate to reach out". End on the point or the next step, not a
  service offer.
- Plain words only. No "delve", "leverage", "unlock", "showcase", "seamless",
  "elevate", "landscape", "empower".
- No dramatic one-line closers that restate the point ("That's the whole idea.").
- No staged run-ups ("Here's the thing…", "Honestly?").
- No rule-of-three lists, no decorative emoji.
```

5. Add the helper above `systemPrompt`:

```js
function factsBlock(facts) {
  const order = ['business', 'contact', 'need', 'location', 'budget', 'timeline']
  const lines = []
  for (const k of order) {
    const v = facts && facts[k]
    if (typeof v === 'string' && v.trim()) lines.push(`- ${k.charAt(0).toUpperCase() + k.slice(1)}: ${v.trim()}`)
  }
  if (!lines.length) return ''
  return `\n=== FACTS THE CUSTOMER HAS ALREADY TOLD US — NEVER RE-ASK THESE ===\n${lines.join('\n')}\n===\n`
}
```

6. In `systemPrompt`'s dm branch, insert between the notes line and `s += DM_REPLY_RULES`:

```js
    s += factsBlock(opts.facts)
```

7. Add `DM_FALLBACK, LANG_FALLBACKS` to `module.exports` at the end of the file.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test tests/brain.test.js; node --test tests/reply-wiring.test.js`
Expected: all tests pass in both files, including the updated fallback pins.

- [ ] **Step 5: Commit**

```bash
git add src/brain.js tests/brain.test.js tests/reply-wiring.test.js
git commit -m "feat(prompt): condition questions on the conversation and humanize style"
```

---

### Task 5: Bot wiring in `bot.js`

**Files:**
- Modify: `bot.js` (`handleDM`, answerDM call at line 307)

**Interfaces:**
- Consumes: `answerDM` returning `factUpdate`; `usermem.facts(jid)` and `usermem.mergeFacts(jid, lead)` from Tasks 1 and 3.
- Produces: `facts` flows into the prompt and guard; `factUpdate` is merged into memory before the reply is pushed. `recordLead` untouched.

- [ ] **Step 1: No new tests** — this is wiring; the full suite (Task 6) is the regression net.

- [ ] **Step 2: Implement in `bot.js`**

Change line 307 to:

```js
    const { reply, lead, leadSource, doc, factUpdate } = await answerDM(effective, hist, usermem.notes(jid), { firstContact, facts: usermem.facts(jid) })
```

Immediately after it, before `usermem.push` (spec §3.5 consumer):

```js
    if (factUpdate) usermem.mergeFacts(jid, factUpdate)
```

Leave the `recordLead` block (lines 319–325) and everything else in `handleDM` unchanged.

- [ ] **Step 3: Sanity-run the suite**

Run: `node --test tests/reply-wiring.test.js`
Expected: all tests pass (bot.js is not under test, but this catches accidental syntax damage via the shared module graph only if imported — the real gate is Task 6).

- [ ] **Step 4: Commit**

```bash
git add bot.js
git commit -m "feat(bot): feed per-customer facts into DM replies and memory"
```

---

### Task 6: Full suite verification

**Files:** none (verification only)

- [ ] **Step 1: Run the full suite**

Run: `node --test`
Expected: `tests 196`, `pass 196`, `fail 0`, `skipped 0`.

- [ ] **Step 2: Verify the invariants**

- `git status --short` is clean (everything committed).
- `git log --oneline -8` shows the seven task commits on `fix/greeting-token-replies`.
- The group `[[SKIP]]` test (`answerAuto keeps a skip marker skipped`) is among the passes.

If the count differs, re-count the tests added per task (4 + 10 + 3 + 4 + 3 = 24 over the 172 baseline) and reconcile before declaring done — do not edit tests to make a number match.

- [ ] **Step 3: Report**

Summarize: commits landed, final test count, and that VPS deployment remains a separate owner-approved step (staged tar + rsync without `--delete`; then the owner re-pairs the WhatsApp session by deleting `/opt/nutekh-bot/auth/` and scanning a fresh QR).
