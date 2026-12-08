const test = require('node:test')
const assert = require('node:assert/strict')

const { detectLang, needsRepair, LANG_NAMES, confidentLang, englishDefault, replyLanguage } = require('../src/lang')

test('detectLang defaults to English', () => {
  assert.equal(detectLang(''), 'en')
  assert.equal(detectLang('How much does the Grow package cost?'), 'en')
})

test('detectLang recognises French', () => {
  assert.equal(detectLang('Bonjour, combien coûte le pack Grow ? Merci beaucoup'), 'fr')
})

test('detectLang recognises Kinyarwanda', () => {
  assert.equal(detectLang('Muraho, igiciro cya Grow ni angahe? Murakoze'), 'rw')
})

test('detectLang recognises Swahili', () => {
  assert.equal(detectLang('Habari, bei ya Grow ni ngapi? Asante sana'), 'sw')
})

test('detectLang returns English on a tie or a single marker', () => {
  assert.equal(detectLang('Bonjour, hello'), 'en')
  assert.equal(detectLang('merci'), 'en')
})

test('needsRepair ignores a short reply', () => {
  assert.equal(needsRepair('en', 'Asante sana'), false)
})

test('needsRepair flags a clearly Swahili reply to an English message', () => {
  const sw = 'Habari, bei ya Grow ni ngapi? Asante sana kwa swali lako zuri.'
  assert.ok(sw.length >= 40)
  assert.equal(needsRepair('en', sw), true)
})

test('needsRepair leaves an English reply alone', () => {
  assert.equal(needsRepair('en', 'Grow starts at RWF 2M. Shall I book the free audit?'), false)
})

test('LANG_NAMES covers every detected language', () => {
  for (const l of ['en', 'rw', 'fr', 'sw']) assert.equal(typeof LANG_NAMES[l], 'string')
})

test('confidentLang is null for short or ambiguous text', () => {
  assert.equal(confidentLang(''), null)
  assert.equal(confidentLang('Combien?'), null)
  assert.equal(confidentLang('Bonjour, hello'), null)
})

test('confidentLang positively identifies a substantial English message', () => {
  assert.equal(confidentLang('How much does the Grow package cost?'), 'en')
  assert.equal(confidentLang('How much is Grow?'), 'en')
})

test('detectLang still defaults to en when nothing is confident', () => {
  assert.equal(detectLang('Combien?'), 'en')
  assert.equal(detectLang(''), 'en')
})

test('englishDefault treats emoji-only and clearly English text as English', () => {
  assert.equal(englishDefault('👍🏽'), 'en')
  assert.equal(englishDefault('Please check my email the soonest you can.'), 'en')
})

test('englishDefault keeps confident English with a stray foreign marker', () => {
  assert.equal(englishDefault('Please merci the package today'), 'en')
})

test('englishDefault leaves ambiguous non-English text to the model', () => {
  assert.equal(englishDefault('Muraho'), null)
  assert.equal(englishDefault('Merci?'), null)
  assert.equal(englishDefault('Muraho, nshaka website'), null)
})

test('needsRepair honours a lower minChars for short DM replies', () => {
  assert.equal(needsRepair('en', 'Ndio, naelewa.', { minChars: 12 }), true)
  assert.equal(needsRepair('en', 'Ndio, naelewa.'), false)
})

test('needsRepair applies the 40-character gate before the foreign-token rule', () => {
  assert.equal(needsRepair('en', 'Je vous prie de patienter.'), false)
  assert.equal(needsRepair('en', 'Je vous prie de patienter.', { minChars: 12 }), true)
})

test('replyLanguage honours explicit "does not understand English" phrases', () => {
  assert.equal(replyLanguage("I don't understand English"), 'rw')
  assert.equal(replyLanguage('I do not understand english'), 'rw')
  assert.equal(replyLanguage('no English please'), 'rw')
  assert.equal(replyLanguage('simenya icyongereza'), 'rw')
  assert.equal(replyLanguage('je ne comprends pas anglais'), 'fr')
  assert.equal(replyLanguage('je ne parle pas anglais'), 'fr')
  assert.equal(replyLanguage('sielewi Kiingereza'), 'sw')
  assert.equal(replyLanguage('mbwira mu kinyarwanda'), 'rw')
})

test('replyLanguage prefers a named target over the phrase language', () => {
  assert.equal(replyLanguage("I don't understand English, reply in French"), 'fr')
  assert.equal(replyLanguage('Please speak in Swahili'), 'sw')
  assert.equal(replyLanguage('jibu kwa kiswahili'), 'sw')
})

test('replyLanguage resolves a mixed English/French request to the named French target', () => {
  assert.equal(replyLanguage("I don't understand English, répondez en français"), 'fr')
})

test('replyLanguage resolves a mixed English/Swahili request to the named Swahili target', () => {
  assert.equal(replyLanguage("I don't understand English, jibu kwa kiswahili"), 'sw')
})

test('replyLanguage resolves a standalone French named-target phrase', () => {
  assert.equal(replyLanguage('répondez en français'), 'fr')
})

test('replyLanguage resolves a standalone Swahili named-target phrase', () => {
  assert.equal(replyLanguage('jibu kwa kiswahili'), 'sw')
})

test('replyLanguage resolves the reply|speak|write named-target forms', () => {
  assert.equal(replyLanguage('Please reply in Kinyarwanda'), 'rw')
  assert.equal(replyLanguage('write in French'), 'fr')
  assert.equal(replyLanguage('Please speak in Swahili'), 'sw')
})

test('replyLanguage honours a typographic apostrophe in an English disclaimer', () => {
  assert.equal(replyLanguage('I don’t understand English'), 'rw')
})

test('replyLanguage uses confident detection before the call-site hint', () => {
  assert.equal(replyLanguage('Muraho, igiciro cya Grow ni angahe? Murakoze'), 'rw')
  assert.equal(replyLanguage('Habari, bei ya Grow ni ngapi? Asante sana'), 'sw')
  assert.equal(replyLanguage('How much does the Grow package cost?'), 'en')
  assert.equal(replyLanguage('Muraho, ndashaka website', { defaultLang: 'en' }), 'rw')
})

test('replyLanguage falls back to the hint, then to English', () => {
  assert.equal(replyLanguage('Bonjour', { defaultLang: 'fr' }), 'fr')
  assert.equal(replyLanguage('hello', { defaultLang: 'de' }), 'en')
  assert.equal(replyLanguage('Restaurant'), 'en')
  assert.equal(replyLanguage('👍🏽'), 'en')
})

test('needsRepair flags the live Kinyarwanda "Restaurant" reply', () => {
  const rw = 'Turi kumwe! Dufite igisubizo cyiza ku ruhande rwa restaurant yawe. Ufite ibikoresho iki gihe wifashisha cyangwa ukaba ufite gahunda yo gukoresha ibindi?'
  assert.ok(rw.length >= 40)
  assert.equal(needsRepair('en', rw), true)
})

test('needsRepair flags the live Mira\'s Pizza Kinyarwanda reply', () => {
  const rw = "Nta kibazo! Iyo mwiteguye, murashobora kutwandikira. Ni gute dushobora kubafasha mu gihe mugitegura?"
  assert.ok(rw.length >= 40)
  assert.equal(needsRepair('en', rw), true)
})

test('needsRepair flags the live low-marker Kinyarwanda "No hello?" reply', () => {
  const rw = 'Nta ikibazo, ndahari kugirango ngufashe. Ushaka kumenya ibijyanye na serivisi zacu cyangwa hari ikindi kintu?'
  assert.ok(rw.length >= 12)
  assert.equal(needsRepair('en', rw, { minChars: 12 }), true)
})

test('needsRepair flags the live low-marker Kinyarwanda "Why did you shift" reply', () => {
  const rw = 'Nashatse gusa kongerera ubumenyi mu Kinyarwanda kuko nabonye wayanditse. Niba hari ikindi ushaka kumenya kuri Nutekh, ndahari kugira ngo ngufashe. Ni izihe serivisi zikurikirana?'
  assert.ok(rw.length >= 12)
  assert.equal(needsRepair('en', rw, { minChars: 12 }), true)
})

test('needsRepair flags a foreign tail even when detectLang scores the reply as English', () => {
  const mixed = 'We can help with your website. Muraho, ufite ikibazo?'
  assert.equal(needsRepair('en', mixed, { minChars: 12 }), true)
})

test('needsRepair ignores neutral brand and product names', () => {
  const rw = 'Murakoze! Nshobora kugufasha ku serivisi za Nutekh. WhatsApp, AI, Grow, ImaliCloud, Hresa, VUKA, CRM na websites birahari. Ufite ikibazo runaka?'
  assert.equal(needsRepair('rw', rw), false)
  assert.equal(needsRepair('en', 'We use WhatsApp, AI and Grow with ImaliCloud, Hresa, VUKA, CRM and websites.'), false)
})

test('needsRepair flags an English reply to a non-English expectation', () => {
  assert.equal(needsRepair('rw', 'We can help with a clear, fast website. What type of business do you run?'), true)
  assert.equal(needsRepair('fr', 'Habari, bei ya Grow ni ngapi? Asante sana kwa swali lako zuri.'), true)
})

test('needsRepair flags a Kinyarwanda greeting leading an English reply', () => {
  const mixed = "Muraho! I understand that you're starting out and budget is tight. When you're ready in the future for a website or ordering system, feel free to reach out."
  assert.ok(mixed.length >= 40)
  assert.equal(needsRepair('en', mixed), true)
})

test('needsRepair flags the "Mwaramutse" greeting leading an English reply', () => {
  const mixed = 'Mwaramutse! I can help with that. What type of business do you run and what is your budget range?'
  assert.ok(mixed.length >= 40)
  assert.equal(needsRepair('en', mixed), true)
})

test('needsRepair flags a "Salut" greeting leading an English reply', () => {
  const mixed = 'Salut! I can help with a clear, fast website for your business. What are your goals?'
  assert.ok(mixed.length >= 40)
  assert.equal(needsRepair('en', mixed), true)
})

test('needsRepair leaves an English greeting leading an English reply alone', () => {
  const en = 'Hello! I can help with a clear, fast website. What type of business do you run?'
  assert.equal(needsRepair('en', en), false)
})

// Regression test for T2 bug: pure Kinyarwanda reply to English message with agglutinative nouns.
// The reply "Ibyiza! Ibiranga imikandara yawe birakomeye..." contains Kinyarwanda agglutinative
// words (ibyiza, imikandara, birakomeye) not in the basic MARKERS list, but morphology prefixes
// (i-, bi-, etc.) and whole-word markers should be detected.
test('needsRepair flags a pure-agglutinative Kinyarwanda reply to English', () => {
  const reply = 'Ibyiza! Ibiranga imikandara yawe birakomeye. Ugobra kugira urubuga kugira ngo abantu bamenye ibyo ukora?'
  assert.ok(reply.length >= 40)
  assert.equal(needsRepair('en', reply), true)
})
