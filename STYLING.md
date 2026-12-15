# Styling context for Tap

Recorded 10 December 2026 for another Codex thread to continue without needing the conversation. This document records reference research and user decisions. The user subsequently authorized the header and page shell update described below; a full reconstruction has not been requested.

## User decisions and current status

- Tap must use black, white, and genuinely neutral grays throughout. No green tint, including backgrounds, borders, focus rings, indicators, and favicon. FON's colored states are not permission to add color to Tap.
- The user does not want a side navigation in the eventual reconstructed UI.
- The lowercase `tap` wordmark must have no adjacent arrow when restored. Header contents are currently removed at the user’s request; see the saved details below.
- Six generated logo concepts exist in `design/logo/tap-logo-concepts.png`, with generation notes in `design/logo/README.md`. No concept was selected or approved for implementation. Do not treat a previous assistant recommendation as approval.
- After pausing reconstruction for research, the user authorized transforming the header and placing the whole page in a shell about 70% of the screen width. That targeted change is implemented: desktop shell 70%, tablet shell 85% at 1100px and below, phone shell viewport minus 40px at 760px and below. No fixed desktop pixel cap was added.
- Tap remains a React/TypeScript/Vite local demo. The side navigation is removed. The header is currently a floating black bar with a white Redaction 35 Italic “i” centered in its left semicircular end: desktop height 62.4px with 26px top spacing, mobile height 49.2px with 20.5px top spacing. The user requested a further 20% height reduction and fully rounded ends; `border-radius: 9999px` creates a pill rather than an ellipse. It retains a subtle neutral shadow. Existing salary content and behavior remain. Monochrome styling is implemented in `src/index.css`, `src/App.css`, and `public/favicon.svg`.
- Current implementation now uses real JoyID wallet connection, mainnet by default. Simulated balances, deposits, and payouts were removed from the interface at the user’s request. Treasury creation/funding and Fiber payouts remain unavailable; do not present unimplemented functions as live.

## Header contents saved for later

The user requested removing everything from the header and keeping it in mind. Do not restore these elements without direction:

- Left: lowercase `tap` wordmark, Manrope weight 800, 48px desktop / 38px mobile, tight negative tracking, no arrow.
- Protocol caption: “Treasury Allowance Protocol”, separated by a vertical rule; hidden on mobile.
- Right: outlined “Local demo” pill and circular information disclosure with an inset ring and `i` glyph.
- Disclosure heading: “Your money. A steadier rhythm.”
- Disclosure copy: “Turn contract earnings into a regular salary. Tap is being built on CKB and Fiber.”
- Disclosure demo note: “This is a local planning demo. No wallet is connected and no funds are locked or transferred.”

The main-content demo banner remains visible. The header is an intermediate design step. The user subsequently requested the Redaction “i”; the former wordmark, caption, demo pill, and disclosure remain removed. The glyph is now an interactive information trigger; see the expansion behavior below.

## Reference repository

The user called it `../fon`, but confirmed the intended repository is **`../freightonnervos`**. From this workspace its frontend is:

```text
/Users/torti/ckb/freightonnervos/frontend
```

It is a Next.js application, whereas Tap is Vite/React. Learn its visual patterns without copying its routing, wallet integrations, or framework setup into Tap. The reference repo was inspected read-only.

Read `frontend/AGENTS.md` before editing that repository. It requires inspecting comparable screens and reusing existing components/classes for FON UI work; it also has Next.js-specific guidance. Those instructions do not mean Tap needs a Next.js migration.

## Overall visual language

FON uses a compact, centered app shell with a fixed top header, restrained page chrome, dense text-led content, outlined controls, and small muted metadata. Cards have subtle borders; dialogs have stronger outlines, larger rounded corners, and shadows. It is not a wide sidebar dashboard.

Not all controls are pills: wallet controls are rounded pills, the information button is circular, and modal confirmation controls are rectangular with square corners. Preserve this distinction when discussing the reference.

FON is also not exclusively monochrome: it has cream theme options, colored action states, status pulses, and rainbow highlights. These are reference facts, not Tap requirements.

## Layout and responsive behavior

Source: `app/styles/campaign.css`, `app/styles/README.md`, `app/page.tsx`, `app/styles/profile.css`.

- The default feed/profile shell is `42rem` wide, centered, with `width: 100%` and a maximum width. Tablet screens retain that maximum rather than stretching the feed to the viewport.
- The fixed header aligns to the shell, has side clearance, and paints the page background across the viewport. Default vertical padding is `1rem`; tablet padding is `0.75rem`.
- The desktop feed has `2rem` outer padding, reduced to `1rem` on tablets. Content gets top clearance for the fixed header.
- Feed/tablet rules apply through `48.3rem`; detail/tablet rules through `57.96rem`. Phone adjustments begin at `30rem`.
- Narrow layouts wrap header actions, reduce spacing and type sizes, and rearrange components while preserving interaction styles.
- Profile content also uses a centered shell, with smaller local grids for avatar, summary, and actions.

Width caveat: the styles README describes detail as `50.4rem`, but current CSS defines default `42rem`, intermediate/expanded `50.4rem`, and `--campaign-detail-width: 61.2rem`. Check the class actually used by a screen before reproducing its width. The default shell was observed on the home page; do not collapse all variants into one claimed detail width.

## Typography

Source: `app/styles/base.css`, `app/layout.tsx`, `app/styles/create-review.css`.

- FON's actual body font is **Cruyff Sans**, with Arial/Helvetica/sans-serif fallbacks. It is loaded via a remote `@font-face` declaration in `base.css`.
- The Next layout also configures Geist, Geist Mono, and Press Start 2P variables. Their presence does not mean every screen uses them; local CSS explicitly selects Cruyff Sans in many components.
- Technical values, addresses, and some metadata use monospace stacks.
- Small informational copy and review section labels commonly use `0.85rem`, `1.35` line-height, and zero letter spacing.
- Review titles use heavy weight (`800`), tight line-height (`1.05`), and responsive sizing around `1.2rem–1.55rem`. Body content is around `0.9rem` with `1.5` line-height.
- Tap now uses Manrope as the primary font for body and headings/wordmark, as explicitly requested by the user. Do not silently assume a matching font must be copied or is available locally.

## Theme and surfaces

Source: `app/styles/base.css`, `app/styles/campaign.css`.

| FON token | Reference value | Purpose |
| --- | --- | --- |
| `--background` | `#ffffff` | Default page and surfaces |
| `--foreground` | `#171717` | Text and strong outlines |
| `--tertiary-background` | `#f3f4f6` | Secondary surfaces |
| `--campaign-card-border` | `#e5e7eb` | Light card outlines |
| `--background-light-cream` | `#f2f0e4` | Optional FON theme only |

FON's grays such as `#6b7280` and `#9ca3af` have a color tint. Tap's neutral-only constraint means use achromatic equivalents, not those literals, in any future adaptation.

Cards use `1px` borders. Interactive cards can scale to `1.008` with a subtle `0 10px 26px rgba(0,0,0,0.08)` shadow. Static content should not acquire a pointer cursor just to resemble a clickable card.

## Header and controls

Source: `app/_components/AppShellHeader.tsx`, `app/styles/header.css`, `app/styles/wallet.css`, `app/styles/create-modal.css`.

- Header information control: circular `2.6rem` button with a `2px` foreground border, inset inner ring, and small `i` glyph. On hover/focus the inner ring expands slightly.
- Wallet control: outlined pill, `2px` foreground border, page-colored fill. Hover inverts foreground/background over about `400ms`.
- Header actions form a compact right-aligned inline flex row with roughly `0.65rem` gaps.
- Lightweight campaign actions are borderless icon/text controls, using muted default colors and local active states.
- Confirmation buttons (`create-info-confirm-btn`) are square-cornered, `2px` outlined, compact (`0.32rem 0.9rem` padding), `0.85rem` text. Groups sit flush; adjacent borders overlap by `2px`.
- The primary confirmation control has a filled background. Disabled controls reduce opacity, use a not-allowed cursor, and suppress transformations.
- FON uses red/green/purple/blue for particular interactions. Tap must translate any such states into neutral styling, text, shape, or icons instead.

## Dialogs and information surfaces

Source: `app/_components/FreightInfoModal.tsx`, `app/styles/header.css`, `app/styles/create-modal.css`.

- Header info dialogs use page background, a `2px` foreground outline, `1.5rem` radius, a shadow, and a scrollable body capped at `60vh`.
- Creation dialogs use a centered fixed shell, `2.5rem` radius, a `2px` outline, `80vh` height, and scrollable content.
- Modal backdrops are lightly darkened and blurred (`5px`). FON's backdrop tint is not strictly neutral; adapt if later used in Tap.
- Info copy reuses `create-info-constraints-copy` for vertical layout and `create-review-section-label` for headings/labels.
- Dialog scrollbars are visually hidden while scrolling remains enabled.
- FON has hover/focus/touch-specific behavior and an animated info title. These are observed implementation choices, not automatic requirements for Tap. Any future adaptation must still support keyboard operation, explicit labels, focus handling, and touch interaction.

## Motion

- Cards enter with a small translation/scale and fade over roughly `520ms`.
- Card border/shadow/transform changes generally use `220ms` transitions.
- Shell width transitions use `420ms ease`.
- Dialog reveal/hide animations use roughly `620ms`, with a small vertical shift and scale.
- FON includes reduced-motion overrides for several surfaces and shell transitions. Preserve reduced-motion support if borrowing those effects; do not assume every reference animation already has an override.

## CSS organization and source map

FON's `app/globals.css` imports Tailwind, base styles, shared animations, then feature styles. Class names are component-oriented with state suffixes, such as `.wallet-info-modal-closing` and `.campaign-action-active`.

| Reference file, relative to `../freightonnervos/frontend/` | What to inspect |
| --- | --- |
| `AGENTS.md` | Local implementation conventions |
| `app/styles/README.md` | Organization, naming, responsive shell guidance |
| `app/styles/base.css` | Theme tokens, body font, base utilities |
| `app/layout.tsx` | Configured font variables |
| `app/styles/campaign.css` | Shell widths, cards, actions, responsive behavior |
| `app/styles/header.css` | Header info control, info dialogs |
| `app/styles/wallet.css` | Outlined wallet button and details surfaces |
| `app/styles/create-modal.css` | Dialogs, confirmation buttons, grouped controls |
| `app/styles/create-review.css` | Section labels and review typography |
| `app/styles/profile.css` | Centered profile shell and content grids |
| `app/styles/animations.css` | Shared keyframes, including colored status effects |
| `app/_components/AppShellHeader.tsx` | Header composition and interaction wiring |
| `app/_components/FreightInfoModal.tsx` | Shared info-dialog structure |
| `app/_components/CampaignCardSurface.tsx` | Card composition |

## Handoff boundary

The research is complete. No FON code was changed. The subsequent targeted header/shell update is documented above. Use this context for future authorized changes, retain Tap's implemented wallet behavior and accurate treasury availability status, and preserve its monochrome/no-sidebar decisions. Verify desktop and phone layouts. Do not copy the entire FON stylesheet or import unrelated product behavior.

## Redaction header glyph

The user requested the font from Drips’ headline for a lowercase white `i` centered on the left end-cap circle. Drips aliases it as “Redaction 50” but serves `Redaction_35-Italic.woff2`. Tap self-hosts that exact file in `public/fonts/redaction/`, with the upstream SIL OFL license alongside it. Source: https://www.drips.network/fonts/redaction/Redaction_35-Italic.woff2 ; license: https://github.com/jeremymickel/Redaction/blob/main/OFL.txt .

`--header-height` controls both the bar and a square glyph slot, placing its center exactly one radius from the left edge. Font size is 60% of height (37.44px desktop, 29.52px mobile); cap-to-baseline text trimming optically centers the glyph. Font family is scoped to `.header-mark > span`; other typography remains unchanged. Browser checks confirmed the local font loads and the slot center matches the end-cap center on desktop and phone.

## Expanding header interaction

The user requested Drips-style per-element hover expansion, initially using FON motion, then explicitly switching to Drips motion, with the `i` content exactly `tap: treasury allowance protocol`. `src/Header.tsx` owns the active-item state (`about` for now). Hovering the glyph opens it; moving into its content keeps it open; leaving the header closes it. Keyboard focus opens it, Escape closes it, and focus leaving the header closes it. Click/tap toggles it; outside pointer presses dismiss it. The button exposes `aria-expanded` and `aria-controls`; closed content is inert and hidden from accessibility APIs.

The floating header expands as one continuous black surface, using a 0fr-to-1fr grid reveal with Drips-style 300ms cubic-out timing (`cubic-bezier(.333333, 1, .666667, 1)`). The user explicitly replaced the initial FON 620ms transition. Content stays stationary: no translation or scaling. A brief opening fade and late closing fade accompany the vertical reveal. The top row and glyph stay in place. Its corner radius stays half the collapsed bar height; it therefore remains rounded without becoming an ellipse when open. The header is absolutely positioned inside a reserved-height wrapper so expansion overlays the content rather than shifting the page. Reduced-motion preference disables the reveal transitions.

Reference inspection: https://www.drips.network/ . Its desktop Solutions hover expands the header itself to reveal navigation content. This was confirmed in a hydrated browser, rather than inferred solely from the static HTML. FON timing was read from `app/styles/header.css` in the reference repo. No extra header items have been added; future items should select their own content within this shared expansion surface.

Browser coverage is in `e2e/header.spec.ts`: hover into content, collapse, stable page layout, keyboard operation, touch/outside dismissal, and reduced motion.

Drips transition verification: browser animation samples showed its menu height animates over 300ms, reaches 87.5% of its expanded height halfway through opening, and retains 12.5% halfway through closing: cubic-out interpolation. Tap uses the equivalent CSS curve for the reveal and a short CSS opacity approximation. The header dimensions, hover behavior, keyboard/touch operation, and page position are preserved.

The user subsequently halved header-content vertical padding to 4px top / 15px bottom (horizontal padding unchanged). Expansion also fades in a viewport-wide 4px backdrop blur over 300ms, matching Drips. The header stays above that blur and remains sharp. The decorative backdrop is pointer-transparent so it cannot block underlying controls or outside dismissal. Reduced motion disables its transition too.

Latest header refinement: all controls in `.header-top` underline on hover and keyboard focus (1px stroke). Content padding was halved again to 2px top / 7.5px bottom. Its font size is 75% of the former responsive size: `clamp(12px, 1.35vw, 18px)`. Content uses the smooth base **Redaction Italic** at its real regular weight 400, from `https://github.com/jeremymickel/Redaction/blob/main/fonts/webfonts/Redaction-Italic.woff2`, self-hosted alongside the existing license. This stays within the same typeface family while removing the 35 variant’s pixel degradation for a lighter, smoother appearance. The `i` glyph retains Redaction 35 Italic.

Content left alignment now follows the `i` glyph’s left edge, not its square hit area or center: `padding-left: calc(var(--header-height) * .416)`. This derives from the centered Redaction 35 Italic `i` advance of .28em at a font size of .6 × header height, and scales with the mobile header. Other padding is unchanged.

The info content now has a `.header-content-row` containing the existing description on the left and a separate `.header-socials` div on the right. Both share Redaction Italic typography. “discord” is plain inactive text; “github” opens `https://github.com/Birdmannn/tap` in a new tab, derived from this repository’s origin remote. Both underline on hover; GitHub also underlines on keyboard focus. The row wraps if necessary on narrow screens, with socials staying right-aligned. Spacing/alignment rules now live on `.header-content-row`.

The far-right header control now uses Lucide React’s `LogIn` icon for Connect wallet, in a square hit area matching the left `i` end-cap slot. SVG size is .6 × header height with stroke width 2.5. It is white and gains an underline on hover/focus. Hover/focus/click selects the shared wallet panel, currently labeled “connect wallet: coming soon”; no wallet integration or fake connection state is implemented. The about panel and socials remain associated only with the `i` control.

The login control has an additional right margin of `.19325 × header height` to optically match its visible stroked SVG edge to the Redaction `i` visible left inset. Equal square button slots alone did not produce equal visible spacing because the glyph and SVG have different internal whitespace. The adjustment scales with desktop/mobile header height.

Latest correction: Connect wallet no longer has any disclosure content. Hovering, focusing, or clicking it collapses the existing info panel; it does not expand the header or show a coming-soon message. Its label, icon, spacing, and underline remain. Real wallet connection is still unimplemented. Only the `i` controls `aria-expanded` and the shared info content.

## Fixed, compact-on-scroll header

Connect wallet now has the native tooltip `connect wallet`. The header is fixed at its existing desktop/mobile top inset (26px / 20.5px). After 24px of page scroll it compacts horizontally to two icon slots plus the existing optical login inset, centered on the viewport. Its height becomes 75% of the base height (46.8px desktop / 36.9px mobile), with glyph, SVG, padding, and radius scaling through the animated registered `--header-height` property. The top edge stays fixed; the lower edge moves upward. Width and height share the existing 300ms cubic-out transition; reduced motion disables them.

The reserved `.header-space` retains its full height so main content does not jump. At the page top the shell-wide header is restored. Opening the `i` while scrolled restores shell width for readable content while retaining the shorter icon row; closing returns to the compact capsule. Crossing the compact threshold closes info; incidental small scroll changes while already compact do not dismiss it. `.shell` now exposes `--shell-width` so the fixed header stays aligned with the responsive shell.

Desktop/mobile scroll tests verify top-edge stability, 25% height reduction, compact width, nonoverlapping icons, readable expansion, unchanged document layout, and restoration at the page top.

## Real JoyID connection (supersedes earlier demo/placeholder notes)

The user explicitly requested going live without demo behavior and implementing JoyID. `src/wallet.ts` initializes `@joyid/ckb` with Tap metadata and defaults to CKB mainnet (`https://app.joy.id`); `VITE_CKB_NETWORK=testnet` explicitly selects testnet. Login calls the SDK directly inside the user click, before asynchronous work, to preserve popup permission in Safari. Pending state disables duplicate connections; returned addresses are checked for network and checksum. No persisted address is treated as a live connection.

`Header` receives the wallet state from `App`. The right icon becomes a loading indicator during connection and LogOut when connected; click then disconnects. Hover still has no wallet panel. The tooltip updates to disconnect wallet when connected. The rest of the header design is preserved. `App` shows a wallet connection/status card and the actual address with copy/explorer/disconnect controls. The old simulated planner and balances are no longer rendered or restored. Treasury creation is disabled until its actual integration exists. No real wallet signing or payment actions are exposed.

Historical demo references elsewhere in this document describe earlier design work; this section and README describe current runtime behavior.

## Approved font hierarchy and valve logo direction

The user selected three font roles: primary **Manrope** (the existing “Your income, on your terms.” heading), secondary **Redaction 35 Italic** (the `i`), tertiary smooth **Redaction Italic** (header content). Manrope now replaces DM Sans in the base font and remaining ancillary styling; the two Redaction roles are preserved.

New logo direction: solid black, smooth and round like droplets, resembling a cross-section of a tap handle/valve. A generated concept is for visual review before reconstruction and placement; do not automatically replace the header `i` or favicon. Earlier green exploration sheets are historical and do not override the monochrome requirement.

Latest logo direction supersedes the four-arm concept: use the right-hand valve controller in the user's screenshot, with exactly three smooth rounded arms, viewed straight from the front and rotated approximately 30 degrees counterclockwise. Solid black. Review image and generation prompt: `design/logo/tap-three-arm-valve-concept.png` and adjacent `.md`. Not yet reconstructed or placed in the UI.

## Approved logo implementation

The user approved the three-arm valve logo and requested transparent black and white variants throughout the app. Current assets: `public/brand/tap-black.png` (transparent raster from the approved reference) and `public/brand/tap-white.svg` (self-contained SVG wrapping the same raster alpha mask with white RGB). The white SVG is not a traced vector; both variants have identical silhouettes and alpha, verified pixel-for-pixel in-browser. No white-background rectangle or black-background rectangle is part of either asset. Generated white raster attempts had noisy edges and were discarded.

The white logo is now a centered home link in the black header. The `i` and wallet controls retain their separate functions. Compact width accommodates three slots (`3.19325 × header height`); fixed top position and 25% vertical shrink remain. The black logo is used in the light footer and JoyID app metadata. Browser favicon selects black for the default/light theme and white for dark theme. `public/favicon.svg` also contains the approved white logo, replacing the former italic t. Brand notes and the image generation prompt are in `design/logo/approved-logo.md`.

## Latest logo placement correction

User explicitly requested no logo in the header and the black logo immediately before “Your income,”. The black mark is now inline at the start of the main h1; header and footer logo placements have been removed. Compact header width returns to two controls (`2.19325 × header height`). The white asset is retained for future use but is not currently referenced by the app. Favicon and JoyID metadata use black. This supersedes the preceding placement notes.

The user subsequently requested restoring the footer logo: the black mark is again beside “Tap · Treasury Allowance Protocol” in the footer, in addition to its placement before “Your income,”. The header remains logo-free.

Body logo motion: `.heading-logo` rotates clockwise one full turn over 1.5 seconds, using cubic-out-style deceleration (`cubic-bezier(.16, 1, .3, 1)`), then holds its default orientation for 2 seconds. A 3.5-second infinite keyframe cycle splits at 42.857142857%. The footer logo stays still. Reduced-motion preference disables this animation.

Body-logo rotation axis corrected: the 1254×1254 asset canvas center is (627,627), but a circle fitted to the exposed central hub outline places the hub around (587.24,631.23), radius 184.53px. `.heading-logo` therefore uses `transform-origin: 46.83% 50.34%`, rather than `center`. This keeps the central hub stationary while the arms rotate.

## Homepage “what?” and “how?” guide

The user requested redesigning only the content after the existing “Turn contract earnings…” subtitle, not the whole homepage. The hero, spinning hub-centered logo, header, and shell are retained. `src/HomeGuide.tsx` replaces the former two introductory cards with two semantic ordered lists: six “what?” capability cards and six “how?” journey cards. Copy is written in plain language. A compact availability note distinguishes the working JoyID connection from treasury/payments still in development; advances/raises are explicitly future scope. There are no simulated transactions.

Each row has an external number in secondary Redaction 35 Italic, a fine connector, and a rounded card. Odd rows: number → connector → card. Even rows: card → connector → number. The ordering is kept on phones, with smaller number and connector columns. Numbers restart at 01 in each section; semantic ordered lists retain reading order, with decorative numerals hidden from assistive technology. Cards have focusable articles with heading labels, subtle hover/focus lift and border changes, and a small numeral rotation. Reduced motion removes transformations/transitions. Primary Manrope handles readable card text; tertiary smooth Redaction Italic handles “what?”, “how?”, and the closing line.

The first “how?” card hosts the existing live JoyID controls, address, copy, explorer link, disconnect, and error/pending state. It does not duplicate the login control in a separate homepage section. Browser tests cover desktop/phone alternating geometry, keyboard focus, reduced motion, overflow, and actual SDK protocol handling with test-only fixtures. Wallet test fixtures respect the app’s selected network.

Guide cards now use pure black (`#000`) borders on hover, as requested.

User requested replacing the availability note below the hero with “TREASURY ALLOWANCE PROTOCOL”. It is now an h2 in secondary Redaction 35 Italic, regular weight, matching the hero’s responsive size (27–40px, 30px on phones), framed by the existing upper divider and a new lower divider. The former availability sentence is removed.

Brand identity block: the user clarified the protocol line should identify the website, not be another section title. The divider-framed area now contains a prominent lowercase Manrope weight-800 “tap” wordmark (56–72px) with smaller Redaction 35 Italic “Treasury Allowance Protocol” underneath (17–22px). Both are left-aligned. The container is a labeled div, not a section heading; the upper hero is unchanged.

Wide-screen brand-block experiment: `SalaryFlow.tsx` adds a small monochrome SVG illustration to the right of the “tap” wordmark at viewports above 1100px. A larger dot enters a logo-marked reserve and three smaller dots exit in sequence, labeled “one payment”, “set aside”, and “regular paydays”. The illustrative 7-second CSS loop uses only opacity/translation and is not live payment status. Reduced motion shows a still diagram; tablet/phone layouts hide it and retain the left identity block. The existing hero/header are unchanged.

## JoyID comparison with FON — connection correction

Tap now uses CCC’s JoyID `CkbSigner`, the same class FON connects through its direct JoyID action, instead of handling only the raw SDK address response. Only JoyID is exposed; no FON Pilot or multi-wallet chooser is copied. The signer uses a matching CKB client/network, confirms `isConnected()`, validates the address, saves public metadata, restores it on reload, and disconnects through CCC. Current default is testnet; explicit environment configuration can choose mainnet. Existing mainnet-default and reconnect-on-reload notes above are historical.

`WalletFeedback.tsx` shows pending state, success, and errors in a fixed surface near the header so connection attempts from the header have visible feedback. It uses existing neutral styling and is dismissible after completion. Errors no longer render a duplicate alert deep in the usage card. This does not reintroduce hover content on the wallet icon.

Connection data is a saved wallet preference, not server authentication or permission to transfer funds. Signatures must still be approved through JoyID. FON source was read only. Details are recorded in `WALLET.md`.

## Toasts inside the i panel

The user requested all toast feedback inside the `i` header content, directly beneath the existing protocol line. That line and the social links remain constant; notifications never replace them. `WalletFeedback` is now rendered inside `#header-panel`, not as a separate floating surface. It uses the same smooth Redaction Italic style and left alignment as the constant row, without a divider or close button.

The gap between the constant row and toast text is reduced by 40%: 7.5px row bottom padding plus 4.2px toast top margin gives 11.7px, down from 19.5px. Toast top padding is removed.

Pending connection, success, errors, disconnect, and address-copy feedback share this panel. A new event automatically expands the header using existing transitions, including from compact scroll mode. Event IDs allow repeated identical messages to reopen after dismissal. Pointer leave does not hide a fresh notification. Escape or an outside click can close the panel, while the next event reopens it; hovering `i` can reveal retained feedback. All toast text is lowercase, including SDK errors. Completed messages automatically clear after at least 3 seconds and collapse the header with its existing transition. Duration is `max(3000, message.length × 50)` milliseconds so longer text has more reading time; “joyid disconnected” lasts exactly 3 seconds. Each new message restarts the timer. Pending connection feedback remains until JoyID completes or the attempt is cancelled. Reopening `i` always shows the constant protocol line. There is no toast close button.

Tests verify success inside the panel, constant-row persistence, vertical ordering, automatic collapse, repeated copy feedback, and the existing wallet/header flows.

Success-toast color exception: the user explicitly requested FON’s success green. Completed success messages inside the `i` panel now use `#16a34a`, matching FON’s `.create-info-constraint-item-pass` and success checks in `app/styles/create-modal.css`. Only the message text changes; the constant protocol line, pending messages, and errors retain existing colors. Disconnection uses a separate warning tone: exactly “joyid disconnected” in FON amber `#f59e0b`, matching `app/styles/wallet.css`. Both green and amber are authorized exceptions to the monochrome palette. `src/feedback.ts` centralizes lowercase text and duration for the renderer and header timer. This is an authorized exception to the otherwise monochrome palette.


## Connected header navigation

The public homepage remains `/`. A successful JoyID connection navigates to `/wallet`, which displays the real connected address and existing copy, explorer, and disconnect controls. `WalletControls.tsx` shares these controls with the homepage’s first “how?” step; no balance or treasury data is simulated.

Only connected users see the right-hand controls in this order: Lucide Wallet → CircleQuestionMark → LogOut. The question-mark link returns to `/`. Wallet and home links use `aria-current="page"` and retain their underline on the matching path, alongside the existing hover/focus underline. All three icons match the existing login icon’s size, stroke, and spacing. Navigation icons do not open hover content. The `i` remains at the far left; its constant content and toast timers persist across page changes.

The shrinking header now fits two icon slots when disconnected and four when connected (compact width `4.19325 × header height`); fixed top position, 25% vertical reduction, optical right inset, and existing transitions are retained. Browser back/forward and refresh preserve the current route. Fresh login goes to the wallet, while returning home with an existing connection stays home. Disconnect from `/wallet` returns home and removes both navigation icons. `/wallet` waits for saved JoyID restoration before deciding whether to return a disconnected user home.

`navigation.ts` uses browser History and a React external-store subscription, with normal link hrefs and modified-click behavior. Production hosting needs an SPA fallback for `/wallet`. This navigation is UI state, not server authorization. Browser tests cover both routes, reloads, unauthenticated direct visits, active underlines, icon order and compact geometry at desktop/phone widths.


Compact-state correction: navigation keeps the header’s existing compact/full state even when the destination restores a different scroll position or is too short to remain scrolled. Wallet/home icon clicks therefore leave a compact header compact. Login/logout feedback temporarily expands that same header; when the existing toast timer expires it returns to the compact height and the width required by the currently visible icons (four signed in, two signed out). The top edge and existing transitions are retained. After navigation preserves a compact header, normal scroll-based sizing resumes only once deliberate scrolling moves beyond the 24px threshold. A subsequent return to the top restores the full header. Tiny wheel/trackpad movement, touch momentum, or an attempted scroll on the short wallet page at the top retains the exact compact width, height, and position. Programmatic route scroll changes alone do not resize it. Regression tests cover compact login, both navigation icons, compact logout, toast expiry, subsequent manual scrolling, and exact geometry before/after top-of-page input at desktop and phone widths.


## Scroll memory per page

`usePageScroll` in `navigation.ts` records separate horizontal/vertical offsets for home and wallet. Clicking a header navigation icon, using browser back/forward, and reloading in the same tab resumes the destination’s saved position. First visits start at the top. Positions remain in memory while scrolling and are saved to `sessionStorage` (`tap.scroll-positions.v1`) on navigation and page exit; unavailable storage falls back to memory. Saving at the top correctly replaces an older offset with zero.

The hook captures the outgoing position before route rendering changes document height. Browser automatic history scroll restoration is disabled while Tap owns it, and the saved destination is restored in a layout effect after its content is rendered. Wallet restoration waits for the connected wallet rather than restoring against its shorter loading view. If fonts are still loading, the target offset is reapplied once they settle to prevent pixel drift from browser scroll anchoring; user input cancels that delayed adjustment. Browser clamping still applies if a page is shorter than a stored offset. Header compact state remains independent of route restoration, and deliberate scrolling from a restored position resumes its normal behavior. Desktop and phone tests cover separate page offsets, switching, history, reloads with wallet restoration, and saving zero.


## Treasury setup on the wallet page

`TreasuryPanel.tsx` follows the existing wallet details on `/wallet`, using the same shell and three font roles. Manrope is used for form labels, amounts, card text and actions; smooth Redaction Italic handles small section labels; the existing secondary font remains on the page heading and header. Cards are white with rounded corners, neutral borders that turn pure black on hover/focus, and subtle movement disabled by reduced motion. Form fields stack on phones. There is no side navigation.

The flow is New treasury → public plan form → exact storage/fee review → JoyID approval → pending transaction → confirmed treasury address. A persistent neutral note explains that this is owner-controlled testnet setup, with salary limits and automatic/Fiber payments not yet active. These labels describe a material funding decision; implementation details stay in `TREASURY.md`. Actual indexed plain-CKB deposits and a reviewed return-to-JoyID action are available. Pending records expose explorer links, status checks and retry of the same transaction. Success/error feedback uses the existing lowercase header toasts, with no extra floating notification surface. Mainnet setup is unavailable until enforcement is implemented and verified.


## Dedicated treasury creation and lifetime choice

Commence on the frosted empty `/wallet` navigates to `/wallet/setup`; it no longer opens a form inline. While loading or retrying it remains unavailable, and after a treasury or pending creation exists it is absent. Existing treasuries offer New treasury to the same setup route. Both wallet routes use the wallet shell and the active wallet header icon; scroll memory supports the setup route too. Creation state is shared between the routes so approvals and pending transactions survive switching. A Back to wallet action is available above setup; leaving an unsigned review then commencing again starts a fresh form.

The setup page keeps the existing monochrome form/review styling and adds Treasury lifespan: Never destroy (default) or Set a destruction date. A finite date is reviewed and saved with the public plan; Never has no deadline. Created treasury cards show the recorded destruction policy and remain read-only, with only copy/view actions. The treasury address appears only on confirmed cards, never the form or review. Return test CKB is removed from the product flow. No edit/destruction action is enabled after the date either until that behavior is implemented. The neutral testnet note distinguishes app restrictions from the future on-chain enforcement; details and schema compatibility are in TREASURY.md.


## Treasury setup inside the header (supersedes page-body setup placement)

Commence still uses `/wallet/setup` for reload and history support, but setup is now a React portal into `#header-setup-slot` inside the existing header. `App` passes the DOM target to `TreasuryWorkspace`; the creation hook stays in that workspace, so real approval/confirmation/recovery behavior is unchanged. The wallet body stays behind the surface, blurred and inert, and the Commence controls are removed while setup is open. Created addresses and read-only treasury cards remain on the wallet page after confirmation.

The header opens in two stages: its existing icon/constant row reveal, followed by a downward stretch over 1050ms using cubic-out easing. It retains its top edge, expands to shell width, and flattens its bottom corners. The footer lifts 24px on desktop / 16px on phones, rounds its lower corners, and joins the header bottom edge; a temporary black curved bridge forms the liquid join without blurring the form. The expanded header’s bottom, the blurred wallet region’s bottom, and the footer’s top share the same measured boundary. Footer height and visual viewport size are observed, so resizing and the mobile keyboard recalculate available form space.

The form and review use a monochrome dark treatment with white text and controls on the black header surface. Manrope handles readable labels/body, secondary Redaction 35 Italic handles New treasury, and tertiary smooth Redaction Italic handles the kicker. The header icons and permanent info row remain available above an independently scrollable form region. Background scrolling is disabled until setup closes. Toast expiry does not close the form. Cancel, Back to wallet, header navigation, and Escape restore the normal header/footer layout; the header and footer separate over 650ms. Reduced-motion preference removes these animations. Portal keyboard events are handled by the setup wrapper so Escape works inside fields as well as header controls.

Tests check the actual form ancestry inside the header, exact header/footer/blur alignment, lifted footer, mobile scrolling to the submit/cancel actions, cancellation, Escape, reduced motion, and prior treasury signing and confirmation behavior.


## Setup dismissal and smooth restoration correction

Clicking anywhere outside the setup header now returns to the wallet and restores the normal layout, in addition to Cancel, Escape and header navigation. Pointer input inside the header/form does not dismiss it. Background form/scroll input cannot change the saved compact state while setup is open.

The previous closing path measured its destination during an active CSS width/grid transition. WAAPI then held that intermediate width until its animation ended, revealing the finished compact CSS width as a visible jump (the regression captured an 811px single-frame change). Setup geometry is now measured with native header/reveal transitions temporarily disabled. One WAAPI animation interpolates height, width, corner radii and the registered icon-height property directly to the final normal state. Temporary transition suppression is removed after completion; normal hover, toast, and scroll transitions resume. If compact or disclosure state changes mid-close, closing retargets from its current visible dimensions. Interrupted opening is cancelled before closing starts. Footer return uses its last visible bounds and normal destination, including when Home changes the page height. The wallet spacer reserves the destination height rather than following the tall shrinking surface.

Browser regression checks sample every animation frame through outside-click, Cancel, Escape, Wallet and Home exits at desktop and phone widths, verify that width has intermediate values and no late jump, and check exact compact dimensions. Additional coverage handles a real outside click during opening, reopening afterward, actual homepage rendering, reduced motion and prior setup behavior.


## Opening is the inverse of restoration

The user preferred restoration and requested its inverse for opening. Opening now plays the same two endpoint frames and cubic-bezier(.22, 1, .36, 1) timing backward (`direction: reverse`), over 650ms. Header width, height, icon size and corner radii expand together; the previous staged 1050ms opening is superseded. Footer movement uses the same reverse playback and duration, derived from its measured source/destination bounds. The independent footer-rise/bridge-pulse keyframes are removed so the two surfaces stay synchronized. A small static black seam still joins their final edges. Form appearance finishes within that 650ms opening. Restoration, interrupted animations, outside dismissal, reduced motion and the underlying creation flow retain their behavior.


Opening responsiveness correction: reversing the time curve made its first frames nearly stationary, which felt like a delayed Commence response. Opening still reverses the restoration geometry, but both directions now use the same immediate cubic-out easing over 650ms. The independent 200ms setup-content fade delay is removed. Header, footer and form start responding on the click. This supersedes reverse-time playback above.

Setup form simplification: the standalone “← wallet” back button and “your next rhythm” kicker are removed from setup. The “New treasury” heading remains. Existing header navigation, outside dismissal, Cancel and Escape provide the return actions.


## Confirmation when leaving a changed setup form

Any form input/select change marks the draft as changed. Escape, an outside click, Cancel, or header navigation restores the normal header/footer layout and shows an action toast under the permanent protocol line: `quitting? you will lose all changes.` Its right-aligned lowercase actions are `back to editing` and `quit`. The confirmation remains until a choice is made; it does not auto-dismiss like informational toasts. On phones, the actions wrap to a right-aligned row when needed.

The setup route and hidden portal remain mounted while this confirmation is shown, preserving field values, selected options, scroll offset and the last focused field. Back to editing reopens the header with that draft. Quit discards it and continues to the requested wallet/home destination; a subsequent Commence starts with empty fields and default choices. Untouched forms close directly. Confirmation is cleared on wallet/route workspace unmount or successful/submitted creation, and never deletes durable pending transaction records.

Leaving an unsigned review/preparation cancels that setup operation. Open JoyID approval is closed and late async results are invalidated before they can broadcast. Returning to editing retains raw form values and requires a fresh review. Transactions already submitted and recovery retries retain their operation guards and pending records. Tests cover Escape/outside dismissal at desktop and phone widths, all field types, confirmation persistence, both actions, unchanged forms, and leaving during JoyID approval.

## Treasury form: funding, rhythm and savings

The header form now uses `TreasurySetupForm.tsx` and `.treasury-flow-form`. Four numbered sections follow the homepage's typography: Redaction 35 Italic for the outside numbers and section headings, Manrope for labels/values/actions, and smooth Redaction Italic for explanations directly under labels and choices. The surface stays black/white. Large amount/name/date fields are open with a thin bottom rule; amounts carry a small CKB suffix. Frequency and lifespan use rounded native selects. Start conditions, savings modes and curves use rounded two-column radio cards (one column on phones), with a circular selection mark, white hover/focus borders and subtle movement. Native inputs retain keyboard behavior, labels and linked descriptions. Savings uses an accessible checkbox switch and reveals its settings with the existing cubic-out motion. Reduced motion disables these added effects.

The fields read Initial deposit minimum, Starting payment **per delivery**, Delivery frequency, start-cap/start time, optional Savings → dynamic/capped → linear/steep, then steady → Minimum payment, and Treasury lifespan. Each has an explanation before its control; conditional dates/custom seconds are explained too. Review and Cancel each have help beneath their rounded buttons. The new fields participate in the existing changed-draft guard, including radios and the switch, and return intact from confirmation or unsigned review.

A monochrome SVG previews how the chosen savings curve responds to remaining balance, using the same BigInt calculator as the policy. It labels the reference balance and near-empty end, marks the minimum with a dotted rule, and gives the exact payment at half the reference balance. It is illustrative policy feedback, not simulated account funds or a claim that transfers are running. The preview displays only once valid amounts are entered; it has no tooltip. See TREASURY.md for formulas, start behavior and the distinction between a saved plan and automatic payments.

Form action refinement: setup's former refresh action is now `reset` (tooltip and accessible name), using Lucide RotateCcw. It clears the draft and unsigned review, restores defaults, scrolls to the beginning and focuses the name field, without navigating or refreshing treasury data. It is unavailable during preparation/signing or a pending creation; the wallet page retains its actual Refresh treasuries action. Reset also clears the changed-draft guard.

Reset, Review setup (Check), and Cancel (X) now reuse the header's `header-mark header-icon` treatment: 2.5 stroke, SVG dimensions of 0.6 × current header height, borderless transparent surfaces and the same hover/focus underline. The two footer icons sit in equal columns centered within the form at the same vertical position on desktop and phones; explanation text below cannot offset either button. Their accessible names and lowercase tooltips remain available despite removing the visible button text. Submit preparation uses a matching spinner in the same icon slot. Select chevrons also use the 2.5 stroke.

Amount-field refinement: CKB suffixes and number inputs share `--flow-input-size` and matching weight/letter spacing. Extra right padding reserves room for the larger suffix. The Starting payment and Delivery frequency fields use column flex layout within their two-column grid, with controls pushed to the same bottom edge even when their explanations have different heights; phones retain stacked fields. `NumericInput` uses a decimal/numeric keyboard hint and rejects invalid edits, including pasted letters and exponent notation, without altering the previous amount. CKB allows one decimal point and up to eight decimal places; custom delivery seconds allow whole digits only. Empty and unfinished values remain editable, while final form and policy validation enforce complete positive amounts and valid interval ranges.

## Wait and tiny fallback

Step 2 now includes Wait, a minutes/hours/days unit select, and Fallback per minute (%), defaulting to the user-approved 30 days and 0.000001%. The duration uses the existing open numeric field beside a rounded unit select; the rate reuses the full-size suffix treatment with `%`. Both controls participate in the same bottom-aligned two-column layout and stack on phones. Numeric editing restrictions, the changed-draft confirmation, and the icon-only Review/Cancel/Reset flow are reused. All new controls have linked explanatory text. An inline example uses half the entered deposit minimum and the shared exact calculator, followed by the one-shannon rounding floor and explicit no-refund behavior. It does not display invented account activity. Review/confirmed cards include the saved wait and rate; the actual transfer executor remains pending as described in TREASURY.md.

## Browser-backed treasury listing for UI development

The current default creation/list source is browser storage (`VITE_TREASURY_STORAGE=browser`; see .env.example). Form/header geometry, fonts, controls and draft behavior are retained. In this mode the review shows the full policy with Save treasury and Back, and form copy describes local saving instead of public-chain approval/fees. Saving restores the wallet and shows the existing lowercase header toast. Each entered plan then renders in the existing `.treasury-list` as `.treasury-account.treasury-browser-account[data-storage="browser"]`, ready for subsequent list-layout customization. No sample records are seeded. Each local card shows the saved name, all policy facts and save time, with the tertiary-font `saved in this browser` label. It has no deposit address, fake balance or explorer/edit/destroy controls. A short note explains the browser/device scope; clearing browser data removes these plans. Existing New treasury/empty Commence behavior is reused, and the account list updates across tabs. Chain mode keeps the original confirmed treasury cards and signing flow.

Browser review actions now reuse the form's centered two-column icon footer: Back (Lucide ArrowLeft) comes first, then Save treasury (Lucide Save). Both use the header's responsive icon size and 2.5 stroke, transparent borderless controls, lowercase tooltips, accessible names, hover/focus underlines and tertiary-font explanations beneath. ArrowLeft's underline is lifted to match its visible glyph edge. Back keeps the entered form values; Save keeps the existing browser-persistence flow. This presentation change does not alter stored records or their schema.

## Review details grid

`TreasuryReviewGrid.tsx` now renders the review policy as exactly nine definition-list tiles: treasury name, initial minimum, starting payment, cadence, start condition, waiting duration, fallback, savings and lifetime. Fallback includes its rounding floor; savings includes its minimum payment, so grouping does not omit policy settings. Wide screens use 3 columns × 3 rows; at 1100px and below the layout uses 2 columns, and at 760px and below it uses 1. Both browser and chain creation reviews share this presentation; actual chain storage/fees remain in a separate summary. Listed treasury cards retain their existing layout and stored data/schema are untouched.

Tiles use rounded monochrome borders, a white border and small lift on hover/keyboard focus, Manrope labels and larger values, and smooth Redaction Italic explanations. Each has a related Lucide icon at the header's responsive size and 2.5 stroke. Icons drift gently on a six-second staggered cycle, with a short contextual turn/drop/slide/pulse on hover or focus. Entry is a slight fade from 80% opacity, so values are readable immediately. Reduced motion disables entry/icon animations, transitions and lifts. Tiles are keyboard-focusable for review/scrolling; decorative icons are hidden from assistive technology. The existing centered Back/Save footer and persistence flow remain in place.

Review header refinement: while a review is open, the setup heading becomes a far-right `Review`, with a borderless ArrowLeft control at the far left (accessible name `Back to form`, tooltip `back`). It returns to editing with field values retained; reset is shown only in the editing form. The extra lowercase review kicker below the divider is removed. The lower Back/Save actions remain available.

The review grid now has zero gaps, transparent square cells and shared internal dividers only. At each 3/2/1-column breakpoint, top borders begin after the first row, and left borders occur only between populated adjacent columns; there are no top/left/right/bottom exterior outlines. Cards no longer lift, keeping separator intersections aligned. Hover uses a subtle background, keyboard focus also underlines the label, and existing icon animation/reduced-motion behavior remains. No persistence data or schema changes are involved.

## Form ↔ review transition and review scroll

The browser-storage callout above the divider is hidden while browser review is open; it remains on the editing form and list. `useTreasuryPageTransition.ts` coordinates the content change inside the existing header scroll surface, including the setup heading. It captures an inert, aria-hidden outgoing visual frame before prepare/back changes state, removes identity/label references from that decorative clone, and fades it out with a 1 → 1.025 scale over 180ms. The live incoming panel fades/scales .975 → 1 over 380ms with a 100ms overlap delay, using the existing cubic-out easing. Header shell/footer geometry does not participate in this content transition. Active controls resume after the animation; the live review back control receives focus with preventScroll. No signature or save action is deferred by the visual transition.

Every review mount/entry resets `.header-setup-surface` to scrollTop 0 before paint. Status/toast rerenders leave later manual scrolling alone. Back restores the captured form scroll position (subject to viewport clamping) and preserves values. Overflow anchoring is disabled on this internal scroller, with horizontal overflow hidden during scale animation. Reduced motion skips the clone/animations while retaining scroll/focus behavior. Interrupted transitions and unmounts cancel animations, remove the decorative frame and restore pointer/origin styles. Tests cover desktop/phone top entry, repeated review, retained form state/scroll, reduced motion, Escape during transition, existing draft recovery, browser save/reload and the signing flow. Browser-saved records and their schema are untouched.

Wallet page simplification: the first Connected wallet section containing the JoyID address and copy/explorer/disconnect actions is removed from `WalletPage.tsx`. Treasury content is now the first wallet-body section. Header wallet navigation/logout and homepage wallet controls remain available; saved treasury records are untouched.

Browser treasury cards now show a preview Tap address beneath their policy facts. It uses the existing wrapping monospace `.wallet-address` treatment with a `Tap address · preview only` label and a short do-not-send-funds explanation. These are persistent visual placeholders for designing the list, not fundable treasury addresses. Existing saved records are preserved and backfilled; see TREASURY.md.

## Wallet body reduced to address lines

`WalletPage.tsx` now renders only a `.wallet-address-list` with one `.wallet-treasury-address` per saved/confirmed treasury. Previous wallet headings, notices, cards, facts, empty-state chrome and action buttons are removed from this body. Header/footer and the separate `/wallet/setup` form/review remain. Each address uses the former Treasuries heading's Manrope size (`clamp(27px, 3vw, 36px)`), weight 600 and -.6px tracking, with nowrap/overflow-hidden/ellipsis to fit one line. The full address remains in the DOM/title, with browser previews identified as such in the title. List items retain nonvisual treasury names/IDs for identification. The previous reduced header-to-content inset is retained. No saved records, fields, preview addresses or storage keys are deleted or rewritten for this layout.

Scroll restoration now waits for asynchronous wallet content/layout to reach a remembered offset, using ResizeObserver and font readiness instead of accepting a temporarily clamped zero. It preserves separate route positions across switching, history and reload; deliberate scroll input cancels a pending restoration. Wallet scroll anchoring is disabled so a shrinking header does not nudge the restored offset by its height difference. If a redesigned page is shorter than an old offset, physical viewport clamping still applies. Tests use long saved lists to check desktop/phone truncation, exact route/history/reload scroll, deferred layout restoration and unchanged storage contents.

## Treasury summary grid and spendable balance

The wallet now places a Total spendable balance section above the list. The label uses smooth Redaction Italic, the amount uses large Manrope with a CKB suffix. Until a real spendable/payment ledger is connected it displays an unavailable dash; treasury funding and planned income are not counted as spendable funds. Its info icon explains this.

`WalletTreasury.tsx` gives each listed treasury a shared-divider grid: full-width single-line/ellipsis address; a 4:1 name/status row; then six equal icon cells for expected lifetime (Hourglass), destruction policy (LockKeyhole), savings (PiggyBank), total siphoned (Droplets), rewards (Gift), and config (Settings2). The name uses Redaction 35 Italic. Icons alone are visible in those cells; their states/values appear in keyboard/touch-focus and hover tooltips. Browser previews are inactive, payment history is unavailable, rewards are nil. Config toggles a read-only black settings section using the existing nine-detail review grid and close icon; it does not edit or write the saved plan. Mobile wraps all six icons into two rows of three, retaining every item. Tooltips at grid edges are aligned inward to fit the viewport. Reduced motion removes new transitions.

Expected lifetime projects depletion after normal activation from the configured initial minimum (legacy budget), assuming no further deposits or fees. The tooltip states the starting amount and exclusions; it is not remaining real account lifetime. Fixed plans count exact delivery intervals, including final partial payments. Savings applies the configured dynamic/capped curve and minimum, using exact BigInt steps for normal plans and a bounded, explicitly approximate analytical tail for unusually slow plans. The existing browser records/schema, random preview addresses and route scroll memory remain intact. See treasuryLifetime.ts/tests and TREASURY.md for scope.

## Configuration in the header and USD display

Config now opens `TreasuryConfiguration.tsx` as a read-only portal in `#header-setup-slot`, replacing the previous inline disclosure. The shared draft/header context tracks the selected treasury ID without persisting it. The header/footer use the same 650ms expansion/restoration as setup/review, and the incoming config content fades/zooms .975 → 1 with the existing cubic-out easing. The panel starts at scrollTop 0 and focuses its far-left back arrow; Configuration is right-aligned, followed by the truncated address and shared review grid. There are no edit/save controls. Back, Escape, outside click and header navigation dismiss it without an unsaved-form toast. Closing returns focus to the originating config icon.

`.shell-config` keeps the inert wallet body in normal document flow behind the expanded header and reserves the fixed footer's space. This preserves the underlying wallet's scroll extent while config is open; closing restores the captured exact window offset. Setup/review continue to use their existing body behavior. Reduced motion skips both shell and content animations. Wallet/network unmount or loss of the selected record clears the view. Storage values/schema and saved addresses are unchanged.

Spendable balance now displays `0 USD` as the requested unconnected placeholder. Both the amount and currency use secondary Redaction 35 Italic at real weight 400. No FX conversion is implied or implemented; the info tooltip explains that the spendable ledger and USD valuation remain pending. Other treasury settings retain their CKB denomination. Browser checks cover USD/font, header ancestry, geometry/footer join, opening/closing transitions, all dismissal paths, top-on-open, reduced motion, exact scroll/focus restoration and byte-for-byte storage preservation on desktop/phones.

Wallet grid refinement: treasury addresses display uppercase in grey (`#777`) through CSS only; underlying addresses and saved records retain their original casing. Destruction policy uses Lucide OctagonMinus for never-destroy plans and OctagonX for plans with a destruction date; tooltips retain the date and availability details. Each treasury has an external `1px solid #dedede` border matching its internal rules, with inset address/name content. The metric grid has no surrounding padding, so vertical dividers join its top and bottom rules continuously, including the two-row phone layout. The separate review grid remains without an external border.

The total-siphoned icon cell has a full-height grey (`#dedede`) balance fill behind its icon. It stays anchored to the left, so its right edge retreats left as remaining funds decrease, using the shared 650ms cubic-out transition (disabled for reduced motion). `ListedTreasury.funding`, when supplied with remaining and total-deposited amounts in shannons, sets that proportion; invalid/absent funding data leaves a full visual placeholder with an explanatory tooltip. Current browser plans have no payment ledger, and the minimum deposit is not used as a pretend balance. No storage fields or saved plans change.

Bottom-row tooltips use lowercase, complete sentences rather than labels and colon-separated fragments: “the expected lifetime is …”, “this treasury cannot be destroyed.”, and “view the saved settings for this treasury.” Savings explains the payment behavior in plain words; lifetime retains its estimate assumptions, and unavailable payment history/placeholder fill remain explicit. Accessible names use the same sentence as the visible tooltip.

## Treasury metric values and Tap status

Each bottom-row icon now has a Manrope value to its right: compact lifetime, never/destroy date, signed payment change, total siphoned in USD, rewards in USD, and view for config. Monetary units are smaller secondary text; large amounts use K/M/B/T notation. Time and destruction retain their natural units. The phone layout keeps three icon/value pairs per row; its name/status row reserves the status's content width rather than enforcing the desktop 4:1 ratio. Tooltips retain their full sentence explanations and exact destruction date.

Savings uses the starting payment as 0%. With a known balance it reuses `paymentForBalance`, including the curve, floor and capped/dynamic mode, then compares against that starting payment. A reported current payment can take precedence. Drops are negative, rises positive, and savings-off stays at 0%. Without balance/payment data, 0% is explicitly the starting baseline. `treasuryDisplay.ts` contains display-only percentage, compact-duration, cadence and USD formatting; no payment authorization uses these labels.

The pause icon is replaced by the approved Tap mark with a top-left-to-bottom-right Lucide-style off slash, including a thin clearing stroke. Its logo canvas is enlarged within the icon slot and positioned around the measured valve hub. An explicitly active, non-preview treasury removes the slash and reuses the homepage's 1.5-second clockwise deceleration + 2-second hold, with the same hub axis; reduced motion disables it. The value to its right is the USD payment per configured period, expressed in hours, minutes or seconds. Preview records stay inactive regardless of supplied activity.

`ListedTreasury` accepts optional activity (active state, current payment, siphoned total, rewards and cadence) and a USD-per-CKB quote. Current browser plans supply neither live payments nor pricing: their inactive rate is zero, and unconnected monetary totals display the existing 0 USD placeholder convention, explicitly explained in tooltips. No CKB amount is treated as USD without a quote, no elapsed-time payments are fabricated, and no saved record/schema changes. Browser-only verification supplies activity/quotes in isolated component views to check active spin, compact USD amounts, signed changes and reduced motion.

Metric refinement: visible values now use address-grey `#777`, with their font size and single-line height tied to `--metric-icon-size` (32px desktop, 28px phone). Currency/cadence suffixes retain their smaller size and inherit the same grey. Config is icon-only, and inactive Tap marks show no rate value; active marks retain their rate. The enlarged labels use six columns above 1400px, three through tablet widths, and two at 600px and below, preserving joined dividers and inward-facing tooltips at each breakpoint. The off slash's clearing stroke is offset diagonally left by (-.707, .707) SVG units: the visible gap stays on the left, while the black slash joins the logo on its right. This supersedes the earlier symmetric clearing stroke and value sizing. Browser checks cover label/icon heights, grey text, hidden values, active rate, and layout down to 320px. No persisted data changes.

## Shared treasury address and copy hover

`TreasuryAddress.tsx` renders both the wallet grid address row and the header configuration address. Long addresses use the largest fitting prefix + three literal dots + the original last six characters. A hidden body-level text probe copies the address typography and measures independently of the header's zoom animation; available width uses subpixel CSS measurements rather than rounded clientWidth. The suffix and dots cannot shrink, the prefix can, and a 2px end inset protects the final glyph. ResizeObserver/font-loading updates keep the string fitted. Uppercase grey remains a presentation style; accessible labels, titles, clipboard copies and storage retain the full original address.

Hover/focus reveals a full-cell copy button using exactly the shared transparent `blur(4px)` backdrop rule used by `.header-backdrop`, without the former dark tint. Copy and success Check are black. Their existing 220ms opacity / 320ms scale transition and two-second copied state remain; reduced motion disables transitions. Clipboard failures show the existing lowercase inline error without a success tick. Browser checks cover both placements, fractional widths, complete six-character tails at 1440/390/320px, copying the full address, blur/color matching, and failure handling.

Config color correction: `.treasury-config-panel` makes both copy/check icons and their keyboard focus outline white against the black header; the wallet grid retains black icons. Both placements use the same base `.wallet-treasury-address` flex/clip styling and shared `TreasuryAddress` prefix/dots/protected-final-six renderer. The old base end-ellipsis rule is removed. Address-hover and copy/check transitions remain unchanged.

Address blur now follows pointer hover or keyboard `:focus-visible`, rather than `:focus-within`. A mouse click can retain focus after copying without holding the blur open. Leaving the address removes its backdrop filter immediately while the existing overlay/icon fade finishes; keyboard navigation still reveals the focused copy action. The copied-state timer and announcement continue independently of hover.

Balance actions: the balance amount/info sit left in `.wallet-spendable-row`, with send (Lucide ArrowUp) followed by receive (ArrowDown) at the far right. Both reuse `header-mark header-icon`, including the underline, 2.5 stroke and enlarged-header dimensions: 62.4px controls / 37.44px SVGs on desktop, 49.2px / 29.52px on phones. These stay at the expanded size when the header shrinks. Controls are black on the light body, have lowercase accessible labels/tooltips, and wrap onto a right-aligned new row if space is insufficient. They are currently UI placeholders marked aria-disabled; payment actions remain unconnected. Stored treasuries and balance calculations are untouched.

## Shared form dropdowns

Treasury creation, wallet send/receive and treasury invoice token selection now use `TapSelect.tsx`. Its transparent outlined pill preserves the creation form's appearance. The open list has a near-black background, rounded corners, neutral border, white active option and a Lucide check beside the selected value. Labels use Manrope at 14px; explanatory text remains smooth Redaction. The chevron rotates and the list fades/scales in, respecting reduced motion.

The component exposes a labelled combobox/listbox with arrow keys, Home/End, typing to find an option, Enter/Space selection and Tab dismissal. Escape closes an open list before the surrounding header handles Escape. Lists stay within the header's scroll area and open above the field when needed; navigating options scrolls only the list. Keep `flow-select` on the component root so delivery frequency and wait-unit controls retain their existing alignment. Treasury selection changes explicitly mark the draft dirty, and focus restoration includes comboboxes. Use this component when adding dropdown fields to these forms rather than introducing another native select style.

The wallet's selected personal-node label has an adjacent borderless Copy icon, 18px with Lucide stroke 2.5 in a 32px target. It copies the complete selected public key, briefly becomes a Check, and reports success/failure through the lowercase header toast. It disappears when the Tap wallet is selected. The label and button stay centered on the same line where space permits, with a tight underline on hover/focus. Actual spendable balances retain full shannon precision; do not hide accounting remainders by rounding the displayed balance.

All wallet errors now use the shared header toast, including balance/activity/setup polling, send/receive errors, treasury-address copy failures and QR failures. Do not restore inline error paragraphs or put raw errors into the balance tooltip. `useHeaderErrors` normalizes and deduplicates active polling failures: a dismissed toast stays dismissed while the same failure continues, and a recovered failure can be reported on a later recurrence. Manual action failures notify directly so retrying an action can report its error again. The constant protocol line, lowercase text, existing duration rules and header animation remain in use. Ordinary setup progress and connect-node instructions stay in the body.

Wallet payment status uses lowercase sentences through `walletTransferStatus.ts`. A saved approval is checked automatically when Send reopens and every five seconds while unresolved; quiet checks avoid repeating pending toasts. Terminal failures appear in the header, with the form available for a fresh payment. Only broadcast on-chain hashes appear beside the progress sentence; a prepared payout hash must never look like a submitted transaction. Keep pending progress visible while an uncertain result is being checked.

Treasury activity polling retains the existing grid during a slow request. The service combines its saved chain observation with current successful payout totals, so the paid amount and remaining bar can refresh independently of CKB reads. `chainUpdatedAt` identifies the chain observation separately from the response time. When it is delayed, the status tooltip explains that chain details are older while successful-payment totals keep updating. Refresh warnings remain in lowercase header toasts; do not disable configuration, replace the grid with a loader, or clear its last values after a timeout.

For personal nodes with automatic channel funding enabled, Receive explains the six-confirmation wait and channel-readiness requirement beneath the on-chain address label. A small smooth-font status line, labelled `Automatic channel funding` for assistive technology, follows the confirmed address. It refreshes every three seconds without reopening the header. Working-reserve and fee-headroom explanations come from the approved node configuration. Errors remain in the shared lowercase header toast. Only native ready-channel balance changes update the spendable amount.

When Receive observes a funding attempt, it sends one lowercase informational header toast saying the balance should update soon and giving the estimated remaining wait. The service supplies the saved attempt ID and seconds remaining from an approximate five-minute opening window. Round up to whole minutes; after that estimate passes, explain that funding is still pending. This is an estimate, not a deadline. The attempt notification is remembered per owner/node in session storage so polling, changing receive method and reopening Receive do not repeat it. A new attempt may notify again. Use the existing toast duration and header transitions.

The treasury-name cell alone has a pure-black 1px outline, drawn over its existing shared grid lines with an inset pseudo-element; the adjacent status cell and other grid borders stay grey. The name stretches to its row height. The siphoned metric's remaining-balance fill stays solid grey, with water motion on its right boundary. A solid-body mask joins a repeating SVG wave strip (`public/water-edge.svg`); moving that strip vertically makes the right edge undulate with varied crests and timing. A stable phase derived from the treasury ID offsets each treasury's wave. The fill still scales horizontally from the left by the remaining share; labels and tooltips stay above it. Reduced-motion preferences leave the edge static.
