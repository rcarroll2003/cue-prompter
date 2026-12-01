import { normalize } from './text.js';

/**
 * Parse a script into something the prompter can render and the voice
 * tracker can follow.
 *
 *   [anything in single brackets]   -> ad-lib pause. Scrolling stops here until
 *                                      you say the words that come after it.
 *   [[anything in double brackets]] -> stage note. Shown in a different colour,
 *                                      never listened for, never pauses.
 *
 * Returns:
 *   paragraphs: [[token, ...], ...]   token = {type:'word'|'adlib'|'note', text, id, first?}
 *   words:      [{norm, tokenId}]     one entry per comparable spoken unit
 *   gates:      Map(wordIndex -> adlibTokenId)  ad-lib sits right before words[wordIndex]
 *   wordCount:  number of display words (for time estimates)
 */
export function parseScript(raw) {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  const paragraphs = [];
  const words = [];
  const gates = new Map();
  let tokenId = 0;
  let para = [];
  let wordCount = 0;

  const pushPara = () => {
    if (para.length) paragraphs.push(para);
    para = [];
  };

  const addPlain = (chunk) => {
    const lines = chunk.split('\n');
    lines.forEach((line, li) => {
      if (li > 0) pushPara();
      for (const w of line.split(/\s+/)) {
        if (!w) continue;
        const tok = { type: 'word', text: w, id: tokenId++, first: words.length };
        const units = normalize(w);
        for (const norm of units) words.push({ norm, tokenId: tok.id });
        if (!units.length) tok.first = -1; // pure punctuation like "—"
        para.push(tok);
        wordCount++;
      }
    });
  };

  const re = /\[\[([\s\S]*?)\]\]|\[([\s\S]*?)\]/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    addPlain(text.slice(last, m.index));
    if (m[1] !== undefined) {
      para.push({ type: 'note', text: m[1].trim(), id: tokenId++ });
    } else {
      const tok = { type: 'adlib', text: m[2].trim(), id: tokenId++ };
      para.push(tok);
      // Two ad-libs back to back collapse into one pause.
      if (!gates.has(words.length)) gates.set(words.length, tok.id);
    }
    last = re.lastIndex;
  }
  addPlain(text.slice(last));
  pushPara();

  return { paragraphs, words, gates, wordCount };
}

/** First line of the doc makes a decent title for pasted scripts. */
export function guessTitle(raw) {
  const line = raw.replace(/^﻿/, '').trim().split('\n')[0] || 'Untitled';
  return line.replace(/\[\[?[^\]]*\]\]?/g, '').trim().slice(0, 60) || 'Untitled';
}
