---
name: Street Royalty
description: A streetwear label's shop, fitting room and print studio.
colors:
  # Names match the tokens in src/styles.css. Paper bands swap the first eight in place.
  bg: "#0a0a0b"
  fg: "#f2ece4"
  ink: "#f2ece4"
  surface: "#1a1a1d"
  sunk: "#141416"
  muted: "#d9d3cb"
  subtle: "#a19c95"
  line: "#2a2a2e"
  raised: "#1c1c20"
  accent: "#d01229"
  accent-fg: "#f2ece4"
  accent-deco: "#e0182d"
  accent-soft: "#e88a94"
  wine-red: "#b3263a"
  flare: "#ff4a3d"
  warn: "#ffb020"
  steel: "#9a9aa1"
  bone-soft: "#c9c3ba"
  night: "#0a0a0b"
  paper: "#f2ece4"
  night-line: "#2a2a2e"
  quiet: "#8d8d94"
  tag-card: "#f5ebdd"
  tag-ink: "#17101f"
  tag-paper: "#fffaf2"
  tag-quiet: "#4a4a50"
  tag-stripe: "#d8c8b1"
  tag-hole: "#121214"
  paper-bg: "#f2ece4"
  paper-fg: "#0a0a0b"
  paper-surface: "#fbf8f3"
  paper-sunk: "#e6dfd4"
  paper-line: "#d6cfc4"
typography:
  display:
    fontFamily: "Archivo, Arial Narrow, Archivo Black, sans-serif"
    fontSize: "clamp(3.6rem, 13vw, 9.5rem)"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "-0.012em"
    fontVariation: "'wdth' 62"
  headline:
    fontFamily: "Archivo, Arial Narrow, Archivo Black, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "-0.012em"
    fontVariation: "'wdth' 62"
  title:
    fontFamily: "Archivo Black, Arial Black, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.25
  body:
    fontFamily: "Outfit, Avenir Next, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Outfit, Avenir Next, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    letterSpacing: "0"
rounded:
  none: "0"
  sm: "0.35rem"
  md: "0.55rem"
  lg: "0.8rem"
  xl: "1.1rem"
  full: "9999px"
components:
  button-site:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-fg}"
    typography: "{typography.title}"
    rounded: "{rounded.none}"
    height: "3.5rem"
    padding: "0 1.25rem"
  button-app:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-fg}"
    rounded: "{rounded.md}"
    height: "3rem"
    padding: "0 1rem"
  button-ghost:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.md}"
    height: "3rem"
    padding: "0 1rem"
---

# Design System: Street Royalty

> Recorded from the code on 2026-11-16; colours updated to the role tokens on 2026-12-12. The North Star name and the colour names are a
> first draft for the owner to correct. The values are what the site ships.

## Overview

**Creative North Star: "The Night Drop"**

The site is a streetwear lookbook shot after dark. Pages sit on near-black with a
fine dot grain, and cut to bands of warm cream paper for reading and buying. Headlines are
tall, condensed, italic capitals set tight enough to behave like a poster. One brand red
does every job that asks for a tap.

The public pages (home, shop, product) are square-cornered and editorial. The tools (lab,
studio) are softer and stickier: rounded controls, a hard red offset shadow under the main
button. Both share the same colours and type.

**Key Characteristics:**

- Dark by default, with cream paper bands that swap the surface colours in place.
- One condensed display voice for every section title, set at a line height of 1 so the capitals do not collide.
- One red accent for actions, with bone text on it.
- Flat surfaces with 2px ink borders. Depth comes from photography and from one offset
  shadow, not from blur.
- Motion is slow and eased (about 0.4 to 0.9 seconds) and is removed under reduced motion.

## Colors

A near-black ground, a bone paper ground, one brand red for action, and a few quiet
roles for marks and status. The tokens live in `src/styles.css`; use them by role.

### Primary

- **Brand red** (`accent` #d01229): every primary action, the active state, notice
  borders. Text on it is `accent-fg`. As text, red is #ff3b4f on dark and #c40f27 on paper.
- **Decoration red** (`accent-deco` #e0182d): marks, lines, patches and placeholders.
  `accent-soft` (#e88a94) is its pale tint, for garment and scene colour.

### Secondary

- **Wine red** (`wine-red` #b3263a) and **flare** (`flare` #ff4a3d): category marks
  (report reasons, order states, activity patches).
- **Warn** (`warn` #ffb020): warnings and "partly done" states.
- **Steel** (`steel` #9a9aa1): remix lines, quiet category marks, empty-state borders.
- **Bone soft** (`bone-soft` #c9c3ba): pale garment tint beside `accent-soft`.

### Neutral

- **Ground** (`bg`, `surface`, `raised`, `sunk`, `line`): page, cards, a step up, fields
  and pressed states, dividers. `night` and `paper` are fixed grounds that never swap.
- **Text** (`fg` / `ink`, `muted`, `subtle`).
- **Fixed on night** (`night-line`, `quiet`): a rule and small print that never swap.
- **Hang tag** (`tag-card`, `tag-ink`, `tag-paper`, `tag-quiet`, `tag-stripe`, `tag-hole`): the
  tag's own palette, fixed so a tag never changes inside a band.
- **Paper band:** `.paper` swaps `bg`, `fg`, `ink`, `surface`, `sunk`, `muted`, `subtle`
  and `line` to their light values; `.night` swaps them back.

Values for emails, canvas and SVG pictures live in `src/lib/tokens.ts` (fed by the site kit).

### Deprecated names (removed in 1.9)

The old names lied about their colour and stay only as aliases: `cream` → `sunk`,
`lilac` / `pink` / `lime` → `accent-deco`, `mint` → `raised`, `pipe` → `accent`, `blue` →
`steel`, `orange` → `flare`, `violet` → `wine-red`, `cyan` → `paper`, `amber` → `warn`,
`lilac-soft` → `accent-soft`, `mint-soft` → `bone-soft`. Lint fails them in new code, and
`eslint --fix` swaps in the role.

### Named Rules

**The One Red Rule.** Brand red (`accent`) means "tap this". It is not used for headings or
body text; decoration uses `accent-deco`.

**The Band Rule.** A section is either night or paper. The `.paper` and `.night` classes
swap the surface tokens, so components are written once and never hard-code a ground.

## Typography

**Display Font:** Archivo at 62% width, italic, weight 900 (with Arial Narrow)
**Body Font:** Outfit (with Avenir Next, Segoe UI)
**Label Font:** Archivo Black (with Arial Black)

Every web font is served from this site via `src/styles.css`.

**Character:** A poster headline over a plain, friendly body. The display face shouts once
per section; everything else stays quiet.

### Hierarchy

- **Display** (900 italic, `clamp(3.6rem, 13vw, 9.5rem)`, 0.88): the hero line only.
- **Headline** (900 italic, 2.25rem to 4.5rem, 0.88): section titles, in capitals.
- **Title** (Archivo Black, 0.875rem, capitals): product names, buttons, nav.
- **Body** (Outfit 400, 1rem, 1.5): descriptions and help text.
- **Label** (Outfit, 0.875rem, sentence case, no tracking): a fact in the sentence, never a line above the headline.

### Named Rules

**The One Voice Rule.** Every section title uses the `.display` class. No second headline
style.

## Layout

Content sits in a centred column up to 80rem wide with side gutters. The hero runs full
bleed. Product grids go from two columns on a phone to four on a laptop. Drawers and
dialogs are capped near 28rem and slide in from the right. Touch targets are at least
2.75rem (44px), usually 3rem. A text link inside a sentence is the one exception.

## Elevation & Depth

Flat. Surfaces are separated by 2px borders in ink or line colour and by the night and
paper bands. There is no ambient blur shadow in the page flow.

### Shadow Vocabulary

- **Sticker** (`box-shadow: 4px 4px 0 var(--color-accent)`, growing to `6px 6px 0` on hover): under
  the app's primary button only.
- **Drawer** (Tailwind `shadow-2xl`): under the bag drawer, to lift it off the scrim.

### Named Rules

**The No Blur Rule.** If something needs to stand out, give it a border or a hard offset
shadow.

## Shapes

Public pages are square: buttons, cards and photos have no radius. Round only appears on
icon buttons and pills. The lab and studio use small radii (0.55rem controls, 0.8rem large
buttons). Borders are 2px.

## Components

### Buttons

- **Site primary:** square, red fill, bone Archivo Black capitals with wide tracking,
  3.5rem tall.
- **App primary:** 0.55rem radius, red fill, 2px ink border, red sticker shadow, presses
  to 98% scale.
- **Ghost:** surface fill, 2px ink border.
- **Focus:** 2px solid outline in the text colour, offset 2px.
- **Disabled:** line-colour fill with muted text, never faded opacity.

### Cards / Containers

- **Product card:** square photo, name in Archivo Black capitals, price beside it. On hover
  the photo scales to 103.5% over 0.7s and the second photo fades in.
- **Notes and status:** 2px ink border on the surface colour.

### Navigation

- **Header:** crown and wordmark left, four links, account and bag right. It sits over the
  hero on the home page and on a solid ground elsewhere. On a phone the links move into a
  full-height menu.

### Hero stage

A WebGL photo carousel with a noise sweep and a red halftone seam between slides. It falls
back to plain photos when WebGL, motion or script is off.

## Do's and Don'ts

### Do:

- **Do** write components against the surface tokens so they work on night and on paper.
- **Do** keep brand red for actions and pair it with `accent-fg` text.
- **Do** give every animation a reduced-motion fallback.

### Don't:

- **Don't** add a second headline face or a second accent colour.
- **Don't** use blurred drop shadows to separate surfaces.
- **Don't** round the corners of photos, cards or buttons on the public pages.
