import { normalize } from './text.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export const speechSupported = !!SR;

/**
 * Wraps the browser speech recogniser and keeps it running.
 *
 * Android Chrome ends a recognition session after every pause, so we restart it
 * as soon as it stops. We keep a short rolling history of words across
 * restarts so the tracker always has a few words of context.
 *
 * onWords(tail) is called with the latest ~8 normalised words (oldest first)
 * every time the recogniser updates, including interim (not yet final) guesses,
 * which is what makes scrolling feel immediate.
 */
export class Listener {
  constructor({ lang = 'en-US', onWords, onState }) {
    this.lang = lang;
    this.onWords = onWords;
    this.onState = onState || (() => {});
    this.history = [];      // finalised words from earlier sessions
    this.running = false;
    this.rec = null;
    this._restartTimer = 0;
    this._failures = 0;
  }

  start() {
    if (!SR || this.running) return;
    this.running = true;
    this._spawn();
  }

  stop() {
    this.running = false;
    clearTimeout(this._restartTimer);
    if (this.rec) {
      try { this.rec.abort(); } catch { /* already stopped */ }
    }
    this.rec = null;
    this.onState('off');
  }

  /** Forget recent words, e.g. after a manual jump, so old context can't drag us. */
  clear() {
    this.history = [];
  }

  _spawn() {
    const rec = new SR();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let sessionWords = [];

    rec.onstart = () => { this._failures = 0; this.onState('listening'); };

    rec.onresult = (ev) => {
      // Some Android builds repeat the whole utterance in every new result
      // ("hello", "hello there", "hello there friend"). Collapse those.
      const parts = [];
      for (let i = 0; i < ev.results.length; i++) {
        const t = ev.results[i][0].transcript.trim();
        if (!t) continue;
        const prev = parts[parts.length - 1];
        if (prev && t.toLowerCase().startsWith(prev.toLowerCase())) parts[parts.length - 1] = t;
        else parts.push(t);
      }
      sessionWords = normalize(parts.join(' '));
      const tail = this.history.concat(sessionWords).slice(-8);
      this.onWords(tail);
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.running = false;
        this.onState('denied');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        this._failures++;
        this.onState('error', ev.error);
      }
    };

    rec.onend = () => {
      this.history = this.history.concat(sessionWords).slice(-8);
      if (this.rec !== rec) return;
      if (!this.running) { this.onState('off'); return; }
      this.onState('restarting');
      // back off a little if the recogniser keeps failing (e.g. offline)
      const delay = this._failures > 3 ? 1500 : 50;
      this._restartTimer = setTimeout(() => this.running && this._spawn(), delay);
    };

    this.rec = rec;
    try {
      rec.start();
    } catch {
      this._restartTimer = setTimeout(() => this.running && this._spawn(), 300);
    }
  }
}
