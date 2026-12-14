# Development Roadmap — Lookroom

신규 GitHub 레포지토리 생성 후 단계적으로 실행할 개발 계획입니다.  
**1순위(HyperFrames 스타일 OSS CLI + Local Studio + Agent Skill/MCP)**를 먼저 실전 사용 가능한 수준으로 완성하고, 같은 코어/UI를 재사용해 **2순위(Cloud Web Service)**로 확장합니다.

---

## Phase 0: 레포 세팅 & 엔진 PoC (1주)

### 목표
신규 GitHub 레포를 초기화하고, **브라우저(WASM) ↔ CLI(Native) 100% 동일 결과**를 내는 최소 색보정 파이프라인을 검증한다.

### 작업 항목
- [ ] 신규 GitHub 레포 생성 (가칭 `lookroom`, Apache-2.0 또는 MIT 라이선스) 및 모노레포(pnpm workspace) 구성
- [ ] `packages/core`: `recipe.json` v1 Zod 스키마 정의 + 유효성 검사 + 요약 칩 생성기
- [ ] `packages/engine-rust` (또는 TS f32 초기 코어): 핵심 10개 연산 구현
  - Exposure, Contrast, Highlights, Shadows, Whites, Blacks, Temp, Tint, Vibrance, Saturation
- [ ] Parity 자동 테스트 구축: 테스트 사진 5장(맛집·카페·풍경·역광·야경)에 대해 CLI 렌더 vs 브라우저 WASM 렌더 픽셀 오차 검증 (**목표: ΔE < 0.5**)
- [ ] `sharp` 기반 이미지 입출력(sRGB 변환, 리사이징, EXIF 회전/GPS 제거) 연결

### 완료 기준 (Done)
- CLI로 `recipe.json` 1개를 사진에 적용해 JPEG를 출력할 수 있고, 브라우저 테스트 페이지와 결과 색이 픽셀 단위로 일치한다.

---

## Phase 1: MVP — HyperFrames 스타일 OSS CLI + Local Studio + Agent Skill (2~3주)

### 목표
에이전트(Claude Code / Codex / Antigravity)에게 실제 여행·맛집 사진 폴더를 맡겨 **진단 → 4개 변주 생성 → Local Studio Before/After 슬라이더 비교 → 네이버 블로그 내보내기**까지 E2E로 동작하게 만든다.

### 작업 항목
- [ ] **엔진 확장**: 8채널 HSL 믹서, Luma/RGB 톤 커브, Texture/Clarity/Sharpening, Film Grain(시드 고정), Vignette, Straighten/Crop, Master `amount` 블렌딩
- [ ] **CLI 핵심 명령 (`packages/cli`)**:
  - `init`, `doctor --json`, `capabilities --json`
  - `analyze <img...> --json` (히스토그램·노출·색편향·클리핑·EXIF 진단 + 초기 보정 힌트)
  - `apply`, `compare` (원본 + 3~6개 변주 라벨링 비교 시트 PNG 생성)
  - `studio` (로컬 HTTP/WS 서버 + 브라우저 자동 오픈)
  - `export --target naver-blog` (`966px/1200px`, sRGB, JPG 90%, `1:1` 대표 썸네일 동시 생성, GPS 제거)
- [ ] **Local Studio UI (`packages/studio`)**:
  - 첨부 레퍼런스 기반 **Before/After 분할 슬라이더** (`< >` 핸들, 라벨 배지 자동 페이드, 하단 비교 캡션 + 요약 칩)
  - 변주 스트립(호버 프리뷰 + 클릭 선택 + 2×2 그리드 토글) + `Space`/`\` 홀드 원본 보기
  - AI 진단 카드 + **마스터 강도(Amount 0~150%)** + [쉬운 조절] 퀵 액션 + [고급] 세부 슬라이더
- [ ] **기본 카탈로그 12종 (`packages/registry`)**:
  - 한국 블로그 4대 스타일(`cafe-clean-white`, `food-appetizing-warm`, `film-kodak-portra`, `travel-fuji-fresh`) + 카테고리별 변형 8종
- [ ] **Agent Skill (`skills/lookroom/SKILL.md`)**:
  - 자율주행 모드(4개 변주 자동 생성 + `compare` VLM 시각 검증 + `studio` 링크 전달) 및 가이드/레시피 제안 모드 워크플로우 명문화

### 완료 기준 (Done)
- 실제 네이버 블로그 포스팅용 사진 10~15장을 대상으로, 에이전트 자연어 1회 요청 → Studio 확인/미세조정 → 네이버 스마트에디터 업로드용 폴더 생성까지 3분 이내 완주.

---

## Phase 2: Pro 기능 · MCP · 멀티포토 톤 통일 · 커뮤니티 레지스트리 (2~3주)

### 목표
Lightroom 생태계 호환성, MCP 네이티브 지원, 포스팅 전체 톤 통일 배치, Human-Agent 양방향 협업을 완성해 오픈소스 공개(v0.5 / v1.0) 준비를 마친다.

### 작업 항목
- [ ] **Pro 컬러 기능**: 3-Way 컬러 그레이딩, 3D LUT `.cube` 로더(Tetrahedral interpolation), `recipe.json` → `.cube` 베이킹, Lightroom `.xmp` 양방향 변환
- [ ] **멀티 포토 톤 통일 (`export --sync-exposure`)**: 같은 포스팅 내 서로 다른 조명·노출의 사진 15장을 대표 사진 기준 휘도/색온도 편차 자동 보정 후 동일 레시피 적용
- [ ] **Studio 고급 비교 UX**: `변주 A vs 변주 B` 스냅샷 비교, 초보자용 **2D 무드 패드(밝기 × 온도)**, 네이버 블로그 `1:1` 썸네일 크롭 안전선 오버레이
- [ ] **Human-Agent 협업 히스토리**: `history begin` / `history --since mine --who <agent>` + `studio --context --json` 구현
- [ ] **MCP 서버 (`packages/mcp`)**: `lookroom mcp` stdio 서버 배포 (Claude Desktop, Cursor 등 즉시 연결)
- [ ] **레지스트리 (`catalog` / `add`)**: 로컬 키워드 검색 + 커뮤니티 프리셋 PR 기여 구조 + 오픈소스 런칭(GitHub README 데모 GIF, npm publish)

### 완료 기준 (Done)
- `npx lookroom` 및 `npx skills add`로 제3자가 1분 내에 설치·실행 가능하고, Lightroom `.xmp`/`.cube` 자산과 호환된다.

---

## Phase 3: Cloud Web Service — 2순위 확장 (3~4주)

### 목표
CLI/에이전트를 설치하지 않은 일반 블로거·리뷰어도 브라우저에서 바로 사용할 수 있는 웹서비스를 출시한다.

### 작업 항목
- [ ] `apps/web` 구축: `packages/studio` + `packages/engine-wasm` 재사용 (Zero-upload 브라우저 로컬 보정)
- [ ] **웹 AI 보정 코파일럿**: 512px 저해상도 썸네일 + 클라이언트 계산 히스토그램 JSON만 Edge API로 전송해 레퍼런스 추천 + 4개 변주 레시피 생성 (BYOK API Key 무료 모드 + 크레딧 구독 모드)
- [ ] **레시피 저장 & 공유 링크**: 로그인 후 내 블로그 시그니처 톤("내 맛집 레시피") 저장, Before/After 인터랙티브 비교 카드 공유 링크 생성
- [ ] **배치 ZIP 다운로드**: 브라우저에서 10~20장 일괄 보정 후 네이버 블로그/인스타그램 규격 ZIP 내보내기

### 완료 기준 (Done)
- 일반 사용자가 설치 없이 URL 접속 → 사진 드래그&드롭 → 자연어 무드 입력 → Before/After 비교 → 네이버 블로그용 ZIP 다운로드까지 완료.

---

## 주요 리스크 및 대응 전략

| 리스크 | 영향 | 대응 전략 |
|---|---|---|
| **Rust + WASM + N-API 크로스 컴파일 복잡도** | Phase 0~1 초기 속도 저하 | 초기 1주는 순수 TypeScript `Float32Array` 코어로 스키마·UX·에이전트 루프를 먼저 검증하고, 동일 함수 시그니처 아래 Rust/WASM 코어로 교체(또는 `napi-rs` 템플릿으로 macOS/Linux/Win CI 자동 빌드) |
| **에이전트 VLM의 과보정(채도/대비 과다)** | "시장에서 먹히는 자연스러운 톤" 훼손 | `capabilities --json`에 안전한 보정 권장 범위(Soft Bounds)를 명시하고, 기본 레시피를 보수적 카탈로그 베이스 + 제한적 델타 조정 방식으로 설계 + Studio에 `Amount` 강도 슬라이더 상시 노출 |
| **브라우저 대용량 사진 메모리 부족** | 모바일/구형 PC에서 48MP 사진 크래시 | Studio 실시간 편집은 긴 변 `1600px` 프록시로 처리하고, 최종 Export 시 타일링 또는 순차 스트리밍 처리 |
| **스마트폰 HEIC / Display P3 색감 틀어짐** | iPhone 사진이 누렇거나 칙칙하게 변환 | CLI는 `sharp`의 ICC 프로파일 인식 + `sRGB` 변환 파이프라인 필수 적용, 브라우저는 `createImageBitmap` 색공간 처리 및 HEIC 폴백 디코더 제공 |
