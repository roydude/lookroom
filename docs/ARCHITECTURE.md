# Technical Architecture — Lookroom

## 1. 아키텍처 핵심 방향

Lookroom은 **[HyperFrames](https://github.com/heygen-com/hyperframes)**의 오픈소스 배포·에이전트 협업 구조를 사진 색보정 도메인에 이식하고, **1순위(Local-First OSS CLI + Studio + Skill/MCP)**에서 **2순위(Cloud Web Service)**로 코드 중복 없이 확장되도록 설계한다.

### 핵심 설계 목표 4가지
1. **Single Source of Truth (`recipe.json`)**: 에이전트가 CLI/MCP로 작성한 보정값과 사용자가 브라우저 Studio에서 움직인 슬라이더가 **완전히 동일한 JSON 파일**을 읽고 쓴다.
2. **100% Preview ↔ Export Parity**: 브라우저 Before/After 슬라이더에서 본 색감과 CLI 고해상도 배치 내보내기 결과물이 완전히 동일해야 한다.
3. **Agent-First CLI Contract**: 모든 명령이 `--json`, `Fix:` 복구 힌트, `--plan` 사전 검증, `history` 양방향 변경 추적을 지원한다.
4. **Zero-Upload Cloud Ready**: 2순위 웹서비스 전환 시 Local Studio와 WASM 보정 엔진을 그대로 올려, 원본 사진 업로드 없이 브라우저에서 즉시 보정한다.

---

## 2. 모노레포 패키지 구조

```text
lookroom/
├── packages/
│   ├── core/          # recipe.json 스키마(Zod), 유효성 검사, .xmp/.cube 파서·익스포터, 이미지 통계 분석기
│   ├── engine-rust/   # [핵심] 결정론적 32-bit float 색보정 파이프라인 (Rust → N-API Native + WASM 타겟)
│   ├── engine/        # TypeScript 래퍼 (Node에선 N-API + sharp, Browser에선 WASM + Canvas/ImageBitmap)
│   ├── cli/           # `npx lookroom` CLI 바이너리 (init, analyze, apply, compare, studio, export, catalog, add, history, doctor)
│   ├── studio/        # React + Vite 로컬 스튜디오 UI (Before/After 슬라이더, 변주 그리드, 미세조정 패널)
│   ├── mcp/           # CLI/Core를 감싸는 경량 MCP 서버 (`lookroom mcp`)
│   └── registry/      # 편집 가능한 로컬 설치형 프리셋·레시피·3D LUT 카탈로그
├── skills/
│   └── lookroom/      # Claude Code / Codex / Antigravity / Cursor용 Agent Skill (`SKILL.md` + 레퍼런스)
├── apps/
│   └── web/           # [Phase 3 - 2순위] Cloud Web Service (packages/studio + WASM 재사용 + 웹 AI 에이전트)
└── docs/
```

---

## 3. 핵심 기술 의사결정 (ADR)

### ADR-1: 브라우저 실시간 미리보기 ↔ CLI 고해상도 배치 렌더링 100% Parity 전략

리서치 결과, 사진 보정 엔진에서 가장 흔한 실패 원인은 *"웹 프리뷰는 CSS/WebGL 근사치로 보여주고, 최종 렌더는 darktable/ImageMagick으로 돌려서 결과 색이 달라지는 문제"*이다.

| 후보 아키텍처 | Parity | CLI 배치 속도 (24MP 20장) | 의존성 | 평가 |
|---|---|---|---|---|
| **Option A (권장): 단일 Rust f32 코어 → Native(N-API) + Browser(WASM)** | **100% Bit-Exact** | **매우 빠름 (2~4초, Rayon 멀티스레드)** | Node + 내장 바이너리 (Chrome 불필요) | GPU 드라이버 편차 0, 웹·CLI·클라우드 모두 동일 코어 공유. 장기적으로 가장 견고 |
| **Option B (MVP 고속 대안): 단일 TypeScript f32 코어 + WebGL2 프리뷰** | ~99.8% (단위 테스트로 ΔE<0.5 검증) | 보통 (8~15초) | 순수 JS/TS + `sharp` | Rust 빌드 없이 1~2주 내 MVP 가능. 추후 핫 루프만 Rust/WASM으로 교체 가능 |
| **Option C: WGSL → `wgpu`(CLI) + WebGPU(Browser)** | ~99.9% | 최상 | GPU/WebGPU 필수 | 헤드리스 서버/구형 브라우저 폴백 비용이 큼 |
| **Option D: WebGL2 + Headless Chromium (HyperFrames 방식)** | ~99.9% | 느림 (타일링/Chromium 기동) | Chromium 필수 | 영상(HTML/CSS)엔 최적이지만 정지 사진 배치엔 과함 |

**최종 채택 전략 (Pragmatic 2-Step):**
- **Step 1 (Phase 0~1)**: 인터페이스(`applyRecipe(rgbaF32, width, height, recipe)`)를 고정하고 **Option A(Rust `engine-rust` → `napi-rs` + `wasm-pack`)**로 구축한다. *(만약 초기 Rust 툴체인 세팅 속도가 부담이면 Step 1만 순수 TS Float32 코어로 먼저 검증 후 동일 인터페이스로 Rust 치환)*
- **이미지 I/O 레이어 분리**:
  - **CLI (Node.js)**: `sharp` (`libvips`)가 디코딩(JPEG/PNG/WebP/HEIC/AVIF) → EXIF 회전 → Linear RGBA 추출 → `engine-rust` 연산 → sRGB ICC 변환 → 네이버 블로그 리사이징/EXIF 스트립/JPEG 인코딩 담당.
  - **Browser (Studio / Web)**: 프록시 해상도(긴 변 `1600px`)로 디코딩 → Web Worker 내 `engine-wasm`으로 실시간(30~60fps) 렌더링 → 최종 원본 다운로드 시 풀 해상도 처리.

---

### ADR-2: 결정론적 픽셀 처리 파이프라인 순서 (Linear f32 Color Pipeline)

Lightroom/Darktable의 scene-referred 원리를 단순화·표준화해 어떤 순서로 슬라이더를 건드려도 예측 가능한 결과를 보장한다.

```text
[1] Decode & Normalize
    └─ EXIF Orientation 반영 → sRGB(0..1) → Linear RGB(f32) 변환
[2] Geometry (선택)
    └─ Straighten(수평 회전 + 자동 내접 크롭) → Aspect Ratio Crop
[3] Global Tone (Linear Space)
    └─ White Balance (Temperature / Tint, Bradford/LMS 색순응 행렬)
    └─ Exposure (2^ev 승산)
[4] Tonal Recovery (Perceptual / Log-aware Space)
    └─ Highlights / Shadows (Edge-aware 국소 마스크로 후광 방지)
    └─ Whites / Blacks + Contrast (S-curve pivot)
    └─ Tone Curve (Master Luma + R/G/B 개별 Cubic Spline)
[5] Local Detail
    └─ Dehaze (Dark Channel 근사) → Clarity (중주파 로컬 대비) → Texture (고주파 디테일)
[6] Selective Color
    └─ 8-Channel HSL Mixer (Red/Orange/Yellow/Green/Aqua/Blue/Purple/Magenta)
    └─ 3-Way Color Grading (Shadows / Midtones / Highlights 색조 휠)
    └─ 3D LUT (.cube, Tetrahedral Interpolation × lut.intensity)
    └─ Vibrance (저채도·피부 보호 채도 증폭) & Saturation
[7] Finishing
    └─ Unsharp Mask Sharpening
    └─ Film Grain (결정론적 Seed PRNG 기반 — 동일 입력·레시피면 매번 100% 동일 노이즈)
    └─ Vignette (Radial Feathering)
[8] Output Transform
    └─ Global Master Amount 블렌딩 (원본과 0~150% 선형/외삽 보간)
    └─ Linear → sRGB IEC61966-2.1 인코딩 → 리사이징 → EXIF 정책 적용 → JPG/PNG/WebP 저장
```

---

## 4. `recipe.json` 스키마 (Single Source of Truth)

에이전트·CLI·Local Studio·웹서비스가 공통으로 읽고 쓰는 선언적 보정 파일이다.

```json
{
  "$schema": "https://lookroom.dev/schemas/recipe-v1.json",
  "version": "1.0",
  "id": "var-warm-brunch",
  "name": "따뜻한 브런치 카페",
  "category": "food-cafe",
  "summary": "실내 노란 조명기를 빼고 흰 접시를 살리면서 음식의 주황·붉은 색감과 바삭한 질감을 강조",
  "reference": {
    "source": "registry:presets/food-appetizing-warm",
    "intent": "네이버 상위 맛집 블로그 스타일, 깨끗하고 식욕 돋우는 톤"
  },
  "amount": 1.0,
  "geometry": {
    "straighten": -0.8,
    "crop": { "aspect": "3:4", "x": 0, "y": 0, "w": 1, "h": 1 }
  },
  "light": {
    "exposure": 0.25,
    "contrast": -8,
    "highlights": -35,
    "shadows": 32,
    "whites": 10,
    "blacks": -5
  },
  "color": {
    "temperature": -10,
    "tint": 4,
    "vibrance": 18,
    "saturation": -3
  },
  "hsl": {
    "red":    { "h": 0,  "s": 14, "l": 0 },
    "orange": { "h": -6, "s": 20, "l": 12 },
    "yellow": { "h": 0,  "s": -30, "l": 8 },
    "green":  { "h": -8, "s": 10, "l": 0 }
  },
  "curves": {
    "luma": [[0, 0.02], [0.25, 0.24], [0.75, 0.78], [1, 0.99]]
  },
  "colorGrading": {
    "shadows":    { "hue": 205, "sat": 4, "lum": 0 },
    "midtones":   { "hue": 42,  "sat": 6, "lum": 0 },
    "highlights": { "hue": 45,  "sat": 3, "lum": 0 }
  },
  "detail": {
    "texture": 10,
    "clarity": -4,
    "dehaze": 0,
    "sharpening": 15
  },
  "effects": {
    "grain": { "amount": 8, "size": 25, "seed": 42 },
    "vignette": { "amount": -6, "midpoint": 50, "feather": 70 }
  },
  "lut": {
    "src": null,
    "intensity": 0.0
  },
  "export": {
    "target": "naver-blog",
    "maxWidth": 1200,
    "format": "jpeg",
    "quality": 90,
    "colorSpace": "srgb",
    "stripGps": true,
    "thumbnail": { "enabled": true, "aspect": "1:1", "size": 1200 }
  }
}
```

### 파라미터 요약 칩 자동 생성 규칙
Studio UI와 CLI 리포트는 기본값(`0`)에서 벗어난 상위 3~4개 파라미터를 사람 말로 자동 번역한다:
- `hsl.yellow.s: -30` → **`노란기 -30`**
- `light.shadows: +32` → **`그림자 +32`**
- `hsl.orange.s: +20` → **`음식색(주황) +20`**
- `detail.texture: +10` → **`질감 +10`**

---

## 5. HyperFrames 스타일 CLI & 에이전트 인터페이스

### 5.1 CLI 명령어 계약

모든 명령은 `--json`을 지원하고, 실패 시 `✗ <이유>` + `Fix: <실행 가능한 해결 명령>`을 출력한다.

| 카테고리 | 명령어 | 역할 |
|---|---|---|
| **시작/진단** | `lookroom init [dir]` | `.lookroom/` 워크스페이스 초기화 |
| | `lookroom doctor --json` | Node, native/WASM 엔진, sharp 상태 점검 |
| | `lookroom capabilities --json` | 에이전트가 사용 가능한 파라미터 목록·허용 범위·카테고리 프리셋 조회 |
| **이미지 분석** | `lookroom analyze <image...> --json` | 평균 휘도, 히스토그램 5구간, 하이라이트/섀도우 클리핑 %, RGB 색편향(노란기/푸른기), 채도, EXIF(색공간/기기/ISO), 기본 보정 제안값 반환 |
| **레지스트리** | `lookroom catalog [--query <q>] [--category <c>] --json` | 로컬/커뮤니티 프리셋·레시피·`.cube` LUT 검색 |
| | `lookroom add <id>` | 프리셋/레시피/LUT를 프로젝트 `.lookroom/presets/`에 편집 가능한 파일로 설치 |
| **보정 & 비교** | `lookroom apply <image> --recipe <file> [--plan] --json` | 비파괴 레시피를 이미지에 바인딩(원본 불변) 및 프록시 렌더 |
| | `lookroom compare <image> --recipes <variants.json> --out sheet.png --json` | 원본(Baseline) + 3~6개 변주를 라벨링된 비교 시트로 출력 (에이전트 VLM 시각 검증용) |
| **스튜디오 & 협업** | `lookroom studio [--port 4310] [--background]` | Local Studio 웹 UI 실행 (Before/After 슬라이더 + 변주 선택 + 미세조정) |
| | `lookroom studio --context --json` | 사용자가 현재 스튜디오에서 선택한 사진·변주·분할 상태를 에이전트가 조회 |
| | `lookroom history begin\|--since mine\|undo --who <agent> --json` | 사용자가 스튜디오 UI에서 수동 수정한 내역을 에이전트가 diff로 읽어 이어서 작업 |
| **내보내기 & 호환** | `lookroom export <images...> --recipe <file> --target naver-blog --out <dir>` | 최종 고해상도/블로그 스펙 내보내기 (`--sync-exposure`로 포스팅 톤 통일) |
| | `lookroom convert --from xmp\|cube --to recipe` | Lightroom `.xmp` ↔ `recipe.json`, `recipe.json` → `.cube` 3D LUT 베이킹 |
| **에이전트/클라우드** | `lookroom mcp` | stdio 기반 MCP 서버 실행 |
| | `lookroom cloud login\|sync\|share` | *(2순위)* 클라우드 레시피 동기화 및 비교 링크 공유 |

### 5.2 에이전트 연동 레이어: Skill + MCP 듀얼 전략

HyperFrames와 `lightroom-agent` 사례에서 검증되었듯 **CLI가 본체, Skill과 MCP는 얇은 어댑터**로 둔다.

1. **Agent Skill (`skills/lookroom/SKILL.md`)** — *1순위, 즉시 설치 (`npx skills add ...`)*:
   - 에이전트에게 다음 폐루프(Closed-loop)를 지시한다:
     `analyze --json` → `catalog` / 웹 레퍼런스 탐색 → `variants.json` 3~4종 작성 → `compare` 이미지 직접 시각 확인(과보정/클리핑 자체 검수) → `studio --background` URL 제시 → 사용자 미세조정 후 `history --since mine` 확인 → `export --target naver-blog`.
   - 보정 가이드만 요청받았을 때는 `analyze` 결과를 근거로 **진단 + 이유 + 레시피 JSON**을 설명하고, 사용자가 원하면 즉시 `apply`한다.
2. **MCP Server (`packages/mcp`)** — *GUI 에이전트(Claude Desktop 등) 대응*:
   - 쉘 실행 권한이 없거나 MCP 네이티브 환경을 쓰는 클라이언트를 위해 핵심 8개 툴 노출:
     `analyze_photo`, `search_presets`, `generate_variants`, `render_compare_sheet`, `apply_recipe`, `open_studio`, `get_studio_changes`, `export_photos`.

---

## 6. 2순위 확장: Cloud Web Service 아키텍처

1순위 OSS를 설계할 때부터 **Studio UI(`packages/studio`)와 엔진(`engine-wasm`)을 로컬 파일시스템과 완전히 분리(Storage Adapter 패턴)**해 둔다.

```text
                    ┌──────────────────────────────┐
                    │       packages/studio        │
                    │  (Before/After, Variants,    │
                    │   Sliders, Export Presets)   │
                    └──────────────┬───────────────┘
                                   │ Storage & Engine Interface
              ┌────────────────────┴────────────────────┐
              ▼                                         ▼
    [1순위: Local Studio]                    [2순위: Cloud Web (apps/web)]
    - Local HTTP/WS Server (`cli`)           - Static Hosting (Vercel / CF Pages)
    - Local File System (`.lookroom/`)       - Browser IndexedDB + engine-wasm (Zero-Upload!)
    - Local AI Agent (Claude/Codex/AGY)      - Cloud Edge API (BYOK / Credit AI Copilot)
    - `sharp` + Native Rust Export           - Cloud DB (Supabase/R2) — 레시피/공유 링크만 저장
```

### Zero-Upload Cloud의 장점
- 사용자가 20MB짜리 여행 사진 20장을 올려도 **원본 이미지는 브라우저 밖으로 나가지 않고 WASM으로 로컬 즉시 보정**된다.
- AI 진단/레시피 생성 시에만 저해상도 썸네일(예: 512px)과 히스토그램 JSON만 LLM에 전송 → **서버 GPU·대역폭 비용을 95% 이상 절감**하고, 개인 사진 프라이버시 우려도 해소한다.
