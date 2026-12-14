<div align="center">
  <img src="./assets/symbol.png" alt="Lookroom Symbol" width="96" height="96" />
  <h1>Lookroom</h1>
  <p><strong>Agent-native, non-destructive photo color grading — without generative pixel distortion.</strong></p>
  <p>Tell your AI agent the mood you want. Compare mathematical Lightroom-grade variants with an instant Before/After slider, fine-tune in seconds, and batch-export blog-ready photos.</p>
  <p>
    <code>Local-First CLI &amp; Studio</code> · <code>Deterministic f32 Engine (ΔE = 0.0 Parity)</code> · <code>Zero-Upload Cloud Web</code> · <code>MCP + Agent Skill</code> · <code>English &amp; 한국어 UI</code>
  </p>
  <p>
    <strong>Language:</strong> English · <a href="./README.ko.md">한국어</a>
  </p>
</div>

<p align="center">
  <img src="./assets/hero-banner.png" alt="Lookroom Studio Overview (Light & Dark)" width="100%" />
</p>

## See it in action

<p align="center">
  <img src="./assets/demo.gif" alt="Lookroom Before/After Split Slider, Variant Grid, Dark Mode & Export Demo" width="100%" />
</p>

<p align="center">
  Drag the <code>&lt; &gt;</code> Before/After slider, compare 4 agent-crafted variants in a linked-zoom 2×2 grid, tweak mood on a 2D pad, switch between English &amp; Korean or Light &amp; Dark themes, and export blog-ready sRGB photos in one click.
  <br />
  <a href="./docs/PRD.md">Product Spec (PRD)</a> · <a href="./docs/ARCHITECTURE.md">Architecture</a> · <a href="./docs/UX_UI_SPEC.md">UX / UI Spec</a> · <a href="./docs/ROADMAP.md">Roadmap</a>
</p>

---

## Why Lookroom?

You come back from a great café, restaurant, or trip with 15 photos for your blog or review—but harsh indoor yellow lamps, crushed shadows, or flat exposure hold them back. Traditionally you hit two walls:

1. **Pro tools (Lightroom, Photoshop, Darktable)** bury you in dozens of technical sliders across every photo.
2. **Generative AI editors** redraw your pixels—warping food textures, garbling cafe signs and menus, and breaking tonal consistency across a 15-photo post.

**Lookroom solves both:** your existing AI agent (Claude Code, Codex, Antigravity, Cursor) diagnoses lighting and color cast mathematically, picks from a curated look catalog, and builds **100% deterministic, non-destructive `recipe.json` edits**. You pick the winner on a clean Before/After slider, nudge Master Amount or the 2D Mood Pad if needed, and export the whole post with unified exposure and sRGB color management.

---

## Two ways to use Lookroom

### 1. Local-First OSS — CLI · Local Studio · MCP · Agent Skill (Priority 1)

Built on the **HyperFrames open-source pattern** (`recipe.json` single source of truth, `--json` contracts, `Fix:` recovery hints, visual compare sheets, and bidirectional Human-Agent `history`):

- **Mode A — Agent Autopilot:** Ask *"Grade these 12 cafe photos in a clean white tone with 4 variations"*. Your agent runs `lookroom analyze`, builds 4 variants, visually self-checks `compare-sheet.png`, and hands you `http://127.0.0.1:4310` to compare & confirm.
- **Mode B — Guided Recipe:** Ask *"What's wrong with this food photo and how should I grade it?"*. Your agent explains the diagnosis + formula (`Temp -6 · Shadows +32 · Yellow -30 · Food Orange +20`) and outputs a ready-to-apply `recipe.json`.

```bash
# 1. Initialize a photo workspace
lookroom init ./seongsu-cafe-post

# 2. Technical diagnosis (histogram, color cast, clipping, EXIF, starter delta)
lookroom analyze ./photos/cafe.jpg --json

# 3. Search & install editable presets or 3D LUTs locally
lookroom catalog --query "white cafe" --json
lookroom add cafe-clean-white

# 4. Render a labeled comparison sheet (Original + 4 variants) for agent VLM self-check
lookroom compare ./photos/cafe.jpg \
  --recipes variants.json \
  --out .lookroom/compare-sheet.png --json

# 5. Launch Local Studio (Before/After slider, 2x2 grid, 2D Mood Pad, Pro panel)
lookroom studio --background
# → http://127.0.0.1:4310

# 6. Agent reads your manual slider tweaks from Studio to continue seamlessly
lookroom history --since mine --who claude --json

# 7. Sync exposure across the whole post & export for Naver Blog / Instagram
lookroom export ./photos/*.jpg \
  --recipe .lookroom/selected.recipe.json \
  --sync-exposure \
  --target naver-blog \
  --width 1200 \
  --thumbnail 1:1 \
  --out ./export/
```

### 2. Zero-Upload Cloud Web Studio (`apps/web`, Priority 2)

No CLI or agent setup required—drop photos straight into your browser:

- **100% Zero-Upload Local Processing:** Photos never leave your device. The exact same deterministic Float32 engine runs inside a browser Web Worker with IndexedDB persistence.
- **Built-in Web AI Copilot:** Type a mood in English or Korean (`"Warm Kodak Portra film"`, `"식욕 돋우는 맛집"`) to generate 4 tailored variants instantly offline—or optionally connect your own OpenAI / Anthropic / Gemini key (BYOK; sends only a 512px thumbnail + histogram JSON, never originals).
- **My Recipes & Share Links:** Save your signature tones to IndexedDB and copy `#recipe=...` URLs to share interactive Before/After recipes without uploading any photo.
- **Browser Batch ZIP Export:** Process an entire photo set with Exposure Sync, `966px`/`1200px` Naver Blog sizing, `1:1`/`3:2` cover thumbnails, and automatic EXIF/GPS stripping into a single ZIP download.

---

## Deterministic Color Pipeline & Bit-Exact Parity

A common failure in photo tools is approximating previews in CSS/WebGL while exporting with a different CLI backend—making final exports look different from what you approved.

Lookroom executes the **exact same pure TypeScript `Float32Array` scene-referred color pipeline** in both Node.js CLI and Browser Web Workers—verified across 5 test scenes × complex recipes in real Chromium vs Node with **max ΔE = 0.0 (bit-exact pixel parity)**:

1. **Linearization & Geometry:** EXIF auto-orientation, IEC 61966-2.1 sRGB ⇄ Linear f32, Straighten (with automatic inscribed crop), Aspect Ratio Crop (`1:1`, `3:4`, `4:5`, `4:3`, `16:9`, Free).
2. **Global Tone & Recovery:** Bradford/LMS White Balance (Temp / Tint), Exposure (`2^ev`), Edge-aware Highlights & Shadows (halo-free luminance mask), Whites / Blacks, S-curve Contrast, Monotonic Cubic Spline Tone Curves (Luma + R/G/B).
3. **Local Detail:** Dehaze, Clarity, Texture.
4. **Selective Color:** 8-Channel HSL Mixer (Red / Orange / Yellow / Green / Aqua / Blue / Purple / Magenta), 3-Way Color Grading (Shadows / Midtones / Highlights), **3D LUT (`.cube`) Tetrahedral Interpolation**, skin-safe Vibrance & Saturation.
5. **Finishing & Master Amount:** Unsharp Mask Sharpening, smooth deterministic Seeded Film Grain, Radial Vignette, Global Master `Amount` (`0%–150%`), and sRGB IEC61966-2.1 output encoding.

Lightroom ecosystem compatibility is built in via `lookroom convert`: **bidirectional Lightroom `.xmp` ⇄ `recipe.json`** and **`recipe.json` → `.cube` 3D LUT baking**.

---

## Built-in Catalog & Blog Export Presets

- **12 Curated Starter Presets** (bilingual EN/KO metadata, validated against Zod schema):
  - Flagship 4: `cafe-clean-white`, `food-appetizing-warm`, `film-kodak-portra`, `travel-fuji-fresh`
  - Scene Variants 8: `food-korean-vivid`, `cafe-wood-cozy`, `dessert-pastel-soft`, `portrait-backlit-airy`, `night-city-cinematic`, `travel-jeju-ocean`, `film-classic-chrome`, `product-clean-review`
- **3 Built-in 17³ `.cube` 3D LUTs:** `portra-warm.cube`, `fuji-fresh.cube`, `clean-cafe.cube`
- **Naver Blog (SmartEditor ONE) Export Spec (`--target naver-blog`):** `966px` or `1200px` width (prevents server recompression blur), forced `sRGB` ICC profile, JPEG 88–92%, optional `1:1` or `3:2` cover thumbnail, GPS EXIF stripped by default, and `--sync-exposure` multi-photo tone unification.

---

## Installation & Development

**Prerequisites:** Node.js `20+` and `pnpm` `10+`.

```bash
# 1. Clone and install dependencies
git clone https://github.com/roydude/lookroom.git
cd lookroom
pnpm install

# 2. Build all workspaces (core, engine, registry, cli, mcp, studio, web)
pnpm build

# 3. Run typecheck and automated test suite (incl. Node ⇄ Browser parity & MCP protocol tests)
pnpm typecheck
pnpm test

# 4. Run Local Studio on any photo folder
node packages/cli/dist/bin.js init ./my-photos
node packages/cli/dist/bin.js studio

# 5. Or launch the Priority 2 Zero-Upload Cloud Web App locally
pnpm --filter @lookroom/web dev
```

### AI Agent Integrations

- **Agent Skill (`skills/lookroom/SKILL.md`):** Drop into Claude Code, Codex, Antigravity, or Cursor skills directory for closed-loop diagnosis → multi-variant generation → visual compare sheet self-verification → Studio handoff.
- **Local `stdio` MCP Server (`lookroom mcp`):** Exposes 8 tools (`analyze_photo`, `search_presets`, `generate_variants`, `render_compare_sheet`, `apply_recipe`, `open_studio`, `get_studio_changes`, `export_photos`) with direct PNG compare-sheet image blocks for vision-capable MCP clients.

```json
{
  "mcpServers": {
    "lookroom": {
      "command": "npx",
      "args": ["-y", "@lookroom/mcp"]
    }
  }
}
```

---

## Project Structure

```text
lookroom/
├── packages/
│   ├── core/        # recipe.json v1 Zod schema, KO/EN summary chips, analyzer, .xmp/.cube converters, history
│   ├── engine/      # Deterministic Float32 color pipeline (bit-exact Node + Browser) + sharp I/O & compare sheet
│   ├── registry/    # 12 curated presets & 3 built-in .cube 3D LUTs with bilingual search
│   ├── cli/         # HyperFrames-style CLI (13 commands) + Local Studio HTTP/WebSocket backend
│   ├── studio/      # Reusable React + Vite Studio UI (Before/After slider, 2x2 grid, Mood Pad, Pro controls, EN/KO)
│   └── mcp/         # Lightweight local stdio MCP server (8 tools)
├── apps/
│   └── web/         # Priority 2 Zero-Upload Cloud Web App (IndexedDB, Web AI Copilot, Share links, ZIP export)
├── skills/
│   └── lookroom/    # Agent Skill (SKILL.md + Korean blog style & recipe schema references)
├── assets/          # Brand symbol, hero banner, and live studio demo GIF
└── docs/            # PRD, Architecture, UX/UI Spec, References, and Roadmap
```

## Keyboard Shortcuts (Studio)

| Shortcut | Action |
|---|---|
| `Space` / `\` (Hold) | View full-frame Original |
| `←` / `→` (`Shift` for 10%) | Move split divider |
| `Home` / `End` | Jump divider to 0% / 100% |
| `1` – `6` | Switch between variants 1–6 |
| `G` | Toggle Split Compare ⇄ 2×2 Survey Grid |
| `C` | Toggle Original vs Variant ⇄ Variant A vs B |
| `Cmd/Ctrl + Z` / `Shift + Z` | Undo / Redo |
| `Cmd/Ctrl + E` | Open Export modal |

## License

MIT — see [LICENSE](./LICENSE).
