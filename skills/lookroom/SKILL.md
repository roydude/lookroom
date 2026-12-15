---
name: lookroom
description: Diagnose local photos, design Korean blog color grades, compare deterministic variants, hand off to Lookroom Studio, and export sRGB batches. Use for café, restaurant, product, travel or film edits, Korean 보정 레시피 requests, and Lightroom XMP or LUT workflows.
---

# Lookroom

Work in the user's photo directory. Use the installed `lookroom` binary or the repository's built `node /absolute/path/to/packages/cli/dist/bin.js`. Pass `--cwd` if necessary. Quote paths. Keep original files unchanged, keep work local, and never upload photos or publish exports. Inspect existing output paths before reusing them. Use the user's language. Keep one stable actor ID (below, `codex`) throughout the session.

Check `lookroom doctor --json` and `lookroom capabilities --json` first. Read [recipe fields](references/recipe-schema.md) and [style cues](references/korean-blog-styles.md). On a nonzero exit read `error` and `fix`, correct the cause and retry. Report inaccessible files. Do not claim visual review without seeing the pixels.

## Mode A — Autopilot

Use for requests to edit, compare looks, or prepare a batch.

1. Run `lookroom init --json`, then `lookroom analyze "photos/a.jpg" "photos/b.jpg" --locale ko --json` with actual paths. Pick a representative reference and note outliers. Inspect the image to distinguish a yellow lamp from an intentionally golden subject. Treat scene hints as estimates.
2. Run `lookroom catalog --kind preset --query 카페 --json` with a relevant Korean or English query. Use `items[].recipe` as complete templates. Build 3–4 distinct, named candidates in `variants.json` as an array of full recipes. When a batch mixes clearly different subjects or lighting (for example food, portrait, street, and flatlay product shots), build scene-tailored candidates per subject group instead of copying mismatched looks onto unrelated photos. Avoid middle dots (`·`) in variant names and copy. Adapt the light and color fields to the diagnosis. Check all changes against soft bounds. Preserve the original framing unless asked to crop. Avoid stacking the full starter delta onto already strong presets.
3. Run `lookroom compare "photos/a.jpg" --recipes variants.json --out compare-sheet.png --who codex --json`. **Open the returned PNG** with the client's image viewer. Compare each candidate against Original. Check clipped whites on dishes and windows, crushed blacks, saturated reds, orange skin, halos and legibility. For a suspect variant, render a separate preview and analyze it against the input. Before regenerating `compare` after edits, undo the superseded batch with `lookroom history undo --who codex --json` so Studio stays uncluttered. Reduce the responsible slider or amount, regenerate and inspect again. If vision is unavailable, describe only measured differences and ask the user to choose visually.
4. Run `lookroom history begin --who codex --json` and `lookroom studio --background --no-open --json`. Give the returned URL and a concise recommendation with the tradeoff. If `studioAvailable` is false, share the local sheet path and explain the UI is unavailable. Do not treat the first candidate as approval.
5. After the user chooses or tweaks a look, run `lookroom history --since mine --who codex --json` and `lookroom studio --context --json`. Match photo and variant IDs. Preserve the user's changes, including subtle hue and amount edits. Save the **current** `variant.recipe` as `approved.json`. If selection is original, clarify intent before applying a look. Never reset the checkpoint before reading changes.
6. For the requested batch run `lookroom export "photos/a.jpg" "photos/b.jpg" --recipe approved.json --sync-exposure --reference "photos/a.jpg" --target naver-blog --width 1200 --thumbnail 1:1 --quality 90 --out ./export --json`. Use the approved reference and actual input list. Check manifest count, paths and dimensions. Spot-check exposure outliers. Report the output folder and any exceptions.

## Mode B — Guided recipe

When asked for advice or numbers only, run `lookroom analyze "photo.jpg" --json`. Quote relevant measurements and explain the visible issue plainly. Connect the proposed look to the subject and posting goal. For example, when plates look yellow, reducing yellow saturation can preserve the warmth of toast better than a large temperature change.

Provide a full usable `recipe.json` from `photos[0].starterRecipe` or a matching catalog recipe, edited for this photo. Include a short formula such as “색온도 −6, 그림자 +25, 노랑 채도 −30, 주황 채도 +12”. Explain which control to relax if the result is too strong. Run `lookroom apply "photo.jpg" --recipe recipe.json --plan --json` to check it. Wait for confirmation before rendering. Then initialize if needed and run `lookroom apply "photo.jpg" --recipe recipe.json --who codex --json`. Return the preview path.

## MCP clients

Use `lookroom mcp --cwd /absolute/photo/folder` or `lookroom-mcp --cwd /absolute/photo/folder`. Map diagnosis and search to `analyze_photo` and `search_presets`. Tailor `generate_variants` results before calling `render_compare_sheet`. Inspect its PNG image block. Use `open_studio`, `get_studio_changes` and `export_photos` for handoff and export. For guided edits use `apply_recipe` with `plan: true` first.
