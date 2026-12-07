# Nutekh DM Replies — Conversation-Aware, Humanized, With Chat Memory — Design

- **Status:** Approved (design), pending implementation plan
- **Date:** 2026-12-07
- **Scope:** the `nutekh-bot` private-chat (DM) reply path — prompt rules, reply guard,
  and per-customer fact memory. Group replies and `[[SKIP]]` are unchanged.
- **Related:** `docs/superpowers/specs/2026-11-20-nutekh-client-reply-precision-design.md`,
  `docs/superpowers/specs/2026-11-26-nutekh-single-language-replies-design.md`

## 1. Context

After the language and hallucination fixes were in flight, the owner observed that the
bot's replies "do not match the conversation" — every reply ends with a qualifying
question (business type, tools, budget, timeline) even when the customer has already
answered those questions or when no information is needed at all. The owner also asked
that replies be *humanized*, citing the rules in
<https://github.com/blader/humanizer> (an agent skill that strips the 26 most common
"signs of AI writing"), and that the bot have "serious chat memory" so it remembers what
a customer has already told it.

Root causes in code:

1. `src/brain.js` — `PERSONA` SALES FLOW step 2 is a standing instruction: "Then ask
   one useful qualifying question…", applied on every turn. `DM_REPLY_RULES` says
   "At most one question" but never that zero is fine.
2. `DM_FALLBACK` and all three `LANG_FALLBACKS` end with a question.
3. `src/replyguard.js` has no notion of question topics — it cannot tell the bot
   re-asking "What type of business do you run?" from a legitimate question.
4. Nothing persists what a customer has already stated. `src/usermem.js` stores raw
   history and compacted notes, but no structured qualification facts; the LLM lead
   extraction pass (`extractLead`) runs but its output is only used for lead recording
   and then discarded.
5. Replies are LLM prose with default "help desk" tells: "Great question!", "I hope
   this helps!", "Don't hesitate to reach out", overused AI words.

## 2. Decisions (owner-confirmed during design)

- **D1.** Observed failure pattern: the bot *always ends with a question*, even when
  none is needed.
- **D2.** Approach: prompt hardening **plus** a deterministic repeat-question guard
  (not prompt-only, not persisted-topic memory alone).
- **D3.** Memory: persist **qualification facts** (business, contact, need, location,
  budget, timeline) per customer, reused from the existing LLM extraction pass — no new
  LLM calls. Free-form rolling conversation summaries are out of scope.
- **D4.** Humanization: distill `blader/humanizer`'s strongest chat-relevant tells into
  prompt rules, plus a deterministic residue-strip in the reply guard. A second LLM
  "humanize" pass per reply is out of scope (latency + cost).
- **D5.** Exact first-contact greeting copy in `src/greeting.js` remains unchanged.

## 3. Design

### 3.1 Prompt — conditional questions (`src/brain.js`)

Replace SALES FLOW step 2 in `PERSONA` with:

> 2. Ask a qualifying question ONLY when it advances the conversation: business type,
>    current tools, what is slowing them down, budget range, or timeline. Never ask
>    about anything the customer already gave in the conversation. If nothing is
>    missing to help them, do not ask a question — end with a clear next step instead.

Add to `DM_REPLY_RULES`:

> - Do not end with a question unless it asks for something the customer has not
>   already given in the RECENT CONVERSATION. Never re-ask what the assistant already
>   asked or the customer already answered.
> - When no question is needed, close with a short statement or next step.

### 3.2 Prompt — humanizer style rules (`src/brain.js`)

Add a `WRITE LIKE A PERSON TEXTING` sub-block to the STYLE section of `PERSONA`,
applied in whatever language the reply is written in:

- No chatbot residue: never open with "Great question!" or close with "I hope this
  helps!" or "Don't hesitate to reach out". End on the point or the next step, not a
  service offer.
- Plain words only. No "delve", "leverage", "unlock", "showcase", "seamless",
  "elevate", "landscape", "empower".
- No dramatic one-line closers that restate the point ("That's the whole idea.").
- No staged run-ups ("Here's the thing…", "Honestly?").
- No rule-of-three lists, no decorative emoji.

### 3.3 Deterministic residue + repeat-question guard (`src/replyguard.js`)

Both are sentence-level strips inside the existing per-sentence loop of
`guardDMReply`, alongside `CANNED_RE` and `HALLUCINATION_RE`:

**Residue strip** — new `RESIDUE_RE` (English tells; non-English residue is not
detected deterministically in v1, the prompt covers it):

```js
const RESIDUE_RE = /(?:\b(?:great|awesome|excellent|lovely)\s+question\b|\bi hope this helps\b|\bdon'?t hesitate\b|\bfeel free to (?:reach out|contact|get in touch|let us know)\b|\blet me know if you\b|\bshould you (?:need|have|wish)\b|\bis there anything else\b)/i
```

**Repeat-question strip** — new `QUESTION_TOPICS` map of five topic regexes
(`business`, `tools`, `budget`, `timeline`, `location`). A topic is *covered* when
either:

- the assistant asked a question matching that topic in one of the last 4 assistant
  turns of the recent conversation history, or
- the customer's persisted facts contain a non-empty field mapped to that topic
  (`business`/`need` → business, `tools` → tools, `budget` → budget, `timeline` →
  timeline, `location` → location).

Any question sentence (contains `?`) in the candidate reply matching a covered topic
is stripped. Non-repeat questions, and questions on uncovered topics, are kept.

**Plumbing:** `guardDMReply(reply, customerText, opts = {})` where
`opts = { history = [], facts = {} }`. The third argument is optional and defaulted, so
all existing call sites and tests keep working. `brain.answerDM` passes both; topic
computation stays a pure function in `replyguard.js`, testable without the LLM.

The existing guard invariants are unchanged: max 3 lines, one question per reply,
320-char cap, `NEXT_STEP_RE` / `CANNED_RE` behavior preserved.

### 3.4 Fallback copy (`src/brain.js`)

`DM_FALLBACK` and the three `LANG_FALLBACKS` lose their trailing question; each becomes
the declarative first clause:

- en: `I'm here to help with Nutekh's services, packages, and support.`
- rw: `Nshobora kugufasha ku serivisi za Nutekh.`
- fr: `Je peux vous aider avec les services de Nutekh.`
- sw: `Ninaweza kukusaidia na huduma za Nutekh.`

### 3.5 Qualification-fact memory (`src/usermem.js`, `bot.js`, `src/brain.js`)

**Storage** — the existing per-jid record in `data/dm-memory.json` gains:

```js
facts: { business, contact, need, location, budget, timeline } // non-empty strings only
```

Records written before this change (no `facts` key) load without modification;
`facts(jid)` returns `{}` for them.

**API** — two new exports on `usermem`:

- `facts(jid)` → the customer's current fact record (never undefined).
- `mergeFacts(jid, lead)` → merges non-empty fields of `lead`, newest value wins,
  then persists via the existing atomic-save path.

**Producer** — no new LLM call. The existing fallback extraction in
`brain.extractLead` gains a `minKnown` option (default 3, unchanged). `answerDM`
runs the fallback pass with `minKnown: 1` and returns:

- `lead` — unchanged semantics: marker lead, or fallback candidate with ≥3 known
  fields. This is what `bot.js` sends to `recordLead`.
- `factUpdate` — a normalized candidate with ≥1 known field: the marker lead
  normalized with `minKnown: 1` when a marker was present, otherwise the fallback
  candidate when it has ≥1 known field. `null` when no usable candidate exists.

**Consumer** — in `bot.js`, after `answerDM` returns:

```js
if (factUpdate) usermem.mergeFacts(jid, factUpdate)
```

`recordLead` is called exactly as today, only on `lead`.

**Prompt injection** — `bot.js` passes `facts: usermem.facts(jid)` through
`answerDM`'s `opts` to `systemPrompt`. When any fact is non-empty, `systemPrompt`
inserts:

```
=== FACTS THE CUSTOMER HAS ALREADY TOLD US — NEVER RE-ASK THESE ===
- Business: <value>
- Budget: <value>
===
```

(only non-empty fields, listed in the fixed order business, contact, need,
location, budget, timeline; the whole block is omitted when no fact is non-empty).
The block is placed after the notes block and before `DM_REPLY_RULES`.

**Guard feed** — the same `facts` object is passed to `guardDMReply` so fact topics
count as covered topics (3.3).

### 3.6 Cost and constraints

- Zero new LLM calls, zero new npm dependencies.
- `dm-memory.json` schema migration is additive and backward compatible.
- Guard invariants unchanged: 3 lines, one question, 320 chars.
- VPS deployment preserves `.env`, `auth/`, `data/`, `documents/`, `media/`, `logs/`,
  `node_modules/` (staged tar + rsync without `--delete`, as before).

## 4. Tests

All under `node --test`, no new test infrastructure.

**`tests/replyguard.test.js`**

- a residue sentence ("Great question! …") is stripped from the reply.
- a repeat question on a topic asked by the assistant in recent history is stripped.
- a repeat question on a topic present in `opts.facts` is stripped.
- a fresh question on an uncovered topic is kept; with no history and no facts,
  replies pass through unchanged.
- 3-line and 320-char invariants still hold with the new strips in force.

**`tests/usermem.test.js`** (new file — no usermem tests exist yet)

- `mergeFacts` merges non-empty fields; newer non-empty values win; empty fields never
  overwrite existing values.
- a record loaded without a `facts` key behaves as `{}` and survives a subsequent
  `mergeFacts` + save.

**`tests/brain.test.js`**

- `systemPrompt('dm')` contains the humanizer block and the conditional-question rule.
- `systemPrompt('dm', '', { facts })` contains the facts block when `facts` is
  non-empty and omits it when empty.
- `DM_FALLBACK` and every `LANG_FALLBACKS` value contains no `?`.
- `answerDM` returns a `factUpdate` from a mocked partial extraction, while `lead`
  stays `null` for the same partial candidate.

Existing tests (including the uncommitted language/hallucination regressions) stay
green.

## 5. Out of scope

- Group replies and the `[[SKIP]]` flow.
- A second LLM "humanize" pass over replies (added latency/cost per reply).
- Free-form rolling session summaries in `usermem`.
- Deterministic non-English residue/question-topic detection (French/Kinyarwanda/
  Swahili residue is covered by the prompt rules only).
- Changes to `recordLead` / lead notification behavior.
