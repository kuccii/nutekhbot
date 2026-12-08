const test = require('node:test')
const assert = require('node:assert/strict')
const { guardDMReply, coveredTopics } = require('../src/replyguard')

test('strips blind audit and intake sentences from a CV reply', () => {
  const reply = 'Thanks, I have your CV. I’ll review it.\n' +
    'I can offer a free 30-minute audit. Share your business type, location, current tools, budget range and timeline.'
  const out = guardDMReply(reply, 'Please check my email the soonest you can. My CV shared as discussed.')
  assert.equal(out, 'Thanks, I have your CV. I’ll review it.')
})

test('retains the audit CTA when the customer asks for next steps', () => {
  const out = guardDMReply(
    'I can book a free 30-minute audit. What day suits you?',
    'How much is it? Can we book a call?'
  )
  assert.match(out, /free 30-minute audit/)
})

test('caps the reply at three lines and 320 characters', () => {
  const reply = 'One. Two. Three. ' + 'x'.repeat(400) + '\nFour.\nFive.\nSix.'
  const out = guardDMReply(reply, 'hello there')
  assert.ok(out.split('\n').length <= 3)
  assert.ok(out.length <= 320)
})

test('keeps only the first question', () => {
  const out = guardDMReply(
    'Grow starts at RWF 2M. What is your budget? When do you need it?',
    'hello there'
  )
  assert.equal((out.match(/\?/g) || []).length, 1)
  assert.match(out, /What is your budget\?/)
})

test('returns empty when every sentence is canned', () => {
  assert.equal(
    guardDMReply('I can offer a free 30-minute audit. Share your business type and budget range.', 'Please check my email.'),
    ''
  )
})

test('removes a canned CTA from a short support reply', () => {
  const out = guardDMReply(
    'Thanks for flagging this. I’ll pass it to our support team. Shall I book a free call to check?',
    'The invoice is wrong'
  )
  assert.equal(out, 'Thanks for flagging this. I’ll pass it to our support team.')
})

test('is idempotent', () => {
  const reply = 'Thanks, I have your CV. I’ll review it.\nI can offer a free 30-minute audit. Share your business type.'
  assert.equal(
    guardDMReply(guardDMReply(reply, 'Please check my email.'), 'Please check my email.'),
    guardDMReply(reply, 'Please check my email.')
  )
})

test('caps a single token with multiple question marks at one', () => {
  const out = guardDMReply('What is your timeline??', 'hello there')
  assert.equal((out.match(/\?/g) || []).length, 1)
  assert.equal(out, 'What is your timeline?')
})

// Regression test for T5 hallucination bug: "belts and gems" invention
test('strips sentences that hallucinate customer business type/products', () => {
  const out = guardDMReply(
    'That is great! Social media usage can help you promote your belts and gems. Do you have a specific method you want to use for advertising?',
    'Social media marketing and branding'
  )
  assert.equal(out, 'That is great! Do you have a specific method you want to use for advertising?')
})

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
