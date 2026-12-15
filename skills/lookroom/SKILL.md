---
name: lookroom
description: Diagnose local photos, design Korean blog color grades, compare deterministic variants, hand off to Lookroom Studio, and export sRGB batches. Use for café, restaurant, product, travel or film edits, Korean 보정 레시피 requests, and Lightroom XMP or LUT workflows.
---

# Lookroom

Work in the user's photo directory. Use the installed `lookroom` binary or the repository's built `node /absolute/path/to/packages/cli/dist/bin.js`. Pass `--cwd` if necessary. Quote paths. Keep original files unchanged, keep work local, and never upload photos or publish exports. Inspect existing output paths before reusing them. Use the user's language. Keep one stable actor ID (below, `codex`) throughout the session.

Check `lookroom doctor --json` and `lookroom capabilities --json` first. Read [recipe fields](references/recipe-schema.md) and [style cues](references/korean-blog-styles.md). On a nonzero exit read `error` and `fix`, correct the cause and retry. Report inaccessible files. Do not claim visual review without seeing the pixels.

## Mode A — Autopilot

Use for requests to edit, compare looks, or prepare a batch.

### Four-step reference-guided colorist loop

1. **Diagnose the original.** Run `lookroom init --json`, then `lookroom analyze "photos/a.jpg" "photos/b.jpg" --query "food editorial" --locale ko --json` with actual paths and the user's mood or scene. Inspect the original alongside clipping, luminance, colour cast and tonal distribution. Distinguish yellow lighting from golden food. Note what already looks good and which photos need a separate treatment.
2. **Choose references.** Read each photo's `matchedReferences`, especially `tonalTarget`, `guardrails` and `referenceRecipe`. Inspect user-provided mood images and relevant public editorial references when useful and permitted. Keep the user's files local. Borrow shadow depth, highlight roll-off and colour relationships from the closest reference. Run `lookroom catalog --kind preset --query 카페 --json` with a relevant query for complete recipe templates.
3. **Grade tone and colour first.** Build 3–4 distinct, named full recipes in `variants.json` for each comparable scene group. Avoid middle dots in variant names. Adapt one starting signature to the actual light. Keep deep blacks, natural whites, believable skin and golden crust. Respect the reference limits with clarity at most 8 and dehaze at most 10. Preserve framing. Add focus only on request. Start at amount 26, bokeh 22, focalRange 36. Use 18–30 for wide or full-body shots and 26–36 for close portraits. Use depth for nearby props and ground, or subject with a cached Vision matte and depth map. Keep photo-specific maskRef and depthRef from Studio. Never invent keys or copy another photo's masks. Reserve heavy blur for explicit requests.
4. **Render and visually critique Before and After.** Run `lookroom compare "photos/a.jpg" --recipes variants.json --out compare-sheet.png --who codex --json`. Open the PNG in the image viewer. Compare each result side by side with Original. Inspect deep wood shadows, clipped plates, neon red or orange food, skin, ridge halos, hair edges and whether nearby props stay in focus. If the original looks better anywhere, reduce the offending adjustment or focus amount. For suspect grades, render a separate preview and analyze it. Undo only your own superseded comparison batch with `lookroom history undo --who codex --json` after confirming it is the latest edit. Re-render and inspect again before handoff. If vision is unavailable, describe measured differences only and leave the visual choice to the user.

### Handoff and export

1. Run `lookroom history begin --who codex --json` and `lookroom studio --background --no-open --json`. Give the returned URL and a concise recommendation with the tradeoff. If `studioAvailable` is false, share the local sheet path and explain the UI is unavailable. Do not treat the first candidate as approval.
2. After the user chooses or tweaks a look, run `lookroom history --since mine --who codex --json` and `lookroom studio --context --json`. Match photo and variant IDs. Preserve the user's changes, including subtle hue and amount edits. Save the **current** `variant.recipe` as `approved.json`. If selection is original, clarify intent before applying a look. Never reset the checkpoint before reading changes.
3. For the requested batch run `lookroom export "photos/a.jpg" "photos/b.jpg" --recipe approved.json --sync-exposure --reference "photos/a.jpg" --target naver-blog --width 1200 --thumbnail 1:1 --quality 90 --out ./export --json`. Use the approved reference and actual input list. Check manifest count, paths and dimensions. Spot-check exposure outliers. Report the output folder and any exceptions.

## Mode B — Guided recipe

When asked for advice or numbers only, run `lookroom analyze "photo.jpg" --json`. Quote relevant measurements and explain the visible issue plainly. Connect the proposed look to the subject and posting goal. For example, when plates look yellow, reducing yellow saturation can preserve the warmth of toast better than a large temperature change.

Provide a full usable `recipe.json` from `photos[0].starterRecipe` or a matching catalog recipe, edited for this photo. Include a short formula such as “색온도 −4, 그림자 +12, 노랑 채도 −14”. Explain which control to relax if the result is too strong. Run `lookroom apply "photo.jpg" --recipe recipe.json --plan --json` to check it. Wait for confirmation before rendering. Then initialize if needed and run `lookroom apply "photo.jpg" --recipe recipe.json --who codex --json`. Return the preview path.

## MCP clients

Use `lookroom mcp --cwd /absolute/photo/folder` or `lookroom-mcp --cwd /absolute/photo/folder`. Pass the mood as `query` to `analyze_photo` or `generate_variants` and inspect `matchedReferences`. Use `search_presets` for templates. Tailor `generate_variants` results before calling `render_compare_sheet`. Inspect its PNG image block. Use `open_studio`, `get_studio_changes` and `export_photos` for handoff and export. For guided edits use `apply_recipe` with `plan: true` first.
