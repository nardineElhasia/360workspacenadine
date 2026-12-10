# 360 Space — Brand Guidelines (Tanmia 360 identity)

360 Space is a product of **Tanmia 360** (Benghazi). The app uses the Tanmia 360 identity directly; it does not invent a sub-brand.

## 1. Sources

Extracted on 2026-12-09 from https://www.tanmia360.org/ar: its compiled CSS, its logo files and its favicon. Nothing is guessed.

| Asset | Source | In repo |
|---|---|---|
| Horizontal logo (red, 164×54) | site header `red-logo.png` | `apps/web/public/brand/tanmia-360-logo.png` |
| Stacked mark (188×256) | site favicon | `apps/web/public/brand/tanmia-360-logo-stacked.png`, `apps/web/src/app/favicon.ico` |
| Brand red `#ED1C24` | site CSS (buttons, `redBorder`, accents) | `--tanmia-red` |
| Ink `#231F20` | site CSS body/heading text | `--tanmia-ink` |
| Deep red `#770E12` | site CSS hover/dark accents | `--tanmia-deep` |
| Typeface Alexandria | site CSS `font-family` | `--font-heading` |

**No dedicated 360 Space logo exists** on the site, and no white or monochrome logo variant is published. The app therefore shows the Tanmia 360 logo with the product name set beside it in type (`ProductLockup`), and never a fabricated logo.

Naming note: the site calls the space **"فضاء 360"**, while the app uses "مساحة 360" (`commonText.appName`). It has not been renamed; the product owner should decide.

## 2. Logo usage

- Use the files as supplied. Do not recolour, stretch, crop, add shadows, outline or place them on a busy image.
- Components: `TanmiaLogo` (horizontal), `TanmiaMark` (stacked) and `ProductLockup` (logo + divider + product name) in `apps/web/src/components/app/brand.tsx`. They set only the height; the width follows the aspect ratio.
- Clear space: at least the height of the "360" numerals on every side. Minimum height is 24 px for the horizontal logo and 64 px for the stacked mark.
- Backgrounds: white or very light neutrals. In dark mode, put the logo on a light surface (a white rounded tile), because no light-on-dark variant exists.

## 3. Colour: 60 / 30 / 10

| Share | Role | Light | Dark |
|---|---|---|---|
| 60% | Surfaces (background, cards) | `#FFFFFF` | `#121011` / card `#1B1819` |
| 30% | Text and neutrals (ink, muted, borders) | `#231F20`, `#6B6567`, `#ECE9EA` | `#F4F2F2`, `#A39D9F`, `#2C2829` |
| 10% | Brand red (primary action, active nav, focus, key figures) | `#D7141C` | `#D7141C` |

Red is an accent. Never use it for large backgrounds, body text or decoration.

### Contrast (WCAG 2.2)

| Pair | Ratio | Use |
|---|---|---|
| White on `#D7141C` | 5.24 : 1 | primary buttons (AA, normal text) |
| White on `#ED1C24` | 4.38 : 1 | fails AA for normal text, so only the logo, the accent bars and the focus ring use it |
| `#C8101A` on white | 5.92 : 1 | red text and links (`brand-text`) |
| `#FF5C61` on `#121011` | 6.28 : 1 | red text in dark mode |
| `#6B6567` on white | 5.70 : 1 | muted text |
| `#A39D9F` on `#121011` | 7.11 : 1 | muted text in dark mode |

### Status colours

| Token | Light | Dark | Use |
|---|---|---|---|
| `success` | `#0F7A4A` | `#4AD295` | confirmed, checked in, paid |
| `warning` | `#9A5B00` | `#F5B84D` | pending, offline, expiring |
| `info` | `#1F5FA8` | `#7FB2F0` | neutral information |
| `destructive` | `#B3121A` | `#FF5C61` | errors, cancellations |

Destructive actions use the soft red variant (`bg-brand-soft`), so they are not confused with the solid red primary action.

## 4. Typography

| Role | Typeface | Why |
|---|---|---|
| Headings, figures, product name | **Alexandria** (Arabic and Latin) | The official Tanmia 360 face |
| Body, forms, tables, dense UI | **IBM Plex Sans Arabic** and **IBM Plex Sans** | More legible than Alexandria at small sizes; matched Arabic and Latin designs |

- Fonts load through `next/font` (`apps/web/src/app/layout.tsx`) with `display: swap`.
- Scale: page title 28 px; section title 16 px semibold; body 14 px; captions 12–13 px; labels 11 px uppercase (Latin only).
- Headings use −0.01em letter spacing. Arabic text gets no letter spacing.

## 5. Shape, spacing and elevation

- Radius: base `0.75rem`. Inputs and buttons use `rounded-lg`, cards `rounded-xl`, dialogs `rounded-2xl`, badges and avatars `rounded-full`.
- Spacing: 4 px grid. Cards have 20 px padding; pages use 16 / 24 / 32 px gutters (mobile / tablet / desktop).
- Elevation: 1 px borders do the work. Shadows are only on overlays (`shadow-lg shadow-black/5`).
- No decorative gradients and no invented patterns. The only ornament is the site's red accent bar: the active navigation item has a 2 px red bar on its start edge.

## 6. Icons and motion

- Icons: Lucide only, 16 px in controls and 20 px in stat chips, `stroke-width` default. An icon that carries meaning needs a text label or `aria-label`.
- Motion: 150–200 ms colour and opacity transitions with `--ease-out-soft`; buttons scale to 0.98 when pressed. `prefers-reduced-motion` turns all of it off.

## 7. Bilingual, RTL and responsive

- The `dir` attribute on `<html>` follows the language. Use logical utilities only (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `text-start`).
- Directional icons (arrows, chevrons) flip in RTL. Numbers and times keep their order.
- Breakpoints: mobile under 640 px, tablet 640–1023 px, desktop 1024 px and up. The sidebar becomes a sheet below `lg`.

## 8. Dark mode

- Near-black warm neutrals (`#121011`) instead of pure black. Cards sit one step lighter.
- Red keeps the same hue: primary stays `#D7141C`; red text lightens to `#FF5C61` to keep its contrast.
- The logo sits on a white tile (see §2).

## 9. Where it lives

- Tokens: `packages/ui/src/styles/globals.css` (`:root`, `.dark`, `@theme inline`)
- Shared components: `packages/ui/src/components/*`, `apps/web/src/components/app/ui.tsx`, `brand.tsx`, `app-shell.tsx`
