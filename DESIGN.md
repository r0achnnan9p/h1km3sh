---
name: H1kM3sh
description: A personal Liquid Glass recording workspace for precise replay, marking, export, and task oversight.
colors:
  canvas-light: "#edf2f8"
  canvas-dark: "#05060a"
  surface-light: "#f8faff"
  surface-dark: "#141a24"
  surface-raised-light: "#e6edf6"
  surface-raised-dark: "#1c2532"
  text-light: "#152233"
  text-dark: "#edf4ff"
  muted-light: "#46566b"
  muted-dark: "#b9c7d9"
  dim-light: "#5b6a7f"
  dim-dark: "#94a5ba"
  line-light: "rgba(30,55,85,.14)"
  line-dark: "rgba(190,215,250,.14)"
  accent-light: "#0067c8"
  accent-dark: "#8ab8ff"
  on-accent-light: "#ffffff"
  on-accent-dark: "#07111f"
  tint-light: "rgba(0,103,200,.12)"
  tint-dark: "rgba(138,184,255,.16)"
  green-light: "#147d4f"
  green-dark: "#89d9a8"
  green-tint-light: "rgba(20,125,79,.12)"
  green-tint-dark: "rgba(137,217,168,.14)"
  warning-light: "#8a5200"
  warning-dark: "#ffd27a"
  warning-tint-light: "rgba(138,82,0,.12)"
  warning-tint-dark: "rgba(255,210,122,.16)"
  coral-light: "#b83a30"
  coral-dark: "#ff9d8a"
  coral-tint-light: "rgba(184,58,48,.10)"
  coral-tint-dark: "rgba(255,157,138,.14)"
  coral-edge-light: "rgba(184,58,48,.35)"
  coral-edge-dark: "rgba(255,157,138,.4)"
  glass-light: "rgba(255,255,255,.52)"
  glass-dark: "rgba(18,25,36,.52)"
  glass-strong-light: "rgba(255,255,255,.76)"
  glass-strong-dark: "rgba(14,19,28,.78)"
  soft-glass-light: "rgba(255,255,255,.34)"
  soft-glass-dark: "rgba(130,160,205,.10)"
  glass-edge-light: "rgba(255,255,255,.72)"
  glass-edge-dark: "rgba(215,232,255,.18)"
  glass-highlight-light: "rgba(255,255,255,.95)"
  glass-highlight-dark: "rgba(230,242,255,.24)"
  material-scrim-light: "rgba(244,247,252,.92)"
  material-scrim-dark: "rgba(5,6,15,.88)"
  dialog-scrim-light: "rgba(20,30,45,.28)"
  dialog-scrim-dark: "rgba(0,0,0,.48)"
  fill-well-light: "rgba(25,45,70,.08)"
  fill-well-dark: "rgba(0,0,0,.28)"
  media-text: "#f5f8ff"
  media-muted: "#d3deed"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "27px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.7px"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: "32px"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "20px"
    fontWeight: 650
    letterSpacing: "-0.4px"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
  data:
    fontFamily: "'JetBrains Mono', 'SFMono-Regular', Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  standalone-body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  tile: "12px"
  field: "14px"
  button: "14px"
  transport: "18px"
  card: "18px"
  nav: "20px"
  panel: "22px"
  video: "24px"
  shell: "30px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "7": "32px"
  "8": "48px"
  control-sm: "40px"
  control: "44px"
  control-lg: "56px"
  sidebar: "160px"
components:
  button-primary:
    backgroundColor: "{colors.accent-light}"
    textColor: "{colors.on-accent-light}"
    typography: "{typography.body}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
    height: "44px"
  button-primary-dark:
    backgroundColor: "{colors.accent-dark}"
    textColor: "{colors.on-accent-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
    height: "44px"
  button-secondary:
    backgroundColor: "{colors.soft-glass-light}"
    textColor: "{colors.text-light}"
    typography: "{typography.body}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
    height: "44px"
  button-secondary-dark:
    backgroundColor: "{colors.soft-glass-dark}"
    textColor: "{colors.text-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
    height: "44px"
  button-action-pill:
    backgroundColor: "{colors.accent-light}"
    textColor: "{colors.on-accent-light}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "8px 16px"
    height: "44px"
  button-action-pill-dark:
    backgroundColor: "{colors.accent-dark}"
    textColor: "{colors.on-accent-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "8px 16px"
    height: "44px"
  button-danger:
    backgroundColor: "{colors.coral-tint-light}"
    textColor: "{colors.coral-light}"
    typography: "{typography.body}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
    height: "44px"
  button-danger-dark:
    backgroundColor: "{colors.coral-tint-dark}"
    textColor: "{colors.coral-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
    height: "44px"
  icon-button:
    backgroundColor: "{colors.soft-glass-light}"
    textColor: "{colors.text-light}"
    rounded: "{rounded.button}"
    padding: "10px"
    size: "44px"
  input-search:
    backgroundColor: "{colors.soft-glass-light}"
    textColor: "{colors.text-light}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "10px 12px 10px 40px"
    height: "44px"
  card:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.text-light}"
    rounded: "{rounded.card}"
    padding: "12px"
  card-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.card}"
    padding: "12px"
  dialog:
    backgroundColor: "{colors.glass-strong-light}"
    textColor: "{colors.text-light}"
    rounded: "{rounded.panel}"
    padding: "24px"
    width: "min(560px, calc(100% - 32px))"
  dialog-dark:
    backgroundColor: "{colors.glass-strong-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.panel}"
    padding: "24px"
    width: "min(560px, calc(100% - 32px))"
  navigation:
    backgroundColor: "{colors.glass-strong-light}"
    textColor: "{colors.muted-light}"
    rounded: "{rounded.pill}"
    padding: "6px 8px 6px 14px"
  navigation-dark:
    backgroundColor: "{colors.glass-strong-dark}"
    textColor: "{colors.muted-dark}"
    rounded: "{rounded.pill}"
    padding: "6px 8px 6px 14px"
  timeline-ruler:
    backgroundColor: "{colors.fill-well-light}"
    textColor: "{colors.dim-light}"
    rounded: "{rounded.field}"
    height: "48px"
  timeline-ruler-dark:
    backgroundColor: "{colors.fill-well-dark}"
    textColor: "{colors.dim-dark}"
    rounded: "{rounded.field}"
    height: "48px"
---

# Design System: H1kM3sh

## Overview

**Creative North Star: "Liquid Glass Workspace"**

H1kM3sh is a personal recording console built around footage, time, and direct manipulation. Cold neutral surfaces recede behind a restrained layer of Apple-style liquid glass; the interface stays icon-led, compact, and free of onboarding or explanatory furniture. The same four workspaces and the same semantic tokens serve phone and desktop, with light and dark materials following the operating system.

Glass establishes hierarchy rather than spectacle. Navigation, toolbars, cards, and dialogs float above a quiet canvas, while video, recording bands, and the time ruler remain crisp and unblurred. One system blue carries action, selection, focus, and playback position; green, amber, and coral are reserved for real recording and task states.

**Key Characteristics:**
- Personal, icon-first console with Chinese navigation and no added instructional copy.
- Dual-theme semantic materials driven by `prefers-color-scheme`, not separate page themes.
- Static liquid glass with bright edge highlights, restrained blur, and solid accessibility fallbacks.
- Full-viewport desktop workspace; full-width glass bottom navigation and safe-area-aware sheets on phones.
- Monospaced, tabular time and transfer data paired with native Apple-style system typography.

## Colors

The palette is cool, neutral, and operational: icy canvas and porcelain surfaces in light mode, near-black and blue-charcoal surfaces in dark mode, with one blue action color and three semantic state colors.

### Primary
- **System Current** (`accent-light` / `accent-dark`): The only action and selection blue. It fills primary actions, selected navigation, active marks, focus rings, task progress, and the export action.
- **Action Contrast** (`on-accent-light` / `on-accent-dark`): Foreground on the blue action fill. The CTA tokens `--cta` and `--on-cta` carry the same paired values as the accent tokens in the shipped build.
- **Selection Wash** (`tint-light` / `tint-dark`): Low-emphasis selected backgrounds, active rows, focus-tinted controls, and the timeline range.

### Tertiary
- **Recording Green** (`green-light` / `green-dark`): Available footage, online state, completed work, and successful upload state; always paired with text, an icon, or an accessible name.
- **Attention Amber** (`warning-light` / `warning-dark`): Gaps, verification, queued or unknown transfer state, and conditions that need attention.
- **Fault Coral** (`coral-light` / `coral-dark`): Errors, destructive actions, failed tasks, and the playback cursor. It is not a decorative accent.

### Neutral
- **Glacial Canvas / Midnight Canvas** (`canvas-light` / `canvas-dark`): The application background and the base beneath the static wallpaper glow.
- **Porcelain / Blue-Charcoal Panel** (`surface-light` / `surface-dark`): Readable content surfaces, settings groups, the desktop workspace, and every solid reduced-transparency fallback.
- **Mist / Carbon Lift** (`surface-raised-light` / `surface-raised-dark`): Secondary buttons, selected rows, wells, and subtle tonal separation.
- **Primary Ink / Ice Ink** (`text-light` / `text-dark`): Titles, control labels, current time, and other high-priority information.
- **Slate Label** (`muted-light` / `muted-dark`): Metadata, field labels, inactive navigation, and supporting state.
- **Quiet Slate** (`dim-light` / `dim-dark`): Ruler ticks, tertiary labels, placeholders, and drag affordances.
- **Cool Hairline** (`line-light` / `line-dark`): Separators and ordinary control borders.
- **Frosted Glass** (`glass-light` / `glass-dark`): Navigation and static tool surfaces at 52% material opacity.
- **Dense Glass** (`glass-strong-light` / `glass-strong-dark`): Navigation, dialogs, authentication, and settings details where text contrast needs a stronger material.
- **Veil Glass** (`soft-glass-light` / `soft-glass-dark`): Secondary controls, task cards, search fields, mark fields, and low-emphasis containers.
- **Glass Rim / Inner Light** (`glass-edge-light` / `glass-edge-dark`, `glass-highlight-light` / `glass-highlight-dark`): The fine material boundary and top-edge optical highlight.
- **Media Scrim** (`material-scrim-light` / `material-scrim-dark`): Nearly opaque controls over footage and fullscreen surfaces; these never use backdrop blur.
- **Dialog Veil** (`dialog-scrim-light` / `dialog-scrim-dark`): The dimming layer behind native dialogs.
- **Ruler Well** (`fill-well-light` / `fill-well-dark`): The solid bed beneath recording and selection bands.
- **Media White / Media Silver** (`media-text`, `media-muted`): Fixed light foregrounds for placeholders and controls over media, independent of the page theme.

### Named Rules
**The One Blue Rule.** System blue is the sole action and selection color. Green, amber, and coral communicate real state; they never become decorative substitutes for the accent.

**The Shared Theme Rule.** Light and dark are two material resolutions of the same semantic custom properties. Components reference the variables rather than maintaining separate theme-specific markup or hard-coded theme colors.

## Typography

- **Display Font:** Apple system stack (`-apple-system`, BlinkMacSystemFont, Segoe UI, PingFang SC, Microsoft YaHei)
- **Body Font:** The same native system stack
- **Label/Mono Font:** Local JetBrains Mono, with SFMono-Regular and Consolas fallbacks

**Character:** Native, compact, and highly legible. The sans stack keeps controls familiar on Apple devices; the local monospace face gives time, duration, counts, and transfer rates a stable instrument-like rhythm.

### Hierarchy
- **Display** (700, 27px, 1.25, -0.7px): Page-level headings where the regular heading is visible.
- **Title** (700, 24px, 32px): Replay and precision-page titles.
- **Headline** (650, 20px, -0.4px tracking): Dialog titles and desktop settings detail headings.
- **Body** (400, 14px, 1.5): Default control and application copy. Long-form explanatory copy is not part of the console vocabulary.
- **Label** (400, 12px, 1.5): Field labels, metadata, and compact status. Case remains natural; labels are not forcibly uppercased.
- **Data** (400, 12px, 1.5, tabular numerals): Current time, date clocks, durations, task counts, rates, and transfer evidence. The precision replay clock increases to 20px without changing family.
- **Standalone Body** (400, 16px, 1.55): Self-contained authorization and result documents using `lib/standalone-ui.js`.

### Named Rules
**The Local Type Rule.** No external font requests and no Inter substitution. Console data uses the bundled JetBrains Mono file; standalone documents keep the same system sans and local monospace fallback strategy.

**The Tabular Time Rule.** Every clock, duration, count, and transfer value that changes in place uses tabular numerals. Timeline position itself is never smoothed or transitioned.

## Layout

The console is a four-workspace application: replay, library, tasks, and settings. The desktop shell fills the available viewport rather than centering a fixed marketing-width page. At 1024px and above, a horizontal glass capsule holds the brand and navigation, the remaining workspace fills the screen, and library/task/settings lists own their scrolling regions.

Below 1024px, navigation becomes a full-width four-item glass bottom bar. Its control row is 64px high and the safe-area inset extends the background to the physical edge. Content uses compact 12–16px gutters and reserves space for the bar. Between 760px and 1023px, the main column is constrained to 640px; below 760px it uses the available width with safe-area-aware padding. The 960px breakpoint collapses the replay selection area into the main flow, while 1200px only tightens the existing replay columns.

Replay gives priority to a 16:9, `object-fit: contain` picture. Desktop focus replay keeps the transport in a glass toolbar at the picture's lower edge while the timeline and edit controls stay on the workspace below; portrait and ordinary mobile layouts keep the same controls below the picture. Fullscreen and short landscape use opaque material-scrim toolbars and hide nonessential chrome without changing the underlying state.

Responsive behavior is driven by the shipped breakpoints: 374px and 380px protect very narrow layouts, 400px/567px rebalance phone replay controls, 600px turns dialogs into bottom sheets, 640px permits two-column recorder fields, 760px constrains tablet content, 960px stacks replay editing, and 1024px switches to the full desktop shell. Landscape replay additionally uses the 568–1023px width range with a maximum height of 540px.

The spacing rhythm is the 4px-based `--space-1` through `--space-8` scale (4, 8, 12, 16, 20, 24, 32, and 48px). Standard controls are 44px high; small fine-pointer controls may use 40px and large controls 56px. Safe-area variables apply to the shell, navigation, dialogs, media controls, and installed-app status-bar clearance.

## Elevation & Depth

Depth is a hybrid of tonal layering and static optical materials. Content panels are mostly solid; navigation, tool controls, cards, and dialogs use translucent fills, a 1px glass rim, an inner top highlight, and diffuse ambient shadow. The canvas may carry the fixed `--wallpaper` radial cool glow, but that glow is static and never becomes an animated decoration.

Standard glass uses `blur(22px) saturate(180%)`; prompt glass uses `blur(28px) saturate(180%)`. The video itself and the recording/selection values are never blurred. Controls placed directly over footage use the nearly opaque `--material-scrim` with `backdrop-filter: none`.

### Shadow Vocabulary
- **Glass Lift** (`0 12px 36px var(--shadow-color), inset 0 1px 0 var(--glass-highlight)`): Navigation, glass panels, active navigation capsules, toasts, and floating control surfaces.
- **Prompt Lift** (`0 20px 56px var(--shadow-color), inset 0 1px 0 var(--glass-highlight)`): Native dialogs, authentication cards, and settings detail surfaces.
- **No Media Shadow**: Fullscreen toolbars and media HUDs rely on their opaque scrim and glass-highlight border rather than adding shadow over the picture.

### Named Rules
**The Static Glass Rule.** Blur belongs to stationary navigation, toolbars, cards, and dialogs. It never softens footage, the recording ruler, selection geometry, or rapidly changing playback values.

**The Solid Fallback Rule.** When `prefers-reduced-transparency: reduce` is active, glass tokens collapse to `--surface`, control fills to `--surface2`, and all backdrop filters become `none`. Browsers without backdrop-filter support receive the same solid surface fallback.

## Shapes

The silhouette is continuously rounded rather than sharp or pill-shaped everywhere. Ordinary controls use 14px corners; small tiles and status labels use 12px; cards use 18px; navigation uses 20px; panels and toasts use 22px; video uses 24px; the desktop outer workspace uses 30px. Pills are reserved for the main navigation capsule, primary calls to action, transport buttons, playback status, and compact search.

Borders are 1px and low contrast, using `--line` on solid surfaces and `--glass-edge` or `--glass-highlight` on optical materials. Focus is explicit: a 3px accent outline with 3px offset, moved inside clipped settings rows. Disabled buttons retain their shape at 45% opacity; enabled buttons compress to 0.97 scale while pressed and release on the spring-like release curve.

On phones, dialogs become bottom sheets with 22px top corners, a 36 × 4px drag affordance, safe-area bottom padding, and a sticky action region. The sheet can be pulled down by its title area only; ordinary form and list scrolling does not dismiss it.

## Components

### Buttons
Buttons are tactile but restrained: 44px minimum targets, 13px medium-weight labels, inline registry icons, 8px icon/label gaps, and no decorative shadow on ordinary buttons.

- **Primary:** System blue fill and contrasting foreground. General buttons use the 14px control radius; dialog confirmation and replay export use the pill silhouette. Hover raises brightness by 6% without changing hue.
- **Secondary / Quiet / Mini:** Soft glass or transparent fills, muted or primary text, and a stronger control fill on hover. Mini actions remain compact visually but preserve touch targets in coarse-pointer layouts.
- **Danger:** Coral text over the registered coral tint, with the coral edge on hover. Destructive meaning is also present in the label.
- **Icon:** 44 × 44px, 22px linear SVG, 1.7–1.8px stroke. Familiar actions use an accessible name and tooltip rather than additional visible explanation.
- **State:** Focus uses the shared 3px accent ring; disabled controls have 45% opacity and no press transform; an export with `aria-busy=true` stays visibly active.

### Navigation
Navigation is a four-item, icon-and-Chinese-label system with replay, library, tasks, and settings in stable positions.

- **Desktop:** A horizontal glass pill at the top of the full-screen shell. Items are 44px high with 16px horizontal padding; the selected capsule slides behind the active item. Brand and task counts share the same bar.
- **Mobile:** A full-width glass bottom bar with a 64px control row plus the bottom safe area, four equal targets, 23–24px icons, 11px labels, and an optional sliding selection capsule. The active item uses accent color and a tint fill.
- **Behavior:** Current location uses `aria-current`; task badges reflect actual active task counts; dragging across the mobile bar previews a destination and commits only through the established gesture behavior.

### Inputs / Fields
Fields keep a visible label and native input behavior. Standard inputs are at least 44px high, use 10 × 12px padding, a 1px line or glass-edge border, and either the 12px tile radius or the 14px field radius. Dialog inputs use soft glass and 16px text to avoid mobile zoom.

Search and direct-source controls may use the pill silhouette. Search reserves 40px at the leading edge for its 19px icon. Focus uses the global accent outline; precision source and date controls additionally shift to accent border and tint fill. Placeholder text uses the dim token, and readonly values recede into the raised surface.

### Cards / Containers
Cards are quiet data containers, not nested promotional tiles. Output and task cards use 18px corners, a glass-edge border, and a soft or raised material. Desktop library output becomes a divided full-width list; phone output becomes a single grouped list with 88px minimum rows and compact leading previews.

Task cards add 20px padding on desktop and 17px on compact layouts, semantic state text, monospaced tabular percentages, and a 6px pill progress track. Verification tasks switch to the registered amber border and tint. Settings groups use solid surfaces and 18px outer corners with hairline row separators.

### Dialogs
All ordinary dialogs share the native dialog primitive with a strong glass material, prompt blur, prompt shadow, 22px corners, 24px padding, and a separately dimmed backdrop. Titles provide the accessible name; ordinary dialogs initially focus the title, while dangerous choices prioritize the safe action.

At 600px and below, the dialog becomes a bottom sheet with independent body scrolling, a title-area drag handle, safe-area padding, and sticky actions. Calendar dialogs retain a visible-viewport layout in short landscape and keep every action reachable. Nested replacement dialogs preserve focus and scroll restoration.

### Timeline / Replay Controls
The replay surface combines a contained video, an instrument-like ruler, and compact editing controls.

- **Transport:** Circular 44px controls with 24–26px registry icons. The main play/pause action uses the blue CTA fill; secondary transport buttons use soft glass. Live state turns green and is also named in text.
- **Timeline:** The precision track is 48px high with a 14px field radius and solid ruler well. Recording uses the translucent green recording band; selection uses blue tint with 3px solid accent edges. The cursor and all recording/selection geometry update without transitions.
- **Mark In / Mark Out:** Two joined fields share a 14px outer radius and 44px minimum height. The mark action is icon-led; its adjacent time is 16px JetBrains Mono. An active field uses accent border and tint, with a restrained 1.015 confirmation pulse.
- **Export:** A blue pill at least 44px high and 100px wide on desktop. Ready and submitted states use a short confirmation; busy remains blue and exposed through `aria-busy`; unavailable export uses a quiet solid fill.
- **HUDs:** Seek and tap feedback are temporary, opaque material-scrim pills or circles above the footage. They never rely on blur and disappear without shifting layout.

## Do's and Don'ts

### Do:
- **Do** resolve colors, radii, spacing, shadows, and motion through the registered custom properties in both system themes.
- **Do** keep familiar operations icon-led with the shared inline SVG registry, accessible names, 44px touch targets, and the 3px accent focus ring.
- **Do** use static glass only for navigation, tools, cards, and dialogs; use `--material-scrim` with no backdrop blur over footage.
- **Do** provide the solid `--surface` fallback for reduced transparency and unsupported backdrop filters, and preserve fixed light media foregrounds over video.
- **Do** respect `prefers-reduced-motion`: remove translation, scale, sliding capsules, and looping animation while leaving state color and timeline position immediate.
- **Do** keep Chinese navigation, current status, time, and necessary field labels as text; let icons carry familiar actions without adding onboarding, marketing, or explanatory paragraphs.
- **Do** preserve safe-area clearance, native dialog focus behavior, `object-fit: contain`, tabular numerals, and independent scrolling regions.

### Don't:
- **Don't** add explanation cards, feature tours, promotional headings, or helper copy for controls the personal user already recognizes.
- **Don't** hard-code a second theme, introduce external font requests, or add purple/decorative accent colors outside the semantic token set.
- **Don't** blur the video, recording bands, selection handles, playhead, or other time-critical media values.
- **Don't** replace the reduced-transparency fallback with translucent surfaces, and don't remove backdrop-filter fallbacks for unsupported browsers.
- **Don't** animate whole-page layout, timeline position, recording geometry, or selection geometry; motion is limited to short state feedback and material transitions.
- **Don't** communicate recording, task, upload, or error state by color alone, and don't shrink primary touch targets below the registered control scale.
- **Don't** expose intermediate recordings or turn the personal console into a multi-panel explanatory dashboard; the workspace remains footage, time, actions, and actual task state.