# FieldNotes brand sources

Edit only these files; `pnpm brand:build` makes every picture from them (see
"Brand" in the main README).

| File | What it is |
|---|---|
| `mark.svg` | The mark: a notebook page with a folded corner and a four-bar sound wave |
| `icon-background.svg` | The colour behind the mark in every icon (one `<rect fill>`) |
| `wordmark.svg` | The word "FieldNotes" in the system font, with room for the mark on the left |
| `alternatives/*.svg` | Other marks; `pnpm brand:use <name>` copies one over `mark.svg` and rebuilds |
| `out/` | Logo files made by the build (`logo.svg`, `logo-dark.svg`, `mark-tile.svg`) |
| `preview.png` | Made by the build: every icon at 48-192 px, on light, dark and coloured backgrounds, in the shapes Android launchers cut |

## Rules for a mark (the build checks the first three)

- A 256 x 256 box with two groups: `<g id="page">` (drawn off-white) and
  `<g id="wave">` (drawn amber). Their shapes carry no colour, stroke, text,
  picture, gradient or effect of their own.
- Every point of the page stays within 132 of the centre (128, 128): Android
  cuts round icons to a circle, and the build scales the box so that circle
  fits its safe zone.
- No text inside the icon.
- Flat shapes, no gradients; readable at 48 px (look at `preview.png`).
- Original: do not imitate any existing app, logo or brand.

The page and wave colours (`#F8FAF5`, `#F59E0B`) and the size of the mark in
each kind of icon are set at the top of `scripts/brand-build.mjs`; the green
(`#14532D`) comes from `icon-background.svg`. If you change a colour, change
it in `apps/mobile/app.json` (icon and launch-screen background) and
`apps/web/src/app/manifest.ts` too.
