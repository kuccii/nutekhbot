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
