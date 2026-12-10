# Subscriber typography (self-hosted)

- `public/fonts/Alexandria-Variable.woff2`: Arabic (and Latin fallback). Converted from `Alexandria-VariableFont_wght.ttf` (weights 100–900) with fontTools (lossless, no subsetting). License: SIL OFL 1.1, `Alexandria-OFL.txt`.
- `public/fonts/BespokeStencil-Variable.woff2`: English (Latin only; weights 300–800), unmodified from the vendor's web package. License: ITF Free Font License, `BespokeStencil-FFL.txt`. It permits self-hosting for our own site but forbids making the files available to third parties, so do not republish the font file (for example in a public repository).

Declared with plain `@font-face` in `src/index.css` (English: Bespoke for every Latin letter and digit, Alexandria limited to Arabic script; Arabic: Alexandria first). Used only in the subscriber interface (`html[data-typography="subscriber"]`, set by the app shell). Admin and reception keep the existing fonts.

English digits 0-9 are drawn with Alexandria's plain lining figures (`Subscriber Figures`, unicode-range U+0030-0039); every English letter stays Bespoke Stencil.

## Bespoke Stencil is NOT in the repository (FFL)

The binary is git-ignored. Each developer installs it locally:

1. Download "Bespoke Stencil" from Fontshare (https://www.fontshare.com/fonts/bespoke-stencil) — the official source, "Download Family" web package.
2. Copy the variable web font (`BespokeStencil-Variable.woff2`) to `apps/web/public/fonts/BespokeStencil-Variable.woff2` (unmodified).
3. Restart `npm run dev:web`. Without the file the English text falls back to Alexandria/system-ui; nothing breaks (CI and production builds also work without it; supply the file at deploy time from private storage).
