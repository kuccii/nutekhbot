const test = require('node:test')
const assert = require('node:assert/strict')
const { tmpDataDir } = require('./helpers')

process.env.DATA_DIR = tmpDataDir()
process.env.LLM_API_KEY = 'test'
process.env.EMBED_URL = 'http://127.0.0.1:1'

const llmPath = require.resolve('../src/llm')
let chatCalls = []
let chatQueue = []
let jsonReply = null
require.cache[llmPath] = {
  id: llmPath,
  filename: llmPath,
  loaded: true,
  exports: {
    chat: async (messages, opts) => { chatCalls.push({ messages, opts }); return chatQueue.length ? chatQueue.shift() : '' },
    chatJSON: async () => jsonReply,
    CHAT_MODEL: 'stub', BASE: 'stub', KEY: 'test',
  },
}

const { answerDM, answerAuto } = require('../src/brain')
const { FIRST_CONTACT_GREETING } = require('../src/greeting')

function reset(replies) {
  chatCalls = []
  chatQueue = replies.slice()
  jsonReply = null
}

test('answerDM removes the canned audit paragraph from a CV reply', async () => {
  reset(['Thanks, I have your CV. I’ll review it.\nI can offer a free 30-minute audit. Share your business type and budget range.'])
  const res = await answerDM('Please check my email the soonest you can. My CV shared as discussed.', [], '')
  assert.doesNotMatch(res.reply, /free 30-minute audit/)
  assert.ok(res.reply.split('\n').length <= 3)
})

test('answerDM asks the model for at most 360 tokens', async () => {
  reset(['Sure, I can help with that.'])
  await answerDM('How much is Grow?', [], '')
  assert.ok(chatCalls[0].opts.max_tokens <= 360)
})

test('answerDM keeps an English reply for an emoji-only message', async () => {
  reset(['Ndio, naelewa.', 'Thanks! 👍'])
  const res = await answerDM('👍🏽', [], '')
  assert.doesNotMatch(res.reply, /Ndio|naelewa/)
  assert.match(res.reply, /Thanks/)
})

test('answerDM leaves a qualified lead marker untouched', async () => {
  reset(['Grow starts at RWF 2M.\n[[LEAD: {"type":"sales","business":"Shop","need":"POS","budget":"RWF 2M"}]]'])
  const res = await answerDM('I run a shop in Kigali, budget is RWF 2M, I need POS.', [], '')
  assert.equal(res.leadSource, 'marker')
  assert.equal(res.lead.business, 'Shop')
  assert.ok(res.reply.split('\n').length <= 3)
})

test('answerDM uses a 200-token short instruction for language repair', async () => {
  reset(['Ndio, naelewa.', 'Thanks, I understand your request.'])
  await answerDM('👍🏽', [], '')
  assert.equal(chatCalls.length, 2)
  assert.equal(chatCalls[1].opts.max_tokens, 200)
  assert.match(chatCalls[1].messages[0].content, /At most 3 short lines and one question/)
})

test('answerDM uses the fixed warm greeting on first-contact hello', async () => {
  reset([])
  const res = await answerDM('hello', [], '', { firstContact: true })
  assert.equal(res.reply, FIRST_CONTACT_GREETING)
  assert.equal(chatCalls.length, 0)
  assert.equal(res.sources, 0)
  assert.equal(res.lead, null)
  assert.equal(res.leadSource, null)
})

test('answerDM does not re-introduce Nutekh for a returning hello', async () => {
  reset(['Again, what do you need?'])
  const res = await answerDM('hello', [{ role: 'user', text: 'How much is Grow?' }], '', { firstContact: false })
  assert.equal(res.reply, 'Again, what do you need?')
  assert.doesNotMatch(res.reply, /Nutekh's assistant/)
  assert.equal(chatCalls.length, 1)
})

test('answerDM uses the normal path when a greeting starts a real enquiry', async () => {
  reset(['Grow starts at RWF 2M.'])
  const res = await answerDM('hello, how much is Grow?', [], '', { firstContact: true })
  assert.match(res.reply, /Grow/)
  assert.equal(chatCalls.length, 1)
})

test('answerDM mirrors a localized first-contact greeting via the repair call', async () => {
  reset(['Bonjour ! Nous sommes une agence à Kigali. Que cherchez-vous ?'])
  const res = await answerDM('Bonjour', [], '', { firstContact: true })
  assert.equal(chatCalls.length, 1)
  assert.equal(chatCalls[0].opts.max_tokens, 200)
  assert.match(chatCalls[0].messages[0].content, /French/)
  assert.match(res.reply, /Bonjour/)
})

test('answerDM falls back to the French fallback copy if translation fails', async () => {
  reset([])
  const res = await answerDM('Bonjour', [], '', { firstContact: true })
  assert.equal(res.reply, 'Je peux vous aider avec les services de Nutekh. Que souhaitez-vous savoir ?')
  assert.equal(chatCalls.length, 1)
})

test('answerDM repairs the live "Restaurant" failure to English', async () => {
  reset([
    'Turi kumwe! Dufite igisubizo cyiza ku ruhande rwa restaurant yawe. Ufite ibikoresho iki gihe wifashisha cyangwa ukaba ufite gahunda yo gukoresha ibindi?',
    'We can build a clear website for your restaurant. What tools do you use now?',
  ])
  const res = await answerDM('Restaurant', [], '')
  assert.match(res.reply, /website/)
  assert.doesNotMatch(res.reply, /Turi kumwe|Dufite|Ufite/)
  assert.equal(chatCalls.length, 2)
  assert.match(chatCalls[1].messages[0].content, /English/)
})

test('answerDM repairs the live "What do you guys do" failure to English', async () => {
  reset([
    'Dukora ibikorwa byinshi bya digitale. Dutanga websites na WhatsApp automation. Ufite ikibazo runaka?',
    'We build websites and WhatsApp automation. What do you need help with?',
  ])
  const res = await answerDM('What do you guys do', [], '')
  assert.match(res.reply, /websites and WhatsApp automation/)
  assert.doesNotMatch(res.reply, /Dukora|Dutanga|Ufite/)
  assert.match(chatCalls[1].messages[0].content, /English/)
})

test('answerDM replies in Kinyarwanda when the customer does not understand English', async () => {
  reset(['I can help with Nutekh services and answer your questions today.', 'Nshobora kugufasha ku serivisi za Nutekh. Ufite ikibazo runaka?'])
  const res = await answerDM("I don't understand English", [], '')
  assert.match(res.reply, /Nshobora kugufasha/)
  assert.match(chatCalls[1].messages[0].content, /Kinyarwanda/)
})

test('answerDM honours a named target in an explicit request', async () => {
  reset(['I can help with that today.', 'Je peux vous aider avec les services de Nutekh. Que souhaitez-vous savoir ?'])
  const res = await answerDM("I don't understand English, reply in French", [], '')
  assert.match(res.reply, /Je peux vous aider/)
  assert.match(chatCalls[1].messages[0].content, /French/)
})

test('answerAuto repairs a mixed group reply but keeps [[SKIP]] skipped', async () => {
  reset([
    'Turi kumwe! Dufite igisubizo cyiza ku ruhande rwa restaurant yawe. Ufite ibikoresho iki gihe wifashisha cyangwa ukaba ufite gahunda yo gukoresha ibindi?',
    'We can build a clear website for your restaurant. What tools do you use now?',
  ])
  const res = await answerAuto('Restaurant', [], [], { addressed: true })
  assert.equal(res.skipped, false)
  assert.match(res.reply, /website/)
  assert.match(chatCalls[1].messages[0].content, /English/)

  reset(['[[SKIP]]'])
  const skipped = await answerAuto('Restaurant', [], [], { addressed: true })
  assert.equal(skipped.skipped, true)
  assert.equal(skipped.reply, '')
})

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
