# Ukulele Practice

A free, static practice app for a beginner-to-intermediate 4-week ukulele routine. It runs in the browser with no account and no server. Progress stays on your device.

**Live app:** https://stevesmithomaha.github.io/ukulele-practice/

## What you can do

- Follow today's session in a 4-week plan. You pick a start date (the default is today). Week 1 is the calendar week of that date, Monday through Sunday, and the app opens on today's weekday.
- Browse one week or the full 4-week schedule.
- Open the song library: key, chords, strum, difficulty, why it fits, source link, and the chord-source label (`standard_arrangement` or `not_published`).
- Practice chord-change drills (with one-minute-change targets) and strum or fingerpicking patterns (with start and goal BPM). A built-in metronome uses the Web Audio API.
- Time a session, and time a single exercise or a 60-second round.
- Mark days and drills done, log one-minute-change counts and BPM, keep a streak, see a simple chart, and write notes for each day.
- Export or import progress as a JSON file, or reset it after a confirmation.
- Watch short demos of each chord shape and strumming pattern.

The plan is written for standard G-C-E-A tuning (soprano, concert, or tenor).

## Privacy

There are no accounts, no analytics, and no third-party trackers. Progress is saved in `localStorage` on your device. A service worker caches the app so it can open offline after the first successful visit.

## Run it locally

Open the repo with any static file server. `fetch` needs HTTP, not a `file://` page.

```bash
python3 -m http.server 8080
```

Then visit http://localhost:8080/

Content lives in `data/` (`plan.json`, `songs.json`, `drills.json`, `chords.json`, `dedication.json`, `tips.md`, `credits.md`). The app renders those files as written.

Regenerate the demo videos with `python3 tools/render_demos.py` (needs Pillow, numpy, and ffmpeg).

## Desktop and Android builds

The website stays the static files at the repo root. Windows, macOS, and Android builds copy those same files (HTML, CSS, JavaScript, `data/`, demo videos, and icons) into the installer. The installed app does not download the site from GitHub. Chord-chart links in the song library still point at the public chart pages, so those links need a network connection. Practice, demos, and saved progress do not.

`data/dedication.json` in the repository is empty, so the website shows no gift screen and no dedication on About. The packaging workflow, when the repository secret `DEDICATION_JSON` is set, writes that JSON into the copy that goes into the installers. The workflow does not print the secret.

Build the shared bundle, then the shell you want. You need Node 24, and Rust 1.92 or newer for the desktop apps. Android also needs the Android SDK and JDK 21.

```bash
npm ci
npm run bundle
```

Windows (NSIS installer, current user, no admin prompt):

```bash
npm run tauri build -- --bundles nsis
```

The installer is under `src-tauri/target/release/bundle/nsis/`. Windows SmartScreen may say the publisher is unknown because the installer is not signed. Choose More info, then Run anyway.

macOS universal disk image (Apple silicon and Intel):

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run tauri build -- --target universal-apple-darwin --bundles dmg
```

The `.dmg` is under `src-tauri/target/universal-apple-darwin/release/bundle/dmg/`. The app is not signed or notarized. The first time you open it, Control-click (or right-click) the app and choose Open, then Open again. If macOS still blocks it, use System Settings, Privacy & Security, and Open Anyway.

Android debug APK (debug key, not Play Store):

```bash
npm run android:debug
```

The APK is `android/app/build/outputs/apk/debug/app-debug.apk`. On the phone, allow install from unknown apps for the Files or Chrome app you use to open the APK, then tap the file and install.

GitHub Actions workflow `.github/workflows/package.yml` builds all three on a push to `cursor/desktop-android-builds-6bad` and when someone runs it by hand. The installers are workflow artifacts for that run, not a public GitHub Release.

## Deploy

GitHub Actions publishes the static files to GitHub Pages on every push to `main`. The workflow is `.github/workflows/pages.yml`. In the repository settings, Pages should use **GitHub Actions** as the source, not a branch deploy.

## Credits

This is a fan-made practice aid inspired by Katherine Brodsky (@mysteriouskat). It is not made by, approved by, or affiliated with her. The songs belong to their writers.

Chord names come from public charts of standard arrangements, or are marked not published. Charts differ, so treat them as a starting point. Quotes, sources, and what could not be verified are in `data/credits.md` and on the About page.
