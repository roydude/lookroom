<div align="center">
  <img src="./assets/symbol.png" width="80" height="80" alt="" />
  <h1>Lookroom</h1>
  <p><strong>AI에게 원하는 색감을 말하고, 마음에 든 보정을 다른 사진에도 한 번에 입혀 보세요.</strong></p>
  <p>
    <a href="#사용-예시">데모</a> ·
    <a href="#빠른-시작">빠른 시작</a> ·
    <a href="#lookroom을-만든-이유">만든 이유</a> ·
    <a href="#스튜디오">스튜디오</a> ·
    <a href="#cli와-mcp">CLI와 MCP</a> ·
    <a href="./README.md">English</a>
  </p>
</div>

<table>
  <tr>
    <td width="33%" valign="top">
      <strong>평소 쓰는 말로 보정해요</strong><br>
      “흰 접시는 하얗게, 튀김은 노릇하게 해줘.” 쓰던 코딩 에이전트에게 부탁하거나 스튜디오에서 <kbd>⌘K</kbd>를 누르세요. 간단한 조절은 오프라인에서도 바로 돼요.
    </td>
    <td width="34%" valign="top">
      <strong>사진을 새로 그리지 않아요</strong><br>
      AI가 보정값을 고르면 Lookroom이 빛과 색, 배경 흐림을 조절해요. 튀김옷의 질감이나 메뉴판 글자를 새로 만들어 넣지 않아요.
    </td>
    <td width="33%" valign="top">
      <strong>원본은 내 기기에 그대로</strong><br>
      업로드 없이 보정하고, 보정안을 여러 개 지워도 한 번에 되돌려요. 색감은 JSON, Lightroom XMP, 3D LUT로 옮겨 쓸 수 있어요.
    </td>
  </tr>
</table>

## 사용 예시

### 로컬 스튜디오에서 Codex에 보정 맡기기

**AI 채팅하기 ⌘K**를 눌러 “가운데 인물에 포커스 맞추고 따뜻한 필름 톤으로”라고 입력했어요. 배경 흐리기 값이 올라가면서 인물 뒤로 승강장과 선로가 부드럽게 흐려져요.

<p align="center">
  <img src="./assets/demo-studio-ko.gif" width="880" alt="스튜디오에서 Codex에 인물 보정을 요청하면 피사체 모드가 켜지고 배경 흐리기가 자연스럽게 20까지 올라가는 모습" />
</p>

### 터미널에서 평소 쓰던 에이전트에게 부탁하기

“첨부한 여행 사진 3장, 각 장면에 맞게 자연스럽게 보정해줘”라고 요청했어요. 에이전트가 Lookroom으로 음식 사진의 노란기를 줄이고, 인물에 포커스를 맞추고, 해안 사진의 밝은 부분을 살려요.

<p align="center">
  <img src="./assets/demo-cli-ko.gif" width="880" alt="터미널에서 첨부한 사진이 한 장씩 강조되면서 음식, 인물, 해안 사진의 보정 전후가 차례로 보이는 모습" />
</p>

두 데모 모두 원본과 Lookroom으로 보정한 사진을 썼어요. 조작 과정은 짧은 애니메이션으로 재구성했어요.

## 빠른 시작

### 추천 · AI 에이전트에게 설치 맡기기

> [!TIP]
> 터미널을 쓸 수 있는 **Codex, Claude Code, Antigravity, Cursor**에 아래 문장을 붙여 넣으세요. 사진 폴더를 물어보면 경로를 알려 주거나 **샘플**이라고 답하세요.

```text
내 컴퓨터의 새 폴더에 Lookroom을 설치해줘.
https://github.com/roydude/lookroom.git 에서 받아줘.
먼저 어떤 사진 폴더를 열지 물어봐. 내가 “샘플”이라고 하면 저장소를 복제한 뒤
apps/web/public/samples를 새 demo-photos 폴더에 복사해서 그걸 써줘.
Git, Node.js 22.12 이상, pnpm 10.29.3이 있는지 확인하고 저장소를 복제해줘.
저장소 루트에서 pnpm install --frozen-lockfile과 pnpm build를 차례로 실행해줘.
아래 두 명령의 PHOTO_DIR을 같은 사진 폴더의 절대 경로로 바꿔 실행해줘.
node packages/cli/dist/bin.js init "PHOTO_DIR"
node packages/cli/dist/bin.js studio --cwd "PHOTO_DIR" --background --json
원본은 그대로 두고 스튜디오 주소와 불러온 사진 수를 알려줘.
```

### 직접 로컬 스튜디오 실행하기

Git, Node.js **22.12 이상**, pnpm **10.29.3**을 준비하세요. Windows에서는 빌드에 필요한 `chmod`를 쓸 수 있는 WSL을 권해요.

```bash
git clone https://github.com/roydude/lookroom.git
cd lookroom
pnpm install --frozen-lockfile
pnpm build
cp -R apps/web/public/samples ./demo-photos
node packages/cli/dist/bin.js init ./demo-photos
node packages/cli/dist/bin.js studio --cwd ./demo-photos
```

[로컬 스튜디오](http://127.0.0.1:4310)에서 `food.jpg`를 고르고 **⌘K**(Windows와 Linux는 **Ctrl+K**)를 누르세요. `노란기 -20`을 입력하고 Enter를 누른 뒤 분할선을 움직여 보세요.

**내 사진으로 시작하려면** `cp`를 건너뛰고 마지막 두 줄의 `./demo-photos`를 따옴표로 감싼 사진 폴더 경로로 바꾸세요.

### 사진 업로드 없이 웹 스튜디오 쓰기

브라우저에서 사진 업로드 없이 보정하려면 `pnpm build`를 마친 뒤 저장소 루트에서 웹 스튜디오를 실행하세요.

```bash
pnpm --filter @lookroom/web dev
```

Vite가 알려 준 주소를 열고 샘플을 고르거나 사진을 끌어다 놓으세요. **로컬 스마트 모드**는 에이전트나 API 키 없이 작동해요. 외부 AI를 연결하기 전에 [어떤 정보를 보내는지](#ai에-보내는-정보) 확인하세요.

## Lookroom을 만든 이유

식당에 다녀와서 후기 한 편 쓰려고 사진 15장을 골라 보면, 같은 흰 접시도 조명 아래서는 누렇고 창가에서는 푸르스름해요. Lightroom에서 슬라이더를 이리저리 움직여 한 장을 마음에 들게 맞추고 나면 아직 14장이 남아 있죠.

원하는 보정은 한마디로 설명할 수 있어요. “접시에 비친 노란 조명만 좀 빼고 튀김은 노릇하게 살려 줘.” 그런데 생성형 AI에 사진을 맡겼다가 튀김옷의 결이나 메뉴판 글자까지 달라지면, 그 사진을 후기에 쓰기는 어려워요.

그래서 AI에게는 보정값을 고르는 일만 맡기고 싶었어요. 원본이랑 나란히 보면서 노란기를 조금 더 빼고, 마음에 들면 다른 사진에도 그대로 적용하려고 Lookroom을 만들었어요.

### 네 가지 원칙

1. **원본은 그대로 둬요.** 보정안마다 설정을 JSON으로 기록해요. 로컬 스튜디오에서는 사진 폴더의 `.lookroom/state.json`에 저장하고, **JSON 복사**로 설정을 꺼내 `recipe.json` 파일로 따로 보관할 수도 있어요.
2. **사진을 새로 그리지 않아요.** AI가 보정값이나 초점을 맞출 위치를 제안해요. Lookroom은 촬영한 사진에 노출, 밝기 곡선, 색상별 조절, LUT와 렌즈 흐림 효과를 적용해요.
3. **미리보기와 내보내기에 같은 엔진을 써요.** Node와 브라우저의 Web Worker 모두 Float32로 색을 계산해요. [장면 5개와 레시피 7개로 비교한 결과](./packages/engine/test/parity.test.ts), 같은 사진에 같은 설정을 적용했을 때 RGBA 값이 바이트 단위까지 일치했어요(최대 **ΔE = 0.0**). 크기를 바꾸거나 JPEG로 압축하면 차이가 날 수 있어요.
4. **사진은 내 기기에서 처리해요.** 로컬 스튜디오와 웹 스튜디오 모두 외부 AI를 연결하지 않고 쓸 수 있어요.

### AI에 보내는 정보

외부 AI에 미리보기도 보내고 싶지 않다면 로컬 스튜디오의 **AI 연결 순서**에서 CLI 세 개를 모두 끄세요. 웹에서는 **로컬 스마트 모드**를 쓰면 돼요. **즉시 실행** 명령은 AI를 호출하지 않아요.

로컬 스튜디오는 연결한 CLI에, 웹 스튜디오는 API 키로 설정한 서비스(OpenAI, Anthropic, Gemini)에 요청을 보내요. 이때 요청 문구와 최대 **512px** 미리보기, 사진 분석 결과, 현재 보정값이 함께 전송될 수 있어요. 원본 파일은 기기에 남아요. 터미널에서 별도 에이전트에 파일 접근 권한을 주거나 사진을 직접 첨부하면 해당 에이전트의 설정이 적용돼요.

## 스튜디오

### AI 채팅하기

| 이렇게 입력해 보세요 | 동작 |
| --- | --- |
| `노란기 -20` 또는 `그리드` | 노란색 채도를 맞추거나 비교 화면을 바꿔요. 기기에서 바로 실행해요. |
| `그림자가 부드러운 따뜻한 필름 톤으로` | 새 분위기를 요청하면 기본으로 보정안 하나를 만들어요. 특정 값만 바꿀 땐 현재 보정안을 수정해요. |
| `따뜻한 필름 톤으로 4가지 버전 만들어줘` | 개수를 지정하면 2~4개를 만들어요. **G**를 눌러 한눈에 비교하세요. |
| `이 보정안만 남기고 삭제` 또는 `보정안 모두 삭제` | 지금 사진에서 선택한 보정안만 남기거나 보정안을 전부 지워요. 원본은 남아요. |

입력한 문장이 단축 명령과 일치하면 기기에서 바로 처리해요. AI 응답을 기다리는 시간은 **0ms**예요. 결과 알림에서 **되돌리기**를 누르거나 **AI 재분석**을 선택하세요. AI 재분석은 방금 적용한 변경을 되돌린 뒤 같은 요청을 AI에 보내요.

기본 단축 명령 외에 **내 단축 명령**도 만들 수 있어요. 지금 보정에 이름을 붙여 저장하거나, 같은 표현을 두 번 이상 썼을 때 뜨는 등록 제안을 받아들이세요. 삭제 요청은 단축 명령으로 등록하지 않아요.

### 인물에 초점 맞추기

“가운데 인물에 포커스 맞춰줘”라고 요청하거나 **포커스 → 피사체 → 초점 위치 지정**을 누른 뒤 사진에서 인물을 클릭하세요. **초점 영역 보기**로 어디까지 선명한지 확인하고, 피사체 쪽을 흐리고 싶을 때는 **포커스 아웃(반전)**을 켜세요.

밝은 옷의 색이 배경에 번져 흰 테두리가 생기지 않도록 경계 부분을 따로 처리해요. 전신 사진에서는 발밑이 비교적 선명하고 멀어질수록 바닥이 흐려져요. 밤에 찍은 사진은 **보케 빛망울**로 동그랗게 퍼지는 불빛의 강도를 조절해 보세요.

### 보정안 비교부터 내보내기까지

- 분할선으로 전후를 비교하거나 그리드에서 여러 보정안을 펼쳐 보세요. **무드** 패드로 따뜻한 정도와 밝기를 조절해요. 화면은 한국어와 영어, 라이트 모드와 다크 모드를 지원해요.
- 보정안을 오른쪽 클릭하면 **이름 바꾸기**, **복제**, **삭제**가 나와요. 보정안이 두 개 이상이면 **선택**을 누르거나 **⌘/Ctrl+클릭**으로 하나씩 고르세요. **Shift+클릭**으로 범위를 지정해 한꺼번에 지워도 **⌘/Ctrl+Z** 한 번이면 모두 돌아와요.
- **기록 → 적용된 기록**에서 누가 언제 무엇을 바꿨는지 확인하세요. 다른 사진에 같은 색감을 입힐 때는 **톤 통일 적용**을 누르세요. 밝기도 맞추려면 **노출 자동 통일**을 켜세요.
- 기본 프리셋 **12개**와 3D LUT **3개**가 들어 있어요. 내보낸 sRGB JPEG에서는 기본으로 GPS 정보를 지워요. 네이버 블로그용은 가로 966px 또는 1200px로 저장하고 1:1이나 3:2 대표 사진도 함께 만들 수 있어요.
- 웹 스튜디오는 작업 내용을 브라우저의 IndexedDB에 저장해요. 보정한 사진은 ZIP으로 내려받고 사진 없이 레시피만 링크로 공유할 수 있어요.

<details>
<summary>스튜디오 단축키</summary>

| 단축키 | 동작 |
| --- | --- |
| ⌘/Ctrl+K · ⌘/Ctrl+E | 채팅 열기 · 내보내기 열기 |
| Space 또는 <kbd>&#92;</kbd> 누르고 있기 | 원본 보기 |
| 분할선을 선택하고 ← / → | 2%씩 이동, Shift를 함께 누르면 10%씩 이동 |
| 분할선을 선택하고 Home / End | Home은 오른쪽 끝으로, End는 왼쪽 끝으로 이동 |
| 1~6 · G · C | 보정안 선택 · 그리드 전환 · 비교 대상을 원본이나 다른 보정안으로 전환 |
| Delete 또는 Backspace · Esc | 선택한 보정안 삭제 · 선택 취소 |
| ⌘/Ctrl+Z · ⌘/Ctrl+Shift+Z | 실행 취소 · 다시 실행 |

</details>

## 지원 에이전트와 실행 환경

로컬 스튜디오는 `PATH`에서 실행할 수 있는 CLI를 찾아요. 기본 연결 순서는 **Codex → Antigravity → Claude → Local Smart**예요. **AI 채팅하기 → AI 연결 순서**에서 순서를 바꾸거나 개별 연결을 끌 수 있어요. 설정은 사진 폴더의 `.lookroom/agent-settings.json`에 저장해요.

| 에이전트 또는 환경 | 동작 |
| --- | --- |
| Codex CLI (`codex`) | 기본 1순위예요. 스튜디오 실행 전에 설치하고 로그인하세요. |
| Antigravity CLI (`agy`) | Codex를 쓸 수 없거나 요청이 실패하면 두 번째로 시도해요. |
| Claude Code (`claude`) | 기본 3순위예요. 세 CLI가 모두 응답하지 못하면 **Local Smart**가 기기에서 규칙과 프리셋으로 처리해요. |
| Cursor와 stdio MCP 클라이언트 | [MCP 서버](#cli와-mcp)를 직접 연결하세요. Cursor에서도 설치 요청문을 쓸 수 있어요. |
| macOS 14 이상, `swiftc` 사용 가능 | Apple Silicon Mac에서는 첫 실행 때 [Apple Vision 도구](./packages/cli/src/vision.ts)를 컴파일한 뒤, 별도 모델 다운로드 없이 기기에서 1초 안팎으로 피사체를 분리할 수 있어요. |
| Windows, Linux, 웹 스튜디오, 모든 OS의 깊이 모드 | 처음 쓸 때 **다운로드 후 적용**을 누르면 Depth Anything V2 Small 모델(약 25MB)을 기기에 저장해요. Apple Vision을 쓸 수 없을 때도 이 모델을 사용해요. **원형**과 **틸트**는 모델 없이 쓸 수 있어요. |

## CLI와 MCP

`init`은 지정한 폴더와 그 안의 `photos/`에서 사진을 찾아요. 사진을 추가하면 `init`을 다시 실행하세요. 4310 포트를 이미 쓰고 있다면 `studio` 명령에 `--port 0`을 붙이세요.

[빠른 시작](#빠른-시작)에서 만든 샘플 폴더로 실습하려면 저장소 루트에서 터미널을 하나 더 여세요. 프리셋을 복사하는 `add`는 한 번만 실행하세요.

```bash
node packages/cli/dist/bin.js doctor --cwd ./demo-photos --json
node packages/cli/dist/bin.js analyze food.jpg --cwd ./demo-photos --locale ko --json
node packages/cli/dist/bin.js catalog --json
node packages/cli/dist/bin.js add food-appetizing-warm --cwd ./demo-photos
node packages/cli/dist/bin.js export food.jpg cafe.jpg --cwd ./demo-photos \
  --recipe .lookroom/presets/food-appetizing-warm.json \
  --sync-exposure --target naver-blog --width 1200 --out export
```

`demo-photos/export/`에 JPEG 두 장이 생겨요. `convert`로 Lightroom `.xmp`에서 지원하는 보정값이나 `.cube` LUT를 레시피로 가져오거나 다시 내보낼 수 있어요. LUT에는 색 변환만 담겨요.

```bash
node packages/cli/dist/bin.js convert --cwd ./demo-photos --from recipe --to xmp \
  --in .lookroom/presets/food-appetizing-warm.json --out food.xmp
```

에이전트에게 진단부터 보정안 비교까지 맡기려면 [Lookroom 스킬](./skills/lookroom/SKILL.md)을 읽어 달라고 하세요. `mcpServers` 형식의 JSON 설정을 쓰는 클라이언트라면 아래 두 경로를 빌드한 CLI와 초기화한 사진 폴더의 절대 경로로 바꾸세요.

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
<summary>MCP 도구 8개 보기</summary>

| 작업 | 도구 |
| --- | --- |
| 사진 분석과 프리셋 검색 | `analyze_photo`, `search_presets` |
| 보정안 3~6개 생성과 비교용 PNG 만들기 | `generate_variants`, `render_compare_sheet` |
| 레시피 적용과 스튜디오 열기 | `apply_recipe`, `open_studio` |
| 스튜디오 변경 사항 확인과 사진 내보내기 | `get_studio_changes`, `export_photos` |

</details>

## 개발과 문서

저장소 루트에서 `pnpm typecheck`와 `pnpm test`를 실행하세요. 브라우저 색상 일치 테스트까지 돌리려면 Chrome을 설치하거나 `CHROME_PATH`에 Chromium 실행 파일 경로를 지정하세요.

[기술 구조](./docs/ARCHITECTURE.md) · [제품 기획서](./docs/PRD.md) · [화면 설계](./docs/UX_UI_SPEC.md) · [로드맵](./docs/ROADMAP.md) · [MIT 라이선스](./LICENSE)
