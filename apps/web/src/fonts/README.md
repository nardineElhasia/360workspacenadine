# Subscriber typography (self-hosted)

- `public/fonts/SpaceGrotesk-Variable.woff2`: English text and numbers (weights 300–700). Converted losslessly from `SpaceGrotesk-VariableFont_wght.ttf` (fontTools, no subsetting). License: SIL OFL 1.1, `SpaceGrotesk-OFL.txt`.
- `public/fonts/Alexandria-Variable.woff2`: Arabic (weights 100–900), Latin fallback in Arabic mode. Converted from `Alexandria-VariableFont_wght.ttf`. License: SIL OFL 1.1, `Alexandria-OFL.txt`.

Both are OFL, so they may live in the repository. Declared with plain `@font-face` in `src/index.css`: English uses Space Grotesk for every Latin letter and digit, with Alexandria limited to Arabic script; Arabic starts with Alexandria. Used only in the subscriber interface (`html[data-typography="subscriber"]`, set by the app shell). Admin and reception keep the existing fonts.
