<div align="center">
  <img src="./assets/symbol.png" alt="Lookroom 심볼" width="96" height="96" />
  <h1>Lookroom</h1>
  <p><strong>사진 모양은 그대로 지키면서, AI와 함께 완성하는 자연스러운 사진 색보정</strong></p>
  <p>원하는 분위기만 편하게 말해보세요. AI가 원하는 무드에 맞춰 보정안을 제안해드릴게요!</p>
  <p>
    <code>내 컴퓨터에서 바로 실행</code>
    <code>미리보기와 저장 결과 100% 일치</code>
    <code>서버 업로드 없는 웹 스튜디오</code>
    <code>MCP &amp; Agent Skill</code>
    <code>한국어 / English UI</code>
  </p>
  <p>
    <strong>Language:</strong> <a href="./README.md">English</a> / 한국어
  </p>
</div>

<p align="center">
  <img src="./assets/hero-banner.png" alt="Lookroom Studio 라이트 및 다크 모드 미리보기" width="100%" />
</p>

## 실제 동작 미리보기

<p align="center">
  <img src="./assets/demo.gif" alt="Lookroom 전후 비교 슬라이더, 2x2 비교 그리드, 다크 모드, 내보내기 데모" width="100%" />
</p>

<p align="center">
  가운데 <code>&lt; &gt;</code> 슬라이더로 보정 전후를 바로 비교하고, 2×2 모아보기와 2D 분위기 패드로 10초 만에 톤을 고른 뒤 네이버 블로그 맞춤 크기로 한 번에 저장할 수 있습니다.
  <br />
  <a href="./docs/PRD.md">제품 기획서 (PRD)</a> / <a href="./docs/ARCHITECTURE.md">기술 구조</a> / <a href="./docs/UX_UI_SPEC.md">화면 설계</a> / <a href="./docs/ROADMAP.md">로드맵</a>
</p>

---

## 왜 만들었나요?

여행이나 맛집을 다녀와 네이버 블로그나 리뷰를 쓰려는데 실내 노란 조명이나 어두운 그림자 때문에 사진이 아쉽게 나올 때, 늘 두 가지 고민에 부딪힙니다.

1. **전문 보정 프로그램(Lightroom, Photoshop, Darktable)**: 노출, 하이라이트, 색상별 조절, 밝기 곡선 등 수십 개 슬라이더를 사진 15장마다 일일이 맞추는 피로감이 큽니다.
2. **이미지 생성형 AI 편집**: 사진을 새로 그려버려 음식 질감이나 간판 글자가 살짝 달라지고, 글 전체 사진의 색감 통일감도 깨집니다.

**Lookroom의 해법:** 이미 쓰고 있는 AI 에이전트(Claude Code, Codex, Antigravity, Cursor)에게 *"성수동 브런치 카페 사진 12장, 노란기 빼고 맛있어 보이게 4가지 버전 뽑아줘"*라고 말해보세요. AI가 사진의 밝기와 색감을 수치로 진단하고, **원본은 그대로 둔 채 보정 설정만 담은 `recipe.json`**을 만듭니다. 음식 모양이나 글자는 1픽셀도 뭉개지지 않으며, 사용자는 로컬 스튜디오에서 전후 슬라이더로 비교하고 강도만 조절해 바로 저장합니다.

---

## 두 가지 사용 방식

### 1. 내 컴퓨터에서 쓰는 오픈소스 (CLI / 로컬 스튜디오 / MCP / Agent Skill)

**HyperFrames 오픈소스 방식**(하나의 보정 설정 파일 `recipe.json`, JSON 출력, 오류 해결 안내, 비교 이미지 시각 검수, 사용자와 AI가 함께 쓰는 작업 기록 `history`)을 사진 보정에 맞게 구현했습니다.

- **모드 A (자동 보정 추천):** 사진 진단(`analyze`) → 스타일 카탈로그 탐색(`catalog`) → 보정안 4종 생성 → 비교 이미지(`compare-sheet.png`) 직접 확인 → 로컬 스튜디오(`http://127.0.0.1:4310`) 열기까지 한 번에 진행합니다.
- **모드 B (보정 가이드 & 수치 제안):** 사진의 조명과 색 치우침 진단, 보정 이유(`색온도 -6, 그림자 +32, 노란기 -30, 음식색(주황) +20`), 바로 적용할 수 있는 `recipe.json`을 제안합니다.

```bash
# 1. 사진 폴더 준비하기
lookroom init ./seongsu-cafe-post

# 2. 사진 밝기와 색감 진단 (밝기 분포, 노란기/푸른기, 빛 손실, EXIF, 기본 추천값)
lookroom analyze ./photos/cafe.jpg --json

# 3. 한국 블로그와 필름 스타일 카탈로그 검색 및 추가
lookroom catalog --query "화이트톤 카페" --json
lookroom add cafe-clean-white

# 4. 원본 + 보정안 4개 비교 이미지 만들기 (AI가 결과물을 눈으로 확인하는 용도)
lookroom compare ./photos/cafe.jpg \
  --recipes variants.json \
  --out .lookroom/compare-sheet.png --json

# 5. 로컬 스튜디오 실행 (전후 슬라이더, 2x2 모아보기, 2D 분위기 패드, 세부 조절 패널)
lookroom studio --background
# → http://127.0.0.1:4310

# 6. 사용자가 스튜디오에서 바꾼 값을 AI가 읽어 이어서 작업
lookroom history --since mine --who claude --json

# 7. 포스팅 전체 밝기 통일 + 네이버 블로그 맞춤 크기로 한 번에 저장
lookroom export ./photos/*.jpg \
  --recipe .lookroom/selected.recipe.json \
  --sync-exposure \
  --target naver-blog \
  --width 1200 \
  --thumbnail 1:1 \
  --out ./export/
```

### 2. 서버 업로드 없는 웹 스튜디오 (`apps/web`)

프로그램이나 AI 에이전트를 설치하지 않아도 브라우저에 사진을 끌어다 놓아 바로 쓸 수 있습니다.

- **사진은 내 기기 밖으로 나가지 않아요:** 원본 사진은 서버로 절대 올라가지 않습니다. CLI와 똑같은 색보정 엔진이 브라우저 안에서 직접 돌아갑니다.
- **웹 AI 도우미:** 원하는 분위기(`"화이트톤 카페"`, `"코닥 포트라 필름"`, `"제주 청량 바다"`)를 적으면 API 키 없이도 기본 스마트 모드로 보정안 4개를 바로 만들어줍니다. 원하면 OpenAI, Anthropic, Gemini API 키를 연결할 수 있으며, 이때도 최대 512px 미리보기와 밝기 분포 정보만 보냅니다.
- **내 보정 설정 저장 & 링크 공유:** 마음에 드는 나만의 색감을 브라우저에 저장하고, 사진 없이 `#recipe=...` 링크만 공유해 누구나 전후 비교로 체험할 수 있습니다.
- **브라우저 일괄 ZIP 저장:** 여러 장의 밝기를 한 번에 맞추고, 네이버 블로그용 `966px` / `1200px` 크기 조절, `1:1` / `3:2` 대표 썸네일 생성, GPS 위치 정보 자동 삭제까지 적용해 ZIP으로 내려받습니다.

---

## 미리보기와 저장 결과가 100% 똑같은 색보정 엔진

사진 보정 앱에서 자주 겪는 불편 중 하나는 화면 미리보기와 실제 저장된 사진의 색감이 미묘하게 달라지는 것입니다. Lookroom은 **터미널(Node)과 브라우저에서 완전히 같은 정밀 계산 엔진(`Float32Array`)**을 실행해, Chrome과 Node 간 5개 장면 검증에서 **색 차이 0(ΔE = 0.0)**으로 똑같은 결과를 보장합니다.

1. **기본 정렬과 자르기:** 촬영 방향(EXIF) 자동 회전, 수평 맞추기(검은 여백 없이 자동 정리), 블로그 비율 자르기(`1:1`, `3:4`, `4:5`, `4:3`, `16:9`, 원본).
2. **밝기와 명암:** 자연스러운 화이트밸런스(색온도, 색조), 노출, 윤곽이 뜨지 않는 하이라이트와 그림자 복구, 흰색과 검정, 대비, 부드러운 밝기 곡선(전체, R, G, B).
3. **선명함과 질감:** 뿌연 느낌을 걷어내는 안개 제거(Dehaze), 명료도(Clarity), 질감(Texture).
4. **세밀한 색 조절:** 8가지 색상별 조절(빨강, 주황, 노랑, 초록, 청록, 파랑, 보라, 자홍), 어두운 곳과 중간톤과 밝은 곳별 색감 조절, **3D LUT (`.cube`) 필터 적용**, 피부톤을 자연스럽게 지키는 생동감(Vibrance)과 채도.
5. **마무리와 전체 강도:** 선명도, 언제나 같은 결로 들어가는 필름 입자, 비네팅, 전체 보정 강도(`0%–150%`), 웹 표준 `sRGB` 저장.

Lightroom과 함께 쓰기 편하도록 `lookroom convert`로 **Lightroom `.xmp` ⇄ `recipe.json` 양방향 변환**과 **`recipe.json` → `.cube` 필터 파일 변환**도 지원합니다.

---

## 기본 한국 블로그 스타일 & 네이버 블로그 맞춤 저장

- **기본 스타일 프리셋 12종** (한국어와 영어 지원):
  - 대표 4가지: `cafe-clean-white`(깨끗한 화이트톤 카페), `food-appetizing-warm`(식욕 돋우는 맛집 보정), `film-kodak-portra`(따뜻한 코닥 포트라 필름), `travel-fuji-fresh`(청량한 일본 후지 감성)
  - 상황별 8가지: 한식 붉은 요리 선명 톤, 우드톤 감성 카페, 부드러운 파스텔 디저트, 역광 화사한 인물, 선명한 야경 시네마틱, 제주 에메랄드 바다, 후지 클래식 크롬 스냅, 깔끔한 제품 리뷰
- **기본 `.cube` 필름 필터 3종:** `portra-warm.cube`, `fuji-fresh.cube`, `clean-cafe.cube`
- **네이버 블로그(스마트에디터 ONE) 맞춤 저장 (`--target naver-blog`):** 본문 가로 `966px` 또는 `1200px`(네이버 자동 재압축으로 화질이 뭉개지는 현상 방지), `sRGB` 색상 유지, JPG 품질 88~92%, `1:1` 또는 `3:2` 대표 썸네일 동시 생성, GPS 위치 정보 기본 삭제, `--sync-exposure`로 글 전체 밝기 통일.

---

## 설치 및 개발 실행

**필요 환경:** Node.js `20+`, `pnpm` `10+`

```bash
# 1. 저장소 내려받기 및 패키지 설치
git clone https://github.com/roydude/lookroom.git
cd lookroom
pnpm install

# 2. 전체 패키지 빌드 (core, engine, registry, cli, mcp, studio, web)
pnpm build

# 3. 타입 검사 및 자동화 테스트 (Node와 브라우저 색 일치, MCP 동작 포함)
pnpm typecheck
pnpm test

# 4. 내 사진 폴더로 로컬 스튜디오 실행
node packages/cli/dist/bin.js init ./my-photos
node packages/cli/dist/bin.js studio

# 5. 또는 업로드 없는 웹 스튜디오 로컬 실행
pnpm --filter @lookroom/web dev
```

### AI 에이전트 연동

- **Agent Skill (`skills/lookroom/SKILL.md`):** Claude Code, Codex, Antigravity, Cursor 스킬 폴더에 넣으면 사진 진단 → 보정안 4종 생성 → 비교 이미지 시각 확인 → 스튜디오 전달까지 자동으로 이어집니다.
- **로컬 `stdio` MCP 서버 (`lookroom mcp`):** 8개 도구(`analyze_photo`, `search_presets`, `generate_variants`, `render_compare_sheet`, `apply_recipe`, `open_studio`, `get_studio_changes`, `export_photos`)를 제공하며, 비교 이미지를 바로 반환합니다.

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
| `Space` / `\` (누르고 있기) | 전체 화면으로 원본 바로 보기 |
| `←` / `→` (`Shift` 함께 누르면 10%) | 비교 기준선 이동 |
| `Home` / `End` | 비교 기준선 0% / 100% 이동 |
| `1` ~ `6` | 보정안 1~6번 바로 전환 |
| `G` | 분할 비교 ⇄ 2×2 모아보기 전환 |
| `C` | 원본 vs 보정안 ⇄ 보정안 A vs B 비교 전환 |
| `Cmd/Ctrl + Z` / `Shift + Z` | 실행 취소 / 다시 실행 |
| `Cmd/Ctrl + E` | 내보내기 창 열기 |

## 라이선스

MIT — 자세한 내용은 [LICENSE](./LICENSE)를 확인하세요.
