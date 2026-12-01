import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScript, guessTitle } from '../js/parser.js';
import { Tracker } from '../js/tracker.js';
import { normalize } from '../js/text.js';

// Simulate the recogniser: speak words one at a time, feeding the rolling tail
// (last 6 words) to the tracker like the app does.
function speak(tracker, history, phrase) {
  for (const w of normalize(phrase)) {
    history.push(w);
    tracker.hear(history.slice(-6));
  }
}

const SCRIPT = `Welcome back to the channel.
Today we're going to talk about twenty well-known coffee myths. [tell the story about the espresso machine]
So let's get started with myth number one.
[[smile, look at camera]]
Coffee does not actually dehydrate you.`;

test('parser finds words, ad-libs and notes', () => {
  const s = parseScript(SCRIPT);
  assert.equal(s.paragraphs.length, 5);
  const types = s.paragraphs.flat().map((t) => t.type);
  assert.equal(types.filter((t) => t === 'adlib').length, 1);
  assert.equal(types.filter((t) => t === 'note').length, 1);
  assert.ok(s.words.some((w) => w.norm === 'twenty'));
  assert.ok(s.words.some((w) => w.norm === 'well') && s.words.some((w) => w.norm === 'known'));
  // gate sits right before "So"
  const [g] = s.gates.keys();
  assert.equal(s.words[g].norm, 'so');
});

test('normalize handles digits, apostrophes, symbols', () => {
  assert.deepEqual(normalize("We're 20% sure"), ['were', 'twenty', 'percent', 'sure']);
  assert.deepEqual(normalize('rock & roll'), ['rock', 'and', 'roll']);
  assert.deepEqual(normalize('45'), ['forty', 'five']);
});

test('follows a clean read', () => {
  const s = parseScript('The quick brown fox jumps over the lazy dog every single morning.');
  const t = new Tracker(s);
  const h = [];
  speak(t, h, 'The quick brown fox jumps');
  assert.equal(t.pos, 5);
  speak(t, h, 'over the lazy dog every single morning');
  assert.ok(t.done);
});

test('tolerates misheard and dropped words', () => {
  const s = parseScript('Our quarterly revenue increased substantially despite the challenging market conditions this year.');
  const t = new Tracker(s);
  const h = [];
  // "quarterly" misheard, "substantially" dropped, "challenging" -> "challenge"
  speak(t, h, 'our quarterlie revenue increased despite the challenge market conditions');
  assert.equal(t.words[t.pos - 1], 'conditions');
});

test('does not jump far on a single common word', () => {
  const s = parseScript('I went to the store and then I went to the park and then I went home to rest.');
  const t = new Tracker(s);
  const h = [];
  speak(t, h, 'I went to');
  const before = t.pos;
  speak(t, h, 'um sorry about that home'); // off-script chatter containing a later word
  assert.equal(t.pos, before);
});

test('pauses at ad-lib and resumes on the next words', () => {
  const s = parseScript(SCRIPT);
  const t = new Tracker(s, { resumeWords: 2 });
  const h = [];
  speak(t, h, "Welcome back to the channel. Today we're going to talk about twenty well known coffee myths");
  assert.equal(t.mode, 'adlib');
  // the ad-lib itself, including script-like words, must not resume
  speak(t, h, 'so I bought this espresso machine and so it broke lets');
  assert.equal(t.mode, 'adlib');
  speak(t, h, "anyway so let's get started");
  assert.equal(t.mode, 'reading');
  assert.equal(t.words[t.pos - 1], 'started');
});

test('single-word resume when configured', () => {
  const s = parseScript('Hello there. [riff] Moving on to business.');
  const t = new Tracker(s, { resumeWords: 1 });
  const h = [];
  speak(t, h, 'hello there');
  assert.equal(t.mode, 'adlib');
  speak(t, h, 'blah blah');
  assert.equal(t.mode, 'adlib');
  speak(t, h, 'moving');
  assert.equal(t.mode, 'reading');
});

test('ad-lib at the very start pauses immediately', () => {
  const s = parseScript('[intro riff] Okay let us begin the show.');
  const t = new Tracker(s);
  assert.equal(t.mode, 'adlib');
  const h = [];
  speak(t, h, 'hey everyone okay let us');
  assert.equal(t.mode, 'reading');
});

test('jumpTo re-arms later gates and skipAdlib clears', () => {
  const s = parseScript('One two three. [x] Four five six.');
  const t = new Tracker(s);
  const h = [];
  speak(t, h, 'one two three');
  assert.equal(t.mode, 'adlib');
  t.skipAdlib();
  assert.equal(t.mode, 'reading');
  t.jumpTo(0);
  speak(t, h, 'one two three');
  assert.equal(t.mode, 'adlib');
});

test('guessTitle', () => {
  assert.equal(guessTitle('﻿My Great Video [[note]]\nbody'), 'My Great Video');
});

test('short resume phrases need an extra word', () => {
  const s = parseScript('Intro line here. [riff] And just like that we are back.');
  const t = new Tracker(s, { resumeWords: 2 });
  assert.equal(t.resumeCount(t.gates.keys().next().value), 3); // "and just" is too easy to say
  const h = [];
  speak(t, h, 'intro line here');
  assert.equal(t.mode, 'adlib');
  speak(t, h, 'and just to say');
  assert.equal(t.mode, 'adlib');
  speak(t, h, 'and just like');
  assert.equal(t.mode, 'reading');
});
