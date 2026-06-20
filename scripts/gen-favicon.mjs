// Generates the favicon set and vector logos for The Diwaniya.
// Reuses the proven icon-lib toolkit (real Aref Ruqaa shaping via resvg).
//
// Outputs:
//   public/favicon.svg            - vector, font-outlined د on maroon squircle (no font dep)
//   public/favicon-32.png         - raster د mark
//   public/favicon-16.png         - raster د mark
//   public/favicon.ico            - 16/32/48 multi-size ico
//   public/icons/logo-wordmark.svg- full word الديوانية, font embedded (browser shaping)
//   public/icons/icon.svg         - app icon squircle + gold word, font embedded
import { readFileSync } from 'node:fs';
import opentype from 'opentype.js';
import pngToIco from 'png-to-ico';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { svgToPng, writePng, C, FONT_BOLD } from './icon-lib.mjs';

/** Render `svg` and return the tight bounding box of its opaque content. */
function contentBounds(svg, width) {
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    background: 'rgba(0,0,0,0)',
    font: { fontFiles: [FONT_BOLD], loadSystemFonts: false, defaultFontFamily: 'Aref Ruqaa' },
  });
  const img = r.render();
  const { pixels, width: pw, height: ph } = img;
  let minX = pw,
    maxX = 0,
    minY = ph,
    maxY = 0;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      if (pixels[(y * pw + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  // pixel scale relative to the svg user units
  const scale = pw / width;
  return { minX: minX / scale, maxX: maxX / scale, minY: minY / scale, maxY: maxY / scale };
}

const here = dirname(fileURLToPath(import.meta.url));
const WOFF2 = resolve(
  here,
  '../node_modules/@fontsource/aref-ruqaa/files/aref-ruqaa-arabic-700-normal.woff2',
);

function loadFont() {
  const buf = readFileSync(FONT_BOLD);
  return opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

const maroonGradient = (id) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${C.maroon}"/>
    <stop offset="1" stop-color="${C.maroon2}"/>
  </linearGradient>`;

// ---------------------------------------------------------------------------
// 1. favicon.svg — outlined isolated dāl on a maroon squircle, no font dependency.
// ---------------------------------------------------------------------------
function buildFaviconSvg() {
  const font = loadFont();
  const fontSize = 46; // px on the 64 grid
  // First lay the glyph at an arbitrary baseline to measure it, then recenter.
  const probe = font.getPath('د', 0, 0, fontSize);
  const bb = probe.getBoundingBox();
  const glyphW = bb.x2 - bb.x1;
  const glyphH = bb.y2 - bb.y1;
  // Translate so the glyph bbox center sits at the squircle center (32,32).
  const x = 32 - (bb.x1 + glyphW / 2);
  const y = 32 - (bb.y1 + glyphH / 2);
  const d = font.getPath('د', x, y, fontSize).toPathData(3);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>${maroonGradient('bg')}</defs>
  <rect x="0" y="0" width="64" height="64" rx="15" fill="url(#bg)"/>
  <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.25" fill="none" stroke="${C.gold}" stroke-width="1.5"/>
  <path d="${d}" fill="${C.goldSoft}"/>
</svg>
`;
}

// ---------------------------------------------------------------------------
// 2. raster د mark — <text> on squircle, shaped by the real font via resvg.
// ---------------------------------------------------------------------------
function faviconTextSvg() {
  // 64-grid; matched to favicon.svg look. Baseline tuned to vertically center د.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>${maroonGradient('bg')}</defs>
  <rect x="0" y="0" width="64" height="64" rx="15" fill="url(#bg)"/>
  <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.25" fill="none" stroke="${C.gold}" stroke-width="1.5"/>
  <text x="32" y="46" text-anchor="middle" font-family="Aref Ruqaa" font-weight="700"
        font-size="46" fill="${C.goldSoft}" direction="rtl">د</text>
</svg>`;
}

// ---------------------------------------------------------------------------
// 4/5. font-embedded wordmark + app-icon SVGs (browser shapes Arabic correctly).
// ---------------------------------------------------------------------------
function fontFaceStyle() {
  const b64 = readFileSync(WOFF2).toString('base64');
  return `@font-face{font-family:'Aref Ruqaa';font-weight:700;font-style:normal;src:url(data:font/woff2;base64,${b64}) format('woff2');}`;
}

function buildWordmarkSvg() {
  const fontSize = 160;
  const baseline = 200;
  // opentype's unshaped advance is wider than the actual shaped (connected) word,
  // so render once on a generous canvas, measure the real opaque bounds, then emit
  // a viewBox cropped tightly around the rendered glyphs with even padding.
  const font = loadFont();
  const canvasW = Math.ceil(font.getAdvanceWidth('الديوانية', fontSize)) + 80;
  const canvasH = 320;
  const draw = (vbW, vbH, x, y) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}" width="${vbW}" height="${vbH}">
  <defs><style>${fontFaceStyle()}</style></defs>
  <text x="${x}" y="${y}" text-anchor="end" font-family="Aref Ruqaa" font-weight="700"
        font-size="${fontSize}" fill="${C.maroon}" direction="rtl">الديوانية</text>
</svg>
`;
  const probe = draw(canvasW, canvasH, canvasW - 20, baseline);
  const b = contentBounds(probe, canvasW);
  const pad = 20;
  const w = Math.ceil(b.maxX - b.minX + pad * 2);
  const h = Math.ceil(b.maxY - b.minY + pad * 2);
  // shift the text so the content box's top-left maps to (pad, pad)
  const x = canvasW - 20 - b.minX + pad;
  const y = baseline - b.minY + pad;
  return draw(w, h, x, y);
}

function buildIconSvg() {
  const sadu = `<pattern id="sadu" width="68" height="68" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="34" height="68" fill="rgba(244,233,213,0.08)"/>
  </pattern>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>${maroonGradient('bg')}${sadu}<style>${fontFaceStyle()}</style></defs>
  <rect x="0" y="0" width="1024" height="1024" rx="230" fill="url(#bg)"/>
  <rect x="0" y="0" width="1024" height="1024" rx="230" fill="url(#sadu)"/>
  <rect x="7" y="7" width="1010" height="1010" rx="223" fill="none" stroke="${C.gold}" stroke-width="14"/>
  <text x="512" y="581" text-anchor="middle" font-family="Aref Ruqaa" font-weight="700"
        font-size="238" fill="${C.goldSoft}" direction="rtl">الديوانية</text>
</svg>
`;
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------
const faviconSvg = buildFaviconSvg();
writePng('public/favicon.svg', Buffer.from(faviconSvg, 'utf8'));

const textSvg = faviconTextSvg();
const png32 = svgToPng(textSvg, 32);
const png16 = svgToPng(textSvg, 16);
writePng('public/favicon-32.png', png32);
writePng('public/favicon-16.png', png16);

const png48 = svgToPng(textSvg, 48);
const ico = await pngToIco([png16, png32, png48]);
writePng('public/favicon.ico', ico);

writePng('public/icons/logo-wordmark.svg', Buffer.from(buildWordmarkSvg(), 'utf8'));
writePng('public/icons/icon.svg', Buffer.from(buildIconSvg(), 'utf8'));

// Verify renders
writePng('verify-favicon.png', svgToPng(faviconSvg, 64));
writePng('verify-wordmark.png', svgToPng(buildWordmarkSvg(), 400));

console.log('done');
