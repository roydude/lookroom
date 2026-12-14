# Collected References — Lookroom

이 문서는 Lookroom 요구사항 구체화 및 기술 설계 과정에서 수집·검증한 오픈소스, 학계 논문, 상용 벤치마크, 한국 블로그 도메인 데이터, UI/UX 레퍼런스를 정리합니다.

---

## 1. 오픈소스 비파괴 색보정 엔진 & 라이브러리

### 1.1 브라우저 기반 Lightroom 스타일 레퍼런스
| 프로젝트 | URL | 기술 스택 | 핵심 참고 포인트 |
|---|---|---|---|
| **OpenLight** | https://github.com/roprgm/openlight | WebGPU, TS, WGSL | Exposure, Highlights/Shadows, WB, Curves, Clarity, Color Mixer, Vignette, Grain, 마스크, Camera Raw `.xmp`, 3D LUT, RAW |
| **Lightframes** | https://github.com/joancomadran/lightframes | Browser Zero-upload | `.xmp` 프리셋 자동 슬라이더 매핑, `.cube` 3D LUT + Intensity, HSL 믹서, 로컬 전용 프라이버시 설계 |
| **Alterroom** | https://github.com/Kellyzicoder/alterroom | WebGL GPU Shaders | Edge-aware(후광 방지) Highlight/Shadow 톤 매핑, 4-region 커브, 3-wheel Color Grading, `.xmp`/`.cube` |
| **ColorTheater** | https://github.com/lunalgraphics/colortheater | WebGL + Photopea 플러그인 | JSON 프리셋 입출력, **파라메트릭 보정값을 `.cube` 3D LUT / `.icc`로 컴파일(베이킹) 출력** |

### 1.2 네이티브 CLI · Rust/WASM · 색관리 엔진
| 프로젝트 | URL | 언어 | 핵심 참고 포인트 |
|---|---|---|---|
| **darktable (`darktable-cli`)** | https://github.com/darktable-org/darktable | C / OpenCL | Scene-referred 색과학, XMP 사이드카 기반 결정론적 CLI 배치 렌더 표준 |
| **vkdt** | https://github.com/hanatos/vkdt | C/C++ / Vulkan | darktable 핵심 개발자의 DAG 노드 그래프 + 풀 GPU 파이프라인 설계 |
| **RapidRAW** | https://github.com/CyberTimon/RapidRAW | Rust + Tauri + React + WGSL | 현대적 Rust + WGSL 경량 비파괴 사진 에디터 구조 |
| **sharp (`libvips`) / `wasm-vips`** | https://github.com/lovell/sharp | C (`libvips`) + Node N-API / WASM | 고속 디코딩, 리사이징, ICC 색공간(`sRGB`) 변환, EXIF/GPS 제거, JPG/WebP/AVIF 인코딩 |
| **OpenColorIO (OCIO)** | https://github.com/AcademySoftwareFoundation/OpenColorIO | C++ / Python / WASM | 산업 표준 색공간 변환 및 1D/3D LUT 처리 참고 |
| **Photon (Rust/WASM)** | https://github.com/silvia-odwyer/photon | Rust → WASM | Rust 색보정 코어를 WASM으로 브라우저에 바인딩하는 경량 빌드 구조 |

### 1.3 LUT & RAW 보조 npm/WASM 패키지
- **`.cube` 3D LUT 파싱/적용**: `parse-cube-lut`, `@jimp/plugin-lut` (Tetrahedral interpolation), `glsl-lut`, `webgl-lut-filter`
- **브라우저/Node RAW 디코딩**: `rawconvert-wasm`, `@wasmedia/wlibraw` (COOP/COEP 불필요), `flashraw` (Pure Rust)

---

## 2. AI 에이전트 사진 보정 오픈소스 · MCP · 학계 논문

### 2.1 Photo Editing MCP & Claude Code Skills
| 프로젝트 | URL | 핵심 패턴 |
|---|---|---|
| **Jungod1121/lightroom-agent** | https://github.com/Jungod1121/lightroom-agent | **"Look-then-edit" 폐루프**: 히스토그램 + 시각 피드백 분석 → 반복 색보정 → 레퍼런스 JPEG 스타일 매칭 |
| **varunkumar/lightroom-mcp** | https://github.com/varunkumar/lightroom-mcp | 프리뷰 내보내기 → 톤/클리핑 분석 → 노출/WB/섀도우/HSL 조정 → 선택 사진 배치 적용 |
| **automaat/lightroom-mcp** | https://github.com/automaat/lightroom-mcp | Lightroom Classic 카탈로그 및 Develop 파라미터 MCP 제어 |
| **fadedDexofan/lightroom-agent** | https://github.com/fadedDexofan/lightroom-agent | Claude Code용 Lightroom Classic 플러그인 + MCP 서버 |
| **yadullahabidi/darktable-mcp** | https://github.com/yadullahabidi/darktable-mcp | RAW 지원, 히스토그램 분석, 비파괴 JSON/XMP 사이드카 저장 + `darktable-cli` 연동 |
| **mmcc-xx/darktable-api-mcp** | https://github.com/mmcc-xx/darktable-api-mcp | JSON-RPC 기반 라이브 Darkroom 세션 제어, 모듈 파라미터, 마스크, Undo/Redo |
| **fuji-film-look (Claude Skill)** | `AyaSakura-comp/fuji-film-look` (GitHub) | 이미지 조명 분석 후 `darktable-cli`로 후지 필름 시뮬레이션 자동 적용하는 스킬 |

### 2.2 "자연어/레퍼런스 → 파라메트릭 보정값" 핵심 학계 논문
| 논문 / 프로젝트 | 출처 / URL | Lookroom 설계 시사점 |
|---|---|---|
| **MonetGPT** *(UCL & Adobe Research)* | SIGGRAPH 2025 · https://arxiv.org/abs/2505.06176 · https://github.com/niladridutt/monetGPT | 확산 모델의 픽셀 왜곡 없이 MLLM이 **사진 비평 → 보정 계획 → 수치 파라미터** 출력. 원본 해상도 보존 + 설명 가능 + 사용자 수동 오버라이드 가능 |
| **JarvisArt** | NeurIPS · https://arxiv.org/abs/2506.17612 · https://github.com/LYL1015/JarvisArt | MLLM 에이전트-라이트룸 프로토콜(200+ 도구 제어) + 실제 편집·XMP 벤치마크(MMArt-Bench) |
| **RetouchIQ** *(Adobe Research)* | CVPR 2026 · https://arxiv.org/abs/2602.17558 | Reward Model 기반 자연어 → 정밀 보정 소프트웨어 파라미터 제어 |
| **Exposure** | SIGGRAPH 2018 · https://arxiv.org/abs/1709.09602 · https://github.com/yuanming-hu/exposure | 화이트박스(해석 가능한) 순차 보정 필터 연산 체인 생성 원조 |
| **Deep Preset** | WACV 2021 · https://arxiv.org/abs/2007.10701 · https://github.com/minhmanho/deep_preset | 레퍼런스 이미지에서 Lightroom 호환 프리셋 파라미터 추출 및 블렌딩 |
| **Image-Adaptive 3D LUT / SVDLUT** | https://github.com/HuiZeng/Image-Adaptive-3DLUT · https://github.com/WontaeaeKim/SVDLUT | 입력 사진에 따라 기저 3D LUT 가중치를 적응적으로 결합해 실시간 고해상도 자동 보정 |

### 2.3 상용 AI 사진 보정 벤치마크
- **Imagen AI** (https://imagen-ai.com): 과거 편집으로 Personal AI Profile 학습 → 사진별 조명 환경에 맞춰 Lightroom XMP 슬라이더 동적 생성
- **Aftershoot** (https://aftershoot.com): 클라우드 업로드 없는 100% 오프라인 로컬 선별 + 비파괴 보정
- **Evoto AI** (https://www.evoto.ai): 컬러 그레이딩 + 대량 상업 보정, Export 크레딧 과금 모델
- **Adobe Lightroom Adaptive Presets**: 피사체/하늘/배경 영역별 적응형 프리셋 적용

---

## 3. HyperFrames 오픈소스 아키텍처 레퍼런스

- **GitHub**: https://github.com/heygen-com/hyperframes (Apache-2.0)
- **Lookroom에 직접 이식하는 7가지 패턴**:
  1. **선언적 단일 진실 원천**: 편집 상태를 사람이 읽고 Git 관리할 수 있는 텍스트 파일로 관리 (Studio UI ↔ CLI 양방향 동기화)
  2. **결정론적 렌더 계약**: 무작위성·외부 의존성 차단, 동일 입력이면 언제 어디서나 동일 출력
  3. **에이전트 친화 CLI**: `--json`, 실패 시 `Fix:` 복구 명령, `--plan`/`apply`/`undo`, `doctor --json`
  4. **폐루프 시각 검증**: `check` + `grade-compare` / `snapshot`으로 에이전트가 결과 이미지를 직접 눈으로 검수
  5. **Human-Agent 협업 히스토리**: `history begin` / `history --since mine --who <agent>` + `preview --context --json`으로 사용자가 UI에서 손댄 변경을 에이전트가 이어받음
  6. **소스 설치형 Registry (`catalog`/`add`)**: 블랙박스 의존성이 아니라 수정 가능한 로컬 파일로 프리셋·LUT 설치
  7. **모듈형 Agent Skills + Local-to-Cloud 확장**: `npx skills add` 생태계 배포 및 로컬 실행 → 배치 → 클라우드 확장 경로

---

## 4. 한국 블로그/리뷰 사진 보정 트렌드 & 네이버 블로그 스펙

### 4.1 한국 시장 4대 대표 보정 스타일 파라미터 레퍼런스
| 스타일 | 레퍼런스 키워드 | 대표 파라미터 경향 |
|---|---|---|
| **깨끗한 화이트톤 카페** | 화이트톤, 인스타 카페, 에픽(EPIK), 아이폰 기본 편집 | Exp `+0.1~+0.3`, Contrast `-10~-20`, Highlights `-15~-50`, Shadows `+10~+40`, Temp `-5~0`, **Yellow Sat `-20~-40`** |
| **식욕 돋우는 맛집 보정** | 푸디(Foodie), 맛집 블로그, 브런치 | Shadows `+20~+40`, Vibrance `+15~+30`, Sat `-5~+5`, **HSL Orange**(H `-5~-10`, S `+15~+30`, L `+10~+20`), **Red**(S `+10~+20`), **Yellow**(S `-20~-40`), Texture `+5~+10` |
| **따뜻한 코닥 필름/포트라** | Kodak Portra 400, Dazz Cam CPM35, 우드톤 빈티지 | Temp `+3~+7`, Tint `+2~+5`, Exp `+0.1~+0.3`, Highlights `-20~-30`, Curve Black Lift(`X:15, Y:25`), Midtones Grading(`Hue 40~50, Sat 6~10`), Grain `25~35` |
| **청량한 일본/후지 감성** | Fuji Classic Negative / Classic Chrome, Fuji X Weekly | Contrast `+10~+15`(또는 청량형 `-15`), Green(`Hue -20, Sat -30`), Blue(`Hue +10, Sat -15~-25`), Shadows Grading(`Hue 190~210, Sat 5~8`) |

### 4.2 네이버 블로그(스마트에디터 ONE) 실무 스펙
- **본문 권장 가로 픽셀**: `966px ~ 1200px` *(스마트에디터 본문 폭 최대 `966px`. 4000px 원본 업로드 시 서버 강제 재압축으로 화질 저하 발생)*
- **대표사진(썸네일)**: `1:1 (1200×1200px)` 또는 `3:2 (1300×885px)`, 핵심 피사체 중앙 배치
- **본문 권장 비율**: 모바일 가독성 기준 세로 **`3:4`**, **`4:5`** / 가로 `4:3`, `16:9`
- **권장 용량 & 포맷**: JPG(85~92%), 장당 **1~2MB 이하** (최대 제한 20MB)
- **색공간**: **`sRGB IEC61966-2.1` 필수** *(Display P3 / Adobe RGB 그대로 업로드 시 웹·모바일 색 왜곡)*

### 4.3 카테고리별 문제 해결 공식 (진단 규칙 베이스)
- **어두운 실내·노란 조명 음식**: 흰 접시 기준 Temp 소폭 하향 + Tint `+2~+10` + `Shadows +20~+40` + `Highlights -30~-60` + **`Yellow Sat -20~-40`**
- **한식**: `Red/Orange Sat +10~+25`, `Orange Hue -5~-10`, `Green Sat +10~+15`, `Texture +5~+15`
- **디저트/카페**: `Highlights -30~-50`(크림 날림 방지), `Shadows +15~+30`, `Vibrance +15~+30`, `Clarity -5~-10`
- **역광 인물**: `Shadows +40~+60`, `Highlights -20~-40`, `Contrast -10~-15`, `Temp +5`
- **야경**: `Highlights -30~-40`(간판 번짐 억제), `Shadows -10~-20`(노이즈 억제), `Contrast +10`, `Vibrance +15`
- **제품 리뷰**: 중립 WB, `Highlights -10`, `Shadows +10`, `Texture/Sharpness +10`

---

## 5. Before/After 비교 및 변주 탐색 UI/UX 레퍼런스

### 5.1 Before/After 슬라이더 오픈소스 컴포넌트
| 컴포넌트 | URL | 특징 |
|---|---|---|
| **`react-compare-slider`** | https://github.com/nerdyman/react-compare-slider | React/TS, `<canvas>`/`<img>` 임의 노드 비교, `role="slider"`·키보드 내장, 커스텀 핸들 자유도 최고 |
| **`img-comparison-slider`** | https://github.com/sneas/img-comparison-slider | 프레임워크 비종속 Web Component, 모바일 터치·키보드 기본 지원 |
| **`image-compare-viewer`** | https://github.com/kylewetton/image-compare-viewer | Zero-dependency Vanilla JS, 라벨/세로분할 지원 |

### 5.2 변주 비교 & 미세조정 UX 패턴
- **Adobe Lightroom Classic** (https://helpx.adobe.com): Preset 호버 즉시 프리뷰 + **단일 강도(Amount) 슬라이더**, `\` 전체 원본 토글, Compare(`C`)+Linked Zoom, Survey(`N`) 그리드
- **Darktable Snapshots** (https://docs.darktable.org): 임의 히스토리 동결 후 **변주 A vs 변주 B** 분할 비교
- **VSCO Recipes** (https://support.vsco.co) & **Fuji X Weekly** (https://fujixweekly.com): 사람이 읽을 수 있는 보정 레시피 카드·요약 칩·저장/재사용
- **Capture One Split View** (https://www.captureone.com): 비파괴 Variant 분기 및 분할선 위치 유지
- **Apple Photographic Styles**: 10개 슬라이더 대신 **2D Tone/Color 패드 + 강도 슬라이더**로 비전문가 진입장벽 제거
