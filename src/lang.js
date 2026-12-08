const MARKERS = {
  en: ['the', 'is', 'are', 'was', 'were', 'what', 'how', 'much', 'does', 'do', 'you', 'your', 'we', 'our', 'can', 'could', 'would', 'should', 'need', 'want', 'price', 'cost', 'business', 'please', 'thanks', 'thank', 'hello', 'help', 'service', 'services', 'package', 'with', 'for', 'and', 'this', 'that', 'have', 'has'],
  fr: ['bonjour', 'merci', 'vous', 'nous', 'je', 'est', 'pour', 'avec', 'prix', 'combien', "s'il", 'la', 'les', 'des', 'une'],
  rw: ['muraho', 'mwaramutse', 'amakuru', 'murakoze', 'yego', 'oya', 'kandi', 'cyane', 'ufite', 'nshaka', 'ndashaka', 'igiciro', 'amafaranga', 'kuki', 'gute',
    // High-frequency Kinyarwanda words added for agglutinative coverage. Chosen to
    // be Kinyarwanda-specific (not shared with Swahili/French/English) so they do
    // not inflate the score of another language. Whole-word markers only.
    'ibyo', 'iki', 'ibi', 'abantu', 'yawe', 'ngo', 'kuko', 'niba', 'cyangwa', 'hari',
    'kugirango', 'kugira', 'kuri', 'muri', 'ukora', 'ugomba', 'bamenye', 'birakomeye',
    'kumenya', 'kubona', 'gutanga', 'gufasha', 'kugufasha', 'ngufashe', 'ndahari',
    'gukoresha', 'gukora', 'kuvuga', 'kubaza', 'gusubiza', 'gutangira', 'uburyo',
    'igihe', 'gahunda', 'ibikoresho', 'ubumenyi', 'ikoranabuhanga', 'serivisi',
    'ibijyanye', 'byinshi', 'ibyiza', 'ibiranga', 'imikandara', 'urubuga', 'ubutaka',
    'ubucuruzi', 'ibicuruzwa', 'isoko', 'uruganda', 'umurimo', 'akazi', 'ubukungu',
    'uburezi', 'ubuzima', 'ubukerarugendo', 'ubuhinzi', 'ubworozi', 'ikigo', 'ubwubatsi',
    'umusaruro', 'inguzanyo'],
  sw: ['habari', 'jambo', 'mambo', 'karibu', 'asante', 'ndiyo', 'hapana', 'naomba', 'bei', 'gani', 'ngapi', 'vipi', 'nzuri', 'sana', 'ninataka', 'tunataka', 'pesa', 'shilingi'],
}

// Reply-side markers are broader than the customer-side MARKERS so a reply that
// silently switches language is caught even when detectLang still says 'en'.
const REPLY_MARKERS = {
  en: [...MARKERS.en],
  fr: [...MARKERS.fr],
  sw: [...MARKERS.sw],
  rw: [...MARKERS.rw, 'murakaza', 'neza', 'nshobora', 'kugufasha', 'nkeneye', 'dufite', 'dutanga', 'dukora', 'wifuza', 'wifashisha', 'murashobora', 'mwiteguye', 'dushobora', 'gahunda', 'igihe', 'nta', 'amakampani', 'ikoranabuhanga', 'uburyo', 'kwishyura', 'ushaka', 'ikindi'],
}

// Kinyarwanda noun-class prefixes matched at word starts. They are compound
// (class prefix + stem-initial consonant) and distinctive of Kinyarwanda, so they
// are unlikely to begin English/French/Swahili words. They let agglutinated nouns
// count as markers even when the whole word is not in MARKERS.rw, which is the
// root cause of the "full Kinyarwanda reply to an English message" bug.
const RW_PREFIXES = [
  // class 2 aba-
  'abab', 'abac', 'abag', 'abah', 'abak', 'abam', 'abar', 'abav', 'abaz',
  // class 3/4 umu- / imi-
  'umub', 'umuc', 'umud', 'umug', 'umuh', 'umuk', 'umum', 'umun', 'umur', 'umus', 'umut', 'umuv', 'umw',
  'imib', 'imic', 'imid', 'imig', 'imih', 'imik', 'imim', 'imin', 'imir', 'imis', 'imiv', 'imw',
  // class 5/6 i- / ama-
  'amab', 'amac', 'amad', 'amag', 'amah', 'amak', 'amam', 'amav', 'amash', 'amez',
  // class 7/8 iki- / ibi-
  'ikib', 'ikic', 'ikid', 'ikig', 'ikih', 'ikik', 'ikim', 'ikin', 'ikir', 'ikis', 'ikit', 'ikiv', 'ikiz',
  'ibib', 'ibic', 'ibid', 'ibig', 'ibih', 'ibik', 'ibim', 'ibin', 'ibir', 'ibit', 'ibiv', 'ibiz', 'iby',
  // class 11/10 uru- / in-
  'urub', 'uruc', 'urud', 'urug', 'uruh', 'uruk', 'urum', 'urun', 'urur', 'urus', 'urut', 'uruv', 'uruz', 'urw',
  // class 12/13 aka- / utu-
  'akab', 'akac', 'akad', 'akag', 'akah', 'akak', 'akam', 'akan', 'akar', 'akas', 'akat', 'akav', 'akaz',
  'utub', 'utuc', 'utud', 'utug', 'utuh', 'utuk', 'utum', 'utun', 'utur', 'utus', 'utut', 'utuv', 'utw',
  // class 14/15 ubu- / uku-
  'ubub', 'ubuc', 'ubud', 'ubug', 'ubuh', 'ubuk', 'ubum', 'ubun', 'ubur', 'ubus', 'ubut', 'ubuv', 'ubw',
  'ukub', 'ukuc', 'ukud', 'ukug', 'ukuh', 'ukuk', 'ukum', 'ukun', 'ukur', 'ukus', 'ukut', 'ukuv', 'ukw',
  // class 9 in- (only the safe subsets)
  'inz', 'iny',
]

const LANG_NAMES = { en: 'English', rw: 'Kinyarwanda', fr: 'French', sw: 'Swahili' }
const MIN_SCORE = 2
const MIN_REPAIR_CHARS = 40

// Unmistakable foreign tokens for the English-default repair path (spec §7.2).
const FOREIGN_TOKENS = [
  'ndio', 'ndiyo', 'habari', 'jambo', 'asante', 'karibu', 'sana', 'shilingi',
  'nshaka', 'ndashaka', 'murakoze', 'amakuru', 'yego', 'oya', 'cyane', 'igiciro',
  'muraho', 'mwaramutse',
  'bonjour', 'salut', 'merci', 'vous', 'nous', 'svp',
]
const FOREIGN_TOKEN_RE = new RegExp(`(^|[^a-zà-ÿ])(${FOREIGN_TOKENS.join('|')})([^a-zà-ÿ]|$)`, 'i')

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

function score(text, markers) {
  const t = String(text || '').toLowerCase()
  let n = 0
  for (const m of markers) {
    if (new RegExp(`(^|[^a-zà-ÿ])${escapeRe(m)}([^a-zà-ÿ]|$)`).test(t)) n++
  }
  return n
}

// Count distinct Kinyarwanda morphology markers found as word prefixes. This is
// what makes the detector robust to agglutinative nouns that are not in the
// whole-word list (e.g. "imikandara", "ibyiza", "urubuga").
function rwMorphScore(text) {
  const t = String(text || '').toLowerCase()
  let n = 0
  for (const p of RW_PREFIXES) {
    if (new RegExp(`(^|[^a-zà-ÿ])${p}`).test(t)) n++
  }
  return n
}

// Score a language's markers plus its morphology signal (Kinyarwanda only).
function scoreLang(text, lang, markers) {
  let n = score(text, markers[lang])
  if (lang === 'rw') n += rwMorphScore(text)
  return n
}

function confidentLang(text) {
  let best = null
  let bestScore = 0
  let tie = false
  for (const lang of ['en', 'rw', 'fr', 'sw']) {
    const s = scoreLang(text, lang, MARKERS)
    if (s > bestScore) { best = lang; bestScore = s; tie = false }
    else if (s === bestScore && s > 0) tie = true
  }
  if (bestScore < MIN_SCORE || tie) return null
  return best
}

function detectLang(text) {
  return confidentLang(text) || 'en'
}

// Keep only claimable letters: URLs, @mentions, digits, emoji and punctuation drop out.
function readableText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/@[\p{L}\p{N}_]+/gu, ' ')
    .replace(/[^\p{L}]+/gu, ' ')
    .trim()
}

function englishDefault(text) {
  const confident = confidentLang(text)
  // Confident English always defaults to 'en', even with a stray foreign marker;
  // confident non-English is mirrored by the model.
  if (confident) return confident === 'en' ? 'en' : null
  const readable = readableText(text)
  if (!readable) return 'en'
  const hasForeign = ['fr', 'rw', 'sw'].some((lang) => scoreLang(readable, lang, MARKERS) > 0)
  if (!hasForeign && score(readable, MARKERS.en) > 0) return 'en'
  return null
}

// Explicit requests beat heuristics. A named target in any matching phrase
// wins over the fallback language of an earlier, target-free phrase family.
const EXPLICIT_PHRASES = [
  { re: /\b(?:please\s+)?(?:reply|speak|write)\s+(?:in\s+)?(kinyarwanda|french|swahili)\b/i, fallback: 'rw' },
  { re: /\bi\s+(?:don'?t|do not)\s+(?:understand|speak)\s+english\b/i, fallback: 'rw' },
  { re: /\bno\s+english\s+please\b/i, fallback: 'rw' },
  { re: /\b(?:simenya|sindamenya|ntamenya)\s+icyongereza\b/i, fallback: 'rw' },
  { re: /\bmbwira\s+mu\s+(kinyarwanda)\b/i, fallback: 'rw' },
  { re: /\bje\s+ne\s+comprends\s+pas\s+(?:l')?anglais\b/i, fallback: 'fr' },
  { re: /\bje\s+ne\s+parle\s+pas\s+anglais\b/i, fallback: 'fr' },
  { re: /\brépondez\s+en\s+(français)\b/i, fallback: 'fr' },
  { re: /\b(?:sielewi|sijui)\s+kiingereza\b/i, fallback: 'sw' },
  { re: /\bsina\s+uelewa\s+wa\s+kiingereza\b/i, fallback: 'sw' },
  { re: /\bjibu\s+kwa\s+(kiswahili)\b/i, fallback: 'sw' },
]

const NAMED_TARGETS = { kinyarwanda: 'rw', french: 'fr', français: 'fr', swahili: 'sw', kiswahili: 'sw' }
const REPLY_LANGS = ['en', 'rw', 'fr', 'sw']

function replyLanguage(customerText, opts = {}) {
  // Smart quotes are common on phones; the explicit phrases use ASCII apostrophes.
  const text = String(customerText || '').replace(/\u2019/g, "'")
  let fallback = null
  for (const entry of EXPLICIT_PHRASES) {
    const match = entry.re.exec(text)
    if (!match) continue
    const target = NAMED_TARGETS[match[1]?.toLowerCase()]
    if (target) return target
    if (fallback === null) fallback = entry.fallback
  }
  if (fallback !== null) return fallback
  const confident = confidentLang(customerText)
  if (confident) return confident
  const hint = opts.defaultLang
  return REPLY_LANGS.includes(hint) ? hint : 'en'
}

function needsRepair(expected, replyText, opts = {}) {
  const body = String(replyText || '')
  const min = opts.minChars ?? MIN_REPAIR_CHARS
  if (body.length < min) return false
  if (expected === 'en' && FOREIGN_TOKEN_RE.test(body)) return true
  if (expected === 'en' && ['rw', 'fr', 'sw'].some((lang) => scoreLang(body, lang, REPLY_MARKERS) >= 2)) return true
  if (expected !== 'en') {
    if (score(body, REPLY_MARKERS.en) >= 2) return true
    if (['rw', 'fr', 'sw'].some((lang) => lang !== expected && scoreLang(body, lang, REPLY_MARKERS) >= 2)) return true
  }
  return detectLang(body) !== expected
}

module.exports = { detectLang, confidentLang, needsRepair, englishDefault, LANG_NAMES, replyLanguage, rwMorphScore }
