import { wordsMatch } from './text.js';

/**
 * Follows the speaker through the script.
 *
 * Feed it the last few words the recogniser heard (normalised). It finds where
 * in the script those words line up best, a little ahead of where we were, and
 * moves the position forward. It never moves backwards on its own; use jumpTo()
 * for that.
 *
 * `pos` is the index of the next word we expect to hear. When `pos` lands on an
 * ad-lib gate, the tracker switches to mode 'adlib' and only resumes once it
 * hears the first `resumeWords` words after the bracket.
 */
export class Tracker {
  constructor(script, { resumeWords = 2, lookahead = 30 } = {}) {
    this.words = script.words.map((w) => w.norm);
    this.gates = script.gates;
    this.resumeWords = resumeWords;
    this.lookahead = lookahead;
    this.reset();
  }

  reset() {
    this.pos = 0;
    this.mode = 'reading';
    this.cleared = new Set();
    this.activeGate = -1;
    this._lastTailKey = '';
    this._checkGate();
  }

  get done() {
    return this.pos >= this.words.length && this.mode !== 'adlib';
  }

  /** Manually move (tap on a word, clicker, etc.). */
  jumpTo(index) {
    this.pos = Math.max(0, Math.min(index, this.words.length));
    this.mode = 'reading';
    this.activeGate = -1;
    // Gates at or before the new position count as handled, gates after it are live again.
    this.cleared = new Set([...this.gates.keys()].filter((g) => g < this.pos));
    this._lastTailKey = '';
  }

  /** Leave an ad-lib without speaking (tap / clicker). */
  skipAdlib() {
    if (this.mode !== 'adlib') return;
    this.cleared.add(this.activeGate);
    this.mode = 'reading';
    this.activeGate = -1;
  }

  _nextGate(from) {
    let best = Infinity;
    for (const g of this.gates.keys()) if (g >= from && !this.cleared.has(g) && g < best) best = g;
    return best;
  }

  _checkGate() {
    if (this.gates.has(this.pos) && !this.cleared.has(this.pos)) {
      this.mode = 'adlib';
      this.activeGate = this.pos;
      return true;
    }
    return false;
  }

  /**
   * How well do the spoken words line up with the script if the last spoken
   * word is script word `e`? Counts matched words (in order) walking backwards,
   * allowing the recogniser to drop or invent the odd word. Words before
   * `floor` are not considered.
   */
  _score(tail, e, floor) {
    if (!wordsMatch(tail[tail.length - 1], this.words[e])) return 0;
    let score = 1;
    let si = tail.length - 2;
    let wi = e - 1;
    let misses = 0;
    while (si >= 0 && wi >= floor && misses <= 2) {
      if (wordsMatch(tail[si], this.words[wi])) {
        score++; si--; wi--; misses = 0;
      } else if (si > 0 && wordsMatch(tail[si - 1], this.words[wi])) {
        si--; misses++;            // recogniser inserted a word
      } else if (wi > floor && wordsMatch(tail[si], this.words[wi - 1])) {
        wi--; misses++;            // recogniser dropped a word
      } else {
        si--; wi--; misses++;
      }
    }
    return score;
  }

  /**
   * @param {string[]} tail  most recent spoken words, normalised, oldest first
   * @returns {boolean} true if position or mode changed
   */
  hear(tail) {
    if (!tail.length) return false;
    const key = tail.join(' ');
    if (key === this._lastTailKey) return false;
    this._lastTailKey = key;
    return this.mode === 'adlib' ? this._hearAdlib(tail) : this._hearReading(tail);
  }

  _hearReading(tail) {
    const n = this.words.length;
    if (this.pos >= n) return false;
    const gate = this._nextGate(this.pos + 1);
    const lo = Math.max(0, this.pos - 2);
    const hi = Math.min(n - 1, this.pos + this.lookahead, gate - 1);
    let best = -1;
    let bestValue = 0;
    for (let e = lo; e <= hi; e++) {
      const score = this._score(tail, e, Math.max(0, e - tail.length - 2));
      if (!score) continue;
      const jump = e - this.pos;
      // Single-word matches are only trusted for the very next word or two,
      // and only for words long enough not to be everywhere ("a", "the").
      if (score === 1 && (jump > 1 || jump < 0 || this.words[e].length < 3)) continue;
      // Bigger jumps need more evidence.
      if (jump > 6 && score < 3) continue;
      if (jump > 15 && score < 4) continue;
      const value = score - 0.04 * Math.abs(jump);
      if (value > bestValue) { bestValue = value; best = e; }
    }
    if (best < 0 || best + 1 <= this.pos) return false;
    this.pos = best + 1;
    this._checkGate();
    return true;
  }

  /**
   * How many words after an ad-lib must be heard to resume. Starts at
   * `resumeWords` but adds words while the phrase is short ("and so" is easy
   * to say by accident; "and so the reason" is not).
   */
  resumeCount(g = this.activeGate) {
    const minChars = [0, 4, 8, 12][this.resumeWords] ?? 8;
    let need = Math.min(this.resumeWords, this.words.length - g);
    const chars = () => this.words.slice(g, g + need).join('').length;
    while (chars() < minChars && need < this.resumeWords + 2 && g + need < this.words.length) need++;
    return need;
  }

  _hearAdlib(tail) {
    const g = this.activeGate;
    const need = this.resumeCount(g);
    if (need <= 0) return false;
    // Look for the first words after the bracket, allowing a little slack.
    for (let e = g + need - 1; e <= Math.min(this.words.length - 1, g + need + 2); e++) {
      const score = this._score(tail, e, g);
      const strictOk = need > 1 || this.words[e] === tail[tail.length - 1];
      if (score >= need && strictOk) {
        this.cleared.add(g);
        this.mode = 'reading';
        this.activeGate = -1;
        this.pos = e + 1;
        this._checkGate();
        return true;
      }
    }
    return false;
  }
}
