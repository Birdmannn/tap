# Approved Tap logo

The user approved the three-arm valve concept on 10 December 2026. The logo is a front-facing, smooth three-arm valve silhouette rotated approximately 30 degrees counterclockwise. Earlier four-arm and six-option exploration sheets are historical.

## Production assets

- `public/brand/tap-black.png`: transparent black mark for light backgrounds, footer, and JoyID metadata.
- `public/brand/tap-white.svg`: transparent white mark for dark backgrounds and the black header.
- `index.html` selects black PNG / white SVG favicons for light/dark browser themes.

The header keeps the Redaction `i` at left and wallet icon at right, with the white logo centered as a home link. Its compact width now fits three controls. The footer uses the black mark next to the protocol name.

The black PNG was created with the built-in image generation tool. The white SVG embeds the same black PNG and remaps RGB to white while keeping alpha unchanged; it is a self-contained SVG wrapper, not a traced vector. This avoids the noisy alpha edges in generated white variants and guarantees identical geometry. The original approved concept remains in `tap-three-arm-valve-concept.png`.

## Initial variant prompt

Use case: background-extraction / identity-preserve.
Edit the supplied APPROVED Tap logo. Preserve its exact three-arm silhouette, proportions, smooth contours, central hub, 30-degree counterclockwise orientation, position, canvas size, and margins. Do not redesign, rotate, reshape, add or remove any arm or detail. Remove the white background completely, including all off-white texture, leaving genuine alpha transparency. Preserve clean antialiased edges without a white fringe. Single logo only, no text, shadows, gradients, outlines, or mockups.

Black request: Keep the logo itself pure opaque BLACK (#000000). Background transparent.

White request: Recolor only the silhouette to pure WHITE (#ffffff), retaining alpha transparency. White exports with noisy edges were rejected; those raster attempts were discarded. The shipped white SVG uses the exact clean black alpha mask. No discarded raster is referenced by the app.
