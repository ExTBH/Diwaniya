// Shared icon-generation toolkit for The Diwaniya.
// Renders design-system-accurate SVGs to PNG with real Aref Ruqaa Arabic shaping
// (resvg/rustybuzz). All colors come from design/design-system.json.
import { Resvg } from '@resvg/resvg-js';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
export const FONT_BOLD = resolve(here, '.fonts/ArefRuqaa-Bold.ttf');
export const ROOT = resolve(here, '..');

// Design tokens (majlis-night brand mark).
export const C = {
  maroon: '#6e1f2a',
  maroon2: '#8a2733',
  gold: '#d99a3c', // gold-bright
  goldSoft: '#e8c79a',
  cream: '#f4e9d5', // on-maroon / bg
  ink: '#3a1812',
};

/** Render an SVG string to a PNG buffer at a square pixel size, shaping with Aref Ruqaa. */
export function svgToPng(svg, size) {
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
    font: { fontFiles: [FONT_BOLD], loadSystemFonts: false, defaultFontFamily: 'Aref Ruqaa' },
    shapeRendering: 2,
    textRendering: 2,
  });
  return r.render().asPng();
}

export function writePng(relPath, buf) {
  const out = resolve(ROOT, relPath);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buf);
  return out;
}

// Sadu diagonal-hatch overlay — cream bands at 45deg (matches design/Logo.dc.html), 1024 grid.
function saduPattern(id, opacity = 0.08) {
  return `<pattern id="${id}" width="68" height="68" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="34" height="68" fill="rgba(244,233,213,${opacity})"/>
  </pattern>`;
}

const maroonGradient = (id) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${C.maroon}"/>
    <stop offset="1" stop-color="${C.maroon2}"/>
  </linearGradient>`;

/**
 * App icon ("any" purpose): maroon squircle, gold border, sadu hatch, the word الديوانية in gold.
 * Drawn on a 1024 grid; rasterized to any size.
 */
export function appIconSvg({ fontSize = 150, baseline = 565 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>${maroonGradient('bg')}${saduPattern('sadu', 0.08)}</defs>
  <rect x="0" y="0" width="1024" height="1024" rx="230" fill="url(#bg)"/>
  <rect x="0" y="0" width="1024" height="1024" rx="230" fill="url(#sadu)"/>
  <rect x="7" y="7" width="1010" height="1010" rx="223" fill="none" stroke="${C.gold}" stroke-width="14"/>
  <text x="512" y="${baseline}" text-anchor="middle" font-family="Aref Ruqaa" font-weight="700"
        font-size="${fontSize}" fill="${C.goldSoft}" direction="rtl">الديوانية</text>
</svg>`;
}

/**
 * Maskable icon: full-bleed maroon (no border — edges get masked), sadu hatch, word kept
 * inside the central 80% safe zone.
 */
export function maskableIconSvg({ fontSize = 120, baseline = 560 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>${maroonGradient('bg')}${saduPattern('sadu', 0.07)}</defs>
  <rect x="0" y="0" width="1024" height="1024" fill="url(#bg)"/>
  <rect x="0" y="0" width="1024" height="1024" fill="url(#sadu)"/>
  <text x="512" y="${baseline}" text-anchor="middle" font-family="Aref Ruqaa" font-weight="700"
        font-size="${fontSize}" fill="${C.goldSoft}" direction="rtl">الديوانية</text>
</svg>`;
}
