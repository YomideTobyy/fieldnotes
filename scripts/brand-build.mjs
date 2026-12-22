// pnpm brand:build              every PNG, ICO and SVG of the FieldNotes identity, from branding/*.svg
// pnpm brand:build --check      the same, but only says whether the committed files are up to date
//                                (SVGs byte for byte, pictures by their pixels: see difference())
// pnpm brand:use <name>         makes branding/alternatives/<name>.svg the mark, then builds
//
// Sources (the only files to edit by hand): branding/mark.svg, branding/icon-background.svg,
// branding/wordmark.svg. Everything else is written by this script. No network, no fonts: no
// generated image contains text, so the same sources give the same bytes on every run.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const brand = join(root, 'branding');

const PAGE = '#F8FAF5';
const WAVE = '#F59E0B';
/** The mark's box: every mark is drawn in 256 x 256, centred. */
const BOX = 256;
/** How far from the centre a mark may reach (the page's corners): checked below. */
const MAX_RADIUS = 132;

// --- Arguments -------------------------------------------------------------

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const useIndex = args.indexOf('--use');
if (useIndex !== -1 && checkOnly) {
  console.error('--check only compares: it cannot be combined with --use (which changes branding/mark.svg).');
  process.exit(1);
}
if (useIndex !== -1) {
  const name = args[useIndex + 1] ?? '';
  const source = join(brand, 'alternatives', `${name}.svg`);
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(source)) {
    console.error(`No such alternative "${name}". Choose one of the files in branding/alternatives/ (without .svg).`);
    process.exit(1);
  }
  copyFileSync(source, join(brand, 'mark.svg'));
  console.log(`branding/mark.svg is now ${relative(root, source)}.`);
}

// --- Sources ---------------------------------------------------------------

const read = (name) => readFileSync(join(brand, name), 'utf8');
const markSource = read('mark.svg');
const background = /<rect[^>]*fill="(#[0-9A-Fa-f]{6})"/.exec(read('icon-background.svg'))?.[1];
const wordmark = read('wordmark.svg');
if (!background) throw new Error('branding/icon-background.svg: expected one <rect fill="#rrggbb">');
// The same green is written in two settings files, which the build does not rewrite.
for (const file of ['apps/mobile/app.json', 'apps/web/src/app/manifest.ts']) {
  const colours = readFileSync(join(root, file), 'utf8').match(/#[0-9A-Fa-f]{6}\b/g) ?? [];
  const other = colours.filter((colour) => colour.toUpperCase() !== background.toUpperCase());
  if (colours.length === 0 || other.length > 0) {
    throw new Error(`${file}: set every background colour to ${background} (the colour of branding/icon-background.svg), found ${other.join(', ') || 'none'}`);
  }
}

/** A mark's group: its shapes, without fills of their own (the group's colour is used). */
function group(svg, id) {
  const found = new RegExp(`<g id="${id}"[^>]*>([\\s\\S]*?)</g>`).exec(svg);
  if (!found) throw new Error(`branding/mark.svg: no <g id="${id}"> group`);
  const shapes = found[1].replace(/<!--[\s\S]*?-->/g, '').trim();
  if (/<(g|text|image|use|linearGradient|radialGradient|pattern|filter|foreignObject|script|style)\b|href=|url\(|fill=|stroke=|style=|transform=|\son\w+=/i.test(shapes)) {
    throw new Error(`branding/mark.svg, group "${id}": flat shapes only (path, rect, circle...), not nested, with no fill, style, transform, text, image or effect of their own`);
  }
  return shapes;
}
const page = group(markSource, 'page');
const wave = group(markSource, 'wave');
await checkReach(page);

/**
 * The page must fit the circle Android crops round icons to (see MAX_RADIUS):
 * drawn, then every pixel outside the circle must be empty.
 */
async function checkReach(shapes) {
  const { data, info } = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${BOX}" height="${BOX}"><g fill="#000">${shapes}</g></svg>`))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const alpha = data[(y * info.width + x) * info.channels + info.channels - 1];
      // The pixel's nearest corner to the centre: only pixels wholly outside count.
      const r = Math.hypot(Math.max(0, Math.abs(x + 0.5 - BOX / 2) - 0.5), Math.max(0, Math.abs(y + 0.5 - BOX / 2) - 0.5));
      if (alpha > 0 && r > MAX_RADIUS) {
        throw new Error(`branding/mark.svg: the page reaches ${r.toFixed(1)} from the centre at (${x}, ${y}); at most ${MAX_RADIUS}, or Android cuts it off`);
      }
    }
  }
}

// --- Drawing ---------------------------------------------------------------

/** The mark in colour: flat shapes, the page then the bars. */
const markColour = `<g fill="${PAGE}">${page}</g><g fill="${WAVE}">${wave}</g>`;
/** The mark in one colour (Android themed icons): the page, with the bars cut out. */
const markMono = (id) =>
  `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${BOX}" height="${BOX}"><rect width="${BOX}" height="${BOX}" fill="#000"/><g fill="#fff">${page}</g><g fill="#000">${wave}</g></mask><rect width="${BOX}" height="${BOX}" fill="#fff" mask="url(#${id})"/>`;

/**
 * An SVG of width x height pixels: an optional background (rounded by
 * `radius`, a share of the width), and the mark's 256 box scaled to `share` of
 * the shorter side, centred.
 */
function drawing({ width, height = width, share, back = background, radius = 0, mono = false }) {
  const scale = (Math.min(width, height) * share) / BOX;
  const x = (width - BOX * scale) / 2;
  const y = (height - BOX * scale) / 2;
  const rx = radius ? ` rx="${round(width * radius)}"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
    (back ? `<rect width="${width}" height="${height}"${rx} fill="${back}"/>` : '') +
    `<g transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})">${mono ? markMono('m') : markColour}</g></svg>`
  );
}
const round = (n) => Math.round(n * 10000) / 10000;

/** The shares, so each use keeps its safe zone. */
const SHARE = {
  // A rounded tile (favicons, the dashboard, the app's sign-in screen): big, it is small on screen.
  tile: 0.92,
  // A square without rounding (the 1024 icon, Apple's touch icon): the system rounds it.
  square: 0.76,
  // Android's adaptive icon foreground: the page inside the 66 dp safe circle of 108 dp.
  adaptive: 0.57,
  // A maskable web icon: inside the 80 % safe circle.
  maskable: 0.74,
};
const TILE_RADIUS = 0.22;

/** PNG bytes from an SVG, small (flat colours: a palette) and without metadata. */
async function png(svg, { opaque = false } = {}) {
  let image = sharp(Buffer.from(svg), { density: 72 });
  if (opaque) image = image.flatten({ background }).removeAlpha();
  return image.png({ compressionLevel: 9, palette: true, quality: 100, effort: 10, dither: 0 }).toBuffer();
}

/** An .ico holding PNG images (every browser and Windows since Vista read these). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

// --- Outputs ---------------------------------------------------------------

const outputs = new Map();
const put = (path, data) => outputs.set(path, typeof data === 'string' ? Buffer.from(data, 'utf8') : data);

const tileSvg = (size) => drawing({ width: size, share: SHARE.tile, radius: TILE_RADIUS });
const notice = '<!-- Made by pnpm brand:build from branding/mark.svg: do not edit. -->';
const tileVector = tileSvg(BOX).replace('<svg ', `<svg role="img" aria-label="FieldNotes" `).replace('>', `>${notice}`);

// branding/out: the vector logo files.
put('branding/out/mark-tile.svg', tileVector);
// The logo (mark + wordmark) in two fixed versions, for pages that choose by
// theme themselves (the README uses <picture>): an SVG's own dark-mode rule is
// not followed everywhere.
const logo = (word) =>
  wordmark
    .replace(/<rect id="mark-slot"[^>]*\/>/, `<g>${drawing({ width: 128, share: SHARE.tile, radius: TILE_RADIUS }).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`)
    .replace(/\s*@media[^{]*\{[^}]*\}\s*\}/, '')
    .replace(/(\.word \{ fill: )#[0-9A-Fa-f]{6}/, `$1${word}`)
    .replace(/<!--[\s\S]*?-->/, notice);
put('branding/out/logo.svg', logo(background));
put('branding/out/logo-dark.svg', logo(PAGE));

// The phone app (app.json points at these).
put('apps/mobile/assets/brand/icon.png', await png(drawing({ width: 1024, share: SHARE.square }), { opaque: true }));
put('apps/mobile/assets/brand/adaptive-foreground.png', await png(drawing({ width: 1024, share: SHARE.adaptive, back: null })));
put('apps/mobile/assets/brand/adaptive-monochrome.png', await png(drawing({ width: 1024, share: SHARE.adaptive, back: null, mono: true })));
put('apps/mobile/assets/brand/splash-icon.png', await png(drawing({ width: 1024, share: SHARE.adaptive, back: null })));
for (const [suffix, size] of [['', 64], ['@2x', 128], ['@3x', 192]]) {
  put(`apps/mobile/assets/brand/mark-tile${suffix}.png`, await png(tileSvg(size)));
}

// The dashboard: Next.js picks up the files in src/app by name; public/ holds the rest.
put('apps/web/src/app/icon.svg', tileVector);
put('apps/web/src/app/icon.png', await png(tileSvg(32)));
put('apps/web/src/app/apple-icon.png', await png(drawing({ width: 180, share: SHARE.square }), { opaque: true }));
put('apps/web/src/app/favicon.ico', ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(tileSvg(size)) })))));
put('apps/web/src/app/opengraph-image.png', await png(drawing({ width: 1200, height: 630, share: 0.62 }), { opaque: true }));
put('apps/web/public/brand/mark-tile.svg', tileVector);
put('apps/web/public/icons/icon-192.png', await png(tileSvg(192)));
put('apps/web/public/icons/icon-512.png', await png(tileSvg(512)));
put('apps/web/public/icons/maskable-512.png', await png(drawing({ width: 512, share: SHARE.maskable }), { opaque: true }));

// branding/preview.png: how it looks where it will be seen.
put('branding/preview.png', await preview());

async function preview() {
  const sizes = [48, 72, 96, 192];
  const gap = 16;
  const pad = 24;
  const backgrounds = ['#F5F5F5', '#121212', '#2B4C7E'];
  const full = await sharp(Buffer.from(drawing({ width: 1024, share: SHARE.square }))).png().toBuffer();
  const adaptive = await sharp(Buffer.from(drawing({ width: 1024, share: SHARE.adaptive }))).png().toBuffer();
  // A themed icon: Android colours the one-colour layer from the wallpaper.
  const themed = await sharp(Buffer.from(drawing({ width: 1024, share: SHARE.adaptive, back: '#CFE6D6', mono: true }).replace(/fill="#fff" mask/, 'fill="#0F3D24" mask')))
    .png()
    .toBuffer();
  // Launchers show the middle 72 dp of the 108 dp adaptive layers, then cut a shape.
  const visible = Math.round((1024 * 72) / 108);
  const inset = Math.round((1024 - visible) / 2);
  const shapes = {
    circle: (s) => `<circle cx="${s / 2}" cy="${s / 2}" r="${s / 2}"/>`,
    rounded: (s) => `<rect width="${s}" height="${s}" rx="${round(s * 0.2)}"/>`,
    squircle: (s) => {
      const points = Array.from({ length: 96 }, (_, i) => {
        const a = (i / 96) * 2 * Math.PI;
        const c = Math.cos(a);
        const n = Math.sin(a);
        const x = (s / 2) * (1 + Math.sign(c) * Math.abs(c) ** 0.5);
        const y = (s / 2) * (1 + Math.sign(n) * Math.abs(n) ** 0.5);
        return `${round(x)},${round(y)}`;
      });
      return `<polygon points="${points.join(' ')}"/>`;
    },
  };
  async function cut(source, size, shape, crop = true) {
    let image = sharp(source);
    if (crop) image = image.extract({ left: inset, top: inset, width: visible, height: visible });
    const resized = await image.resize(size, size, { kernel: 'lanczos3' }).png().toBuffer();
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${shapes[shape](size)}</svg>`);
    return sharp(resized).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  }
  // Columns: the plain icon (rounded by the system), the adaptive icon in three shapes, the themed icon.
  const columns = [
    (s) => cut(full, s, 'rounded', false),
    (s) => cut(adaptive, s, 'circle'),
    (s) => cut(adaptive, s, 'rounded'),
    (s) => cut(adaptive, s, 'squircle'),
    (s) => cut(themed, s, 'circle'),
  ];
  const groupWidth = sizes.reduce((sum, s) => sum + s, 0) + gap * (sizes.length - 1);
  const width = pad * 2 + columns.length * groupWidth + (columns.length - 1) * pad * 2;
  const rowHeight = Math.max(...sizes) + pad * 2;
  const layers = [];
  for (const [row, colour] of backgrounds.entries()) {
    layers.push({ input: { create: { width, height: rowHeight, channels: 4, background: colour } }, left: 0, top: row * rowHeight });
    let left = pad;
    for (const column of columns) {
      for (const size of sizes) {
        layers.push({ input: await column(size), left, top: row * rowHeight + pad + (Math.max(...sizes) - size) / 2 });
        left += size + gap;
      }
      left += pad * 2 - gap;
    }
  }
  return sharp({ create: { width, height: rowHeight * backgrounds.length, channels: 4, background: '#ffffff' } })
    .composite(layers)
    .png({ compressionLevel: 9, palette: true, effort: 10, dither: 0 })
    .toBuffer();
}

// --- Write (or compare) ------------------------------------------------------

/** The PNG images inside a file: the file itself, or each entry of an .ico. */
function pngsIn(path, data) {
  if (!path.endsWith('.ico')) return [data];
  const count = data.readUInt16LE(4);
  return Array.from({ length: count }, (_, i) => {
    const size = data.readUInt32LE(6 + 16 * i + 8);
    const offset = data.readUInt32LE(6 + 16 * i + 12);
    return data.subarray(offset, offset + size);
  });
}

/**
 * Whether a committed picture shows what the build would make. SVGs must match
 * byte for byte. PNG bytes differ slightly between operating systems (the
 * image library rounds and picks palettes its own way), so pictures are
 * compared by their pixels: same size, and at most 1 % of pixels differing by
 * more than a faint edge (24 of 255 in a channel). Returns null when the same,
 * or why not.
 */
async function difference(path, committed, made) {
  if (committed.equals(made)) return null;
  if (!/\.(png|ico)$/.test(path)) return 'different content';
  const a = pngsIn(path, committed);
  const b = pngsIn(path, made);
  if (a.length !== b.length) return `${a.length} images instead of ${b.length}`;
  for (let i = 0; i < a.length; i++) {
    const [x, y] = await Promise.all([a[i], b[i]].map((png) => sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
    if (x.info.width !== y.info.width || x.info.height !== y.info.height) {
      return `${x.info.width}x${x.info.height} instead of ${y.info.width}x${y.info.height}`;
    }
    let off = 0;
    for (let p = 0; p < x.data.length; p += 4) {
      const far = [0, 1, 2, 3].some((c) => Math.abs(x.data[p + c] - y.data[p + c]) > 24);
      if (far) off += 1;
    }
    const share = off / (x.data.length / 4);
    if (share > 0.01) return `${(share * 100).toFixed(2)} % of pixels differ`;
    if (off > 0) console.log(`  ${path}: ${(share * 100).toFixed(3)} % of pixels differ slightly (allowed)`);
  }
  return null;
}

let stale = 0;
for (const [path, data] of outputs) {
  const target = join(root, path);
  if (checkOnly) {
    const why = existsSync(target) ? await difference(path, readFileSync(target), data) : 'missing';
    if (why) {
      stale += 1;
      console.log(`out of date: ${path} (${why})`);
    }
    continue;
  }
  const same = existsSync(target) && readFileSync(target).equals(data);
  if (!same) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  console.log(`${same ? 'unchanged' : 'written  '}  ${path}  (${(data.length / 1024).toFixed(1)} KB)`);
}
if (checkOnly) {
  console.log(stale ? `${stale} file(s) out of date: run pnpm brand:build.` : `All ${outputs.size} files are up to date.`);
  process.exit(stale ? 1 : 0);
}
