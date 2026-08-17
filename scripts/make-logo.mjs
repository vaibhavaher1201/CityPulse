/**
 * Generates every CityPulse icon from one vector definition.
 *
 *   node scripts/make-logo.mjs
 *
 * The mark: a map pin with a pulse line cut out of its head, broadcasting
 * signal arcs on both sides. The pin says "a problem, at this exact spot"; the
 * arcs say "reported by many people" — the two ideas the whole product is built
 * on. The cut-out pulse means the icon works on any background, because the
 * line is transparency rather than a painted colour.
 *
 * Requires sharp, which the web app already depends on.
 */
import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const BRAND = "#1b6ff5";
const BRAND_DEEP = "#1245b0";

/** The mark alone, drawn in `colour`, on a transparent canvas. Square, 1024. */
function markSvg(colour = "#ffffff") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="180 130 664 640">
  <defs>
    <mask id="pinMask">
      <rect x="0" y="0" width="1024" height="1024" fill="black"/>
      <path d="M 512 248
               C 439 248 380 307 380 380
               C 380 460 512 700 512 700
               C 512 700 644 460 644 380
               C 644 307 585 248 512 248 Z" fill="white"/>
      <polyline points="415,380 460,380 485,330 515,437 548,352 572,380 609,380"
                fill="none" stroke="black" stroke-width="26"
                stroke-linecap="round" stroke-linejoin="round"/>
    </mask>
  </defs>

  <!-- signal arcs: right side -->
  <path d="M 647 219 A 210 210 0 0 1 647 541" fill="none" stroke="${colour}"
        stroke-width="34" stroke-linecap="round" opacity="0.95"/>
  <path d="M 692 165 A 280 280 0 0 1 692 595" fill="none" stroke="${colour}"
        stroke-width="30" stroke-linecap="round" opacity="0.55"/>

  <!-- signal arcs: left side -->
  <path d="M 377 219 A 210 210 0 0 0 377 541" fill="none" stroke="${colour}"
        stroke-width="34" stroke-linecap="round" opacity="0.95"/>
  <path d="M 332 165 A 280 280 0 0 0 332 595" fill="none" stroke="${colour}"
        stroke-width="30" stroke-linecap="round" opacity="0.55"/>

  <!-- the pin, with the pulse line cut out of it -->
  <rect x="0" y="0" width="1024" height="1024" fill="${colour}" mask="url(#pinMask)"/>
</svg>`;
}

/** Brand gradient tile. */
function backgroundSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3b8bff"/>
      <stop offset="55%" stop-color="${BRAND}"/>
      <stop offset="100%" stop-color="${BRAND_DEEP}"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" fill="url(#g)"/>
</svg>`;
}

/** Render the mark to a PNG buffer at `size` px. */
async function renderMark(size, colour = "#ffffff") {
  return sharp(Buffer.from(markSvg(colour)), { density: 400 })
    .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

/** Mark centred on the brand gradient. */
async function composed(canvas, markSize) {
  const mark = await renderMark(markSize);
  return sharp(Buffer.from(backgroundSvg(canvas)))
    .composite([{ input: mark, gravity: "centre" }])
    .png()
    .toBuffer();
}

/** Mark on transparency, sized for Android's adaptive-icon safe zone. */
async function transparent(canvas, markSize) {
  const mark = await renderMark(markSize);
  return sharp({
    create: { width: canvas, height: canvas, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: mark, gravity: "centre" }])
    .png()
    .toBuffer();
}

async function write(path, buffer) {
  const full = resolve(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, buffer);
  console.log(`  ${path}  (${(buffer.byteLength / 1024).toFixed(1)} kB)`);
}

async function main() {
  console.log("Generating CityPulse icons...");

  // --- Android / Expo -----------------------------------------------------
  await write("mobile/assets/icon.png", await composed(1024, 660));

  // Android crops adaptive icons to whatever shape the launcher uses, so the
  // artwork has to sit inside the middle ~66%. 560 of 1024 leaves margin.
  await write("mobile/assets/adaptive-icon.png", await transparent(1024, 560));

  await write("mobile/assets/splash-icon.png", await transparent(1024, 620));
  await write("mobile/assets/favicon.png", await composed(96, 66));

  // --- Web ----------------------------------------------------------------
  await write("src/app/icon.png", await composed(512, 330));
  await write("src/app/apple-icon.png", await composed(180, 116));
  await write("public/logo.png", await composed(512, 330));
  await write("public/logo-mark.png", await transparent(512, 460));

  // --- Source vector ------------------------------------------------------
  await write("public/logo.svg", Buffer.from(markSvg(BRAND)));
  await write("public/logo-white.svg", Buffer.from(markSvg("#ffffff")));

  // --- Preview sheet ------------------------------------------------------
  const previewBg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="380">
    <rect width="900" height="380" fill="#0f172a"/>
    <text x="40" y="52" fill="#e2e8f0" font-family="sans-serif" font-size="26" font-weight="700">CityPulse</text>
    <text x="40" y="82" fill="#94a3b8" font-family="sans-serif" font-size="15">App icon at real launcher sizes, plus the mark on its own</text>
    <text x="60" y="330" fill="#64748b" font-family="sans-serif" font-size="13">192 px</text>
    <text x="300" y="330" fill="#64748b" font-family="sans-serif" font-size="13">96 px</text>
    <text x="440" y="330" fill="#64748b" font-family="sans-serif" font-size="13">48 px</text>
    <text x="620" y="330" fill="#64748b" font-family="sans-serif" font-size="13">mark only</text>
  </svg>`;

  const rounded = async (size) => {
    const img = await composed(size, Math.round(size * 0.64));
    const radius = Math.round(size * 0.22);
    const maskSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`;
    return sharp(img)
      .composite([{ input: Buffer.from(maskSvg), blend: "dest-in" }])
      .png()
      .toBuffer();
  };

  await write(
    "public/logo-preview.png",
    await sharp(Buffer.from(previewBg))
      .composite([
        { input: await rounded(192), left: 40, top: 110 },
        { input: await rounded(96), left: 280, top: 110 },
        { input: await rounded(48), left: 420, top: 110 },
        { input: await renderMark(180), left: 600, top: 110 },
      ])
      .png()
      .toBuffer(),
  );

  console.log("Done.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
