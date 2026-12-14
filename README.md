# Lookroom

> **에이전트와 함께 만드는 비파괴 사진 색보정 오픈소스 CLI · Local Studio · MCP**  
> 블로그·리뷰·여행 사진을 생성형 왜곡 없이 **포토샵/라이트룸과 동일한 결정론적 로직**으로 보정하고, Before/After 슬라이더로 즉각 비교·미세조정한다.

---

## 왜 만드는가?

여행이나 맛집을 다녀와 네이버 블로그·리뷰를 쓰려는데 사진이 마음에 들지 않는다.  
어두운 실내 조명 때문에 음식이 누렇게 뜨거나, 역광으로 하늘만 하얗게 날아갔을 때 "시장에서 먹히는 예쁜 색감"으로 바꾸고 싶지만 다음 두 가지 벽에 부딪힌다.

1. **전문 보정 툴(Lightroom, Snapseed, Photoshop)의 높은 학습 장벽**: 노출·하이라이트·HSL·톤 커브 수십 개 슬라이더를 사진마다 직접 만지기 어렵다.
2. **생성형 AI 이미지 편집의 한계**: 이미지를 다시 그려버려 음식 형태가 바뀌거나, 간판·메뉴판 글자가 깨지고, 블로그 포스팅 15장의 톤이 제각각이 된다.

**Lookroom의 해법:**  
이미 쓰고 있는 AI 에이전트(Claude Code, Codex, Antigravity, Cursor 등)에게 **"이 맛집 사진들을 따뜻한 일본 카페 느낌으로 4가지 버전 뽑아줘"** 또는 **"보정 가이드랑 값만 추천해줘"**라고 말하면, 에이전트가 사진을 진단하고 레퍼런스를 찾아 **100% 수학적·비파괴 보정 레시피(`recipe.json`)**로 처리한다. 사용자는 로컬 스튜디오의 **Before/After 분할 슬라이더**에서 결과를 즉시 비교·미세조정하고, 네이버 블로그 최적화 스펙으로 한 번에 내보낸다.

---

## 핵심 설계 원칙

| 원칙 | 설명 |
|---|---|
| **1. 로직 기반 비파괴 보정** | 생성형 픽셀 재생성이 아니라 Lightroom/Photoshop과 동일한 결정론적 파이프라인(노출·색온도·하이라이트/섀도우·톤 커브·8채널 HSL·3-Way 그레이딩·3D LUT `.cube`·그레인·비네팅·수평)으로 원본 디테일 100% 보존 |
| **2. 두 가지 에이전트 협업 모드** | **① 자율주행 모드**: 에이전트가 레퍼런스를 찾아 3~6개 보정 변주(Variant)를 자동 생성·검증<br>**② 가이드·레시피 모드**: 문제 진단 + 보정 근거 + 파라미터 JSON 제안 → 원클릭 적용 및 수동 미세조정 |
| **3. 즉각적인 Before/After UX** | 분할 슬라이더(`< >` 핸들, 라벨 배지, `Space`/`\` 홀드 원본 비교), 변주 2×2 그리드, 변주 A vs B 비교, 마스터 강도(Amount) 슬라이더 |
| **4. HyperFrames 스타일 OSS 구조 (1순위)** | `npx lookroom` CLI + Local Studio 웹 UI + 편집 가능한 프리셋/LUT 레지스트리(`catalog`/`add`) + Agent Skill + MCP 서버. 브라우저 미리보기와 CLI 배치 렌더 결과 100% 일치 |
| **5. Cloud Web 확장 (2순위)** | Local Studio UI와 WASM 보정 엔진을 그대로 웹서비스로 배포 — 원본 사진 업로드 없는 Zero-upload 로컬 처리 + 웹 AI 에이전트/레시피 공유 |

---

## 워크플로우 미리보기

### 1) 에이전트 자율주행 & CLI 루프 (HyperFrames 패턴)

```bash
# 1. 프로젝트 초기화 (사진 폴더 기준)
npx lookroom init ./jeju-cafe-post

# 2. 사진 기술 진단 (히스토그램, 색편향, 클리핑, EXIF, 기울기)
npx lookroom analyze ./photos/IMG_4021.jpg --json

# 3. 레퍼런스 카탈로그 검색 및 로컬 설치
npx lookroom catalog --query "화이트톤 카페 노란기 제거" --json
npx lookroom add presets/cafe-clean-white

# 4. 에이전트가 4개 변주(Variant) 레시피 생성 → 비교 시트 렌더링 (VLM 자체 검증용)
npx lookroom compare ./photos/IMG_4021.jpg \
  --recipes variants.json \
  --out .lookroom/compare-sheet.png --json

# 5. 로컬 스튜디오 실행 (Before/After 슬라이더 + 변주 선택 + 미세조정)
npx lookroom studio --background
# → http://127.0.0.1:4310 에서 즉시 확인

# 6. 사용자가 스튜디오에서 손댄 값을 에이전트가 확인 후 이어서 작업
npx lookroom history --since mine --who claude --json

# 7. 확정 레시피를 포스팅 전체 사진에 톤 통일 적용 + 네이버 블로그 스펙 내보내기
npx lookroom export ./photos/*.jpg \
  --recipe .lookroom/selected.recipe.json \
  --sync-exposure \
  --target naver-blog \
  --out ./export/
```

### 2) Before/After 비교 UI 레퍼런스

<img src="./docs/assets/before-after-ui-reference.jpg" width="680" alt="Before/After Split Slider UI Reference" />

- 중앙 `< >` 원형 핸들 드래그 + 캔버스 아무 곳이나 클릭해 즉시 분할 이동
- 좌/우 상단 반투명 라벨 배지(`원본` / `변주 B · 따뜻한 포트라`) 및 분할선 근접 시 자동 페이드
- 하단에 **Before/After 요약 + 핵심 변경 파라미터 칩**(`노란기 -30 · 그림자 +35 · 주황 +18`)과 **마스터 강도(0~150%)** 슬라이더 배치

---

## 대상 우선순위 & 아키텍처 요약

```text
[1순위: Open-Source Local-First (HyperFrames 모델)]
  AI Agent (Claude Code / Codex / Antigravity / Cursor)
      │  (Agent Skill 또는 MCP 또는 직접 Shell)
      ▼
  lookroom CLI (--json, Fix:, --plan, history, catalog/add)
      ├── packages/core     : recipe.json 스키마, .xmp/.cube 변환, 진단(analyze)
      ├── packages/engine   : 결정론적 f32 색보정 엔진 (Native CLI ⇄ Browser WASM 100% 일치)
      ├── packages/studio   : Local Web UI (Before/After 슬라이더, 변주 스트립, 미세조정)
      ├── packages/registry : 한국 블로그·필름·카테고리별 프리셋 & 3D LUT 카탈로그
      └── packages/mcp      : CLI를 감싸는 경량 MCP 서버

[2순위: Cloud Web Service]
  apps/web (packages/studio + packages/engine-wasm 재사용)
      ├── 브라우저 로컬 Zero-upload 실시간 보정 (서버 이미지 처리 비용 0)
      └── 웹 AI 보정 코파일럿(BYOK / 크레딧) + 레시피 저장·링크 공유
```

---

## 문서 목차

Lookroom의 제품 기획·아키텍처·UX/UI·레퍼런스·개발 로드맵 문서입니다.

| 문서 | 내용 |
|---|---|
| [docs/PRD.md](./docs/PRD.md) | 문제 정의, 타겟 페르소나, 2가지 에이전트 협업 모드, 한국 블로그 도메인 요구사항, 기능 우선순위 |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | HyperFrames 패턴 이식, 엔진 Parity 전략(CLI⇄Browser 100% 일치), `recipe.json` 스키마, CLI·MCP·Skill·Cloud 구조 |
| [docs/UX_UI_SPEC.md](./docs/UX_UI_SPEC.md) | 첨부 레퍼런스 기반 Before/After 슬라이더, 변주 탐색(스트립/2×2/A vs B), 초보/고급 미세조정 패널, 단축키·접근성 스펙 |
| [docs/REFERENCES.md](./docs/REFERENCES.md) | 수집된 오픈소스 색보정 엔진, AI 사진 보정 MCP/논문(MonetGPT·JarvisArt 등), HyperFrames 구조, 한국 블로그 4대 스타일·네이버 스펙, UI 컴포넌트 레퍼런스 |
| [docs/ROADMAP.md](./docs/ROADMAP.md) | Phase 0~3 단계별 개발 로드맵, 완료 기준(Acceptance Criteria), 기술 리스크 및 대응 전략 |
