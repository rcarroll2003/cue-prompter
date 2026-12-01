// Text normalisation shared by the script parser and the speech matcher.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

// Small whole numbers come back from speech recognition as digits ("20") even
// when the script spells them out ("twenty"), and vice versa. Spell them out
// on both sides so they compare equal.
function spellNumber(n) {
  if (n < 20) return [ONES[n]];
  if (n < 100) return n % 10 ? [TENS[Math.floor(n / 10)], ONES[n % 10]] : [TENS[n / 10]];
  return null;
}

/**
 * Turn a chunk of display text (one "word" as written in the script, or a
 * whole transcript) into the list of comparable units.
 *   "Well-known"  -> ["well", "known"]
 *   "don't"       -> ["dont"]
 *   "20"          -> ["twenty"]
 *   "&"           -> ["and"]
 */
export function normalize(text) {
  const cleaned = text
    .toLowerCase()
    .replace(/[‘’ʼ']/g, '')       // apostrophes vanish: don't -> dont
    .replace(/&/g, ' and ')
    .replace(/%/g, ' percent ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ');            // everything else splits words
  const out = [];
  for (const w of cleaned.split(' ')) {
    if (!w) continue;
    if (/^\d+$/.test(w)) {
      const spelled = spellNumber(parseInt(w, 10));
      if (spelled) { out.push(...spelled); continue; }
    }
    out.push(w);
  }
  return out;
}

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Loose equality between a spoken word and a script word. */
export function wordsMatch(spoken, script) {
  if (spoken === script) return true;
  const len = Math.min(spoken.length, script.length);
  if (len < 4) return false;
  // plurals / tense endings the recogniser often drops or adds
  if (spoken.replace(/(s|es|ed|d)$/, '') === script.replace(/(s|es|ed|d)$/, '')) return true;
  return editDistance(spoken, script, len >= 7 ? 2 : 1) <= (len >= 7 ? 2 : 1);
}
