// Production raster app-icon generator for The Diwaniya PWA.
// Reuses the proven rendering pipeline in ./icon-lib.mjs. Parameters below are
// visually approved — do not change without re-verifying the rendered PNGs.
import { appIconSvg, maskableIconSvg, svgToPng, writePng } from './icon-lib.mjs';

const targets = [
  {
    path: 'public/icons/pwa-192.png',
    svg: appIconSvg({ fontSize: 238, baseline: 581 }),
    size: 192,
  },
  {
    path: 'public/icons/pwa-512.png',
    svg: appIconSvg({ fontSize: 238, baseline: 581 }),
    size: 512,
  },
  {
    path: 'public/icons/maskable-192.png',
    svg: maskableIconSvg({ fontSize: 208, baseline: 572 }),
    size: 192,
  },
  {
    path: 'public/icons/maskable-512.png',
    svg: maskableIconSvg({ fontSize: 208, baseline: 572 }),
    size: 512,
  },
  {
    path: 'public/apple-touch-icon.png',
    svg: maskableIconSvg({ fontSize: 224, baseline: 577 }),
    size: 180,
  },
];

for (const { path, svg, size } of targets) {
  const buf = svgToPng(svg, size);
  const out = writePng(path, buf);
  console.log(`wrote ${out} (${buf.length} bytes)`);
}
