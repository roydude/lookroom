<div align="center">
  <img src="./assets/symbol.png" width="80" height="80" alt="" />
  <h1>Lookroom</h1>
  <p><strong>Tell your AI agent how to grade one photo, compare it with the original and reuse the look across the whole set.</strong></p>
  <p>
    <a href="#see-it-in-action">Demos</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#why-i-built-lookroom">Why Lookroom</a> ·
    <a href="#studio">Studio</a> ·
    <a href="#cli-and-mcp">CLI &amp; MCP</a> ·
    <a href="./README.ko.md">한국어</a>
  </p>
</div>

<table>
  <tr>
    <td width="33%" valign="top">
      <strong>Talk to your photos</strong><br>
      “Keep the plate white and the chicken golden.” Ask your coding agent or press <kbd>⌘K</kbd> in Studio. Simple tweaks skip the AI call.
    </td>
    <td width="34%" valign="top">
      <strong>Grade without redrawing</strong><br>
      The agent writes an editable JSON recipe. Lookroom adjusts light, color and lens blur without inventing new textures or rewriting menu text.
    </td>
    <td width="33%" valign="top">
      <strong>Keep your originals</strong><br>
      Work locally with no upload. Undo a batch deletion in one step or take your settings to another editor with Lightroom XMP or a 3D LUT.
    </td>
  </tr>
</table>

## See it in action

### Local Studio with a connected agent

Press **⌘K** to open **Chat with AI**. Ask Codex to focus on the person in the middle and warm up the film tones. Watch the background soften as the slider moves.

<p align="center">
  <img src="./assets/demo-studio-en.gif" width="880" alt="Codex adjusts a station portrait in Local Studio. The split view reveals the subject in focus with natural background blur at 20." />
</p>

### Grade three photos with one terminal prompt

Attach three photos to your prompt and type “Grade these 3 travel photos naturally for each scene” in your coding agent. The agent uses Lookroom to reduce yellow tones in the food, bring the portrait into focus, and recover highlights along the coast.

<p align="center">
  <img src="./assets/demo-cli-en.gif" width="880" alt="The terminal highlights each of three attachments as Lookroom shows before-and-after views of food, a portrait, and the coast." />
</p>

Both animations use original photos and their Lookroom renders. The interactions are condensed for the demos.

## Quick start

### Recommended · Ask your AI agent

> [!TIP]
> Paste this into **Codex, Claude Code, Antigravity or Cursor** with terminal access. When asked for a folder, give its path or say **samples**.

```text
Set up https://github.com/roydude/lookroom.git in a new folder on my computer.
Ask which photo folder to open. If I say “samples”, copy apps/web/public/samples
to a new demo-photos folder after cloning and use that copy.
Check for Git, Node.js 22.12+ and pnpm 10.29.3. Clone the repo and run
pnpm install --frozen-lockfile and pnpm build from the repo root.
Use the absolute photo folder path for both commands below, replacing PHOTO_DIR.
node packages/cli/dist/bin.js init "PHOTO_DIR"
node packages/cli/dist/bin.js studio --cwd "PHOTO_DIR" --background --json
Give me the Studio URL and photo count. Leave the originals untouched.
```

### Run Local Studio yourself

Use Git, Node.js **22.12+** and pnpm **10.29.3**. On Windows, we recommend WSL because the build uses `chmod`.

```bash
git clone https://github.com/roydude/lookroom.git
cd lookroom
pnpm install --frozen-lockfile
pnpm build
cp -R apps/web/public/samples ./demo-photos
node packages/cli/dist/bin.js init ./demo-photos
node packages/cli/dist/bin.js studio --cwd ./demo-photos
```

In [Local Studio](http://127.0.0.1:4310), click **한 / EN** for English. Select `food.jpg`, press **⌘K** (**Ctrl+K** on Windows/Linux), enter `yellow -20` and press Enter. Drag the divider to compare.

**Using your own photos?** Skip `cp` and replace `./demo-photos` in both commands with your folder path in quotes.

### Zero-upload Web Studio

Prefer to edit in your browser without uploading photos? After `pnpm build`, start Web Studio locally from the repo root.

```bash
pnpm --filter @lookroom/web dev
```

Open the URL Vite prints and try a sample or drop in your own photos. **Local smart mode** needs no agent or API key. Check [what leaves your device](#what-leaves-your-device) before connecting AI.

## Why I built Lookroom

When I sit down to write a restaurant review, I might have 15 photos from one meal. The same white plate looks yellow under the lamps and blue by the window. By the time I get one shot right in Lightroom, I still have 14 to go.

I can describe the fix in a sentence. But a generative editor might change the texture of the crust or the lettering on the menu. I want the review to show what I actually ate.

I built Lookroom so the agent could pick the adjustments and I could see exactly what it changed. Once the plate looks white and the chicken still looks golden, I can use that recipe on the rest of the set.

### Four principles

1. **Originals stay untouched.** Each look is a readable JSON recipe. Local Studio keeps edits in `.lookroom/state.json` beside your photos. Use **Copy JSON** and paste the result into a standalone `recipe.json`.
2. **No generative redraw.** Exposure, curves, selective color, LUTs and lens blur work on the pixels you captured. AI can suggest settings or locate a subject.
3. **One engine for preview and export.** The [parity test](./packages/engine/test/parity.test.ts) compares Node with a Chromium Web Worker on 5 scenes × 7 recipes. With the same input and recipe, both produced identical RGBA bytes (max **ΔE = 0.0**). Resizing and JPEG compression can change the final file.
4. **Local processing comes first.** Both Studios render on your device. You decide whether to involve an external AI provider.

### What leaves your device

For fully local edits, disable all three CLIs in Local Studio’s **AI priority** settings or stay in **Local smart mode** on the web. Instant commands skip AI entirely.

When a Studio request goes to a connected CLI or a web provider (OpenAI, Anthropic or Gemini with your own key), it can include your prompt, a preview up to **512 px**, image statistics and current adjustments. The original file stays on your device. A separate coding agent you give file access to follows its own permissions and data settings.

## Studio

### One command bar, two ways to edit

| Try this in Chat with AI | What happens |
| --- | --- |
| `yellow -20` or `grid` | Set yellow saturation or switch to the comparison grid locally. |
| `Warm film tones with soft shadows` | Studio creates one look by default for a new mood. Specific adjustments update the current edit. |
| `Give me 4 versions with warm film tones` | Ask for 2–4 looks explicitly, then press **G** to compare. |
| `keep only this variant` or `delete all variants` | Remove other looks or all looks for this photo. The original is always kept. |

The parser checks for a single recognized command before calling an agent. Instant edits spend **0 ms waiting for AI**. Choose **Undo** or **Re-run with AI** in the notification. Retrying undoes the instant edit first.

**My Shortcuts** adds your phrases to the built-in commands. Save a look under a name you’ll remember, or accept a suggestion after using an eligible phrase twice. Deletion commands never become shortcuts.

### Portrait focus

Ask “Focus on the person in the middle” or choose **Focus → Subject → Pick focus point** and click the person. Use **Focus overlay** to inspect the selection and **Focus-out (invert)** to blur the subject instead.

Lookroom keeps bright edge pixels out of the background blur to reduce white halos. In a full-length portrait, the ground near the subject’s feet stays sharper and softens with distance. **Bokeh** controls how strongly bright points stand out as circular discs.

### Compare, organize and export

- Drag the split divider or compare looks in the grid. Fine-tune warmth and brightness on the **Mood** pad. Switch between English and Korean or light and dark themes.
- Right-click a look to **Rename**, **Duplicate** or **Delete** it. With two or more edits, choose **Select**, use **⌘/Ctrl+click** to toggle individual looks or **Shift+click** for a range. Delete the selection and press **⌘/Ctrl+Z** once to restore the whole group.
- Open **History** to see who changed what and when in **Applied history**. Use **Sync tone** with optional **Sync exposure** to match the rest of the set.
- Start with **12 presets and 3 built-in 3D LUTs**. Export sRGB JPEGs with GPS removed by default. Naver Blog offers 966 or 1200 px widths and optional 1:1 or 3:2 cover thumbnails.
- Web Studio saves edits in IndexedDB. Download a batch as a ZIP or share a recipe link without the photo.

<details>
<summary>Studio keyboard shortcuts</summary>

| Keys | Action |
| --- | --- |
| ⌘/Ctrl+K · ⌘/Ctrl+E | Open chat or export |
| Hold Space or <kbd>&#92;</kbd> | Show the original |
| ← / → with the divider focused | Move 2%, or 10% with Shift |
| Home / End with the divider focused | Home moves to the right edge and End to the left |
| 1–6 · G · C | Pick a look, toggle the grid, or switch between original and another look for comparison |
| Delete or Backspace · Esc | Delete selected looks or cancel selection |
| ⌘/Ctrl+Z · ⌘/Ctrl+Shift+Z | Undo or redo |

</details>

## Supported agents and platforms

Local Studio looks for installed CLIs on your `PATH`. The default fallback order is **Codex → Antigravity → Claude → Local Smart**. Open **Chat with AI → AI priority** to reorder or disable them. Settings live in `.lookroom/agent-settings.json`.

| Agent or platform | How it works |
| --- | --- |
| Codex CLI (`codex`) | Install and sign in before starting Studio. |
| Antigravity CLI (`agy`) | Second choice if Codex is unavailable or fails. |
| Claude Code (`claude`) | Third choice. If no CLI succeeds, **Local Smart** uses built-in rules and presets. |
| Cursor or any stdio MCP client | Connect the [MCP server](#cli-and-mcp) directly. Cursor can also run the setup prompt. |
| macOS 14+ with `swiftc` | Once the [Apple Vision helper](./packages/cli/src/vision.ts) compiles on first use, Apple Silicon Macs can isolate a subject locally in under a second without downloading a separate model. |
| Windows, Linux, Web Studio and Depth mode on any OS | Choose **Download & apply** to cache the **Depth Anything V2 Small** model (about 25 MB) on first use. Subject mode also uses this model when Vision is unavailable. **Radial** and **Tilt** need no model. |

## CLI and MCP

`init` scans your folder and its `photos/` subfolder. Run it again after adding files. If port 4310 is busy, add `--port 0` to the `studio` command.

Open a second terminal at the repo root to use the sample workspace from [Quick start](#quick-start). Run `add` once to copy the preset into your workspace.

```bash
node packages/cli/dist/bin.js doctor --cwd ./demo-photos --json
node packages/cli/dist/bin.js analyze food.jpg --cwd ./demo-photos --locale en --json
node packages/cli/dist/bin.js catalog --json
node packages/cli/dist/bin.js add food-appetizing-warm --cwd ./demo-photos
node packages/cli/dist/bin.js export food.jpg cafe.jpg --cwd ./demo-photos \
  --recipe .lookroom/presets/food-appetizing-warm.json \
  --sync-exposure --target naver-blog --width 1200 --out export
```

Find the JPEGs in `demo-photos/export/`. Use `convert` to move supported Lightroom `.xmp` adjustments or `.cube` LUTs into and out of a recipe. A LUT carries color changes only.

```bash
node packages/cli/dist/bin.js convert --cwd ./demo-photos --from recipe --to xmp \
  --in .lookroom/presets/food-appetizing-warm.json --out food.xmp
```

For an agent-guided workflow, point your agent at the [Lookroom skill](./skills/lookroom/SKILL.md). For a client that accepts `mcpServers` JSON, replace both absolute paths below with your built CLI and initialized photo folder.

```json
{
  "mcpServers": {
    "lookroom": {
      "command": "node",
      "args": ["/absolute/path/to/lookroom/packages/cli/dist/bin.js", "mcp", "--cwd", "/absolute/path/to/photos"]
    }
  }
}
```

<details>
<summary>All eight MCP tools</summary>

| Task | Tools |
| --- | --- |
| Inspect photos and presets | `analyze_photo`, `search_presets` |
| Compare 3–6 looks on a labeled PNG sheet | `generate_variants`, `render_compare_sheet` |
| Apply a recipe and open Studio | `apply_recipe`, `open_studio` |
| Read manual changes and export | `get_studio_changes`, `export_photos` |

</details>

## Development

Run `pnpm typecheck` and `pnpm test` from the repo root. Install Chrome or set `CHROME_PATH` to a Chromium executable to include the browser parity test.

[Architecture](./docs/ARCHITECTURE.md) · [Product spec](./docs/PRD.md) · [Studio design](./docs/UX_UI_SPEC.md) · [Roadmap](./docs/ROADMAP.md) · [MIT license](./LICENSE)
