#!/usr/bin/env python3
"""
Renders a CityPulse walkthrough video.

    python3 scripts/make-demo-video.py

This is a *recreation* of the app's screens, drawn from the same colours,
copy and layout as the real React Native code. It is for slides and
submissions. It is not a recording of the app running -- for that, use your
phone's built-in screen recorder, which is more convincing to any audience
that suspects a mockup.

Output: public/citypulse-demo.mp4
"""

from PIL import Image, ImageDraw, ImageFont
import subprocess
import os
import shutil

W, H = 1920, 1080          # video canvas
PW, PH = 460, 940          # phone screen
FPS = 30

OUT_DIR = "build/frames"
OUTPUT = "public/citypulse-demo.mp4"

BRAND = (27, 111, 245)
BRAND_DARK = (20, 89, 225)
TEXT = (15, 23, 42)
MUTED = (100, 116, 139)
BORDER = (226, 232, 240)
BG = (248, 250, 252)
CARD = (255, 255, 255)
SUCCESS = (5, 150, 105)
CANVAS_BG = (11, 18, 32)

F = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FM = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"

def font(size, bold=False, mono=False):
    return ImageFont.truetype(FM if mono else (FB if bold else F), size)

CATEGORIES = [
    ("Pothole", (180, 83, 9)),
    ("Garbage / Uncollected Waste", (101, 163, 13)),
    ("Broken Street Light", (202, 138, 4)),
    ("Water Leakage", (2, 132, 199)),
    ("Traffic Problem", (220, 38, 38)),
    ("Damaged Road", (146, 64, 14)),
]

# ---------------------------------------------------------------- primitives

def rounded(draw, box, radius, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)

def wrap(draw, text, fnt, max_w):
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if draw.textlength(trial, font=fnt) <= max_w:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines

def para(draw, xy, text, fnt, fill, max_w, leading=None):
    x, y = xy
    leading = leading or fnt.size + 7
    for line in wrap(draw, text, fnt, max_w):
        draw.text((x, y), line, font=fnt, fill=fill)
        y += leading
    return y

def photo_tile(draw, box, seed=0):
    """A stand-in for a road photo: asphalt tones with a dark pothole shape."""
    x0, y0, x1, y1 = box
    rounded(draw, box, 10, fill=(96, 100, 108))
    draw.ellipse(
        [x0 + 12 + seed * 3, y0 + (y1 - y0) * 0.42, x1 - 14 - seed * 2, y1 - 12],
        fill=(46, 48, 54),
    )
    draw.ellipse(
        [x0 + 22 + seed * 3, y0 + (y1 - y0) * 0.52, x1 - 26 - seed * 2, y1 - 22],
        fill=(28, 29, 33),
    )

# ---------------------------------------------------------------- phone chrome

def phone_base(title):
    img = Image.new("RGB", (PW, PH), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, PW, 92], fill=BRAND)
    d.text((22, 46), title, font=font(21, bold=True), fill=(255, 255, 255))
    d.text((PW - 96, 22), "14:32", font=font(13), fill=(226, 236, 255))
    return img, d

def btn(d, box, label, primary=True, small=False):
    rounded(d, box, 10,
            fill=BRAND if primary else CARD,
            outline=None if primary else BORDER,
            width=0 if primary else 1)
    f = font(15 if small else 16, bold=True)
    x0, y0, x1, y1 = box
    tw = d.textlength(label, font=f)
    d.text((x0 + (x1 - x0 - tw) / 2, y0 + (y1 - y0 - f.size) / 2 - 1),
           label, font=f, fill=(255, 255, 255) if primary else TEXT)

# ---------------------------------------------------------------- screens

def s_home(issues=0, reports=0, saved=0):
    img, d = phone_base("CityPulse")
    y = 118
    d.text((22, y), "Spot a problem in", font=font(25, bold=True), fill=TEXT)
    d.text((22, y + 30), "Nashik?", font=font(25, bold=True), fill=TEXT)
    y = para(d, (22, y + 70),
             "Photograph it, confirm the location, send it. Reports of the same "
             "problem are grouped into one issue.",
             font(14), MUTED, PW - 44)

    y += 14
    rounded(d, [22, y, PW - 22, y + 84], 12, fill=(239, 246, 255), outline=(191, 219, 254))
    d.text((36, y + 14), "Demo mode", font=font(14, bold=True), fill=BRAND_DARK)
    para(d, (36, y + 36),
         "Everything stays on this phone. No account, no server, no internet.",
         font(12), (30, 64, 175), PW - 74, leading=17)

    y += 104
    btn(d, [22, y, PW - 22, y + 50], "Report a problem")
    btn(d, [22, y + 60, PW - 22, y + 110], "My reports", primary=False)

    y += 132
    cells = [(issues, "Issues"), (reports, "Reports"), (saved, "Duplicates avoided")]
    cw = (PW - 44 - 20) / 3
    for i, (val, lbl) in enumerate(cells):
        x0 = 22 + i * (cw + 10)
        rounded(d, [x0, y, x0 + cw, y + 84], 12, fill=CARD, outline=BORDER)
        f = font(24, bold=True)
        tw = d.textlength(str(val), font=f)
        d.text((x0 + (cw - tw) / 2, y + 14), str(val), font=f,
               fill=BRAND if i == 2 else TEXT)
        for j, line in enumerate(wrap(d, lbl, font(10), cw - 12)):
            lw = d.textlength(line, font=font(10))
            d.text((x0 + (cw - lw) / 2, y + 48 + j * 13), line, font=font(10), fill=MUTED)
    return img

def s_report(photos=0, has_fix=False, category=None, desc="", step_note=None):
    img, d = phone_base("Report a problem")
    y = 112

    rounded(d, [16, y, PW - 16, y + 150], 12, fill=CARD, outline=BORDER)
    d.text((30, y + 14), "1. Add a photo", font=font(16, bold=True), fill=TEXT)
    d.text((30, y + 38), "Evidence of the problem. Up to 5.", font=font(12), fill=MUTED)
    for i in range(photos):
        photo_tile(d, [30 + i * 70, y + 62, 30 + i * 70 + 60, y + 122], seed=i)
    if photos == 0:
        btn(d, [30, y + 66, 180, y + 112], "Take photo", small=True)
        btn(d, [190, y + 66, 320, y + 112], "Gallery", primary=False, small=True)

    y += 164
    rounded(d, [16, y, PW - 16, y + 104], 12, fill=CARD, outline=BORDER)
    d.text((30, y + 14), "2. Location", font=font(16, bold=True), fill=TEXT)
    if has_fix:
        d.text((30, y + 42), "19.997512, 73.789841", font=font(14, mono=True), fill=TEXT)
        d.text((30, y + 66), "GPS accuracy ±8 m", font=font(12), fill=MUTED)
    else:
        d.text((30, y + 44), "Finding your location...", font=font(13), fill=MUTED)

    y += 118
    rounded(d, [16, y, PW - 16, y + 250], 12, fill=CARD, outline=BORDER)
    d.text((30, y + 14), "3. What is the problem?", font=font(16, bold=True), fill=TEXT)
    ry = y + 44
    for name, colour in CATEGORIES:
        sel = name == category
        rounded(d, [30, ry, PW - 30, ry + 32], 8,
                fill=(239, 246, 255) if sel else CARD,
                outline=BRAND if sel else BORDER)
        d.ellipse([42, ry + 12, 52, ry + 22], fill=colour)
        d.text((62, ry + 8), name, font=font(13, bold=sel), fill=TEXT)
        ry += 36

    y += 264
    rounded(d, [16, y, PW - 16, y + 96], 12, fill=CARD, outline=BORDER)
    d.text((30, y + 12), "4. Describe it (optional)", font=font(16, bold=True), fill=TEXT)
    rounded(d, [30, y + 38, PW - 30, y + 84], 8, fill=CARD, outline=BORDER)
    if desc:
        para(d, (40, y + 46), desc, font(12), TEXT, PW - 90, leading=16)
    else:
        d.text((40, y + 52), "Which side of the road?", font=font(12), fill=(148, 163, 184))

    if step_note:
        d.text((16, PH - 34), step_note, font=font(12), fill=MUTED)
    return img

def s_confirm():
    img, d = phone_base("Report a problem")
    y = 112
    rounded(d, [16, y, PW - 16, y + 116], 12, fill=CARD, outline=BORDER)
    d.text((30, y + 14), "Is this the same problem?", font=font(17, bold=True), fill=TEXT)
    para(d, (30, y + 44),
         "Something very close by has already been reported. Adding yours to it "
         "carries more weight than a separate ticket.",
         font(12), MUTED, PW - 60, leading=17)

    y += 130
    rounded(d, [16, y, PW - 16, y + 190], 12, fill=CARD, outline=BORDER)
    photo_tile(d, [30, y + 16, 106, y + 92])
    d.text((120, y + 16), "CP-2026-0001", font=font(11, mono=True), fill=MUTED)
    para(d, (120, y + 34), "Big pothole near Ramkund bridge",
         font(14, bold=True), TEXT, PW - 160, leading=18)
    d.text((120, y + 74), "Pothole · 11 m away · 1 report", font=font(11), fill=MUTED)
    d.text((120, y + 90), "78% match", font=font(11, bold=True), fill=BRAND)
    btn(d, [30, y + 118, PW - 30, y + 164], "Yes, add my report to this")

    y += 204
    rounded(d, [16, y, PW - 16, y + 120], 12, fill=CARD, outline=BORDER)
    d.text((30, y + 14), "None of these match?", font=font(13), fill=MUTED)
    btn(d, [30, y + 40, PW - 30, y + 82], "No, mine is a different problem",
        primary=False, small=True)
    return img

def s_myreports(items, banner=None):
    img, d = phone_base("My reports")
    y = 112
    if banner:
        rounded(d, [16, y, PW - 16, y + 76], 10, fill=(236, 253, 245))
        para(d, (30, y + 14), banner, font(13), SUCCESS, PW - 60, leading=18)
        y += 92

    for title, pid, count, cat, colour in items:
        h = 128
        rounded(d, [16, y, PW - 16, y + h], 12, fill=CARD, outline=BORDER)
        photo_tile(d, [30, y + 16, 106, y + 92])
        d.text((120, y + 16), pid, font=font(11, mono=True), fill=MUTED)
        ny = para(d, (120, y + 34), title, font(14, bold=True), TEXT, PW - 150, leading=18)
        rounded(d, [120, ny + 4, 186, ny + 26], 11, fill=(241, 245, 249))
        d.text((131, ny + 9), "Open", font=font(11, bold=True), fill=MUTED)
        rounded(d, [192, ny + 4, 192 + 74, ny + 26], 11, fill=colour + (0,) if False else (colour[0], colour[1], colour[2]))
        d.text((202, ny + 9), cat[:8], font=font(11, bold=True), fill=(255, 255, 255))
        if count > 1:
            d.text((120, ny + 34), f"{count} reports grouped into this one issue",
                   font=font(11, bold=True), fill=BRAND)
        y += h + 12
    return img

def s_title():
    img = Image.new("RGB", (PW, PH), BRAND)
    d = ImageDraw.Draw(img)
    cx, cy = PW // 2, PH // 2 - 60
    d.ellipse([cx - 64, cy - 96, cx + 64, cy + 32], fill=(255, 255, 255))
    d.polygon([(cx - 44, cy - 6), (cx + 44, cy - 6), (cx, cy + 96)], fill=(255, 255, 255))
    d.line([(cx - 34, cy - 32), (cx - 14, cy - 32), (cx - 2, cy - 62),
            (cx + 12, cy - 2), (cx + 24, cy - 32), (cx + 36, cy - 32)],
           fill=BRAND, width=8, joint="curve")
    t = "CityPulse"
    f = font(36, bold=True)
    d.text((cx - d.textlength(t, font=f) / 2, cy + 150), t, font=f, fill=(255, 255, 255))
    t2 = "Crowd-powered city problem mapping"
    f2 = font(15)
    d.text((cx - d.textlength(t2, font=f2) / 2, cy + 200), t2, font=f2, fill=(214, 231, 255))
    return img

# ---------------------------------------------------------------- composition

def compose(phone_img, heading, body, step, total):
    canvas = Image.new("RGB", (W, H), CANVAS_BG)
    d = ImageDraw.Draw(canvas)

    px, py = 150, (H - PH) // 2
    rounded(d, [px - 16, py - 16, px + PW + 16, py + PH + 16], 40, fill=(30, 41, 59))
    rounded(d, [px - 6, py - 6, px + PW + 6, py + PH + 6], 32, fill=(2, 6, 23))
    canvas.paste(phone_img, (px, py))

    tx = px + PW + 130
    d.text((tx, 250), f"{step} / {total}", font=font(16, bold=True), fill=BRAND)
    y = para(d, (tx, 290), heading, font(46, bold=True), (241, 245, 249), 820, leading=58)
    para(d, (tx, y + 26), body, font(21), (148, 163, 184), 820, leading=33)

    d.text((tx, H - 90), "CityPulse  ·  Nashik", font=font(15, bold=True), fill=(71, 85, 105))
    return canvas

SCENES = [
    (s_title(), "CityPulse",
     "Citizens report civic problems with a photo and GPS. Reports of the same problem "
     "are grouped into one issue instead of piling up as duplicate tickets.", 3.0),

    (s_home(0, 0, 0), "Open the app",
     "Demo mode needs no account, no server and no internet. Everything is stored on the "
     "phone. Install it and it works.", 3.0),

    (s_report(0, False), "Report a problem",
     "Four short steps. The app asks for a location fix as soon as the screen opens, so it "
     "is ready by the time you have taken the photo.", 3.0),

    (s_report(1, True), "Photo and location",
     "The camera photo is attached and GPS has settled to ±8 m. Accuracy is recorded, "
     "not just position — it widens the search radius later.", 3.0),

    (s_report(1, True, "Pothole", "Big pothole near Ramkund bridge, right lane"),
     "Category and description",
     "Wording is one of the matching signals, so a description makes duplicate detection "
     "noticeably better.", 3.2),

    (s_myreports([("Big pothole near Ramkund bridge, right lane", "CP-2026-0001", 1,
                   "Pothole", (180, 83, 9))],
                 "Recorded as CP-2026-0001."),
     "First report filed",
     "A new issue is created, given a public ID, routed to Public Works and assigned an "
     "SLA target based on the category.", 3.2),

    (s_report(1, True, "Pothole", "Pothole by the bridge, very deep",
              "Second report — same pothole, 11 m away"),
     "Now someone else reports it",
     "A different person, a few steps away, describing the same pothole in their own words. "
     "This is where most systems create a second ticket.", 3.5),

    (s_confirm(), "The app asks instead of guessing",
     "78% confident — close, but not certain. Above 85% it merges silently. Below 55% it "
     "opens a new issue. In between, a human decides.", 4.0),

    (s_myreports([("Big pothole near Ramkund bridge, right lane", "CP-2026-0001", 2,
                   "Pothole", (180, 83, 9))],
                 "Added to CP-2026-0001 — that issue now has 2 reports."),
     "Two reports, one issue",
     "Both submissions are kept in full. The count drives severity, so the more people who "
     "report it, the higher it climbs the department's queue.", 3.5),

    (s_home(1, 2, 1), "Fifty reports, one ticket",
     "The counter tracks duplicates avoided. If fifty people report this pothole, the "
     "council sees one issue with fifty reports — not fifty tickets.", 3.5),

    (s_myreports([("Overflowing bin at CBS Chowk", "CP-2026-0002", 1, "Garbage", (101, 163, 13)),
                  ("Big pothole near Ramkund bridge, right lane", "CP-2026-0001", 2,
                   "Pothole", (180, 83, 9))]),
     "Different problems stay separate",
     "A different category, or a location beyond the radius for that kind of problem, "
     "correctly opens its own issue. Over-merging is the failure that matters most.", 3.5),

    (s_title(), "How the matching works",
     "Distance 50%, photo 20%, category 15%, wording 10%, recency 5% — renormalised when a "
     "signal is missing. Proximity alone never merges silently.", 4.0),
]


def main():
    os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    if os.path.exists(OUT_DIR):
        shutil.rmtree(OUT_DIR)
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs("public", exist_ok=True)

    n = 0
    total = len(SCENES)
    for i, (phone, heading, body, seconds) in enumerate(SCENES, start=1):
        frame = compose(phone, heading, body, i, total)
        held = int(seconds * FPS)
        for _ in range(held):
            frame.save(f"{OUT_DIR}/f{n:05d}.png")
            n += 1
        print(f"  scene {i}/{total}: {heading}  ({seconds}s)")

    print(f"Encoding {n} frames...")
    subprocess.run([
        "ffmpeg", "-y", "-loglevel", "error",
        "-framerate", str(FPS),
        "-i", f"{OUT_DIR}/f%05d.png",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
        "-movflags", "+faststart",
        OUTPUT,
    ], check=True)

    shutil.rmtree(OUT_DIR)
    size = os.path.getsize(OUTPUT) / 1024 / 1024
    print(f"Done: {OUTPUT}  ({size:.1f} MB, {n / FPS:.0f}s)")


if __name__ == "__main__":
    main()
