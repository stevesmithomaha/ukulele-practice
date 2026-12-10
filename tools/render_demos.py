#!/usr/bin/env python3
"""Build the chord and strum demo videos from data/chords.json and data/drills.json.

Regenerate from the repo root:

    python3 tools/render_demos.py

Requires Pillow, numpy, and ffmpeg. Writes media/demos/*.mp4 and a JPEG poster
for each. Fingerings are read only from data/chords.json.
"""

from __future__ import annotations

import json
import math
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
CHORDS_PATH = ROOT / "data" / "chords.json"
DRILLS_PATH = ROOT / "data" / "drills.json"
OUT_DIR = ROOT / "media" / "demos"

W, H = 960, 540
FPS = 30
SR = 22050

# Pitch classes, C = 0. Used only to reject a shape that is not the named chord.
CHORD_TONES = {
    "C": (0, {0, 4, 7}),
    "Am": (9, {9, 0, 4}),
    "F": (5, {5, 9, 0}),
    "G": (7, {7, 11, 2}),
    "Em": (4, {4, 7, 11}),
    "E7": (4, {4, 8, 11, 2}),
    "Dsus2": (2, {2, 4, 9}),
    "D": (2, {2, 6, 9}),
    "A7": (9, {9, 1, 4, 7}),
    "Bm": (11, {11, 2, 6}),
    "E": (4, {4, 8, 11}),
    "C7": (0, {0, 4, 7, 10}),
    "A": (9, {9, 1, 4}),
    "F#m": (6, {6, 9, 1}),
    "G#m": (8, {8, 11, 3}),
    "G7": (7, {7, 11, 2, 5}),
    "G7sus4": (7, {7, 0, 2, 5}),
    "B7": (11, {11, 3, 6, 9}),
    "Dm": (2, {2, 5, 9}),
    "Dmaj7": (2, {2, 6, 9, 1}),
    "Esus4": (4, {4, 9, 11}),
}
OPEN_MIDI = [67, 60, 64, 69]  # G4 C4 E4 A4, high-G tuning
STRINGS = ["G", "C", "E", "A"]
FINGER_NAMES = {"1": "index", "2": "middle", "3": "ring", "4": "pinky"}

BG = (243, 236, 223)
INK = (31, 24, 20)
ACCENT = (111, 44, 18)
CARD = (255, 250, 243)
WOOD = (196, 154, 106)
NUT = (245, 239, 230)
STRING = (90, 70, 48)
OPEN = (20, 83, 45)
GOLD = (184, 122, 20)


def load_font(size, bold=False):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


FONT_XL = load_font(72, True)
FONT_LG = load_font(36, True)
FONT_MD = load_font(26, True)
FONT_SM = load_font(20, False)
FONT_XS = load_font(16, False)


def check_chord(chord):
    name = chord["name"]
    if name not in CHORD_TONES:
        raise SystemExit(f"No pitch check for {name}")
    root, tones = CHORD_TONES[name]
    frets, fingers = chord["frets"], chord["fingers"]
    if len(frets) != 4 or len(fingers) != 4:
        raise SystemExit(f"{name} needs 4 strings")
    sounded = set()
    for midi, fret, finger in zip(OPEN_MIDI, frets, fingers):
        if fret < 0:
            continue
        if fret == 0 and finger != 0:
            raise SystemExit(f"{name} open string has a finger")
        if fret > 0 and finger not in (1, 2, 3, 4):
            raise SystemExit(f"{name} fretted string needs finger 1-4")
        sounded.add((midi + fret) % 12)
    if root not in sounded:
        raise SystemExit(f"{name} is missing its root")
    extra = sounded - tones
    if extra:
        raise SystemExit(f"{name} has pitches outside the chord: {sorted(extra)}")


def freq_for(string_index, fret):
    return 440.0 * 2 ** ((OPEN_MIDI[string_index] + fret - 69) / 12)


def karplus(freq, n, decay=0.992):
    period = max(2, int(round(SR / freq)))
    noise = np.random.uniform(-1, 1, period)
    buf = np.convolve(noise, np.array([0.2, 0.6, 0.2]), mode="same")
    out = np.zeros(n, dtype=np.float64)
    idx = 0
    for i in range(n):
        sample = buf[idx]
        nxt = (idx + 1) % period
        buf[idx] = decay * 0.5 * (buf[idx] + buf[nxt])
        out[i] = sample
        idx = nxt
    attack = min(80, n)
    out[:attack] *= np.linspace(0, 1, attack)
    return out


def place(mix, sound, start):
    start = max(0, int(start))
    end = min(len(mix), start + len(sound))
    if end > start:
        mix[start:end] += sound[: end - start]


def click(n=700):
    t = np.arange(n) / SR
    env = np.exp(-t * 80)
    return 0.35 * np.sin(2 * math.pi * 1400 * t) * env


def render_audio(events, duration):
    n = int(duration * SR)
    mix = np.zeros(n, dtype=np.float64)
    tick = click()
    for event in events:
        start = int(event["t"] * SR)
        kind = event["kind"]
        if kind == "click":
            place(mix, tick * event.get("gain", 0.45), start)
        elif kind == "pluck":
            tone = karplus(event["freq"], int(1.35 * SR), decay=event.get("decay", 0.994))
            place(mix, tone * event.get("gain", 0.55), start)
    peak = np.max(np.abs(mix)) or 1
    mix *= 0.82 / peak
    return np.clip(mix, -1, 1)


def write_wav(path, mix):
    pcm = (mix * 32767).astype(np.int16)
    with wave.open(str(path), "w") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(SR)
        handle.writeframes(pcm.tobytes())


def wrap_text(draw, text, font, max_width):
    lines = []
    current = ""
    for word in text.split():
        trial = word if not current else f"{current} {word}"
        box = draw.textbbox((0, 0), trial, font=font)
        if box[2] - box[0] > max_width and current:
            lines.append(current)
            current = word
        else:
            current = trial
    if current:
        lines.append(current)
    return lines or [""]


def text_center(draw, text, y, font, fill=INK):
    box = draw.textbbox((0, 0), text, font=font)
    x = (W - (box[2] - box[0])) / 2
    draw.text((x, y), text, font=font, fill=fill)


def fretboard_base(title, subtitle):
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((36, 28, W - 36, H - 28), 28, fill=CARD, outline=ACCENT, width=3)
    draw.text((64, 48), title, font=FONT_XL, fill=ACCENT)
    draw.text((64, 130), subtitle, font=FONT_SM, fill=INK)
    left, top = 470, 150
    gap_x, gap_y = 78, 58
    nut_y = top
    draw.rectangle((left - 28, nut_y, left + 3 * gap_x + 28, nut_y + 5 * gap_y), fill=WOOD)
    draw.rectangle((left - 28, nut_y - 10, left + 3 * gap_x + 28, nut_y + 6), fill=NUT)
    for fret in range(1, 6):
        y = nut_y + fret * gap_y
        draw.line((left - 28, y, left + 3 * gap_x + 28, y), fill=(70, 48, 28), width=4)
        draw.text((left - 58, y - gap_y / 2 - 10), str(fret), font=FONT_XS, fill=INK)
    for s in range(4):
        x = left + s * gap_x
        draw.line((x, nut_y, x, nut_y + 5 * gap_y), fill=STRING, width=3)
        label = STRINGS[s]
        box = draw.textbbox((0, 0), label, font=FONT_MD)
        draw.text((x - (box[2] - box[0]) / 2, nut_y - 42), label, font=FONT_MD, fill=INK)
    return img, (left, nut_y, gap_x, gap_y)


def draw_shape(draw, geom, frets, fingers, landed, ringing=None):
    left, nut_y, gap_x, gap_y = geom
    ringing = ringing or set()
    for s, fret in enumerate(frets):
        x = left + s * gap_x
        if s in ringing:
            draw.line((x, nut_y, x, nut_y + 5 * gap_y), fill=GOLD, width=7)
        if fret == 0:
            draw.ellipse((x - 14, nut_y - 78, x + 14, nut_y - 50), outline=OPEN, width=4)
            draw.text((x - 7, nut_y - 76), "O", font=FONT_XS, fill=OPEN)
    groups = {}
    for s, (fret, finger) in enumerate(zip(frets, fingers)):
        if fret <= 0 or finger <= 0:
            continue
        groups.setdefault(finger, []).append(s)
    shown = set()
    for finger in sorted(groups):
        if finger not in landed and finger not in shown:
            if finger not in landed:
                continue
        if finger not in landed:
            continue
        strings = groups[finger]
        if len(strings) > 1:
            xs = [left + s * gap_x for s in strings]
            fret = frets[strings[0]]
            y = nut_y + (fret - 0.5) * gap_y
            draw.rounded_rectangle((min(xs) - 18, y - 16, max(xs) + 18, y + 16), 16, fill=ACCENT)
        for s in strings:
            x = left + s * gap_x
            fret = frets[s]
            y = nut_y + (fret - 0.5) * gap_y
            draw.ellipse((x - 20, y - 20, x + 20, y + 20), fill=ACCENT)
            label = str(finger)
            box = draw.textbbox((0, 0), label, font=FONT_MD)
            draw.text((x - (box[2] - box[0]) / 2, y - 16), label, font=FONT_MD, fill=(255, 250, 243))


def finger_groups(chord):
    groups = []
    seen = []
    for finger in [1, 2, 3, 4]:
        strings = [i for i, value in enumerate(chord["fingers"]) if value == finger]
        if strings:
            seen.append(finger)
            groups.append(finger)
    return groups


def chord_timeline(chord):
    events = []
    t = 0.7
    visual = []
    for finger in finger_groups(chord):
        name = FINGER_NAMES[str(finger)]
        visual.append({"t": t, "land": finger, "caption": f"Finger {finger}, {name}"})
        t += 0.8
    visual.append({"t": t, "caption": "Open strings stay open"})
    t += 0.45
    for string in range(4):
        events.append({"t": t, "kind": "pluck", "freq": freq_for(string, chord["frets"][string]), "gain": 0.7})
        visual.append({"t": t, "ring": string, "caption": f"{STRINGS[string]} string"})
        t += 0.55
    t += 0.15
    visual.append({"t": t, "strum": True, "caption": "Down strum"})
    for index, string in enumerate(range(4)):
        events.append({
            "t": t + index * 0.018,
            "kind": "pluck",
            "freq": freq_for(string, chord["frets"][string]),
            "gain": 0.62,
        })
    t += 2.05
    return t, visual, events


def state_at(visual, t):
    landed = set()
    caption = ""
    ringing = set()
    strum = False
    for item in visual:
        if item["t"] <= t:
            caption = item.get("caption", caption)
            if "land" in item:
                landed.add(item["land"])
            if "ring" in item:
                ringing = {item["ring"]}
            if item.get("strum"):
                strum = True
                ringing = set()
    return landed, caption, ringing, strum


def encode(frames, audio, out_path, poster):
    wav_path = out_path.with_suffix(".wav")
    write_wav(wav_path, audio)
    poster.save(out_path.with_suffix(".jpg"), quality=86)
    proc = subprocess.Popen(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
            "-i", "pipe:0",
            "-i", str(wav_path),
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "30", "-preset", "veryfast",
            "-c:a", "aac", "-b:a", "80k",
            "-movflags", "+faststart",
            "-shortest",
            str(out_path),
        ],
        stdin=subprocess.PIPE,
    )
    assert proc.stdin is not None
    for frame in frames:
        proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    code = proc.wait()
    wav_path.unlink(missing_ok=True)
    if code != 0:
        raise SystemExit(f"ffmpeg failed for {out_path}")


def render_chord(chord):
    check_chord(chord)
    duration, visual, events = chord_timeline(chord)
    base, geom = fretboard_base(chord["name"], "G C E A, nut at the top")
    poster = None
    frames = []
    n_frames = int(round(duration * FPS))
    all_fingers = set(finger_groups(chord))
    for index in range(n_frames):
        t = index / FPS
        landed, caption, ringing, strum = state_at(visual, t)
        frame = base.copy()
        draw = ImageDraw.Draw(frame)
        show_ring = ringing
        show_landed = landed
        if strum:
            strum_t = max(item["t"] for item in visual if item.get("strum"))
            if 0 <= t - strum_t < 0.55:
                show_ring = set(range(4))
                show_landed = all_fingers
            else:
                show_ring = set()
                show_landed = all_fingers
        draw_shape(draw, geom, chord["frets"], chord["fingers"], show_landed, show_ring)
        text_center(draw, caption, H - 78, FONT_MD, ACCENT)
        if poster is None and landed == all_fingers:
            poster = frame.copy()
        frames.append(frame)
    audio = render_audio(events, duration)
    out = OUT_DIR / f"chord-{chord['id']}.mp4"
    encode(frames, audio, out, poster or frames[len(frames) // 2])
    print(f"wrote {out.name} {duration:.1f}s")


def cell_row(pattern_id, pattern_text):
    """Arrow or pick cells for one bar. Times are fractions of a bar, 0 to 1."""
    if pattern_id == "basic-4":
        cells = []
        for beat, label in enumerate(["1", "2", "3", "4"]):
            cells.append({"pos": beat / 4, "label": label, "mark": "D", "sound": True, "dir": "down"})
            if beat < 3:
                cells.append({"pos": (beat + 0.5) / 4, "label": "", "mark": "", "sound": False, "dir": "up"})
        return cells, 4
    if pattern_id in ("d-du-udu", "ddud-u-du"):
        # 1 2 & 3 & 4 &: D on 1, D on 2, U on the & of 2, miss 3, U on the & of 3, D on 4, U on the & of 4.
        spec = [
            (0, "1", "D", True, "down"),
            (1, "&", "", False, "up"),
            (2, "2", "D", True, "down"),
            (3, "&", "U", True, "up"),
            (4, "3", "", False, "down"),
            (5, "&", "U", True, "up"),
            (6, "4", "D", True, "down"),
            (7, "&", "U", True, "up"),
        ]
        return [{"pos": i / 8, "label": label, "mark": mark, "sound": sound, "dir": direction} for i, label, mark, sound, direction in spec], 4
    if pattern_id == "six-eight":
        spec = [
            (0, "1", "D", True, "down"),
            (1, "2", "", False, "up"),
            (2, "3", "U", True, "up"),
            (3, "4", "D", True, "down"),
            (4, "5", "", False, "up"),
            (5, "6", "U", True, "up"),
        ]
        return [{"pos": i / 6, "label": label, "mark": mark, "sound": sound, "dir": direction} for i, label, mark, sound, direction in spec], 2
    if pattern_id == "waltz":
        spec = [
            (0, "1", "D", True, "down"),
            (2, "2", "D", True, "down"),
            (3, "&", "U", True, "up"),
            (4, "3", "D", True, "down"),
            (5, "&", "U", True, "up"),
        ]
        return [{"pos": i / 6, "label": label, "mark": mark, "sound": sound, "dir": direction} for i, label, mark, sound, direction in spec], 3
    if pattern_id == "triplet-swing":
        cells = []
        labels = ["1", "trip", "let", "2", "trip", "let", "3", "trip", "let", "4", "trip", "let"]
        for i, label in enumerate(labels):
            slot = i % 3
            if slot == 0:
                mark, sound, direction = "D", True, "down"
            elif slot == 1:
                mark, sound, direction = "", False, "up"
            else:
                mark, sound, direction = "U", True, "up"
            cells.append({"pos": i / 12, "label": label, "mark": mark, "sound": sound, "dir": direction})
        return cells, 4
    if pattern_id == "fingerpick-basic":
        tokens = [("P", 0), ("i", 1), ("m", 2), ("a", 3), ("m", 2), ("i", 1)]
        return [{"pos": i / 6, "label": str(i + 1), "mark": token, "sound": True, "dir": "pick", "string": string} for i, (token, string) in enumerate(tokens)], 6
    if pattern_id == "fingerpick-arpeggio":
        tokens = [("C", 1), ("E", 2), ("A", 3), ("E", 2)]
        return [{"pos": i / 4, "label": str(i + 1), "mark": token, "sound": True, "dir": "pick", "string": string} for i, (token, string) in enumerate(tokens)], 4
    raise SystemExit(f"No rhythm for {pattern_id} ({pattern_text})")


def render_strum(pattern, c_chord):
    cells, beats = cell_row(pattern["id"], pattern["pattern"])
    slow = int(pattern["bpm"]["start"])
    fast = min(int(pattern["bpm"]["goal"]), slow + 16)
    picking = pattern["id"].startswith("fingerpick")
    if pattern["id"] in ("basic-4", "d-du-udu", "ddud-u-du"):
        plan = [(slow, 2), (fast, 1)]
    elif pattern["id"] == "six-eight":
        plan = [(slow, 3), (fast, 2)]
    elif pattern["id"] == "waltz":
        plan = [(slow, 2), (fast, 2)]
    elif pattern["id"] == "triplet-swing":
        plan = [(slow, 1), (fast, 1)]
    elif pattern["id"] == "fingerpick-basic":
        plan = [(slow, 1), (fast, 1)]
    else:
        plan = [(slow, 2), (fast, 1)]

    sections = []
    t = 0.8
    for bpm, bars in plan:
        bar_len = beats * 60 / bpm
        sections.append({"t": t, "bpm": bpm, "bars": bars, "bar_len": bar_len})
        t += bars * bar_len
    duration = t + 0.6
    if not 9.5 <= duration <= 15.5:
        raise SystemExit(f"{pattern['id']} duration {duration:.2f}s is outside 10 to 15 seconds")

    events = []
    for section in sections:
        for bar in range(section["bars"]):
            origin = section["t"] + bar * section["bar_len"]
            if pattern["id"] == "six-eight":
                for beat in range(2):
                    events.append({"t": origin + beat * section["bar_len"] / 2, "kind": "click", "gain": 0.4})
            elif picking:
                for cell in cells:
                    events.append({"t": origin + cell["pos"] * section["bar_len"], "kind": "click", "gain": 0.28})
            else:
                for beat in range(beats if pattern["id"] != "waltz" else 3):
                    # Waltz cells already use a 6-slot bar; clicks on 1 2 3.
                    if pattern["id"] == "waltz":
                        events.append({"t": origin + beat * section["bar_len"] / 3, "kind": "click", "gain": 0.4})
                    else:
                        events.append({"t": origin + beat * section["bar_len"] / beats, "kind": "click", "gain": 0.4})
            for cell in cells:
                if not cell["sound"]:
                    continue
                when = origin + cell["pos"] * section["bar_len"]
                if cell["dir"] == "pick":
                    string = cell["string"]
                    events.append({"t": when, "kind": "pluck", "freq": freq_for(string, c_chord["frets"][string]), "gain": 0.7})
                else:
                    order = range(4) if cell["dir"] == "down" else range(3, -1, -1)
                    gain = 0.5 if cell["label"] not in ("1",) else 0.7
                    for step, string in enumerate(order):
                        events.append({
                            "t": when + step * 0.012,
                            "kind": "pluck",
                            "freq": freq_for(string, c_chord["frets"][string]),
                            "gain": gain,
                        })

    base = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(base)
    draw.rounded_rectangle((28, 20, W - 28, H - 20), 28, fill=CARD, outline=ACCENT, width=3)
    title_lines = wrap_text(draw, pattern["name"], FONT_LG, W - 120)
    for index, line in enumerate(title_lines):
        draw.text((48, 32 + index * 40), line, font=FONT_LG, fill=ACCENT)
    draw.text((48, 36 + len(title_lines) * 40), pattern["pattern"], font=FONT_MD, fill=INK)
    frames = []
    n_frames = int(round(duration * FPS))
    for index in range(n_frames):
        t = index / FPS
        frame = base.copy()
        paint = ImageDraw.Draw(frame)
        section = None
        for item in sections:
            end = item["t"] + item["bars"] * item["bar_len"]
            if item["t"] <= t < end:
                section = item
        if t < 0.8 or section is None:
            label = "Slow, then a little faster" if t < 0.8 else "Again"
            text_center(paint, label, 150, FONT_MD)
        else:
            local = t - section["t"]
            bar_pos = (local % section["bar_len"]) / section["bar_len"]
            speed = "Slow" if section["bpm"] == sections[0]["bpm"] else "A little faster"
            text_center(paint, f"{speed}, {section['bpm']} BPM", 140, FONT_MD, ACCENT)
            count = len(cells)
            gap = min(100, (W - 120) / max(1, count))
            origin_x = (W - gap * (count - 1)) / 2
            current = min(range(count), key=lambda i: abs(cells[i]["pos"] - bar_pos))
            # Prefer the cell whose span contains bar_pos.
            for i, cell in enumerate(cells):
                nxt = cells[i + 1]["pos"] if i + 1 < count else 1
                if cell["pos"] <= bar_pos < nxt:
                    current = i
                    break
            for i, cell in enumerate(cells):
                x = origin_x + i * gap
                y = 250
                on = i == current
                if on:
                    paint.rounded_rectangle((x - 36, y - 48, x + 36, y + 58), 16, fill=(255, 236, 214), outline=ACCENT, width=3)
                mark = cell["mark"]
                if mark == "D":
                    paint.polygon([(x, y + 26), (x - 16, y - 10), (x + 16, y - 10)], fill=ACCENT if cell["sound"] else (180, 160, 140))
                elif mark == "U":
                    paint.polygon([(x, y - 26), (x - 16, y + 10), (x + 16, y + 10)], fill=ACCENT if cell["sound"] else (180, 160, 140))
                elif mark:
                    paint.text((x - 10, y - 16), mark, font=FONT_MD, fill=ACCENT)
                if cell["label"]:
                    paint.text((x - 12, y + 66), cell["label"], font=FONT_SM, fill=INK)
            hand_y = 430 + (28 if cells[current]["dir"] == "down" else -28 if cells[current]["dir"] == "up" else 0)
            paint.ellipse((W / 2 - 22, hand_y - 16, W / 2 + 22, hand_y + 16), fill=ACCENT)
            paint.text((W / 2 - 70, 470), "hand", font=FONT_XS, fill=INK)
        frames.append(frame)
    audio = render_audio(events, duration)
    out = OUT_DIR / f"strum-{pattern['id']}.mp4"
    encode(frames, audio, out, frames[int(1.2 * FPS)])
    print(f"wrote {out.name} {duration:.1f}s")


def main():
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg is required")
    chords = json.loads(CHORDS_PATH.read_text())
    drills = json.loads(DRILLS_PATH.read_text())
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    by_name = {}
    for chord in chords["chords"]:
        check_chord(chord)
        by_name[chord["name"]] = chord
    wanted = sys.argv[1:]
    for chord in chords["chords"]:
        if wanted and chord["id"] not in wanted and f"chord-{chord['id']}" not in wanted:
            continue
        if not wanted or chord["id"] in wanted:
            render_chord(chord)
    c_chord = by_name["C"]
    ids = []
    for pattern in drills["strumPatterns"]:
        ids.append(pattern["id"])
        if wanted and pattern["id"] not in wanted:
            continue
        render_strum(pattern, c_chord)
    missing = [item for item in ids if not (OUT_DIR / f"strum-{item}.mp4").exists()]
    if not wanted and missing:
        raise SystemExit("missing strum videos: " + ", ".join(missing))
    print("done", OUT_DIR)


if __name__ == "__main__":
    main()
