const test = require('node:test')
const assert = require('node:assert/strict')
const { tmpDataDir } = require('./helpers')

process.env.DATA_DIR = tmpDataDir()
process.env.LLM_API_KEY = 'test'
process.env.EMBED_URL = 'http://127.0.0.1:1'

const { parseMarkers, shouldExtract, normalizeLeadCandidate, extractLead, ensureLanguage, systemPrompt, DM_FALLBACK, LANG_FALLBACKS } = require('../src/brain')

test('parses a lead marker and strips it from the reply', () => {
  const raw = 'Grow starts at RWF 4M. Shall I book the free audit?\n[[LEAD: {"type":"sales","business":"Shop","need":"POS","budget":"4-12M"}]]'
  const out = parseMarkers(raw)
  assert.equal(out.skipped, false)
  assert.equal(out.text, 'Grow starts at RWF 4M. Shall I book the free audit?')
  assert.equal(out.lead.type, 'sales')
  assert.equal(out.lead.business, 'Shop')
  assert.equal(out.lead.budget, '4-12M')
})

test('keeps a reply intact when the lead JSON is malformed', () => {
  const raw = 'Sure, happy to help. [[LEAD: {oops}]]'
  const out = parseMarkers(raw)
  assert.equal(out.lead, null)
  assert.equal(out.text, 'Sure, happy to help.')
})

test('detects the group silence marker', () => {
  const out = parseMarkers('[[SKIP]]')
  assert.equal(out.skipped, true)
  assert.equal(out.text, '')
})

test('ignores an unknown marker without losing the answer', () => {
  const out = parseMarkers('Yes, we do. [[MOOD: happy]]')
  assert.equal(out.text, 'Yes, we do.')
  assert.equal(out.lead, null)
})

test('parses a document marker', () => {
  const out = parseMarkers('Sending the guide now. [[DOC: pricing-guide]]')
  assert.equal(out.doc, 'pricing-guide')
  assert.equal(out.text, 'Sending the guide now.')
})

test('empty input is safe', () => {
  const out = parseMarkers('')
  assert.equal(out.text, '')
  assert.equal(out.lead, null)
  assert.equal(out.skipped, false)
})

const DETAILED = 'I run a hardware shop in Kigali with 12 staff and we want to fix our stock and payments this quarter.'

test('shouldExtract skips a short one-off question', () => {
  assert.equal(shouldExtract('How much is Grow?', []), false)
})

test('shouldExtract runs on a detailed enquiry', () => {
  assert.equal(shouldExtract(DETAILED, []), true)
})

test('shouldExtract runs once the customer has replied twice', () => {
  assert.equal(shouldExtract('yes please', [{ role: 'user', text: 'hi there' }]), true)
})

test('shouldExtract ignores an empty message', () => {
  assert.equal(shouldExtract('', []), false)
})

test('normalizeLeadCandidate rejects a lead with fewer than three known fields', () => {
  assert.equal(normalizeLeadCandidate({ business: 'Shop', need: 'POS' }), null)
})

test('normalizeLeadCandidate keeps a qualified lead and coerces the type', () => {
  const out = normalizeLeadCandidate({
    type: 'Sales',
    business: 'Shop',
    need: 'POS',
    budget: 'RWF 5M',
    location: 'unknown',
  })
  assert.equal(out.type, 'sales')
  assert.equal(out.business, 'Shop')
  assert.equal(out.location, '')
})

test('normalizeLeadCandidate treats unknown placeholders as missing', () => {
  assert.equal(
    normalizeLeadCandidate({ business: 'unknown', need: 'n/a', budget: '-', timeline: 'unknown' }),
    null
  )
})

test('normalizeLeadCandidate is null-safe', () => {
  assert.equal(normalizeLeadCandidate(null), null)
})

test('extractLead does nothing when the message is not worth extracting', async () => {
  let called = false
  const out = await extractLead('Hi', [], {
    json: async () => { called = true; return { business: 'x', need: 'y', budget: 'z' } },
  })
  assert.equal(out, null)
  assert.equal(called, false)
})

test('extractLead recovers a lead the model forgot to mark', async () => {
  const out = await extractLead(DETAILED, [], {
    json: async () => ({
      type: 'sales',
      business: 'hardware shop',
      need: 'stock and POS',
      budget: 'RWF 5M',
      location: 'Kigali',
    }),
  })
  assert.equal(out.business, 'hardware shop')
  assert.equal(out.location, 'Kigali')
})

test('extractLead returns null when the extractor finds nothing usable', async () => {
  const out = await extractLead(DETAILED, [], { json: async () => null })
  assert.equal(out, null)
})

test('extractLead returns null when the extractor throws', async () => {
  const out = await extractLead(DETAILED, [], {
    json: async () => { throw new Error('offline') },
  })
  assert.equal(out, null)
})

const SW_REPLY = 'Habari, bei ya Grow ni ngapi? Asante sana kwa swali lako zuri.'

test('ensureLanguage rewrites a Swahili reply to an English message', async () => {
  let used = null
  const out = await ensureLanguage(SW_REPLY, 'How much is Grow?', {
    chat: async (messages) => { used = messages; return 'Grow starts at RWF 2M. Shall I book the free audit?' },
  })
  assert.match(out, /Grow starts at RWF 2M/)
  assert.match(used[0].content, /English/)
})

test('ensureLanguage leaves a Kinyarwanda reply to a Kinyarwanda message alone', async () => {
  const rw = 'Muraho, igiciro cya Grow ni RWF 2M. Nshaka kubaza byinshi ku bijyanye na serivisi.'
  let called = false
  const out = await ensureLanguage(rw, 'Muraho, igiciro cya Grow ni angahe?', {
    chat: async () => { called = true; return 'x' },
  })
  assert.equal(out, rw)
  assert.equal(called, false)
})

test('ensureLanguage falls back to English when the repair call fails', async () => {
  const out = await ensureLanguage(SW_REPLY, 'How much is Grow?', {
    chat: async () => { throw new Error('offline') },
  })
  assert.equal(out, "I'm here to help with Nutekh's services, packages, and support.")
})

test('ensureLanguage is a no-op when the guard is disabled', async () => {
  let called = false
  const out = await ensureLanguage(SW_REPLY, 'How much is Grow?', {
    langGuard: false,
    chat: async () => { called = true; return 'x' },
  })
  assert.equal(out, SW_REPLY)
  assert.equal(called, false)
})

test('ensureLanguage repairs a French reply to English for a short ambiguous message', async () => {
  const fr = 'Bonjour ! Le pack Grow coûte RWF 2M. Vous pouvez réserver un audit gratuit avec notre équipe.'
  let used = null
  const out = await ensureLanguage(fr, 'Combien?', {
    chat: async (messages) => { used = messages; return 'Grow starts at RWF 2M. Shall I book the free audit?' },
  })
  assert.match(out, /Grow starts at RWF 2M/)
  assert.match(used[0].content, /English/)
})

test('ensureLanguage leaves a French reply alone for a confidently French message', async () => {
  const fr = 'Bonjour ! Le pack Grow coûte RWF 2M. Vous pouvez réserver un audit gratuit avec notre équipe.'
  let called = false
  const out = await ensureLanguage(fr, 'Bonjour, combien ?', {
    chat: async () => { called = true; return 'x' },
  })
  assert.equal(out, fr)
  assert.equal(called, false)
})

test('ensureLanguage repairs a Swahili reply to a short English message', async () => {
  const sw = 'Habari, bei ya Grow ni ngapi? Asante sana kwa swali lako zuri.'
  let used = null
  const out = await ensureLanguage(sw, 'How much is Grow?', {
    chat: async (messages) => { used = messages; return 'Grow starts at RWF 2M. Shall I book the free audit?' },
  })
  assert.match(out, /Grow starts at RWF 2M/)
  assert.match(used[0].content, /English/)
})

test('DM prompt carries the short precise reply rules', () => {
  const dm = systemPrompt('dm', '')
  assert.match(dm, /DM REPLY RULES/)
  assert.match(dm, /Answer the customer's exact message/)
  assert.match(dm, /Never infer a business/)
  assert.match(dm, /link, CV, email/)
  assert.match(dm, /free 30-minute audit.*only when/i)
})

test('group prompt does not carry the DM reply rules', () => {
  assert.doesNotMatch(systemPrompt('group', ''), /DM REPLY RULES/)
})

test('ensureLanguage keeps the group repair defaults when DM options are absent', async () => {
  let usedOpts = null
  let usedContent = null
  const out = await ensureLanguage(SW_REPLY, 'How much is Grow?', {
    chat: async (messages, opts) => {
      usedOpts = opts
      usedContent = messages[0].content
      return 'Grow starts at RWF 2M. Shall I book the free audit?'
    },
  })
  assert.match(out, /Grow starts at RWF 2M/)
  assert.equal(usedOpts.max_tokens, 500)
  assert.match(usedContent, /Keep the meaning and the short WhatsApp style/)
  assert.doesNotMatch(usedContent, /At most 3 short lines/)

  let called = false
  const short = await ensureLanguage('Ndio, naelewa.', 'How much is Grow?', {
    chat: async () => { called = true; return 'x' },
  })
  assert.equal(short, 'Ndio, naelewa.')
  assert.equal(called, false, 'the default 40-character repair gate must still apply')
})

test('ensureLanguage uses the English fallback when repair leaves a mixed reply', async () => {
  const mixed = 'We can help with your website. Muraho, ufite ikibazo? and we can also help with more.'
  let calls = 0
  const out = await ensureLanguage(mixed, 'Restaurant', {
    chat: async () => { calls++; return mixed },
  })
  assert.equal(out, "I'm here to help with Nutekh's services, packages, and support.")
  assert.equal(calls, 1, 'repair must be attempted exactly once')
})

test('ensureLanguage falls back to English for the live low-marker Kinyarwanda reply', async () => {
  const rw = 'Nashatse gusa kongerera ubumenyi mu Kinyarwanda kuko nabonye wayanditse. Niba hari ikindi ushaka kumenya kuri Nutekh, ndahari kugira ngo ngufashe. Ni izihe serivisi zikurikirana?'
  let calls = 0
  const out = await ensureLanguage(rw, 'Why did you shift to kinyarwanda', {
    defaultLang: 'en',
    minRepairChars: 12,
    short: true,
    chat: async () => { calls++; return rw },
  })
  assert.equal(out, "I'm here to help with Nutekh's services, packages, and support.")
  assert.equal(calls, 1, 'repair must be attempted exactly once')
})

test('ensureLanguage uses the Kinyarwanda fallback for an explicit request', async () => {
  const en = 'Thank you for your message. I can help with Nutekh services and answer any question you have.'
  let used = null
  const out = await ensureLanguage(en, 'simenya icyongereza', {
    chat: async (messages) => { used = messages; return en },
  })
  assert.equal(out, 'Nshobora kugufasha ku serivisi za Nutekh.')
  assert.match(used[0].content, /Kinyarwanda/)
})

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
