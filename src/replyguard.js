const MAX_LINES = 3
const MAX_CHARS = 320

const NEXT_STEP_RE = /\b(audit|price|pricing|cost|how much|quote|book|booking|schedule|call|meeting|get started|starting|work together|onboard|next steps?|demo)\b/i

const CANNED_RE = /(?:free 30-minute audit|30-minute audit|free audit|free call|set up a call|business type|current tools?|budget range|what(?: is|['’]s) the main goal|share your business|let me know about your business|tell me your (?:business type|location|current tools?|budget|timeline))/i

// Guard against making claims about customer's business type/products.
// E.g. "your belts", "your products" - never infer what they sell.
const HALLUCINATION_RE = /\byour\s+(?:belts?|bracelets?|jewelry|gems?|products?|services?|business|company|items?|goods?)/i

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

const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+/

function capReply(text) {
  if (text.length <= MAX_CHARS) return text.trim()

  const window = text.slice(0, MAX_CHARS)
  let cut = -1
  let match

  const sentenceEnd = /[.!?](?=\s|$)/g
  while ((match = sentenceEnd.exec(window)) !== null) cut = match.index + 1

  if (cut === -1) {
    const whitespace = /\s/g
    let last = -1
    while ((match = whitespace.exec(window)) !== null) last = match.index
    cut = last === -1 ? window.length : last
  }

  return text.slice(0, cut).trim()
}

function guardDMReply(reply, customerText, opts = {}) {
  const wantsNextStep = NEXT_STEP_RE.test(String(customerText || ''))
  const covered = coveredTopics(opts.history, opts.facts)
  const lines = String(reply || '').split(/\r?\n/)
  let questionSeen = false
  const keptLines = []

  for (const rawLine of lines) {
    const tokens = rawLine.trim().split(SENTENCE_SPLIT_RE)
    const keptTokens = []

    for (const rawToken of tokens) {
      let sentence = rawToken.trim()
      if (!sentence) continue
      if (!wantsNextStep && CANNED_RE.test(sentence)) continue
      if (HALLUCINATION_RE.test(sentence)) continue
      if (RESIDUE_RE.test(sentence)) continue

      const questionAt = sentence.indexOf('?')
      if (questionAt !== -1) {
        const q = sentence.slice(0, questionAt + 1)
        if (isCoveredQuestion(q, covered)) continue
        if (questionSeen) continue
        questionSeen = true
        sentence = q
      }
      keptTokens.push(sentence)
    }

    if (keptTokens.length) keptLines.push(keptTokens.join(' '))
    if (keptLines.length === MAX_LINES) break
  }

  return capReply(keptLines.join('\n'))
}

module.exports = { guardDMReply, coveredTopics }
