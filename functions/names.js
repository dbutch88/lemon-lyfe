/* Nickname rules. Profanity is checked with the open-source "obscenity" word list,
   which also catches look-alike spellings (f4ck, sh1t) and spaced-out letters.
   EXTRA_WORDS adds hate, self-harm and other words that list misses.
   ALLOW_WORDS lets real names through that contain a blocked word (Dickson).
   Pattern syntax: |word| = whole word only (so "spic" doesn't block "spice"), no bars = anywhere in the name. */
const { RegExpMatcher, DataSet, englishDataset, englishRecommendedTransformers, parseRawPattern } = require('obscenity');

const EXTRA_WORDS = [
  // hate and extremism
  'hitler', '|nazi|', '|nazis|', 'neonazi', 'kkk', 'siegheil', '1488', 'whitepower', 'whitepride', 'jihad', 'terrorist', 'genocide',
  // slurs the main list misses
  '|spic|', '|spics|', 'wetback', '|gook|', 'raghead', 'towelhead', 'beaner', '|coon|', '|coons|', 'jigaboo', '|paki|', '|pakis|', 'shemale',
  // self-harm
  '|kys|', '|kms|', 'killyourself', 'killurself', 'killself', 'suicide', 'cutyourself', 'hangyourself',
  // sexual and other swears, plus spellings that slip past
  'phuck', 'phuk', 'fcuk', '|sht|', 'biatch', 'jiz', 'molest', '|pedo|', '|pedos|', 'pedophile', 'paedo', '|milf|', '|thot|', '|hoe|', '|hoes|', '|nonce|',
];
// Checked on the plain lowercase name, without look-alike handling (which turns 1488 into letters and kkk into k).
const PLAIN_WORDS = ['kkk', '1488', '14 88'];
const ALLOW_WORDS = ['dickson', 'dickens', 'dickinson', 'dickey', 'analise', 'analisa', 'penistone'];

const data = new DataSet().addAll(englishDataset);
for (const w of EXTRA_WORDS) data.addPhrase(p => p.setMetadata({ originalWord: w }).addPattern(parseRawPattern(w)));
data.addPhrase(p => { p.setMetadata({ originalWord: 'allowed names' }); for (const w of ALLOW_WORDS) p.addWhitelistedTerm(w); return p; });
const matcher = new RegExpMatcher({ ...data.build(), ...englishRecommendedTransformers });
const RESERVED = ['admin', 'administrator', 'moderator', 'mod', 'support', 'lemonlyfe', 'official', 'staff', 'system', 'formerplayer'];

function cleanNick(raw) { return String(raw || '').normalize('NFKC').replace(/\s+/g, ' ').trim(); }
function nickKey(nick) { return cleanNick(nick).toLowerCase().replace(/[\s._-]+/g, ''); }
// Returns an error message, or '' if the nickname is fine.
function checkNick(raw) {
  const n = cleanNick(raw);
  if (n.length < 3) return 'Use at least 3 characters.';
  if (n.length > 16) return 'Use 16 characters or fewer.';
  if (!/^[A-Za-z0-9 ._-]+$/.test(n)) return 'Use letters, numbers, spaces, dots, dashes or underscores.';
  if (!/[A-Za-z]/.test(n)) return 'Include at least one letter.';
  const squashed = n.replace(/[\s._-]+/g, ''), spaced = n.replace(/[._-]+/g, ' '), low = n.toLowerCase();
  if (matcher.hasMatch(spaced) || matcher.hasMatch(squashed) || PLAIN_WORDS.some(w => low.includes(w) || squashed.toLowerCase().includes(w))) return "That name isn't allowed. Try another.";
  if (RESERVED.includes(squashed.toLowerCase())) return "That name isn't allowed. Try another.";
  return '';
}
module.exports = { checkNick, cleanNick, nickKey };
