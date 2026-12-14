<div align="center">
  <img src="./assets/symbol.png" alt="Lookroom 심볼" width="96" height="96" />
  <h1>Lookroom</h1>
  <p><strong>생성형 픽셀 왜곡 없이, AI 에이전트와 함께 완성하는 비파괴 사진 색보정.</strong></p>
  <p>원하는 분위기만 자연어로 말하세요. 포토샵·라이트룸과 동일한 결정론적 수학 로직으로 보정안 4개를 만들고, Before/After 슬라이더로 즉시 비교·미세조정해 블로그에 바로 올립니다.</p>
  <p>
    <code>Local-First CLI &amp; Studio</code> · <code>결정론적 f32 엔진 (ΔE = 0.0 일치)</code> · <code>Zero-Upload 클라우드 웹</code> · <code>MCP + Agent Skill</code> · <code>한국어 &amp; English UI</code>
  </p>
  <p>
    <strong>Language:</strong> <a href="./README.md">English</a> · 한국어
  </p>
</div>

<p align="center">
  <img src="./assets/hero-banner.png" alt="Lookroom Studio 라이트 및 다크 모드 미리보기" width="100%" />
</p>

## 실제 동작 미리보기

<p align="center">
  <img src="./assets/demo.gif" alt="Lookroom Before/After 분할 슬라이더, 변주 그리드, 다크 모드, 내보내기 데모" width="100%" />
</p>

<p align="center">
  중앙 <code>&lt; &gt;</code> 슬라이더로 전·후를 비교하고, 링크드 줌 2×2 그리드와 2D 무드 패드로 10초 만에 톤을 확정한 뒤 네이버 블로그 최적화 스펙으로 한 번에 내보낼 수 있습니다.
  <br />
  <a href="./docs/PRD.md">제품 기획서 (PRD)</a> · <a href="./docs/ARCHITECTURE.md">기술 아키텍처</a> · <a href="./docs/UX_UI_SPEC.md">UX / UI 명세</a> · <a href="./docs/ROADMAP.md">로드맵</a>
</p>

---

## 왜 만들었나요?

여행이나 맛집을 다녀와 네이버 블로그·리뷰를 쓰려는데 실내 노란 조명이나 어두운 그림자 때문에 사진이 아쉽게 나올 때, 늘 두 가지 벽에 부딪힙니다.

1. **전문 보정 툴(Lightroom, Photoshop, Darktable)**: 노출·하이라이트·HSL·톤 커브 수십 개 슬라이더를 사진 15장마다 맞추는 피로감이 큽니다.
2. **생성형 AI 이미지 편집**: 이미지를 다시 그려버려 음식 질감이나 간판 글자가 왜곡되고, 포스팅 전체 사진의 색감 통일성이 깨집니다.

**Lookroom의 해법:** 이미 쓰고 있는 AI 에이전트(Claude Code, Codex, Antigravity, Cursor)에게 *"성수동 브런치 카페 사진 12장, 노란기 빼고 맛있어 보이게 4가지 버전 뽑아줘"*라고 말하면 에이전트가 사진을 수학적으로 진단하고 **100% 비파괴 `recipe.json`**을 생성합니다. 원본 디테일은 1픽셀도 왜곡되지 않으며, 사용자는 로컬 스튜디오의 Before/After 슬라이더로 확인하고 강도만 조절해 바로 내보냅니다.

---

## 두 가지 사용 방식

### 1. Local-First 오픈소스 — CLI · Local Studio · MCP · Agent Skill (1순위)

**HyperFrames 오픈소스 패턴**(`recipe.json` 단일 진실 원천, `--json` 계약, `Fix:` 복구 힌트, 비교 시트 VLM 자체 검증, Human-Agent 양방향 `history`)을 사진 보정 도메인에 그대로 구현했습니다.

- **모드 A — 에이전트 자율주행:** 사진 분석(`analyze`) → 카탈로그 탐색(`catalog`) → 보정안 4종 생성 → 비교 시트(`compare-sheet.png`) 시각 검수 → Local Studio(`http://127.0.0.1:4310`) 전달까지 한 번에 진행합니다.
- **모드 B — 가이드 & 레시피 제안:** 사진의 조명·색편향 진단과 보정 근거(`색온도 -6 · 그림자 +32 · 노란기 -30 · 음식색(주황) +20`), 즉시 적용 가능한 `recipe.json`을 제안합니다.

```bash
# 1. 사진 폴더 워크스페이스 초기화
lookroom init ./seongsu-cafe-post

# 2. 사진 기술 진단 (히스토그램, 색편향, 클리핑, EXIF, 초기 보정 제안)
lookroom analyze ./photos/cafe.jpg --json

# 3. 한국 블로그·필름 카탈로그 검색 및 로컬 설치
lookroom catalog --query "화이트톤 카페" --json
lookroom add cafe-clean-white

# 4. 원본 + 4개 변주 라벨 비교 시트 렌더링 (에이전트 VLM 자체 검증용)
lookroom compare ./photos/cafe.jpg \
  --recipes variants.json \
  --out .lookroom/compare-sheet.png --json

# 5. 로컬 스튜디오 실행 (Before/After 슬라이더, 2×2 그리드, 2D 무드 패드, 고급 패널)
lookroom studio --background
# → http://127.0.0.1:4310

# 6. 사용자가 스튜디오에서 손댄 값을 에이전트가 읽어 이어서 작업
lookroom history --since mine --who claude --json

# 7. 포스팅 전체 노출 통일 + 네이버 블로그 최적화 스펙으로 일괄 내보내기
lookroom export ./photos/*.jpg \
  --recipe .lookroom/selected.recipe.json \
  --sync-exposure \
  --target naver-blog \
  --width 1200 \
  --thumbnail 1:1 \
  --out ./export/
```

### 2. Zero-Upload 클라우드 웹 스튜디오 (`apps/web`, 2순위)

CLI나 에이전트를 설치하지 않아도 브라우저에 사진을 끌어다 놓아 바로 사용할 수 있습니다.

- **Zero-Upload 100% 로컬 처리:** 원본 사진은 서버로 절대 업로드되지 않습니다. CLI와 동일한 결정론적 Float32 엔진이 브라우저 Web Worker와 IndexedDB에서 즉시 실행됩니다.
- **웹 AI 코파일럿:** 원하는 분위기(`"화이트톤 카페"`, `"코닥 포트라 필름"`, `"제주 청량 바다"`)를 입력하면 API 키 없이도 로컬 스마트 모드로 보정안 4개를 즉시 만들어줍니다. 원하는 경우 OpenAI·Anthropic·Gemini API 키(BYOK)를 연결할 수 있으며, 이때도 최대 512px 썸네일과 히스토그램 정보만 전송합니다.
- **내 레시피 저장 & 공유 링크:** 마음에 드는 시그니처 톤을 브라우저에 저장하고, 사진 없이 `#recipe=...` 링크만 공유해 누구나 인터랙티브 Before/After로 체험할 수 있습니다.
- **브라우저 일괄 ZIP 내보내기:** 전체 사진에 노출 자동 통일, 네이버 블로그 `966px`/`1200px` 리사이즈, `1:1`/`3:2` 대표 썸네일, GPS EXIF 자동 제거를 적용해 ZIP 파일로 바로 내려받습니다.

---

## 결정론적 색보정 파이프라인 & 100% 일치 (ΔE = 0.0)

사진 편집기에서 가장 흔한 문제는 브라우저 미리보기(CSS/WebGL 근사)와 최종 내보내기 색감이 달라지는 현상입니다. Lookroom은 **동일한 순수 TypeScript `Float32Array` 선형 색공간 파이프라인**을 Node CLI와 브라우저 Web Worker 양쪽에서 실행해, 실제 Chrome과 Node 간 5개 장면 × 복합 레시피 검증에서 **최대 색차 ΔE = 0.0 (비트 단위 완전 일치)**을 달성했습니다.

1. **선형화 & 기하 보정:** EXIF 자동 회전, IEC 61966-2.1 sRGB ⇄ Linear f32, 수평 회전(검은 모서리 없는 자동 내접 크롭), 블로그 비율 크롭(`1:1`, `3:4`, `4:5`, `4:3`, `16:9`, 원본).
2. **톤 & 다이내믹 레인지:** Bradford/LMS 화이트밸런스(색온도·색조), 노출(`2^ev`), Edge-aware 하이라이트·그림자(후광 방지), 흰색·검정, S-커브 대비, 단조 큐빅 스플라인 톤 커브(밝기 + R/G/B).
3. **로컬 디테일:** 안개 제거(Dehaze), 명료도(Clarity), 질감(Texture).
4. **정밀 색 제어:** 8채널 HSL 믹서(빨강·주황·노랑·초록·청록·파랑·보라·자홍), 3-Way 컬러 그레이딩(어두운 영역·중간톤·밝은 영역), **3D LUT (`.cube`) 사면체 보간**, 피부톤 보호 생동감(Vibrance) & 채도.
5. **마무리 & 마스터 강도:** 언샤프 마스크 선명도, 시드 고정 유기적 필름 입자, 비네팅, 마스터 보정 강도(`0%–150%`), `sRGB IEC61966-2.1` 출력 인코딩.

Lightroom 생태계 호환을 위해 `lookroom convert`로 **Lightroom `.xmp` ⇄ `recipe.json` 양방향 변환**과 **`recipe.json` → `.cube` 3D LUT 베이킹**을 지원합니다.

---

## 내장 한국 블로그 카탈로그 & 네이버 블로그 내보내기

- **큐레이션 스타터 프리셋 12종** (한/영 메타데이터, Zod 스키마 검증):
  - 대표 4대 룩: `cafe-clean-white`(깨끗한 화이트톤 카페), `food-appetizing-warm`(식욕 돋우는 맛집 보정), `film-kodak-portra`(따뜻한 코닥 포트라 필름), `travel-fuji-fresh`(청량한 일본·후지 감성)
  - 상황별 8종: 한식 선명 톤, 우드톤 감성 카페, 파스텔 디저트, 역광 인물, 야경 시네마틱, 제주 에메랄드 바다, 후지 클래식 크롬, 깔끔한 제품 리뷰
- **내장 17³ `.cube` 3D LUT 3종:** `portra-warm.cube`, `fuji-fresh.cube`, `clean-cafe.cube`
- **네이버 블로그(스마트에디터 ONE) 프리셋 (`--target naver-blog`):** 본문 가로 `966px` / `1200px`(서버 강제 재압축 화질 저하 방지), `sRGB` 프로파일 임베드, JPG 88~92%, `1:1`·`3:2` 대표 썸네일 동시 생성, GPS EXIF 기본 제거, `--sync-exposure` 포스팅 전체 톤 통일.

---

## 설치 및 개발 실행

**필수 환경:** Node.js `20+`, `pnpm` `10+`.

```bash
# 1. 클론 및 의존성 설치
git clone https://github.com/roydude/lookroom.git
cd lookroom
pnpm install

# 2. 전체 워크스페이스 빌드 (core, engine, registry, cli, mcp, studio, web)
pnpm build

# 3. 타입 검사 및 자동화 테스트 (Node ⇄ Browser 색 일치 & MCP 프로토콜 포함)
pnpm typecheck
pnpm test

# 4. 로컬 사진 폴더로 스튜디오 실행
node packages/cli/dist/bin.js init ./my-photos
node packages/cli/dist/bin.js studio

# 5. 또는 2순위 Zero-Upload 클라우드 웹 앱 로컬 실행
pnpm --filter @lookroom/web dev
```

### AI 에이전트 연동

- **Agent Skill (`skills/lookroom/SKILL.md`):** Claude Code, Codex, Antigravity, Cursor 스킬 폴더에 등록하면 사진 진단 → 변주 4종 생성 → 비교 시트 시각 검수 → 스튜디오 전달까지 폐루프로 동작합니다.
- **로컬 `stdio` MCP 서버 (`lookroom mcp`):** 8개 툴(`analyze_photo`, `search_presets`, `generate_variants`, `render_compare_sheet`, `apply_recipe`, `open_studio`, `get_studio_changes`, `export_photos`)을 노출하며, 비교 시트 PNG를 이미지 블록으로 직접 반환합니다.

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

## 단축키 (Lookroom Studio)

| 단축키 | 동작 |
|---|---|
| `Space` / `\` (누르고 있기) | 전체 화면 원본 즉시 보기 |
| `←` / `→` (`Shift` 조합 시 10%) | 분할선 이동 |
| `Home` / `End` | 분할선 0% / 100% 즉시 이동 |
| `1` ~ `6` | 변주 1~6번 즉시 전환 |
| `G` | 분할 비교 ⇄ 2×2 변주 그리드 전환 |
| `C` | 원본 vs 변주 ⇄ 변주 A vs B 비교 전환 |
| `Cmd/Ctrl + Z` / `Shift + Z` | 실행 취소 / 다시 실행 |
| `Cmd/Ctrl + E` | 내보내기 모달 열기 |

## 라이선스

MIT — 자세한 내용은 [LICENSE](./LICENSE)를 확인하세요.
