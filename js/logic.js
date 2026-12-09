// Pure helpers for the ukulele practice app. No DOM and no network.

export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday"
];

export const SONG_STATUSES = ["learning", "playable", "performance-ready"];

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function isoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseIso(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function mondayOf(date) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const weekday = day.getDay();
  const delta = weekday === 0 ? -6 : 1 - weekday;
  return addDays(day, delta);
}

export function daysBetween(start, end) {
  const ms = end.getTime() - start.getTime();
  return Math.round(ms / 86400000);
}

export function formatLong(iso) {
  const date = parseIso(iso);
  if (!date) return iso;
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  });
}

export function formatShort(iso) {
  const date = parseIso(iso);
  if (!date) return iso;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatMs(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000 - 1e-9));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function cleanCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = Math.round(number);
  if (rounded < 0 || rounded > 500) return null;
  return rounded;
}

export function isCalendarAligned(plan) {
  if (!plan || !Array.isArray(plan.weeks) || plan.weeks.length !== 4) return false;
  return plan.weeks.every((week, index) => {
    if (!week || week.week !== index + 1 || !Array.isArray(week.days)) return false;
    if (week.days.length !== 7) return false;
    return week.days.every((day, dayIndex) => day && day.day === WEEKDAYS[dayIndex]);
  });
}

export function planSlotForDate(startIso, date) {
  const start = parseIso(startIso);
  if (!start) return null;
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const startMonday = mondayOf(start);
  const weekIndex = Math.round((mondayOf(day).getTime() - startMonday.getTime()) / (7 * 86400000));
  const weekdayIndex = (day.getDay() + 6) % 7;
  const iso = isoDate(addDays(startMonday, weekIndex * 7 + weekdayIndex));
  return { weekIndex, weekdayIndex, iso };
}

export function slotIso(startIso, weekIndex, weekdayIndex) {
  const start = parseIso(startIso);
  if (!start) return null;
  return isoDate(addDays(mondayOf(start), weekIndex * 7 + weekdayIndex));
}

export function week1MondayIso(startIso) {
  const start = parseIso(startIso);
  if (!start) return null;
  return isoDate(mondayOf(start));
}

export function currentStreak(days, todayIso) {
  const today = parseIso(todayIso);
  if (!today || !days) return 0;
  let cursor = today;
  if (!days[isoDate(cursor)] || !days[isoDate(cursor)].done) {
    cursor = addDays(cursor, -1);
  }
  let count = 0;
  while (days[isoDate(cursor)] && days[isoDate(cursor)].done) {
    count += 1;
    cursor = addDays(cursor, -1);
    if (count > 5000) break;
  }
  return count;
}

export function defaultProgress(today) {
  const date = today instanceof Date ? today : new Date();
  return {
    version: 1,
    startDate: isoDate(date),
    days: {},
    logs: [],
    songs: {}
  };
}

function sanitizeDays(days) {
  const out = {};
  if (!days || typeof days !== "object" || Array.isArray(days)) return out;
  for (const [key, value] of Object.entries(days)) {
    if (!parseIso(key) || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const exercises = {};
    if (value.exercises && typeof value.exercises === "object" && !Array.isArray(value.exercises)) {
      for (const [index, exercise] of Object.entries(value.exercises)) {
        if (!/^\d+$/.test(index) || !exercise || typeof exercise !== "object") continue;
        exercises[index] = { done: Boolean(exercise.done) };
      }
    }
    const minutes = Number(value.minutes);
    out[key] = {
      done: Boolean(value.done),
      notes: String(value.notes ?? "").slice(0, 8000),
      exercises,
      minutes: Number.isFinite(minutes) && minutes >= 0 && minutes <= 300 ? Math.round(minutes) : 0,
      slot: typeof value.slot === "string" ? value.slot.slice(0, 40) : ""
    };
  }
  return out;
}

function sanitizeLogs(logs) {
  if (!Array.isArray(logs)) return [];
  const out = [];
  for (const entry of logs) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.kind !== "omc" && entry.kind !== "bpm") continue;
    if (typeof entry.id !== "string" || !/^[a-z0-9-]{1,80}$/.test(entry.id)) continue;
    if (!parseIso(entry.date)) continue;
    const value = cleanCount(entry.value);
    if (value === null) continue;
    const timestamp = typeof entry.t === "string" && entry.t.length <= 40 ? entry.t : `${entry.date}T00:00:00.000Z`;
    out.push({ t: timestamp, date: entry.date, kind: entry.kind, id: entry.id, value });
    if (out.length >= 1000) break;
  }
  return out;
}

function sanitizeSongs(songs) {
  const out = {};
  if (!songs || typeof songs !== "object" || Array.isArray(songs)) return out;
  for (const [id, status] of Object.entries(songs)) {
    if (!/^[a-z0-9-]{1,80}$/.test(id)) continue;
    if (typeof status !== "string" || !SONG_STATUSES.includes(status)) continue;
    out[id] = status;
  }
  return out;
}

export function normalizeProgress(data, today) {
  const base = defaultProgress(today);
  if (!data || typeof data !== "object" || Array.isArray(data)) return base;
  const startDate = typeof data.startDate === "string" && parseIso(data.startDate) ? data.startDate : base.startDate;
  return {
    version: 1,
    startDate,
    days: sanitizeDays(data.days),
    logs: sanitizeLogs(data.logs),
    songs: sanitizeSongs(data.songs)
  };
}

export function serializeExport(progress, exportedAt) {
  return {
    app: "ukulele-practice",
    version: 1,
    exportedAt: exportedAt || new Date().toISOString(),
    startDate: progress.startDate,
    days: progress.days,
    logs: progress.logs,
    songs: progress.songs
  };
}

export function parseImport(data, today) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "That file is not a progress export from this app." };
  }
  if (data.app !== "ukulele-practice") {
    return { ok: false, error: "That file is not a progress export from this app." };
  }
  if (data.version !== 1) {
    return { ok: false, error: "This file uses a progress format this app does not read." };
  }
  return { ok: true, progress: normalizeProgress(data, today) };
}

export function logsFor(logs, { id, kind, date } = {}) {
  return (logs || [])
    .filter((entry) => {
      if (id && entry.id !== id) return false;
      if (kind && entry.kind !== kind) return false;
      if (date && entry.date !== date) return false;
      return true;
    })
    .slice()
    .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}

export function bestValue(logs) {
  if (!logs || !logs.length) return null;
  return logs.reduce((max, entry) => Math.max(max, entry.value), 0);
}

export function minutesSeries(days, startIso, todayIso, maxDays = 42) {
  const start = parseIso(startIso);
  const today = parseIso(todayIso);
  if (!start || !today || start > today) return { points: [], truncated: false };
  let from = start;
  let truncated = false;
  const span = daysBetween(start, today);
  if (span > maxDays - 1) {
    from = addDays(today, -(maxDays - 1));
    truncated = true;
  }
  const points = [];
  for (let cursor = from; cursor <= today; cursor = addDays(cursor, 1)) {
    const iso = isoDate(cursor);
    const record = days && days[iso];
    const minutes = record && record.done ? Number(record.minutes) || 0 : 0;
    points.push({ date: iso, minutes });
  }
  return { points, truncated };
}

function safeUrl(url) {
  const raw = String(url).replace(/&amp;/g, "&");
  if (!/^https?:\/\//i.test(raw)) return "";
  return esc(raw);
}

function linkifyFiles(text) {
  return text
    .replace(/credits\.md/g, '<a href="#/credits">credits.md</a>')
    .replace(/tips\.md/g, '<a href="#/tips">tips.md</a>')
    .replace(/songs\.json/g, '<a href="#/songs">songs.json</a>')
    .replace(/drills\.json/g, '<a href="#/drills">drills.json</a>');
}

function inlineMarkdown(text) {
  let value = esc(text).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    const href = safeUrl(url);
    if (!href) return label;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}<span class="sr-only"> (opens in a new tab)</span></a>`;
  });
  value = value.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  value = value
    .split(/(<[^>]+>)/)
    .map((part) => {
      if (part.startsWith("<")) return part;
      return part.replace(/https?:\/\/[^\s<]+/g, (url) => {
        const trimmed = url.replace(/[),.;:]+$/g, "");
        const trail = url.slice(trimmed.length);
        const href = safeUrl(trimmed);
        if (!href) return url;
        return `<a href="${href}" target="_blank" rel="noopener noreferrer">${trimmed}<span class="sr-only"> (opens in a new tab)</span></a>${trail}`;
      });
    })
    .join("");
  return linkifyFiles(value);
}

export function renderMarkdown(source) {
  const lines = String(source ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  let html = "";
  let list = [];
  const flushList = () => {
    if (!list.length) return;
    html += `<ul>${list.map((item) => `<li>${inlineMarkdown(item)}</li>`).join("")}</ul>`;
    list = [];
  };
  for (const line of lines) {
    if (line.startsWith("- ")) {
      list.push(line.slice(2));
      continue;
    }
    flushList();
    if (line.startsWith("### ")) html += `<h3>${inlineMarkdown(line.slice(4))}</h3>`;
    else if (line.startsWith("## ")) html += `<h2>${inlineMarkdown(line.slice(3))}</h2>`;
    else if (line.startsWith("# ")) html += `<h1>${inlineMarkdown(line.slice(2))}</h1>`;
    else if (line.trim() !== "") html += `<p>${inlineMarkdown(line)}</p>`;
  }
  flushList();
  return html;
}
