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
- Watch short demos of each chord shape and strumming pattern. The wording of the birthday note is in `data/dedication.json`.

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

## Deploy

GitHub Actions publishes the static files to GitHub Pages on every push to `main`. The workflow is `.github/workflows/pages.yml`. In the repository settings, Pages should use **GitHub Actions** as the source, not a branch deploy.

## Credits

This is a fan-made practice aid inspired by Katherine Brodsky (@mysteriouskat). It is not made by, approved by, or affiliated with her. The songs belong to their writers.

Chord names come from public charts of standard arrangements, or are marked not published. Charts differ, so treat them as a starting point. Quotes, sources, and what could not be verified are in `data/credits.md` and on the About page.
