/* Nickname rules. Profanity is checked with the open-source "obscenity" word list,
   which also catches look-alike spellings (f4ck, sh1t) and spaced-out letters. */
const { RegExpMatcher, englishDataset, englishRecommendedTransformers } = require('obscenity');
const matcher = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });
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
  const squashed = n.replace(/[\s._-]+/g, '');
  if (matcher.hasMatch(n) || matcher.hasMatch(squashed)) return "That name isn't allowed. Try another.";
  if (RESERVED.includes(squashed.toLowerCase())) return "That name isn't allowed. Try another.";
  return '';
}
module.exports = { checkNick, cleanNick, nickKey };
