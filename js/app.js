import {
  WEEKDAYS,
  SONG_STATUSES,
  esc,
  isoDate,
  parseIso,
  formatLong,
  formatShort,
  formatMs,
  clamp,
  cleanCount,
  isCalendarAligned,
  planSlotForDate,
  slotIso,
  week1MondayIso,
  currentStreak,
  defaultProgress,
  normalizeProgress,
  serializeExport,
  parseImport,
  logsFor,
  bestValue,
  minutesSeries,
  renderMarkdown
} from "./logic.js";

const STORAGE_KEY = "ukulele-practice-progress-v1";
const PREFS_KEY = "ukulele-practice-prefs-v1";
const GIFT_KEY = "ukulele-practice-gift-v1";

const KIND_LABELS = {
  practice: "Practice",
  light: "Light day",
  "rest-review": "Rest and review"
};

const TYPE_LABELS = {
  "warm-up": "Warm-up",
  "chord-change": "Chord change",
  strumming: "Strumming",
  song: "Song",
  "cool-down": "Cool-down",
  "free-play": "Free play",
  review: "Review",
  rest: "Rest",
  "ear-training": "Ear training"
};

const main = document.getElementById("main");
const statusEl = document.getElementById("status");

let plan = null;
let songs = null;
let drills = null;
let tips = "";
let credits = "";
let chords = null;
let dedication = null;
let progress = null;
let prefs = null;
let storageOn = false;
let storageProblem = "";
let ready = false;
let bound = false;
let modalCallback = null;

let audioCtx = null;
const metro = { bpm: 60, accentEvery: 4, running: false, nextTime: 0, beat: 0, timer: null };
const clock = { key: null, duration: 0, remaining: 0, running: false, last: 0, timer: null };

function setTitle(page) {
  document.title = page ? `${page} - Uke Practice` : "Uke Practice";
}

function setStatus(message) {
  statusEl.textContent = message || "";
}

function detectStorage() {
  try {
    const key = "__uke_practice_test";
    localStorage.setItem(key, "1");
    localStorage.removeItem(key);
    return true;
  } catch (error) {
    return false;
  }
}

function loadProgress() {
  const today = new Date();
  if (!storageOn) return defaultProgress(today);
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    storageOn = false;
    return defaultProgress(today);
  }
  if (!raw) return defaultProgress(today);
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1) throw new Error("version");
    return normalizeProgress(parsed, today);
  } catch (error) {
    storageOn = false;
    storageProblem = "Saved progress could not be read. It is still in this browser. Reset from the progress page replaces it. Until then, new work stays in this tab only.";
    return defaultProgress(today);
  }
}

function save() {
  if (!storageOn) return false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    return true;
  } catch (error) {
    setStatus("Could not save. Browser storage may be full.");
    return false;
  }
}

function forceSave() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    storageOn = true;
    storageProblem = "";
    return true;
  } catch (error) {
    setStatus("Could not save. Browser storage may be full.");
    return false;
  }
}

function loadPrefs() {
  const defaults = { bpm: 60, accentEvery: 4, chartId: "am-f" };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const data = JSON.parse(raw);
    return {
      bpm: clamp(data.bpm, 30, 240, 60),
      accentEvery: clamp(data.accentEvery, 1, 12, 4),
      chartId: typeof data.chartId === "string" ? data.chartId : "am-f"
    };
  } catch (error) {
    return defaults;
  }
}

function savePrefs() {
  prefs.bpm = metro.bpm;
  prefs.accentEvery = metro.accentEvery;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      bpm: metro.bpm,
      accentEvery: metro.accentEvery,
      chartId: prefs.chartId
    }));
  } catch (error) {
    /* Preferences are optional. */
  }
}

function allSongs() {
  return [...(songs.favorites || []), ...(songs.similar || [])];
}

function songById(id) {
  return allSongs().find((song) => song.id === id) || null;
}

function pairById(id) {
  return drills.chordChangeDrill.pairs.find((pair) => pair.id === id) || null;
}

function patternById(id) {
  return drills.strumPatterns.find((pattern) => pattern.id === id) || null;
}

function ensureDay(iso, minutes, slot) {
  if (!progress.days[iso]) {
    progress.days[iso] = {
      done: false,
      notes: "",
      exercises: {},
      minutes: 0,
      slot: slot || ""
    };
  }
  return progress.days[iso];
}

function storageBanner() {
  if (storageProblem) return `<p class="callout" role="alert">${esc(storageProblem)}</p>`;
  if (!storageOn) {
    return `<p class="callout" role="alert">This browser is not saving progress. You can still practice. Export downloads what is in this tab.</p>`;
  }
  return "";
}

function page(inner) {
  return `${storageBanner()}${inner}<p class="site-footer"><a href="#/credits">Fan-made, inspired by @mysteriouskat. Not affiliated.</a></p>`;
}

function parseRoute() {
  const raw = (location.hash || "").replace(/^#/, "");
  const path = raw.startsWith("/") ? raw.slice(1) : raw;
  const parts = path.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch (error) {
      return part;
    }
  });
  const [a, b, c] = parts;
  if (!a || a === "today") return { name: "today" };
  if (a === "day" && b && c) return { name: "day", week: b, day: c };
  if (a === "plan") {
    if (b === "all") return { name: "plan", full: true, week: null };
    return { name: "plan", full: false, week: b || null };
  }
  if (a === "songs") return b ? { name: "song", id: b } : { name: "songs" };
  if (a === "drills") {
    if (b === "chord" && c) return { name: "chord", id: c };
    if (b === "strum" && c) return { name: "strum", id: c };
    return { name: "drills" };
  }
  if (a === "progress") return { name: "progress" };
  if (a === "demos") {
    if ((b === "chord" || b === "strum") && c) return { name: "demos", focusKind: b, focusId: c };
    return { name: "demos" };
  }
  if (a === "tips") return { name: "tips" };
  if (a === "credits") return { name: "credits" };
  return { name: "missing" };
}

function navKey(route) {
  if (route.name === "today") return "today";
  if (route.name === "day") {
    const today = planSlotForDate(progress.startDate, new Date());
    const found = findSlot(route.week, route.day);
    if (
      found &&
      today &&
      found.weekIndex === today.weekIndex &&
      found.weekdayIndex === today.weekdayIndex &&
      today.weekIndex >= 0 &&
      today.weekIndex <= 3
    ) {
      return "today";
    }
    return "plan";
  }
  if (route.name === "plan") return "plan";
  if (route.name === "song" || route.name === "songs") return "songs";
  if (route.name === "chord" || route.name === "strum" || route.name === "drills") return "drills";
  if (route.name === "progress") return "progress";
  if (route.name === "demos") return "demos";
  if (route.name === "tips") return "tips";
  if (route.name === "credits") return "credits";
  return "";
}

function syncNav(route) {
  const key = navKey(route);
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (link.dataset.nav === key) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

function findSlot(weekNumber, daySlug) {
  const week = plan.weeks.find((item) => String(item.week) === String(weekNumber));
  if (!week) return null;
  const weekdayIndex = week.days.findIndex((day) => day.day.toLowerCase() === String(daySlug).toLowerCase());
  if (weekdayIndex < 0) return null;
  return { week, day: week.days[weekdayIndex], weekIndex: week.week - 1, weekdayIndex };
}

function dayHref(weekIndex, weekdayIndex) {
  const today = planSlotForDate(progress.startDate, new Date());
  if (
    today &&
    today.weekIndex === weekIndex &&
    today.weekdayIndex === weekdayIndex &&
    today.weekIndex >= 0 &&
    today.weekIndex <= 3
  ) {
    return "#/today";
  }
  const week = plan.weeks[weekIndex];
  const day = week.days[weekdayIndex];
  return `#/day/${week.week}/${day.day.toLowerCase()}`;
}

function externalLink(url, label) {
  const safe = /^https?:\/\//i.test(String(url || "")) ? esc(url) : "#";
  return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${esc(label)}<span class="sr-only"> (opens in a new tab)</span></a>`;
}

function flagHtml(flag) {
  if (!flag) return "";
  const desc = songs.chordsSourceFlags ? songs.chordsSourceFlags[flag] : "";
  return `<p class="source-flag">Chord source: <span class="flag-key" translate="no">${esc(flag)}</span> ${desc ? esc(desc) : ""}</p>`;
}

function flagLegend() {
  const flags = songs.chordsSourceFlags || {};
  const items = Object.entries(flags)
    .map(([key, desc]) => `<li><span class="flag-key" translate="no">${esc(key)}</span> ${esc(desc)}</li>`)
    .join("");
  return `<ul class="flag-legend">${items}</ul>`;
}

function startDateCard(open) {
  const monday = week1MondayIso(progress.startDate);
  const help = `Any date in a week selects that week as week 1. Week 1 starts Monday, ${formatLong(monday)}. Weeks run Monday through Sunday, and today opens on today's weekday.`;
  const field = `<div class="field">
      <label for="start-date">Start date</label>
      <input id="start-date" type="date" data-action="start-date" value="${esc(progress.startDate)}" required>
      <p class="help">${esc(help)}</p>
      <button type="button" class="btn btn-secondary" data-action="start-this-week">Use this week as week 1</button>
    </div>`;
  if (open) return `<section class="card"><h2>Start date</h2>${field}</section>`;
  return `<details class="card"><summary>Start date: ${esc(formatLong(progress.startDate))}</summary>${field}</details>`;
}

function timerBlock(key, seconds, label, withReset) {
  const readout = `<strong data-timer-readout="${esc(key)}" data-seconds="${seconds}">${formatMs(seconds * 1000)}</strong>`;
  const reset = withReset
    ? `<button type="button" class="btn btn-secondary" data-action="timer-reset" data-timer-key="${esc(key)}" data-seconds="${seconds}">Reset</button>`
    : "";
  const className = withReset ? "timer-readout" : "";
  const time = withReset
    ? `<p class="${className}" data-timer-readout="${esc(key)}" data-seconds="${seconds}">${formatMs(seconds * 1000)}</p>`
    : `<p>${esc(label)}: ${readout}</p>`;
  return `<div class="${withReset ? "" : "mini-timer"}" role="group" aria-label="${esc(label)}">
      ${withReset ? `<p class="timer-kicker">${esc(label)}</p>${time}` : time}
      <div class="row">
        <button type="button" class="btn ${withReset ? "" : "btn-secondary"}" data-action="timer-toggle" data-timer-key="${esc(key)}" data-seconds="${seconds}">Start</button>
        ${reset}
      </div>
    </div>`;
}

function metronomePanel({ startBpm = null, note = "", accent = null } = {}) {
  const setStart = startBpm
    ? `<button type="button" class="btn btn-secondary" data-action="bpm-set" data-bpm="${Number(startBpm)}">Set BPM to ${Number(startBpm)}</button>`
    : "";
  const accentBtn = accent
    ? `<button type="button" class="btn btn-secondary" data-action="accent-set" data-accent="${Number(accent)}">Use accent every ${Number(accent)}</button>`
    : "";
  const noteHtml = note ? `<p class="help">${esc(note)}</p>` : "";
  return `<div class="metro" role="group" aria-label="Metronome">
      <div class="beat" data-beat aria-hidden="true"></div>
      <div class="bpm-field">
        <label for="bpm-number">BPM</label>
        <input id="bpm-number" data-action="bpm" data-bpm-input type="number" inputmode="numeric" min="30" max="240" step="1" value="${metro.bpm}">
      </div>
      <input data-action="bpm" data-bpm-input type="range" min="30" max="240" step="1" value="${metro.bpm}" aria-label="BPM slider">
      <div class="row">
        <button type="button" class="btn" data-action="metro-toggle" data-metro-toggle aria-pressed="${metro.running ? "true" : "false"}">${metro.running ? "Stop metronome" : "Start metronome"}</button>
        ${setStart}
      </div>
      <div class="row">
        <button type="button" class="btn btn-secondary" data-action="bpm-step" data-step="4">Add 4 BPM</button>
        <button type="button" class="btn btn-secondary" data-action="bpm-step" data-step="-6">Drop 6 BPM</button>
      </div>
      <div class="bpm-field">
        <label for="accent-every">Accent every</label>
        <input id="accent-every" data-action="accent" type="number" inputmode="numeric" min="1" max="12" step="1" value="${metro.accentEvery}">
        <p class="help">clicks. Beat 1 is stronger.</p>
        ${accentBtn}
      </div>
      ${noteHtml}
    </div>`;
}

function scoreForm({ kind, id, date, label, unit, index }) {
  const all = logsFor(progress.logs, { id, kind });
  const dayLogs = all.filter((entry) => entry.date === date);
  const best = bestValue(all);
  const recent = dayLogs.slice(-6).map((entry) => String(entry.value)).join(", ");
  const fieldId = `score-${kind}-${id}-${date}-${index}`;
  const summary = best === null
    ? "No score saved yet."
    : `Best saved: ${best} ${unit}.${recent ? ` This day: ${recent}.` : ""}`;
  return `<form class="score-form" data-action="save-score" data-kind="${esc(kind)}" data-id="${esc(id)}" data-date="${esc(date)}">
      <label for="${esc(fieldId)}">${esc(label)}</label>
      <div class="row">
        <input id="${esc(fieldId)}" name="value" type="number" inputmode="numeric" min="0" max="500" required>
        <button type="submit" class="btn">Save score</button>
      </div>
      <p class="help">${esc(summary)}</p>
    </form>`;
}

function historyList(id, kind, unit) {
  const all = logsFor(progress.logs, { id, kind });
  if (!all.length) return `<p class="help">No score saved yet.</p>`;
  const items = all
    .slice(-8)
    .reverse()
    .map((entry) => `<li>${esc(formatShort(entry.date))}: ${entry.value} ${esc(unit)}</li>`)
    .join("");
  return `<p>Best saved: ${bestValue(all)} ${esc(unit)}.</p><ul>${items}</ul>`;
}

function drillAnchor(ex) {
  if (!ex.drillRef) return "";
  const pair = pairById(ex.drillRef);
  if (pair) {
    return `<p><a class="text-link" href="#/drills/chord/${esc(pair.id)}">Chord drill: ${esc(pair.chords.join(" to "))}</a></p>`;
  }
  const pattern = patternById(ex.drillRef);
  if (pattern) {
    return `<p><a class="text-link" href="#/drills/strum/${esc(pattern.id)}">Pattern: ${esc(pattern.name)}</a></p>`;
  }
  return `<p>Linked drill: ${esc(ex.drillRef)}</p>`;
}

function songAnchor(ex) {
  if (!ex.songRef) return "";
  const song = songById(ex.songRef);
  const title = song ? song.title : ex.songRef;
  return `<p><a class="text-link" href="#/songs/${esc(ex.songRef)}">Song: ${esc(title)}</a></p>`;
}

function exerciseCard(ex, index, iso) {
  const record = (progress.days[iso] && progress.days[iso].exercises[String(index)]) || { done: false };
  const typeLabel = TYPE_LABELS[ex.type] || ex.type || "";
  let score = "";
  const pair = ex.drillRef ? pairById(ex.drillRef) : null;
  const pattern = ex.drillRef ? patternById(ex.drillRef) : null;
  if (pair) {
    score = scoreForm({
      kind: "omc",
      id: pair.id,
      date: iso,
      label: "Clean changes",
      unit: "clean changes",
      index
    });
  } else if (pattern) {
    score = scoreForm({
      kind: "bpm",
      id: pattern.id,
      date: iso,
      label: "Top clean BPM",
      unit: "BPM",
      index
    });
  }
  const timers = [];
  if (ex.minutes > 0) timers.push(timerBlock(`ex:${iso}:${index}`, ex.minutes * 60, `${ex.minutes} min timer`, false));
  if (ex.type === "chord-change") timers.push(timerBlock(`omc:${iso}:${index}`, 60, "60 second round", false));
  return `<article class="card exercise${record.done ? " is-done" : ""}" id="ex-${index}">
      <h2>${esc(ex.name)}</h2>
      <p>${esc(String(ex.minutes))} min, ${esc(typeLabel)}</p>
      <p>${esc(ex.instructions || "")}</p>
      ${drillAnchor(ex)}
      ${songAnchor(ex)}
      ${score}
      ${timers.join("")}
      <button type="button" class="btn ${record.done ? "btn-done" : "btn-secondary"}" data-action="toggle-exercise" data-date="${esc(iso)}" data-index="${index}" aria-pressed="${record.done ? "true" : "false"}">${record.done ? "Done" : "Mark done"}</button>
    </article>`;
}

function dayNav(weekIndex, weekdayIndex) {
  const prevN = weekIndex * 7 + weekdayIndex - 1;
  const nextN = weekIndex * 7 + weekdayIndex + 1;
  const linkFor = (n) => {
    if (n < 0 || n > 27) return "";
    const w = Math.floor(n / 7);
    const d = n % 7;
    const day = plan.weeks[w].days[d];
    const label = n < weekIndex * 7 + weekdayIndex ? `Previous: ${day.day}` : `Next: ${day.day}`;
    return `<a class="btn btn-secondary" href="${dayHref(w, d)}">${esc(label)}</a>`;
  };
  return `<div class="row">${linkFor(prevN) || `<span class="help">Start of the plan</span>`}${linkFor(nextN) || `<span class="help">End of the plan</span>`}</div>`;
}

function dayInner(weekIndex, weekdayIndex, { heading, isToday }) {
  const week = plan.weeks[weekIndex];
  const day = week.days[weekdayIndex];
  const iso = slotIso(progress.startDate, weekIndex, weekdayIndex);
  const record = progress.days[iso] || { done: false, notes: "", exercises: {} };
  const dayNumber = weekIndex * 7 + weekdayIndex + 1;
  const kind = KIND_LABELS[day.kind] || day.kind;
  const jumps = day.exercises
    .map((ex, index) => {
      return `<li><a href="${dayHref(weekIndex, weekdayIndex)}" data-action="jump" data-target="ex-${index}">${esc(ex.name)} (${esc(String(ex.minutes))} min)</a></li>`;
    })
    .join("");
  const early = iso < progress.startDate
    ? `<p class="help">This date is before your start date. You can still practice it and mark it done.</p>`
    : "";
  const todayLink = isToday ? "" : `<p><a class="text-link" href="#/today">Jump to today</a></p>`;
  const seconds = Math.max(0, Number(day.totalMinutes) || 0) * 60;
  const session = seconds
    ? `<section class="card session-timer">${timerBlock(`session:${iso}`, seconds, "Session timer", true)}</section>`
    : "";
  return `<h1>${esc(heading)}</h1>
    <p class="lede">${esc(week.theme)}</p>
    <p>Week ${week.week} of 4, ${esc(day.day)}. Day ${dayNumber} of 28.</p>
    <p>${esc(day.focus)}. ${esc(kind)}. ${esc(String(day.totalMinutes))} min.</p>
    <p>${esc(formatLong(iso))}</p>
    ${early}
    ${todayLink}
    ${session}
    <p class="callout">${esc(plan.safety)}</p>
    <p><a class="text-link" href="#/plan/${week.week}">Week ${week.week} schedule</a></p>
    ${startDateCard(false)}
    <details class="card">
      <summary>Metronome</summary>
      ${metronomePanel({ note: drills.metronomeNote })}
    </details>
    <nav aria-label="Exercises in this session"><ol class="jump-list">${jumps}</ol></nav>
    ${day.exercises.map((ex, index) => exerciseCard(ex, index, iso)).join("")}
    <div class="card">
      <label for="day-notes">Notes for this day</label>
      <textarea id="day-notes" data-action="notes" data-date="${esc(iso)}" maxlength="8000">${esc(record.notes || "")}</textarea>
      <p class="help" data-saved-for="${esc(iso)}"></p>
    </div>
    <p data-day-state>${record.done ? "Day marked done." : "Day not marked done."}</p>
    <button type="button" class="btn ${record.done ? "btn-done" : ""}" data-action="toggle-day" data-date="${esc(iso)}" data-minutes="${esc(String(day.totalMinutes))}" data-slot="${week.week}-${esc(day.day.toLowerCase())}" aria-pressed="${record.done ? "true" : "false"}">${record.done ? "Day done" : "Mark day done"}</button>
    ${dayNav(weekIndex, weekdayIndex)}`;
}

function viewToday() {
  setTitle("Today");
  if (!isCalendarAligned(plan)) {
    return page(`<h1>Today</h1><p>The plan file is not a Monday-to-Sunday 4-week calendar, so today cannot be placed.</p>`);
  }
  const slot = planSlotForDate(progress.startDate, new Date());
  if (slot.weekIndex < 0) {
    const monday = week1MondayIso(progress.startDate);
    return page(`<h1>Today</h1>
      <p>Today is before week 1. Week 1 starts Monday, ${esc(formatLong(monday))}.</p>
      ${startDateCard(true)}
      <p><a class="text-link" href="#/plan/1">Preview week 1</a></p>
      <p><a class="text-link" href="#/drills">Practice drills anyway</a></p>`);
  }
  if (slot.weekIndex > 3) {
    const end = slotIso(progress.startDate, 3, 6);
    const weekday = WEEKDAYS[slot.weekdayIndex] || "day";
    const day = plan.weeks[3].days[slot.weekdayIndex];
    const href = day ? `#/day/4/${day.day.toLowerCase()}` : "#/plan/4";
    return page(`<h1>Today</h1>
      <p>The 4-week plan ended on ${esc(formatLong(end))}. Set a new start date to run it again. Your scores stay on this device.</p>
      ${startDateCard(true)}
      <p><a class="text-link" href="${href}">Open week 4 ${esc(weekday)} for a review session</a></p>
      <p><a class="text-link" href="#/drills">Keep drilling</a></p>
      <p><a class="text-link" href="#/plan/all">See the full plan</a></p>`);
  }
  return page(dayInner(slot.weekIndex, slot.weekdayIndex, { heading: "Today", isToday: true }));
}

function viewDay(route) {
  const found = findSlot(route.week, route.day);
  if (!found) {
    setTitle("Day");
    return page(`<h1>Day not found</h1><p><a href="#/plan">Back to the plan</a></p>`);
  }
  const today = planSlotForDate(progress.startDate, new Date());
  const isToday = Boolean(
    today &&
      today.weekIndex === found.weekIndex &&
      today.weekdayIndex === found.weekdayIndex &&
      today.weekIndex >= 0 &&
      today.weekIndex <= 3
  );
  setTitle(isToday ? "Today" : `${found.day.day}, week ${found.week.week}`);
  const heading = isToday ? "Today" : `Week ${found.week.week}, ${found.day.day}`;
  return page(dayInner(found.weekIndex, found.weekdayIndex, { heading, isToday }));
}

function rhythmList() {
  const items = (plan.weeklyRhythm || [])
    .map((item) => `<li><span>${esc(item.day)}</span> ${esc(KIND_LABELS[item.kind] || item.kind)}</li>`)
    .join("");
  return `<ul class="rhythm">${items}</ul>`;
}

function planIntro() {
  return `<p>${esc(plan.audience)}</p><p>${esc(plan.sessionLength)}</p>${rhythmList()}<p class="callout">${esc(plan.safety)}</p>`;
}

function weekTabs(active) {
  const weeks = plan.weeks
    .map((week) => {
      const current = String(week.week) === String(active);
      return `<a href="#/plan/${week.week}"${current ? ' aria-current="page"' : ""}>Week ${week.week}</a>`;
    })
    .join("");
  const allCurrent = active === "all" ? ' aria-current="page"' : "";
  return `<nav class="week-tabs" aria-label="Choose a week">${weeks}<a href="#/plan/all"${allCurrent}>All 4 weeks</a></nav>`;
}

function dayCard(week, day, weekIndex, weekdayIndex) {
  const iso = slotIso(progress.startDate, weekIndex, weekdayIndex);
  const done = Boolean(progress.days[iso] && progress.days[iso].done);
  const today = planSlotForDate(progress.startDate, new Date());
  const isToday = Boolean(today && today.iso === iso);
  const kind = KIND_LABELS[day.kind] || day.kind;
  return `<a class="day-card${done ? " is-done" : ""}${isToday ? " is-today" : ""}" href="${dayHref(weekIndex, weekdayIndex)}">
      <span class="day-name">${esc(day.day)}${isToday ? " (today)" : ""}</span>
      <span class="day-focus">${esc(day.focus)}</span>
      <span class="day-meta">${esc(String(day.totalMinutes))} min, ${esc(kind)}${done ? ", done" : ""}</span>
    </a>`;
}

function viewWeek(weekToken) {
  const current = planSlotForDate(progress.startDate, new Date());
  let weekNumber = Number(weekToken);
  if (!weekToken) {
    weekNumber = current && current.weekIndex >= 0 && current.weekIndex <= 3 ? current.weekIndex + 1 : 1;
  }
  const week = plan.weeks.find((item) => item.week === weekNumber) || plan.weeks[0];
  const weekIndex = week.week - 1;
  setTitle(`Week ${week.week}`);
  const cards = week.days.map((day, index) => dayCard(week, day, weekIndex, index)).join("");
  return page(`<h1>Week ${week.week}</h1>
    <p class="lede">${esc(week.theme)}</p>
    <p>${esc(week.goal)}</p>
    ${weekTabs(week.week)}
    ${planIntro()}
    <div class="day-grid">${cards}</div>`);
}

function viewAllWeeks() {
  setTitle("All 4 weeks");
  const blocks = plan.weeks
    .map((week, weekIndex) => {
      const cards = week.days.map((day, index) => dayCard(week, day, weekIndex, index)).join("");
      return `<section><h2>Week ${week.week}: ${esc(week.theme)}</h2><p>${esc(week.goal)}</p><div class="day-grid">${cards}</div></section>`;
    })
    .join("");
  return page(`<h1>${esc(plan.title)}</h1>${weekTabs("all")}${planIntro()}${blocks}`);
}

function statusSelect(song, { label = "Song status", help = true } = {}) {
  const current = progress.songs[song.id] || "";
  const options = [`<option value="">Not set</option>`]
    .concat(SONG_STATUSES.map((status) => `<option value="${status}"${current === status ? " selected" : ""}>${status}</option>`))
    .join("");
  return `<div class="field">
      <label for="status-${esc(song.id)}">${esc(label)}</label>
      <select id="status-${esc(song.id)}" data-action="song-status" data-song="${esc(song.id)}">${options}</select>
      ${help ? `<p class="help">learning, playable, or performance-ready.</p>` : ""}
    </div>`;
}

function chordById(id) {
  return ((chords && chords.chords) || []).find((chord) => chord.id === id) || null;
}

function chordByName(name) {
  return ((chords && chords.chords) || []).find((chord) => chord.name === name) || null;
}

function chordIdsForLabel(label) {
  const direct = chordByName(String(label).trim());
  if (direct) return [direct.id];
  const known = {
    "E7 (some versions)": ["e7"],
    "E (or E7)": ["e", "e7"],
    "D, Dm or Dmaj7 (charts differ)": ["d", "dm", "dmaj7"],
    "E4 (Esus4)": ["esus4"]
  };
  return known[label] || [];
}

function fretSummary(chord) {
  const strings = (chords && chords.strings) || ["G", "C", "E", "A"];
  const words = { 1: "index", 2: "middle", 3: "ring", 4: "pinky" };
  return chord.frets.map((fret, index) => {
    if (fret === 0) return `${strings[index]} open`;
    return `${strings[index]} fret ${fret}, finger ${chord.fingers[index]} (${words[chord.fingers[index]] || ""})`;
  }).join(". ");
}

function videoBlock(kind, id, label) {
  const base = `media/demos/${kind}-${id}`;
  return `<video class="demo-video" controls playsinline preload="none" poster="${base}.jpg" aria-label="Demo of ${esc(label)}"><source src="${base}.mp4" type="video/mp4">This browser cannot play the video.</video>`;
}

function demoDetails(kind, id, label) {
  const chord = kind === "chord" ? chordById(id) : null;
  const summary = chord ? `<p class="help">${esc(fretSummary(chord))}</p>` : "";
  return `<details class="demo-fold"><summary>Play ${esc(label)} demo</summary>${summary}${videoBlock(kind, id, label)}</details>`;
}

function chordList(labels) {
  if (!labels || !labels.length) return `<p>Chords: none listed</p>`;
  const items = labels.map((label) => {
    const plays = chordIdsForLabel(label).map((id) => {
      const chord = chordById(id);
      return chord ? demoDetails("chord", chord.id, chord.name) : "";
    }).join("");
    return `<li class="chord-chip"><span class="chord-name">${esc(label)}</span>${plays}</li>`;
  }).join("");
  return `<ul class="chord-list">${items}</ul>`;
}

function strumLine(song) {
  const note = song.strumNote ? `<p>${esc(song.strumNote)}</p>` : "";
  if (!song.strum) return `<h3>Strum</h3><p>Not listed</p>${note}`;
  const pattern = patternById(song.strum);
  const name = pattern
    ? `<a href="#/drills/strum/${esc(pattern.id)}">${esc(pattern.name)}</a>`
    : esc(song.strum);
  return `<h3>Strum</h3><p>${name}</p>${note}`;
}

function songArticle(song, heading) {
  const title = heading ? `<h1>${esc(song.title)}</h1>` : `<h2>${esc(song.title)}</h2>`;
  const chordBlock = chordList(song.chords);
  const alt = song.altSource ? `<p>Also: ${externalLink(song.altSource.url, song.altSource.label)}</p>` : "";
  const sourceNote = song.sourceNote ? `<p>${esc(song.sourceNote)}</p>` : "";
  const @mysteriouskat = song.@mysteriouskatNote ? `<p>${esc(song.@mysteriouskatNote)}</p>` : "";
  const favorite = song.favorite ? `<p class="pill">Favorite</p>` : "";
  const source = song.source ? `<p>Source: ${externalLink(song.source.url, song.source.label)}</p>` : "";
  return `<article class="card song-card"${heading ? ' data-jump tabindex="-1"' : ""}>
      ${title}
      ${favorite}
      <p>${esc(song.artist || "")}</p>
      <p>Key: ${song.key ? esc(song.key) : "not listed"}</p>
      <p>Difficulty: ${esc(song.difficulty || "")}</p>
      ${flagHtml(song.chordsFlag)}
      <h3>Chords</h3>
      ${chordBlock}
      ${strumLine(song)}
      <h3>Why it fits</h3>
      <p>${esc(song.reason || "")}</p>
      ${source}
      ${alt}
      ${sourceNote}
      ${@mysteriouskat}
      ${statusSelect(song)}
    </article>`;
}

function viewSongs() {
  setTitle("Songs");
  const jumps = allSongs().map((song) => `<a href="#/songs/${esc(song.id)}">${esc(song.title)}</a>`).join("");
  return page(`<h1>Songs</h1>
    <p>${esc(songs.note || "")}</p>
    ${flagLegend()}
    <nav class="jumps" aria-label="Jump to a song">${jumps}</nav>
    <h2>Favorites</h2>
    ${songs.favorites.map((song) => songArticle(song, false)).join("")}
    <h2>Similar songs</h2>
    ${songs.similar.map((song) => songArticle(song, false)).join("")}`);
}

function viewSong(id) {
  const song = songById(id);
  if (!song) {
    setTitle("Song");
    return page(`<h1>Song not found</h1><p><a href="#/songs">All songs</a></p>`);
  }
  setTitle(song.title);
  return page(`<p><a class="text-link" href="#/songs">All songs</a></p>${songArticle(song, true)}`);
}

function defaultAccent(pattern) {
  const signature = pattern.timeSignature || "";
  if (signature.startsWith("6/8")) return 2;
  if (signature.startsWith("3/4")) return 3;
  return 4;
}

function viewDrills() {
  setTitle("Drills");
  const pairs = drills.chordChangeDrill.pairs
    .map((pair) => {
      const targets = [1, 2, 3, 4]
        .map((week) => {
          const value = pair.targets[`week${week}`];
          return `W${week} ${value === null || value === undefined ? "no target" : value}`;
        })
        .join(", ");
      return `<a class="drill-card" href="#/drills/chord/${esc(pair.id)}">
          <span class="day-name">${esc(pair.chords.join(" to "))}</span>
          <span class="day-meta">${esc(pair.level)}</span>
          <span class="day-focus">${esc(targets)}</span>
        </a>`;
    })
    .join("");
  const patterns = drills.strumPatterns
    .map((pattern) => {
      return `<a class="drill-card" href="#/drills/strum/${esc(pattern.id)}">
          <span class="day-name">${esc(pattern.name)}</span>
          <span class="day-meta">${esc(pattern.level)}, ${esc(pattern.timeSignature)}</span>
          <span class="pattern">${esc(pattern.pattern)}</span>
          <span class="day-focus">Start ${esc(String(pattern.bpm.start))} BPM, goal ${esc(String(pattern.bpm.goal))} BPM</span>
        </a>`;
    })
    .join("");
  return page(`<h1>Drills</h1>
    <p class="callout">${esc(drills.note || "")}</p>
    <section class="card">
      <h2>Metronome</h2>
      ${metronomePanel({ note: drills.metronomeNote })}
    </section>
    <p><a class="text-link" href="#/demos">Chord and strum demos</a></p>
    <h2>Chord changes</h2>
    <p>${esc(drills.chordChangeDrill.howTo)}</p>
    <div class="day-grid">${pairs}</div>
    <h2>Strum and fingerpicking</h2>
    <div class="day-grid">${patterns}</div>`);
}

function viewChord(id) {
  const pair = pairById(id);
  if (!pair) {
    setTitle("Drill");
    return page(`<h1>Drill not found</h1><p><a href="#/drills">All drills</a></p>`);
  }
  setTitle(pair.chords.join(" to "));
  const rows = [1, 2, 3, 4]
    .map((week) => {
      const target = pair.targets[`week${week}`];
      const text = target === null || target === undefined ? "no target" : String(target);
      return `<tr><th scope="row">Week ${week}</th><td>${esc(text)}</td></tr>`;
    })
    .join("");
  const today = isoDate(new Date());
  return page(`<p><a class="text-link" href="#/drills">All drills</a></p>
    <article class="card">
      <h1>${esc(pair.chords.join(" to "))}</h1>
      <p>Level: ${esc(pair.level)}</p>
      <p>${esc(pair.tip)}</p>
      <p>${esc(drills.chordChangeDrill.howTo)}</p>
      ${pair.chords.map((name) => {
        const chord = chordByName(name);
        return chord ? demoDetails("chord", chord.id, chord.name) : "";
      }).join("")}
      <table>
        <caption>One-minute change targets</caption>
        <thead><tr><th scope="col">Week</th><th scope="col">Target</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${timerBlock(`omc-drill:${pair.id}`, 60, "60 second round", false)}
      ${scoreForm({ kind: "omc", id: pair.id, date: today, label: "Clean changes", unit: "clean changes", index: "drill" })}
      ${historyList(pair.id, "omc", "clean changes")}
    </article>`);
}

function viewStrum(id) {
  const pattern = patternById(id);
  if (!pattern) {
    setTitle("Pattern");
    return page(`<h1>Pattern not found</h1><p><a href="#/drills">All drills</a></p>`);
  }
  setTitle(pattern.name);
  const note = pattern.bpmNote ? `<p>${esc(pattern.bpmNote)}</p>` : "";
  const today = isoDate(new Date());
  const accent = defaultAccent(pattern);
  return page(`<p><a class="text-link" href="#/drills">All drills</a></p>
    <article class="card">
      <h1>${esc(pattern.name)}</h1>
      <p>Level: ${esc(pattern.level)}</p>
      <p>Time: ${esc(pattern.timeSignature)}</p>
      <p class="pattern">${esc(pattern.pattern)}</p>
      ${demoDetails("strum", pattern.id, pattern.name)}
      <p>${esc(pattern.instructions)}</p>
      <p>Start BPM: ${esc(String(pattern.bpm.start))}. Goal BPM: ${esc(String(pattern.bpm.goal))}.</p>
      ${note}
      <p class="help">Suggested accent every ${accent} clicks for this ${esc(pattern.timeSignature)} pattern.</p>
      ${metronomePanel({ startBpm: pattern.bpm.start, accent })}
      ${timerBlock(`clean:${pattern.id}`, 120, "Two clean minutes", false)}
      ${scoreForm({ kind: "bpm", id: pattern.id, date: today, label: "Top clean BPM", unit: "BPM", index: "drill" })}
      ${historyList(pattern.id, "bpm", "BPM")}
    </article>`);
}

function heatmap() {
  const rows = plan.weeks
    .map((week, weekIndex) => {
      const cells = week.days
        .map((day, weekdayIndex) => {
          const iso = slotIso(progress.startDate, weekIndex, weekdayIndex);
          const done = Boolean(progress.days[iso] && progress.days[iso].done);
          const today = planSlotForDate(progress.startDate, new Date());
          const isToday = Boolean(today && today.iso === iso);
          const letter = day.day.slice(0, 1);
          const label = `${day.day}, week ${week.week}${done ? ", done" : ", not done"}${isToday ? ", today" : ""}`;
          const marks = `${done ? `<span class="heat-mark" aria-hidden="true">done</span>` : ""}${isToday ? `<span class="heat-mark" aria-hidden="true">today</span>` : ""}`;
          return `<a class="heat-cell${done ? " is-done" : ""}${isToday ? " is-today" : ""}" href="${dayHref(weekIndex, weekdayIndex)}" aria-label="${esc(label)}"><span aria-hidden="true">${esc(letter)}</span>${marks}</a>`;
        })
        .join("");
      return `<div class="heat-row"><span class="heat-label">W${week.week}</span>${cells}</div>`;
    })
    .join("");
  return `<div class="heat">${rows}</div><p class="help">Each letter is a weekday, Monday through Sunday. A cell says done when you marked that day, and today on the current date.</p>`;
}

function minutesChart(points) {
  const max = Math.max(10, ...points.map((point) => point.minutes));
  const barW = 10;
  const gap = 4;
  const height = 140;
  const width = Math.max(1, points.length * (barW + gap));
  const bars = points
    .map((point, index) => {
      const h = point.minutes === 0 ? 3 : Math.max(4, Math.round((point.minutes / max) * (height - 18)));
      const x = index * (barW + gap);
      const y = height - h;
      const fill = point.minutes === 0 ? "#e0d3c0" : "#6f2c12";
      return `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="2" fill="${fill}"><title>${esc(point.date)}: ${point.minutes} min</title></rect>`;
    })
    .join("");
  return `<div class="chart-scroll"><svg class="chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${bars}</svg></div>`;
}

function scoreChart(logs, goal) {
  const height = 160;
  const padX = 16;
  const padY = 18;
  const width = Math.max(280, logs.length * 28);
  const max = Math.max(goal || 0, ...logs.map((entry) => entry.value), 1);
  const coords = logs.map((entry, index) => {
    const x = logs.length === 1 ? width / 2 : padX + (index * (width - padX * 2)) / (logs.length - 1);
    const y = height - padY - (entry.value / max) * (height - padY * 2);
    return { x, y, entry };
  });
  const path = coords.map((coord, index) => `${index === 0 ? "M" : "L"} ${coord.x.toFixed(1)} ${coord.y.toFixed(1)}`).join(" ");
  const dots = coords
    .map((coord) => `<circle cx="${coord.x.toFixed(1)}" cy="${coord.y.toFixed(1)}" r="4" fill="#6f2c12"><title>${esc(coord.entry.date)}: ${coord.entry.value}</title></circle>`)
    .join("");
  let goalLine = "";
  if (goal) {
    const y = height - padY - (goal / max) * (height - padY * 2);
    goalLine = `<line x1="0" x2="${width}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#14532d" stroke-dasharray="4 4" stroke-width="2"></line>`;
  }
  return `<div class="chart-scroll"><svg class="chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true"><path d="${path}" fill="none" stroke="#6f2c12" stroke-width="2"></path>${goalLine}${dots}</svg></div>`;
}

function activeChart() {
  const pairIds = drills.chordChangeDrill.pairs.map((pair) => pair.id);
  const patternIds = drills.strumPatterns.map((pattern) => pattern.id);
  const ids = pairIds.concat(patternIds);
  const id = ids.includes(prefs.chartId) ? prefs.chartId : ids[0];
  const pair = pairById(id);
  if (pair) {
    const goal = pair.targets ? pair.targets.week4 : null;
    return {
      id,
      kind: "omc",
      goal: typeof goal === "number" ? goal : null,
      unit: "clean changes",
      name: pair.chords.join(" to "),
      goalLabel: typeof goal === "number" ? `Week 4 target: ${goal} clean changes.` : ""
    };
  }
  const pattern = patternById(id);
  return {
    id,
    kind: "bpm",
    goal: pattern && pattern.bpm ? pattern.bpm.goal : null,
    unit: "BPM",
    name: pattern ? pattern.name : id,
    goalLabel: pattern && pattern.bpm ? `Goal BPM: ${pattern.bpm.goal}.` : ""
  };
}

function chartSelect(selected) {
  const pairs = drills.chordChangeDrill.pairs
    .map((pair) => `<option value="${esc(pair.id)}"${pair.id === selected ? " selected" : ""}>${esc(pair.chords.join(" to "))}</option>`)
    .join("");
  const patterns = drills.strumPatterns
    .map((pattern) => `<option value="${esc(pattern.id)}"${pattern.id === selected ? " selected" : ""}>${esc(pattern.name)}</option>`)
    .join("");
  return `<div class="field">
      <label for="chart-drill">Show scores for</label>
      <select id="chart-drill" data-action="chart-id">
        <optgroup label="Chord changes">${pairs}</optgroup>
        <optgroup label="Strum and fingerpicking">${patterns}</optgroup>
      </select>
    </div>`;
}

function drillName(id) {
  const pair = pairById(id);
  if (pair) return pair.chords.join(" to ");
  const pattern = patternById(id);
  if (pattern) return pattern.name;
  return id;
}

function recentScoreList() {
  const logs = progress.logs.slice(-8).reverse();
  if (!logs.length) return "<p>No scores saved yet.</p>";
  const items = logs
    .map((entry) => {
      const unit = entry.kind === "omc" ? "clean changes" : "BPM";
      return `<li>${esc(formatShort(entry.date))}: ${esc(drillName(entry.id))}, ${entry.value} ${esc(unit)}</li>`;
    })
    .join("");
  return `<ul>${items}</ul>`;
}

function streakText(count) {
  if (count === 0) return "No streak yet";
  if (count === 1) return "1 day in a row";
  return `${count} days in a row`;
}

function viewProgress() {
  setTitle("Progress");
  const todayIso = isoDate(new Date());
  const streak = currentStreak(progress.days, todayIso);
  const doneCount = Object.values(progress.days).filter((day) => day.done).length;
  const series = minutesSeries(progress.days, progress.startDate, todayIso, 42);
  const practiced = series.points.filter((point) => point.minutes > 0);
  const minuteRows = practiced
    .map((point) => `<tr><th scope="row">${esc(formatShort(point.date))}</th><td>${point.minutes} min</td></tr>`)
    .join("");
  const chart = activeChart();
  const scoreLogs = logsFor(progress.logs, { id: chart.id, kind: chart.kind });
  const scoreItems = scoreLogs
    .slice(-8)
    .reverse()
    .map((entry) => `<li>${esc(formatShort(entry.date))}: ${entry.value} ${esc(chart.unit)}</li>`)
    .join("");
  const songBlocks = [
    ["Favorites", songs.favorites],
    ["Similar songs", songs.similar]
  ]
    .map(([title, list]) => `<h3>${esc(title)}</h3>${list.map((song) => statusSelect(song, { label: song.title, help: false })).join("")}`)
    .join("");
  const minutesBody = series.points.length
    ? `${series.truncated ? `<p class="help">Showing the last 42 days.</p>` : ""}
       <p>Days marked done in this window: ${practiced.length}. Minutes on those days: ${practiced.reduce((sum, point) => sum + point.minutes, 0)}.</p>
       ${minutesChart(series.points)}
       <p class="help">Tall bars are minutes on days you marked done. Short pale bars are days with nothing marked done.</p>
       ${minuteRows ? `<table><caption>Days you marked done</caption><thead><tr><th scope="col">Date</th><th scope="col">Minutes</th></tr></thead><tbody>${minuteRows}</tbody></table>` : `<p>No finished days in this window yet.</p>`}`
    : `<p>The chart starts when your plan does. Mark a day done and it will show up here.</p>`;
  const scoreBody = scoreLogs.length
    ? `${scoreChart(scoreLogs, chart.goal)}
       <p>${esc(chart.goalLabel)} ${chart.goal ? "The dashed line is that goal." : ""}</p>
       <p>Highest saved: ${bestValue(scoreLogs)} ${esc(chart.unit)}.</p>
       <ul>${scoreItems}</ul>`
    : `<p>No scores saved for this drill yet. Log a one-minute change or a BPM on a practice day or on the drill page.</p>`;
  return page(`<h1>Progress</h1>
    <div class="stats">
      <p class="stat"><strong>${esc(streakText(streak))}</strong> <span>Streak</span></p>
      <p class="stat"><strong>${doneCount}</strong> <span>${doneCount === 1 ? "day marked done" : "days marked done"}</span></p>
      <p class="stat"><strong>${progress.logs.length}</strong> <span>${progress.logs.length === 1 ? "score saved" : "scores saved"}</span></p>
    </div>
    <p class="help">A streak is calendar days in a row that you marked done, including light days and review days. If today is not done yet, yesterday still counts.</p>
    <h2>Plan checklist</h2>
    ${heatmap()}
    <h2>Minutes over time</h2>
    ${minutesBody}
    <h2>Recent scores</h2>
    ${recentScoreList()}
    <h2>Scores over time</h2>
    ${chartSelect(chart.id)}
    <h3>${esc(chart.name)}</h3>
    ${scoreBody}
    <h2>Song status</h2>
    <p class="help">learning, playable, or performance-ready.</p>
    ${songBlocks}
    ${startDateCard(true)}
    <section class="card">
      <h2>Your data</h2>
      <p>Progress stays in this browser. Nothing is uploaded.</p>
      <div class="row"><button type="button" class="btn" data-action="export">Export JSON</button></div>
      <div class="field">
        <label for="import-file">Import progress file</label>
        <input id="import-file" data-action="import-file" type="file" accept="application/json,.json">
      </div>
      <button type="button" class="btn btn-danger" data-action="reset">Reset progress</button>
    </section>`);
}

function viewDemos(focus) {
  setTitle("Demos");
  const note = chords && chords.note ? `<p>${esc(chords.note)}</p>` : "";
  const chordCards = ((chords && chords.chords) || []).map((chord) => {
    const jump = focus && focus.kind === "chord" && focus.id === chord.id;
    return `<article class="card" id="demo-chord-${esc(chord.id)}"${jump ? ' data-jump tabindex="-1"' : ""}>
      <h2>${esc(chord.name)}</h2>
      <p>${esc(fretSummary(chord))}</p>
      ${videoBlock("chord", chord.id, chord.name)}
    </article>`;
  }).join("");
  const strumCards = drills.strumPatterns.map((pattern) => {
    const jump = focus && focus.kind === "strum" && focus.id === pattern.id;
    return `<article class="card" id="demo-strum-${esc(pattern.id)}"${jump ? ' data-jump tabindex="-1"' : ""}>
      <h2>${esc(pattern.name)}</h2>
      <p class="pattern">${esc(pattern.pattern)}</p>
      ${videoBlock("strum", pattern.id, pattern.name)}
    </article>`;
  }).join("");
  return page(`<h1>Demos</h1>
    ${note}
    <h2>Chords</h2>
    ${chordCards}
    <h2>Strums and fingerpicking</h2>
    ${strumCards}`);
}

function viewTips() {
  setTitle("Tips");
  return page(`<article class="prose">${renderMarkdown(tips)}</article>`);
}

function dedicationMessage() {
  const message = dedication && typeof dedication.message === "string" ? dedication.message.trim() : "";
  return message;
}

function viewCredits() {
  setTitle("About");
  const message = dedicationMessage();
  const dedicationBlock = message
    ? `<p class="dedication">${esc(message)}</p>`
    : "";
  const callout = `<p class="callout">Inspired by <strong>@mysteriouskat</strong>, X handle <strong>@mysteriouskat</strong>. This app and plan are an independent, fan-made practice aid. It is not made by, approved by, or affiliated with @mysteriouskat.</p>`;
  return page(`<article class="prose">${dedicationBlock}${callout}${renderMarkdown(credits)}</article>`);
}

function view(route) {
  switch (route.name) {
    case "today":
      return viewToday();
    case "day":
      return viewDay(route);
    case "plan":
      return route.full ? viewAllWeeks() : viewWeek(route.week);
    case "songs":
      return viewSongs();
    case "song":
      return viewSong(route.id);
    case "drills":
      return viewDrills();
    case "chord":
      return viewChord(route.id);
    case "strum":
      return viewStrum(route.id);
    case "progress":
      return viewProgress();
    case "demos":
      return viewDemos(route.focusKind ? { kind: route.focusKind, id: route.focusId } : null);
    case "tips":
      return viewTips();
    case "credits":
      return viewCredits();
    default:
      setTitle("Not found");
      return page(`<h1>Page not found</h1><p><a href="#/today">Go to today</a></p>`);
  }
}

function render({ routeChange = false } = {}) {
  const route = parseRoute();
  const y = routeChange ? 0 : window.scrollY;
  const details = routeChange ? null : [...main.querySelectorAll("details")].map((node) => node.open);
  let html = "";
  try {
    html = view(route);
  } catch (error) {
    console.error(error);
    setTitle("Ukulele practice");
    html = page(`<h1>Something went wrong</h1><p>Reload the page. Your saved progress was not deleted by this error.</p>`);
  }
  main.innerHTML = html;
  if (details) {
    const nodes = [...main.querySelectorAll("details")];
    details.forEach((open, index) => {
      if (nodes[index]) nodes[index].open = open;
    });
  }
  syncNav(route);
  updateTimerDom();
  syncMetro();
  window.scrollTo(0, y);
  if (routeChange) {
    const jump = main.querySelector("[data-jump]");
    const h1 = main.querySelector("h1");
    if (jump) jump.focus({ preventScroll: true });
    else if (h1) {
      h1.tabIndex = -1;
      h1.focus({ preventScroll: true });
    }
  }
}

function ensureCtx() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) throw new Error("no audio");
  if (!audioCtx) audioCtx = new AudioContext();
  if (audioCtx.state === "suspended") return audioCtx.resume();
  return Promise.resolve();
}

function scheduleClick(time, accent) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(accent ? 990 : 740, time);
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.22, time + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(time);
  osc.stop(time + 0.07);
}

function flashBeat(accent) {
  if (!metro.running) return;
  const el = document.querySelector("[data-beat]");
  if (!el) return;
  el.classList.remove("is-on", "is-accent");
  void el.offsetWidth;
  el.classList.add("is-on");
  if (accent) el.classList.add("is-accent");
}

function metroLoop() {
  if (!metro.running || !audioCtx) return;
  const horizon = audioCtx.currentTime + 0.25;
  const interval = 60 / Math.max(30, metro.bpm);
  while (metro.nextTime < horizon) {
    const accent = metro.beat % Math.max(1, metro.accentEvery) === 0;
    scheduleClick(metro.nextTime, accent);
    const delay = Math.max(0, (metro.nextTime - audioCtx.currentTime) * 1000);
    window.setTimeout(() => flashBeat(accent), delay);
    metro.beat += 1;
    metro.nextTime += interval;
  }
  metro.timer = window.setTimeout(metroLoop, 60);
}

function startMetro() {
  if (metro.running) return;
  metro.running = true;
  metro.nextTime = audioCtx.currentTime + 0.05;
  metro.beat = 0;
  metroLoop();
  syncMetro();
  setStatus("Metronome on.");
}

function stopMetro() {
  metro.running = false;
  if (metro.timer) window.clearTimeout(metro.timer);
  metro.timer = null;
  document.querySelectorAll("[data-beat]").forEach((el) => el.classList.remove("is-on", "is-accent"));
  syncMetro();
}

function syncMetro() {
  document.querySelectorAll("[data-metro-toggle]").forEach((button) => {
    button.textContent = metro.running ? "Stop metronome" : "Start metronome";
    button.setAttribute("aria-pressed", metro.running ? "true" : "false");
  });
  syncBusy();
}

function beep() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  [0, 0.18].forEach((offset, index) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = index === 0 ? 660 : 880;
    gain.gain.setValueAtTime(0.0001, now + offset);
    gain.gain.exponentialRampToValueAtTime(0.28, now + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.16);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now + offset);
    osc.stop(now + offset + 0.17);
  });
}

function pauseTimer() {
  if (!clock.running) return;
  const now = Date.now();
  clock.remaining -= now - clock.last;
  if (clock.remaining < 0) clock.remaining = 0;
  clock.running = false;
  if (clock.timer) window.clearTimeout(clock.timer);
  clock.timer = null;
  updateTimerDom();
}

function tick() {
  if (!clock.running) return;
  const now = Date.now();
  clock.remaining -= now - clock.last;
  clock.last = now;
  if (clock.remaining <= 0) {
    clock.remaining = 0;
    clock.running = false;
    if (clock.timer) window.clearTimeout(clock.timer);
    clock.timer = null;
    updateTimerDom();
    beep();
    setStatus("Timer finished.");
    return;
  }
  updateTimerDom();
  clock.timer = window.setTimeout(tick, 200);
}

function resumeTimer() {
  clock.running = true;
  clock.last = Date.now();
  tick();
  setStatus("Timer started.");
}

function onTimerToggle(key, seconds) {
  const ms = seconds * 1000;
  if (!key || !Number.isFinite(ms) || ms <= 0) return;
  if (clock.key === key && clock.running) {
    pauseTimer();
    setStatus("Timer paused.");
    return;
  }
  if (clock.key !== key || clock.remaining <= 0) {
    clock.key = key;
    clock.duration = ms;
    clock.remaining = ms;
  }
  resumeTimer();
}

function onTimerReset(key, seconds) {
  if (clock.timer) window.clearTimeout(clock.timer);
  clock.timer = null;
  clock.running = false;
  clock.key = key;
  clock.duration = Math.max(0, seconds) * 1000;
  clock.remaining = clock.duration;
  updateTimerDom();
}

function updateTimerDom() {
  document.querySelectorAll("[data-timer-readout]").forEach((el) => {
    const key = el.dataset.timerReadout;
    const seconds = Number(el.dataset.seconds);
    let ms = seconds * 1000;
    if (clock.key === key) ms = clock.remaining;
    el.textContent = formatMs(ms);
  });
  document.querySelectorAll("[data-action='timer-toggle']").forEach((button) => {
    const key = button.dataset.timerKey;
    if (clock.key === key && clock.running) button.textContent = "Pause";
    else if (clock.key === key && clock.remaining > 0 && clock.remaining < clock.duration) button.textContent = "Resume";
    else if (clock.key === key && clock.remaining <= 0 && clock.duration > 0) button.textContent = "Restart";
    else button.textContent = "Start";
  });
  syncBusy();
}

function syncBusy() {
  const metroRow = document.getElementById("now-metro");
  const timerRow = document.getElementById("now-timer");
  const wrap = document.getElementById("now-playing");
  const metroText = document.getElementById("now-metro-text");
  const timerText = document.getElementById("now-timer-text");
  if (metroText) metroText.textContent = `Metronome ${metro.bpm} BPM`;
  const timerActive = Boolean(clock.key && (clock.running || (clock.remaining > 0 && clock.remaining < clock.duration)));
  if (timerText) timerText.textContent = timerActive ? `Timer ${formatMs(clock.remaining)}` : "Timer";
  if (metroRow) metroRow.hidden = !metro.running;
  if (timerRow) timerRow.hidden = !timerActive;
  if (wrap) wrap.hidden = !(metro.running || timerActive);
  document.body.classList.toggle("is-busy", Boolean(metro.running || timerActive));
}

function setBpm(value, force) {
  metro.bpm = clamp(value, 30, 240, metro.bpm);
  prefs.bpm = metro.bpm;
  savePrefs();
  document.querySelectorAll("[data-bpm-input]").forEach((input) => {
    if (force || document.activeElement !== input) input.value = String(metro.bpm);
  });
  syncBusy();
}

function setAccent(value, force) {
  metro.accentEvery = clamp(value, 1, 12, metro.accentEvery);
  prefs.accentEvery = metro.accentEvery;
  savePrefs();
  const input = document.getElementById("accent-every");
  if (input && (force || document.activeElement !== input)) input.value = String(metro.accentEvery);
}

function toggleExercise(button) {
  const iso = button.dataset.date;
  const index = button.dataset.index;
  if (!parseIso(iso) || !/^\d+$/.test(index)) return;
  const record = ensureDay(iso);
  if (!record.exercises[index]) record.exercises[index] = { done: false };
  record.exercises[index].done = !record.exercises[index].done;
  save();
  const done = record.exercises[index].done;
  button.setAttribute("aria-pressed", done ? "true" : "false");
  button.textContent = done ? "Done" : "Mark done";
  button.classList.toggle("btn-done", done);
  button.classList.toggle("btn-secondary", !done);
  const card = button.closest(".exercise");
  if (card) card.classList.toggle("is-done", done);
  setStatus(done ? "Marked done." : "Marked not done.");
}

function toggleDay(button) {
  const iso = button.dataset.date;
  if (!parseIso(iso)) return;
  const minutes = Number(button.dataset.minutes) || 0;
  const slot = button.dataset.slot || "";
  const record = ensureDay(iso, minutes, slot);
  record.done = !record.done;
  record.slot = slot;
  if (record.done) record.minutes = minutes;
  save();
  const done = record.done;
  button.setAttribute("aria-pressed", done ? "true" : "false");
  button.textContent = done ? "Day done" : "Mark day done";
  button.classList.toggle("btn-done", done);
  const state = document.querySelector("[data-day-state]");
  if (state) state.textContent = done ? "Day marked done." : "Day not marked done.";
  setStatus(done ? "Day marked done." : "Day marked not done.");
}

function saveScore(form) {
  const value = cleanCount(new FormData(form).get("value"));
  if (value === null) {
    setStatus("Enter a number from 0 to 500.");
    return;
  }
  const kind = form.dataset.kind;
  const id = form.dataset.id;
  const date = form.dataset.date;
  if ((kind !== "omc" && kind !== "bpm") || !/^[a-z0-9-]{1,80}$/.test(id || "") || !parseIso(date)) {
    setStatus("That score could not be saved.");
    return;
  }
  progress.logs.push({ t: new Date().toISOString(), date, kind, id, value });
  if (progress.logs.length > 1000) progress.logs.splice(0, progress.logs.length - 1000);
  save();
  setStatus("Score saved on this device.");
  render();
}

function exportProgress() {
  const payload = serializeExport(progress, new Date().toISOString());
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ukulele-practice-progress-${isoDate(new Date())}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  setStatus("Progress file downloaded.");
}

function readImport(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try {
      data = JSON.parse(String(reader.result));
    } catch (error) {
      setStatus("That file is not valid JSON.");
      return;
    }
    const result = parseImport(data, new Date());
    if (!result.ok) {
      setStatus(result.error);
      return;
    }
    openModal({
      title: "Replace saved progress?",
      body: "This replaces days, notes, scores, song status, and the start date on this device with the file you chose.",
      okLabel: "Replace progress",
      danger: true,
      onOk: () => {
        progress = result.progress;
        forceSave();
        setStatus("Progress replaced from your file.");
        render({ routeChange: true });
      }
    });
  };
  reader.readAsText(file);
}

function openModal({ title, body, okLabel, danger, onOk }) {
  const dialog = document.getElementById("modal");
  document.getElementById("modal-title").textContent = title;
  document.getElementById("modal-body").textContent = body;
  const ok = document.getElementById("modal-ok");
  ok.textContent = okLabel;
  ok.className = danger ? "btn btn-danger" : "btn";
  modalCallback = onOk;
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
    document.getElementById("modal-cancel").focus();
  } else if (window.confirm(`${title} ${body}`)) {
    modalCallback = null;
    onOk();
  }
}

function onClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button || !main.contains(button)) return;
  const action = button.dataset.action;
  if (action === "reload") {
    location.reload();
    return;
  }
  if (!ready) return;
  if (action === "jump") {
    const el = document.getElementById(button.dataset.target || "");
    if (el) {
      event.preventDefault();
      el.scrollIntoView({ block: "start" });
      el.tabIndex = -1;
      el.focus();
    }
    return;
  }
  if (action === "metro-toggle") {
    let pending;
    try {
      pending = ensureCtx();
    } catch (error) {
      setStatus("This browser has no metronome audio.");
      return;
    }
    pending.then(() => {
      if (metro.running) {
        stopMetro();
        setStatus("Metronome off.");
      } else startMetro();
    }).catch(() => setStatus("This browser blocked audio. Tap the metronome again."));
    return;
  }
  if (action === "timer-toggle") {
    try { ensureCtx(); } catch (error) { /* The countdown still runs. */ }
    onTimerToggle(button.dataset.timerKey, Number(button.dataset.seconds));
    return;
  }
  if (action === "timer-reset") {
    onTimerReset(button.dataset.timerKey, Number(button.dataset.seconds));
    setStatus("Timer reset.");
    return;
  }
  if (action === "bpm-set") {
    setBpm(button.dataset.bpm, true);
    return;
  }
  if (action === "bpm-step") {
    setBpm(metro.bpm + Number(button.dataset.step), true);
    return;
  }
  if (action === "accent-set") {
    setAccent(button.dataset.accent, true);
    return;
  }
  if (action === "toggle-exercise") {
    toggleExercise(button);
    return;
  }
  if (action === "toggle-day") {
    toggleDay(button);
    return;
  }
  if (action === "start-this-week") {
    progress.startDate = isoDate(new Date());
    save();
    setStatus("Week 1 is now this week.");
    render({ routeChange: true });
    return;
  }
  if (action === "export") {
    exportProgress();
    return;
  }
  if (action === "reset") {
    openModal({
      title: "Delete saved progress?",
      body: "This deletes days, notes, scores, song status, and your streak on this device. The start date stays. Export a backup first if you want a copy.",
      okLabel: "Delete progress",
      danger: true,
      onOk: () => {
        const startDate = progress.startDate;
        progress = defaultProgress(new Date());
        progress.startDate = startDate;
        forceSave();
        setStatus("Progress deleted on this device.");
        render({ routeChange: true });
      }
    });
  }
}

function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.action) return;
  event.preventDefault();
  if (!ready) return;
  if (form.dataset.action === "save-score") saveScore(form);
}

function onChange(event) {
  const target = event.target;
  if (!ready || !target.dataset) return;
  if (target.dataset.action === "start-date") {
    if (!parseIso(target.value)) return;
    progress.startDate = target.value;
    save();
    setStatus("Start date saved on this device.");
    render({ routeChange: true });
    return;
  }
  if (target.dataset.action === "song-status") {
    const id = target.dataset.song;
    if (!/^[a-z0-9-]{1,80}$/.test(id || "")) return;
    if (target.value === "") delete progress.songs[id];
    else if (SONG_STATUSES.includes(target.value)) progress.songs[id] = target.value;
    save();
    setStatus("Song status saved on this device.");
    return;
  }
  if (target.dataset.action === "chart-id") {
    prefs.chartId = target.value;
    savePrefs();
    render();
    return;
  }
  if (target.dataset.action === "accent") setAccent(target.value, true);
  if (target.dataset.action === "bpm") setBpm(target.value, true);
  if (target.dataset.action === "import-file") {
    const file = target.files && target.files[0];
    target.value = "";
    if (file) readImport(file);
  }
}

function onInput(event) {
  const target = event.target;
  if (!ready || !target.dataset) return;
  if (target.dataset.action === "notes") {
    const iso = target.dataset.date;
    if (!parseIso(iso)) return;
    const record = ensureDay(iso);
    record.notes = String(target.value).slice(0, 8000);
    const saved = save();
    const hint = document.querySelector(`[data-saved-for="${iso}"]`);
    if (hint) {
      hint.textContent = saved ? "Saved on this device." : "Stored for this visit only.";
    }
    return;
  }
  if (target.dataset.action === "bpm") {
    const number = Number(target.value);
    if (Number.isFinite(number) && number >= 30 && number <= 240) setBpm(number, false);
    return;
  }
  if (target.dataset.action === "accent") {
    const number = Number(target.value);
    if (Number.isFinite(number) && number >= 1 && number <= 12) setAccent(number, false);
  }
}

function bindOnce() {
  if (bound) return;
  bound = true;
  main.addEventListener("click", onClick);
  main.addEventListener("submit", onSubmit);
  main.addEventListener("change", onChange);
  main.addEventListener("input", onInput);
  document.addEventListener("click", (event) => {
    const skip = event.target.closest("[data-skip]");
    if (skip) {
      event.preventDefault();
      main.tabIndex = -1;
      main.focus();
      return;
    }
    const link = event.target.closest("a");
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.dataset.action === "jump") return;
    const href = link.getAttribute("href") || "";
    if (!href.startsWith("#/") || !ready) return;
    event.preventDefault();
    if (location.hash !== href) location.hash = href;
    render({ routeChange: true });
  });
  document.getElementById("modal-cancel").addEventListener("click", () => {
    modalCallback = null;
    document.getElementById("modal").close();
  });
  document.getElementById("modal-ok").addEventListener("click", () => {
    const fn = modalCallback;
    modalCallback = null;
    document.getElementById("modal").close();
    if (fn) fn();
  });
  document.getElementById("modal").addEventListener("click", (event) => {
    if (event.target.id === "modal") event.target.close();
  });
  document.getElementById("now-metro-stop").addEventListener("click", () => {
    stopMetro();
    setStatus("Metronome off.");
  });
  const gift = document.getElementById("gift");
  const dismissGift = () => {
    try { localStorage.setItem(GIFT_KEY, "1"); } catch (error) { /* The note still closes. */ }
    if (gift.open) gift.close();
  };
  document.getElementById("gift-dismiss").addEventListener("click", dismissGift);
  gift.addEventListener("close", () => {
    try { localStorage.setItem(GIFT_KEY, "1"); } catch (error) { /* Already closed. */ }
  });
  document.getElementById("now-timer-stop").addEventListener("click", () => {
    if (!clock.key) return;
    onTimerReset(clock.key, Math.round(clock.duration / 1000));
    setStatus("Timer stopped.");
  });
  window.addEventListener("hashchange", () => {
    if (ready) render({ routeChange: true });
  });
}

async function loadData() {
  const loadJson = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(url);
    return response.json();
  };
  const loadText = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(url);
    return response.text();
  };
  const [planData, songData, drillData, chordData, dedicationData, tipsText, creditsText] = await Promise.all([
    loadJson("data/plan.json"),
    loadJson("data/songs.json"),
    loadJson("data/drills.json"),
    loadJson("data/chords.json"),
    loadJson("data/dedication.json"),
    loadText("data/tips.md"),
    loadText("data/credits.md")
  ]);
  plan = planData;
  songs = songData;
  drills = drillData;
  chords = chordData;
  dedication = dedicationData;
  tips = tipsText;
  credits = creditsText;
}

function maybeShowGift() {
  if (!dedicationMessage()) return;
  let seen = false;
  try { seen = localStorage.getItem(GIFT_KEY) === "1"; } catch (error) { seen = true; }
  if (seen) return;
  const dialog = document.getElementById("gift");
  document.getElementById("gift-title").textContent = dedication.headline || "";
  document.getElementById("gift-message").textContent = dedication.message;
  document.getElementById("gift-dismiss").textContent = dedication.dismiss || "Continue";
  if (typeof dialog.showModal === "function" && !dialog.open) {
    dialog.showModal();
    document.getElementById("gift-dismiss").focus();
  }
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

function init() {
  bindOnce();
  storageOn = detectStorage();
  progress = loadProgress();
  prefs = loadPrefs();
  metro.bpm = prefs.bpm;
  metro.accentEvery = prefs.accentEvery;
  loadData()
    .then(() => {
      ready = true;
      render({ routeChange: true });
      maybeShowGift();
      if (storageProblem) setStatus(storageProblem);
      registerSW();
    })
    .catch(() => {
      setTitle("Ukulele practice");
      main.innerHTML = `<h1>The plan did not load</h1><p>The practice files could not be loaded. Check your connection and try again. After one successful visit, the app can open offline.</p><p><button type="button" class="btn" data-action="reload">Try again</button></p>`;
    });
}

init();
