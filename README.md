# Cue Prompter

A personal, voice-following teleprompter for a phone under a beam-splitter glass rig.

- Opens **Google Docs** from your Drive (read-only) and keeps a copy on the phone for offline use
- **Mirrors** the text (left↔right by default; upside-down flip available too)
- **Follows your voice**: scrolls as you read, at whatever pace you talk
- **`[Ad-lib brackets]`** stop scrolling and show an AD LIB banner. It picks back up when you say the words after the bracket (the banner shows which ones).
- **`[[Double brackets]]`** are stage notes: shown in blue, never waited on
- Tap any word to jump there. Bluetooth clicker/keyboard: **Space** start/pause/skip ad-lib, **↑/↓ or Page Up/Down** move a line
- 3-2-1 countdown, live timer, words-per-minute, time remaining, and a "That's a wrap" summary
- Auto-scroll mode (steady speed) for noisy rooms, which also stops at ad-libs
- Screen stays awake while prompting; installs to the home screen and runs full-screen

## Writing scripts

Write normally in Google Docs. Each paragraph becomes a paragraph on the prompter.

```
Welcome back to the channel!
Today: five coffee myths. [tell the espresso machine story]
So let's get into myth number one.
[[smile, look at camera]]
```

When you reach `[tell the espresso machine story]`, scrolling stops. Riff as long as you like, then say
"So let's get…" and it carries on. By default it waits for the next **2 words**, adding a word or two
when those are short ("and so" is easy to say by accident). You can change this in Settings.

## One-time setup

### 1. Host it (GitHub Pages)

1. The code lives in the GitHub repo `cue-prompter`.
2. On GitHub, go to the repo **Settings → Pages**, set *Source* to **Deploy from a branch**, choose `main`
   and `/ (root)`, then save.
3. After a minute it's live at `https://<your-github-username>.github.io/cue-prompter/`.

GitHub Pages on a free account needs the repo to be **public**. That's fine: there's no password or
key in the code. Your Google Client ID is typed into the app's Settings on your phone, not saved in the repo.

### 2. Let it read Google Drive (Google Cloud, about 10 minutes, free)

1. Go to <https://console.cloud.google.com/> and create a project (e.g. "Cue Prompter").
2. **APIs & Services → Library** → search **Google Drive API** → **Enable**.
3. **APIs & Services → OAuth consent screen** (now called "Google Auth Platform"):
   - User type: **External**. App name: Cue Prompter. Use your email for the contact fields.
   - **Data access / Scopes**: add `https://www.googleapis.com/auth/drive.readonly`.
   - **Audience / Test users**: add your own Google account.
   - Leave the app in **Testing**. No verification is needed because you're the only user.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins: `https://<your-github-username>.github.io`
     (and `http://localhost:8000` if you want to test on a computer)
   - No redirect URIs are needed.
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`).
6. On the phone, open Cue → ⚙ Settings → paste it into **OAuth Client ID**.

> Testing-mode apps make Google ask you to sign in again about once a week. That's expected.

### 3. Install on the Pixel

Open the GitHub Pages URL in **Chrome** → ⋮ menu → **Add to Home screen / Install app**.
The first time you press ▶, allow the microphone.

## Tips for the glass rig

- Turn the phone's brightness all the way up. Use **Auto-rotate** or the orientation lock in Settings.
- If the text looks backwards through the glass, tap **⇋** to cycle mirror modes.
- Voice follow uses Google's speech service, so it needs internet. Use auto-scroll mode (tap 🎤 to switch to ⏬) when offline.
- Android may play a short chime whenever the recogniser restarts after a pause. Media volume down usually silences it.

## Development

Plain HTML/CSS/JS with no build step.

```
python3 -m http.server 8000   # then open http://localhost:8000
npm test                      # unit tests for the script parser and voice tracker
```

| File | What it does |
|---|---|
| `js/parser.js` | Script → words, ad-lib gates, notes |
| `js/tracker.js` | Matches heard words to script position, handles ad-lib pauses |
| `js/speech.js` | Keeps Chrome speech recognition running (auto-restart, Android quirks) |
| `js/drive.js` | Google sign-in + Drive list/export |
| `js/app.js` | UI, scrolling, controls, settings |
| `sw.js` | Offline cache |
