# 두레 Dure 설계 v1.3 (구 에이전트데스크)

- 작성: 2026-11-20
- 기준: `docs/PRD.md` v1.1
- 상태: 1단계 **승인됨·완료**, 2단계 설계(12장) **승인됨·완료**. 3단계 설계(13장) **승인됨·완료** (2026-11-20, S3 실제 시험은 나중)
- 범위: 전체 구조 + **1단계(한 에이전트를 보기 좋게)** 상세. 2·3단계는 구조만 잡아 두고 그 단계 시작 때 보강

## 1. 한눈에 보기

```
브라우저 (127.0.0.1:8795, 시안 화면을 이어서 씀. 흔한 개발용 포트와 겹치지 않게)
   │  HTTP(정적 파일·설정)  +  WebSocket(실시간 대화)
   ▼
Node 서버 (agentdesk)
   ├─ 세션 관리: 작업 창 1개 = 세션 1개 = CLI 프로세스 1개
   ├─ 어댑터: claude / codex / acp / terminal  → 공통 이벤트로 바꿈
   ├─ 권한 판정: 위험한 일 분류 → 빨간 카드
   ├─ 저장: ~/.agentdesk (설정·대화 기록), 키체인 (API 키·메신저 토큰)
   └─ 알림: 화면 알림 신호 + 텔레그램·디스코드·슬랙·카카오톡
   │  stdin/stdout (각 CLI의 공식 기계용 모드)
   ▼
claude · codex · gemini · kimi … (사용자 컴퓨터에 설치된 공식 CLI, 사용자 로그인 그대로)
```

## 2. 기술 선택

| 항목 | 선택 | 이유 |
|---|---|---|
| 서버 언어 | Node 24 + TypeScript를 **빌드 없이** 실행 | Node 24는 `.ts` 파일의 타입을 지우고 바로 실행. 빌드 단계가 없어 가볍고, 타입 검사는 `tsc --noEmit`으로 따로 |
| 외부 패키지 | `ws`(WebSocket) 1개로 시작 | 의존성이 적을수록 보안 점검이 쉬움. 나머지는 Node 기본 기능 |
| 화면 | 시안(`prototype/`)을 이어서, 빌드 없는 JS 모듈 | 고칠 게 많은 동안 가장 가볍게. 파일이 커지면 그때 Vite 등 검토 (**D1**) |
| 테스트 | Node 기본 `node:test` + 가짜 CLI | 토큰을 쓰지 않고 화면·서버를 시험 (8장) |
| 실행 | `npx agentdesk` 또는 `./run.sh` → 서버 켜고 브라우저 열기 | 비개발자는 명령 한 줄 또는 더블클릭 |

## 3. 폴더 구조

```
에이전트데스크/
  package.json            의존성: ws  /  개발용: typescript
  run.sh                  서버 켜고 브라우저 열기
  bin/agentdesk.ts        시작점: 포트·토큰 정하고 서버 실행
  server/
    main.ts               HTTP + WebSocket 연결
    auth.ts               접속 토큰, Origin 확인
    store.ts              ~/.agentdesk 읽기·쓰기
    secrets.ts            키체인 (macOS `security` 명령)
    folders.ts            작업 폴더 만들기·고르기 (홈 아래만)
    agents/
      discover.ts         PATH에서 설치된 에이전트 찾기, 버전 확인
      registry.ts         알려진 에이전트 목록 + 직접 추가한 것
    adapters/
      types.ts            공통 이벤트 정의 (4장)
      claude.ts           1단계
      codex.ts            2단계
      acp.ts              2단계 (Gemini CLI, Kimi CLI 등)
      terminal.ts         2단계
    sessions.ts           세션 만들기·보내기·멈추기·다시 붙기
    permissions.ts        위험한 일 분류 (6장)
    blocks.ts             시각 설명 블록 규칙 (7장)
    notify/
      index.ts            언제 알릴지 판단
      telegram.ts  discord.ts  slack.ts      2단계
      kakao.ts                               3단계
  web/                    prototype/을 옮겨서 가짜 데이터 → 서버 연결로 바꿈
    index.html  style.css
    js/ app.js  api.js(WebSocket)  render.js(블록)  panes.js  settings.js  notify.js
  test/
    fake-agents/fake-claude.ts   stream-json을 흉내 내는 가짜 CLI
    *.test.ts
  docs/  PRD.md  DESIGN.md  보고서/
```

## 4. 어댑터와 공통 이벤트

에이전트마다 말하는 방식이 달라서, 어댑터가 모두 같은 이벤트로 바꿔 화면에 보낸다.

```ts
// server/adapters/types.ts (초안)
type AgentEvent =
  | { type: "text"; delta: string }                       // 글이 흘러나옴
  | { type: "block"; block: Block }                        // 흐름도·막대 등 (7장)
  | { type: "tool"; name: string; summary: string }        // "파일 읽는 중" 같은 진행 표시
  | { type: "files"; changed: { path: string; change: string }[] }
  | { type: "permission"; id: string; title: string; plain: string; raw: string; danger: boolean }
  | { type: "status"; status: "working" | "waiting" | "done" | "idle" | "error"; message?: string }
  | { type: "usage"; inputTokens: number; outputTokens: number };

interface Adapter {
  start(opts: { cwd: string; auth: "sub" | "api"; resumeId?: string; instructions: string }): Promise<void>;
  send(text: string): void;
  answerPermission(id: string, allow: boolean, always?: boolean): void;
  stop(): Promise<void>;
  on(listener: (e: AgentEvent) => void): void;
}
```

### 4.1 Claude Code (1단계, 전용 연결) — S1에서 확인 완료

실행 명령 (2026-11-20, Claude Code 2.1.329로 실제 시험):

```
claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
       --permission-prompts host --permission-prompt-tool stdio
       --permission-mode manual --strict-mcp-config --setting-sources project,local
       --append-system-prompt "<공통 지시 + 블록 규칙>"   [--resume <세션id>]  [--model <모델>]
cwd = 작업 폴더
```

| 옵션 | 왜 필요한가 (S1에서 확인) |
|---|---|
| `--permission-prompt-tool stdio` | 이것이 없으면 권한 질문이 우리에게 오지 않고 **자동 거부**됨 |
| `--permission-mode <고른 방식>` | 이 컴퓨터의 Claude 설정이 `auto`(자동 허용)여서, 지정하지 않으면 **묻지 않고 파일을 만듦**. 그래서 항상 명시한다. 값은 **사용자가 에이전트마다 설정에서 고른다** (아래 표) |
| `--setting-sources project,local` | 사용자 전역 설정의 자동 허용 규칙(`git push` 허용 등)이 권한 카드를 건너뛰지 않게. "이 컴퓨터의 설정 따르기"를 고르면 이 옵션을 빼고 `--permission-mode`도 주지 않는다 |

권한 방식 (2026-11-20 사용자 결정: 고정하지 않고 고르게. 기본은 "매번 묻기"):

| 화면의 이름 | Claude | Codex (2단계에 확인) | Gemini CLI |
|---|---|---|---|
| 매번 묻기 (기본) | `--permission-mode manual` | 승인 정책: 매번 | `--approval-mode default` |
| 파일 수정은 알아서 | `--permission-mode acceptEdits` | 작업 폴더 쓰기 허용 + 명령은 묻기 | `--approval-mode auto_edit` |
| 알아서 판단 | `--permission-mode auto` | 자동 검토 승인 | 해당 없음 → "파일 수정은 알아서"로 |
| 계획만 세우기 | `--permission-mode plan` | 읽기 전용 샌드박스 | `--approval-mode plan` |
| 이 컴퓨터의 설정 따르기 | 두 옵션 모두 빼고 실행 | 사용자 `config.toml` 그대로 | 옵션 없이 실행 |

- 모든 것을 묻지 않고 허용하는 방식(`bypassPermissions`, `yolo`)은 목록에 넣지 않는다 (비개발자 대상)
- 6장의 위험 분류는 에이전트가 **물어 온 일**에만 적용된다. "알아서 판단"·"이 컴퓨터의 설정 따르기"처럼 묻지 않고 하는 방식에서는 우리 화면이 막을 수 없으므로, 설정 화면의 설명 글에 그렇게 적고 주의 색으로 표시한다
| `--strict-mcp-config` | 이 컴퓨터에 설정된 MCP 도구를 모두 불러와 두 번째 차례에 도구가 **316개**로 늘어남. 막으면 첫 차례 캐시 생성 토큰이 약 2.6만 → 0.77만으로 줄어듦 |

주고받는 모양:
- 보내기(stdin): `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"…"}]}}` 한 줄. 같은 프로세스에 계속 보내면 대화가 이어짐
- 글: `stream_event` 안의 `content_block_delta`로 조금씩 옴 → `text` 이벤트
- 도구 사용: `assistant` 메시지의 `tool_use` → `tool` 이벤트, 결과는 `user` 메시지의 `tool_result`
- 권한 질문: `{"type":"control_request","request_id":…,"request":{"subtype":"can_use_tool","tool_name":"Bash","input":{…}}}`
- 권한 답: `{"type":"control_response","response":{"subtype":"success","request_id":…,"response":{"behavior":"allow","updatedInput":{…}}}}`. 거부는 `{"behavior":"deny","message":"…"}` → Claude가 멈추고 사용자에게 알림 (확인함)
- 한 차례 끝: `{"type":"result","subtype":"success","usage":{…},"session_id":…}` → `usage`·`status: done`
- 다시 열기: 새 프로세스에 `--resume <세션id>` → 같은 세션 id로 앞 대화를 기억 (확인함)
- 시험 기록: `test/fixtures/s1-claude-permission.json`, `s1-claude-deny-resume.json` → 가짜 CLI가 이것을 재생

- 로그인: 구독이면 그대로 실행, API 키면 키체인에서 꺼내 `ANTHROPIC_API_KEY` 환경 변수로만 넘김
- 참고: `--setting-sources`로 사용자 설정을 빼도 로그인은 그대로 됨 (S1이 구독 로그인으로 돌았음, `apiKeySource: none`)

### 4.2 Codex (2단계) → 12.2
- `codex app-server`(JSON-RPC, 실험 기능). 프로토콜은 설치된 Codex의 `codex app-server generate-json-schema`로 **공식 스키마를 직접 뽑아** 맞춘다 (남이 만든 래퍼 없음)
- 실험 기능이 바뀌면 `codex exec --json` + `codex exec resume`으로 대체

### 4.3 ACP (2단계) → 12.3
- `gemini --acp`, `kimi`(ACP 모드) 등. JSON-RPC over stdio
- 필요한 메서드만 직접 구현 (세션 만들기, 프롬프트 보내기, 업데이트 받기, 권한 요청 답하기). 공식 명세를 보고 작성

### 4.4 터미널 화면 (2단계) → 12.9 D2-1
- 그 밖의 CLI. 가상 터미널이 필요해서 `node-pty`(설치 시 컴파일 필요) + xterm.js를 쓴다. 무거워서 2단계에 다시 판단

## 5. 서버 ↔ 화면 약속

### 5.1 HTTP
| 경로 | 하는 일 |
|---|---|
| `GET /` | 화면 파일 |
| `GET /api/agents` | 찾은 에이전트 + 직접 추가한 것 |
| `GET /api/folders?path=` | 홈 아래 폴더 목록 (폴더 고르기) |
| `POST /api/folders` | 새 작업 폴더 만들기 (기본 `~/에이전트작업/이름`) |
| `GET/PUT /api/settings` | 설정 (theme.json과 같은 모양) |
| `PUT /api/secrets/:name` | API 키·메신저 토큰 저장 (키체인). 읽기 API는 없음 |

### 5.2 WebSocket `/ws`
- 화면 → 서버: `open`(창 열기), `send`(보내기), `permission`(허용/거부), `close`, `resume`
- 서버 → 화면: `{ paneId, event: AgentEvent }`
- 브라우저를 닫았다 열어도 세션은 서버에 살아 있고, 다시 붙으면 기록을 이어 받는다

### 5.3 접속 보호
- 서버는 `127.0.0.1`에만 연다
- 켤 때마다 임의 토큰을 만들어 브라우저 주소에 한 번 실어 보내고, 모든 요청에서 확인
- `Origin` 헤더가 우리 주소가 아니면 거절 (다른 웹사이트가 내 서버를 부르지 못하게)

## 6. 권한 판정

에이전트가 권한을 물으면 서버가 먼저 분류하고 쉬운 말로 바꾼다.

| 분류 | 예 | 카드 |
|---|---|---|
| 위험 | 파일 삭제(`rm`, 삭제 도구), 작업 폴더 밖 쓰기, `git push`, `curl … \| sh`, 인터넷으로 파일 보내기 | 빨간 카드, "항상 허용" 없음 |
| 주의 | 패키지 설치(`npm install` 등), 폴더 안 파일 여러 개 바꾸기 | 노란 카드, "이 폴더에서는 항상 허용" 있음 |
| 보통 | 폴더 안 파일 읽기·만들기 | 설정에 따라 자동 허용 가능 |

- 쉬운 설명은 **규칙 표로 만든다**(모델을 다시 부르지 않음 → 토큰 0). 규칙에 없는 명령은 "알 수 없는 명령이에요" + 원래 명령을 보여 줌
- "항상 허용"은 폴더별로 `~/.agentdesk/allow.json`에 저장, 설정에서 지울 수 있음

## 7. 시각 설명 블록

- 에이전트에게 주는 규칙(짧게, 수백 토큰 이내): "단계는 ` ```agentdesk-flow `, 숫자 비교는 ` ```agentdesk-bars ` 코드 블록에 JSON으로"
- 화면은 마크다운 안의 `agentdesk-*` 코드 블록을 찾아 부품으로 그림. JSON이 깨졌으면 그냥 코드로 보여 줌
- 부품: `flow`, `bars`, `table`, `files`, `handoff` + Mermaid는 3단계 전에 판단(라이브러리가 큼)
- "설명 수준 = 글만"이면 규칙을 아예 넣지 않음 → 토큰이 늘지 않음

## 8. 테스트

| 종류 | 무엇을 | 토큰 |
|---|---|---|
| 단위 | 권한 분류 규칙, 블록 찾기, 접속 토큰·Origin 확인, 폴더가 홈 밖으로 못 나가는지 | 0 |
| 가짜 CLI | `fake-claude.ts`가 stream-json을 흉내 냄 → 서버·화면 전체 흐름(글 흐름, 권한 카드, 끝남 알림) | 0 |
| 실제 CLI | 첫 시험 S1과, 단계가 끝날 때 짧은 요청 몇 번 | 조금 |
| 화면 | 4개 폭(1440·1024·768·390) 넘침·잘림 검사 + 어두운 테마 (시안 때와 같은 방법) | 0 |

## 9. 1단계 진행 순서

| 순서 | 할 일 | 확인 |
|---|---|---|
| **S1 첫 시험 ✓** | Claude stream-json으로 짧은 요청 1~2번: 글 흐름, 권한 질문 받는 방법(4.1의 가/나), 사용량, 이어 가기 | 받은 JSON을 `test/fixtures/`에 저장 → 가짜 CLI가 그대로 재생 |
| M0 뼈대 ✓ | `package.json`, `run.sh`, 서버 켜기, 접속 토큰, 화면 띄우기 | 브라우저가 열리고 토큰 없는 접속은 거절 |
| M1 에이전트·폴더 ✓ | 에이전트 찾기, 직접 추가, 폴더 만들기·고르기 | 단위 테스트 + 화면에서 실제 폴더 생성 |
| M2 대화 ✓ | Claude 어댑터, 글 흐름, 블록 그리기, 사용량 | 가짜 CLI로 전체 흐름, 실제 Claude 1번 |
| M3 권한 ✓ | 권한 카드, 분류 규칙, 항상 허용 | 위험/주의/보통 예시 각각 |
| M4 설정·알림 ✓ | 설정 저장·공유, API 키(키체인), 화면 알림·브라우저 알림 | 설정 파일 왕복, 다른 탭에 있을 때 알림 |
| M5 마무리 ✓ | 4개 폭 검사, 대화 기록 다시 열기(`~/.agentdesk/sessions/`, 쉬는 창은 말을 보내면 `--resume`), 못 한 권한 질문은 취소 표시, 묶음 구성 저장, 보고서 | 검사 0건 |

## 10. 2·3단계 구조 메모

- **여러 에이전트(2단계)**: 어댑터만 늘리면 세션·화면은 그대로
- **메신저(2·3단계)**: 서버가 보낸다(브라우저를 닫아도 알림이 가도록). 텔레그램 `sendMessage`, 디스코드·슬랙 웹훅은 HTTP 요청 1번. 카카오톡은 사용자가 카카오 개발자 앱을 만들고 로그인(OAuth)하는 과정이 필요해서 설정 안내 화면을 따로 만든다
- **묶음(3단계)**: 서버 안에 MCP 메시지함을 두고 묶인 세션에만 붙인다 (Claude `--mcp-config`, Codex `-c mcp_servers…`, ACP 세션 설정). 대화 공유는 다른 창의 대화를 짧게 요약해 다음 요청 앞에 붙인다

## 11. 결정 기록

- D1 화면 기술: **빌드 없는 JS** (시안을 이어서) — 2026-11-20 사용자 결정
- S1 첫 시험: 허락받아 실행, 4.1에 결과 반영 (haiku 모델로 3번 실행)
- 기본 작업 폴더 `~/에이전트작업`: 설정에서 바꿀 수 있게 하고 일단 이대로
- M5 이어 가기: 창 기록은 창마다 파일 하나(0600), 흘러온 글 조각은 저장할 때 합침, 0.5초에 한 번만 저장. 서버가 꺼질 때 답 못 한 권한 질문은 되살릴 수 없어(프로세스가 끝남) "취소됨"으로 표시. 묶음 구성은 화면 설정(`layout`)에 함께 저장 — 2026-11-20
- 화면 정리(1단계 뒤, 사용자 요청 "글자·버튼이 많아 정신없다"): 화면마다 한 가지 질문 원칙(design-taste-frontend app-screens). 테마 버튼·목록/카드 전환·카드 ⋮·+·별표·1/2/3열·실제 없는 미리보기·가짜 메신저 연결 버튼 제거. 같은 권한 질문은 보고 있는 창에만. 묶음 조작은 "묶음 설정" 하나로. 설정은 탭 4개 + 고급은 접기. 공통 지시는 설정 "지시와 설명"으로 옮기고 설정에 저장(S.rules). 지금 대화할 수 없는 에이전트(1단계: Claude 외)는 고르지 못하게 하고 한 줄로 알림 — 2026-11-20

## 12. 2단계 설계 (v1.1, 승인됨 2026-11-20)

2단계 목표: **Codex·Gemini·Kimi 등 다른 에이전트와도 Claude처럼 대화**하고, **창을 닫아 둬도 메신저로 알림**을 받는다.
화면은 1단계 정리본 그대로 두고, 에이전트를 고를 수 있게만 연다(지금은 Claude만 고를 수 있음).

### 12.1 2026-11-20 이 맥에서 확인한 것 (모델 호출 없이)

| 에이전트 | 연결 | 확인한 것 |
|---|---|---|
| Codex 0.163.0 | `codex app-server` (JSON-RPC, stdio) | `codex app-server generate-json-schema`로 공식 스키마 생성: 요청 105종·서버가 묻는 요청 10종·알림 85종. 쓸 것만 직접 구현 |
| Gemini CLI 0.66.0 | `gemini --acp` (ACP, JSON-RPC, stdio) | `--approval-mode default·auto_edit·plan` 지원(yolo는 안 씀), `-m` 모델 |
| Kimi·OpenCode·직접 추가 | ACP | 이 맥에는 없음. Gemini와 같은 ACP 코드로 붙고, 설치하면 바로 쓸 수 있게 |

### 12.1a S2 첫 시험 결과 (2026-11-20, 실제 호출)

| 확인 | Codex 0.163 (`codex app-server`) | Gemini 쪽 (`agy acp`, Antigravity 1.5.8) |
|---|---|---|
| 글 흐름 | `item/agentMessage/delta` ✓ | `session/update` `agent_message_chunk` ✓ |
| 권한 질문·답 | `item/commandExecution/requestApproval` → `accept`/`decline` ✓ (요청 id가 0부터, 숫자) | `session/request_permission` → `allow`/`deny` 선택지 ✓ (요청 id가 **문자열**) |
| 파일 만들기 | 허용 → 생성 ✓ | 허용 → 생성 ✓ |
| 사용량 | `thread/tokenUsage/updated` (last·total) | `session/prompt` 응답의 `usage` |
| 이어 가기 | 새 프로세스 `thread/resume` ✓ ("hello.txt" 기억) | `session/load` ✓, **지난 대화를 전부 다시 보내 줌 → 어댑터가 load 끝날 때까지 버린다** |
| 기록 | `test/fixtures/s2-codex-run.json`, `s2-codex-resume.json` | `test/fixtures/s2-acp-run.json`, `s2-acp-resume.json` (개인 정보·경로 지움) |

S2에서 바뀐 결정:
- **Gemini CLI(`gemini --acp`)는 Google 개인 로그인을 더 이상 받지 않음** ("Antigravity로 옮기세요" 오류). 이 맥의 Gemini는 **Antigravity CLI `agy acp`**로 연결한다. `gemini --acp`는 API 키를 쓰는 사람을 위해 목록에 남긴다
- `agy acp`는 ACP 표준 **모드 4개**(default·accept-edits·auto·plan)를 `session/new` 결과로 알려 줌 → `session/set_mode`로 우리 권한 방식과 1:1로 맞춤. 모델은 `session/set_model`
- **Codex 모델**: 사용자 `config.toml`의 모델이 요금제에 따라 거부될 수 있음 → 사용자가 고르지 않으면 `model/list`의 기본 모델(`isDefault`)을 쓴다
- **Codex MCP 끄기**: 사용자 MCP·플러그인이 그대로 켜짐(Claude의 316개 도구 문제와 같음). `-c mcp_servers.x.enabled=false`는 설정이 깨져 실행 실패, `config: {mcp_servers:{}}`는 효과 없음. → `config/read`로 서버 이름을 읽어 `thread/start`의 `config`에 `{mcp_servers:{이름:{enabled:false}}, features:{apps:false, plugins:false}}` → **MCP 0개** 확인. ("이 컴퓨터의 설정 따르기"에서는 끄지 않음)
- **Codex 권한 표 수정**: `untrusted + read-only`는 파일을 만들 때 묻지 않고 "읽기 전용이라 못 해요"로 끝남 → "매번 묻기"는 `on-request + read-only`(읽기는 그냥, 쓰기는 모두 물음, 확인함)

### 12.2 Codex 어댑터 (`server/adapters/codex.ts`)

- 실행: `codex app-server` 하나를 창마다 띄움 (프로세스 1개 = 창 1개, Claude와 같음)
- 순서: `initialize` → `initialized` → `thread/start {cwd, approvalPolicy, sandbox, developerInstructions(공통 지시+블록 규칙), model?}` → 말할 때마다 `turn/start {threadId, input:[{type:"text",text}]}`
- 받기 → 공통 이벤트

| Codex가 보내는 것 | 공통 이벤트 |
|---|---|
| `thread/started` | `session` (threadId를 이어 가기용으로 저장) |
| `item/agentMessage/delta` | `text` |
| `item/started` (명령 실행·파일 바꾸기) | `tool` ("명령 실행 중: …", "파일 고치는 중: …") |
| `item/commandExecution/requestApproval` | `permission` (명령 → Bash처럼 분류) |
| `item/fileChange/requestApproval` | `permission` (파일 → Write/Edit처럼 분류) |
| `thread/tokenUsage/updated` | `usage` |
| `turn/completed` | `status: done` |
| `error` | `status: error` |

- 답: 허용 `accept`, 거부 `decline`. "항상 허용"은 우리 규칙(6장)으로 처리하고 Codex의 `acceptForSession`은 쓰지 않음 (규칙을 한 곳에서 관리)
- 이어 가기: 쉬던 창에 말하면 `thread/resume {threadId}`
- 로그인: 구독(ChatGPT 로그인)이면 그대로, API 키면 키체인 → `OPENAI_API_KEY`

### 12.3 ACP 어댑터 (`server/adapters/acp.ts`, Gemini·Kimi·OpenCode·직접 추가)

- 순서: `initialize {protocolVersion:1, clientCapabilities:{fs 읽기·쓰기 false, terminal false}}` → `session/new {cwd, mcpServers:[]}` → 말할 때마다 `session/prompt {sessionId, prompt:[{type:"text",text}]}`
  - 파일·터미널 능력을 **주지 않는다**: 에이전트가 우리 서버를 통해 파일을 만지지 않고, 자기 권한 질문으로 묻게 한다
- 받기: `session/update`의 `agent_message_chunk` → `text`, `tool_call`·`tool_call_update` → `tool`, `plan` → **흐름도 블록**(모델이 따로 쓰지 않아도 그림이 나옴, 토큰 0)
- 권한: `session/request_permission` → `permission`. 답은 받은 선택지 중 `allow_once` / `reject_once`의 id. "항상 허용"은 Codex와 같이 우리 규칙으로
- 공통 지시: ACP에는 시스템 지시 자리가 없어서 **첫 말 앞에 한 번만** 붙임 (블록 규칙 포함 약 300토큰, 한 번)
- 이어 가기: 에이전트가 `loadSession`을 지원하면 `session/load`, 아니면 "새 대화로 시작해요" 표시
- 실행 옵션: Gemini는 `--acp --approval-mode <방식>` (+ `-m`), 다른 ACP 에이전트는 등록할 때 적은 명령 그대로

### 12.4 권한 방식 표 (4.1 표의 빈칸 확정)

| 화면의 이름 | Codex (`approvalPolicy` + `sandbox`) | ACP (`session/set_mode`, agy 기준. 모드가 없는 에이전트는 그 에이전트 기본) |
|---|---|---|
| 매번 묻기 (기본) | `on-request` + `read-only` (읽기는 그냥, 쓰기는 모두 물음 — S2 확인) | `default` 모드 |
| 파일 수정은 알아서 | `untrusted` + `workspace-write` | `accept-edits` 모드 |
| 알아서 판단 | `on-request` + `workspace-write` | `auto` 모드 |
| 계획만 세우기 | `never` + `read-only` | `plan` 모드 |
| 이 컴퓨터의 설정 따르기 | 둘 다 안 줌 (`~/.codex/config.toml`) | 옵션 없이 |

`danger-full-access`, `yolo`는 쓰지 않는다.

### 12.5 메신저 알림 (`server/notify/`)

- **서버가 보낸다**: 브라우저를 닫아도 "끝났어요"·"확인이 필요해요"가 간다
- 텔레그램: 봇 토큰 → 사용자가 봇에게 아무 말이나 한 번 보내면 `getUpdates`로 내 대화방 번호를 찾아 저장 → `sendMessage`
- 디스코드·슬랙: 웹훅 주소 하나
- 토큰·웹훅 주소는 **키체인에만** (`msg:telegram` 등). 화면에는 "저장돼 있어요"만
- 나가는 주소는 이 셋만 허용: `api.telegram.org`, `discord.com/api/webhooks/…`, `hooks.slack.com/…` (다른 주소면 저장 거부)
- 보내는 내용 기본값: "에이전트작업 폴더의 Codex가 일을 끝냈어요" 수준. 대화 내용은 "짧은 요약 포함"을 켤 때만
- 설정 → 알림 탭에 "연결하기"(안내 3단계) + "시험으로 보내기" 버튼
- 카카오톡은 PRD대로 3단계

### 12.6 화면에서 바뀌는 것

- 에이전트를 고를 수 있는지는 서버가 알려 줌 (`talk: true`) → 새 작업 창에서 Codex·Gemini 선택 가능
- 다른 에이전트도 권한 카드·자세히·항상 허용이 같은 모양
- 설정 → 알림: 메신저 3개 줄 (연결 안 됨 / 연결됨, 시험으로 보내기)
- 새 버튼은 이것뿐. 1단계 정리 원칙(화면마다 한 가지) 유지

### 12.7 시험

- 가짜 CLI 2개 추가: `fake-codex.ts`(app-server JSON-RPC 흉내), `fake-acp.ts`(ACP 흉내). S2에서 받은 실제 메시지를 `test/fixtures/`에 저장해 그대로 재생
- 메신저: 가짜 HTTP 서버로 요청 모양만 확인 (실제 전송은 사용자 계정으로 한 번)
- 실제 CLI는 S2와 각 단계 끝에 짧게

### 12.8 진행 순서

| 순서 | 할 일 | 확인 |
|---|---|---|
| **S2 첫 시험 ✓** | Codex·Gemini에 짧은 요청 1~2번씩: 글 흐름, 권한 질문(명령·파일), 이어 가기 | 받은 JSON 저장 → 가짜 CLI가 재생 |
| N1 공통 ✓ | 어댑터를 연결 방식으로 고르기, `talk` 표시, 세션 저장에 에이전트별 이어 가기 번호 | 기존 시험 54개 유지 |
| N2 Codex ✓ | `codex.ts` + 가짜 Codex + 권한 분류 연결 | 가짜로 전체 흐름, 실제 1번 |
| N3 ACP ✓ | `acp.ts` + 가짜 ACP, plan → 흐름도 | 가짜로 전체 흐름, 실제 Gemini 1번 |
| N4 메신저 ✓ (실제 전송은 사용자 계정으로 확인 필요) | 텔레그램·디스코드·슬랙, 키체인, 주소 허용 목록, 시험 보내기 | 가짜 서버 시험 + 사용자 계정으로 1번 |
| N5 마무리 ✓ | 4개 폭 × 화면, 세 에이전트 한 화면에, 보고서 | 검사 0건 |

### 12.9 결정이 필요한 것

- **D2-1 터미널 화면(그 밖의 CLI)** → **결정: 2단계에서 뺌** (2026-11-20): `node-pty`는 설치할 때 컴파일이 필요해 무겁고(가볍게 시작 원칙과 충돌), ACP를 지원하지 않는 CLI에만 필요하다. → **추천: 2단계에서 빼고 나중에 필요할 때**
- **D2-2 S2 실제 시험 허락** → **허락** (2026-11-20): Codex·Gemini 구독으로 짧은 요청 몇 번 (각각 몇천 토큰 수준)
- **D2-3 PRD 2단계 목록 정리** → **고침** (PRD v1.3): "1·2·3열 배치·보기 탭"은 화면 정리 때 사용자 요청으로 뺐고(자동 배치·왼쪽 목록으로 대신), "확인 필요한 일 모아 보기"는 이미 오른쪽 소식에 있음 → PRD에서 2단계 목록을 위 12장 범위로 고침

### 12.10 2단계 결과 (2026-11-20)

- 새 파일: `server/adapters/{jsonrpc,codex,acp}.ts`, `server/notify.ts`, 가짜 CLI `test/fake-agents/{fake-codex,fake-acp}.ts`, 시험 `test/n2n3.test.ts`·`test/n4.test.ts` → **시험 70개 통과**
- 실제 확인: 우리 서버로 Codex(`gpt-6-luna`)·Antigravity 각각 "hello.txt 만들기" → 권한 카드 → 허용 → 파일 생성 → 끝남 (Codex 11.9초, Antigravity 20.3초)
- 에이전트 목록에 **Gemini (Antigravity) `agy acp`** 추가, 서버가 `talk`(대화 가능)를 알려 줌. Kimi·OpenCode의 ACP 실행 인자(`acp`)는 이 맥에 없어 확인 전
- Codex는 파일을 셸 명령(`printf … > 파일`)으로 만들어서, 권한 분류에 "`파일` 파일에 써도 될까요?" 제목 추가
- 메신저: 연결·시험 보내기·끊기, 일이 끝나면/확인이 필요하면/문제가 생기면 연결된 곳 모두에 사실만. 같은 상태는 한 번만. 실제 텔레그램·디스코드·슬랙 전송은 사용자 계정이 필요해 **아직 확인하지 못함**
- 화면: 새 작업 창에서 Codex·Gemini 선택, 설정 → 알림에 메신저 3줄(안내 2~3단계), 대화상자 안에서도 알림 글이 보이게, 링크 `[이름](file://…)`은 이름만
- 4개 폭 × 9개 화면 검사 0건

## 13. 3단계 설계 (v1.2, 승인됨 2026-11-20)

3단계 목표: **묶은 창의 에이전트들이 실제로 같이 일한다.** 지금은 묶음이 화면에만 있다(역할·방식이 에이전트에게 전해지지 않고, 다른 창의 대화도 에이전트는 모름). 이를 서버로 옮겨 실제로 지키게 한다. 그리고 카카오톡 알림.

### 13.1 지금 상태 (2단계 끝)

| 기능 | 화면 | 에이전트에게 실제로 |
|---|---|---|
| ⌘+클릭 묶기·빼기·풀기·이름 | ✓ | — (묶음은 브라우저 설정에만 저장) |
| 역할 분담(만들기 담당만 고침) | 표시만 | ✗ 검토 담당도 파일을 고칠 수 있음 |
| 같이(같은 폴더 차례 지키기) | "차례 기다리는 중" 표시만 | ✗ 동시에 고칠 수 있음 |
| 대화 공유 | 다른 창에 "내가 ○○에게 한 말" 표시 | ✗ 에이전트는 모름 |
| 묶음 전체에 부탁 | 모든 창에 같은 말 | 모두가 동시에 같은 일을 함 (역할 무시) |
| 주고받기(보냄/받음 카드) | 예시 화면에만 | ✗ |

### 13.2 묶음을 서버로

- 묶음 구성(이름·방식·만들기 담당·창 목록·자동 넘기기)을 서버가 갖는다: `~/.agentdesk/groups.json` (0600). 브라우저 설정의 `layout`은 처음 한 번 옮기고 쓰지 않음
- WebSocket에 `group` 메시지 추가: 화면이 묶기·빼기·풀기·방식 바꾸기를 보내면 서버가 저장하고 모든 화면에 알린다. `snapshot`에 묶음도 함께

### 13.3 역할을 실제로 지키기 (역할 분담)

- **검토 담당은 "계획만 세우기" 권한으로 실행**한다 → Claude `plan`, Codex `never + read-only`(샌드박스가 막음), ACP `plan` 모드. 읽기만 되고 고칠 수 없다
- 역할이 바뀌면(만들기 담당 변경·방식 변경·묶기/풀기) 그 창이 쉬고 있을 때 같은 대화로 다시 실행(이어 가기). 일하는 중이면 끝난 뒤에
- 만들기 담당과 혼자 작업 창은 사용자가 고른 권한 방식 그대로

### 13.4 같이 (같은 폴더 차례)

- "같이" 방식에서 같은 폴더를 쓰는 창들은 **한 번에 하나만 일한다**. 다른 창에 보낸 말은 줄을 서고, 앞 창이 끝나면 자동으로 보낸다. 화면에는 "차례 기다리는 중 (앞에 1개)"

### 13.5 대화 공유 (토큰 아끼며)

- 묶음 안 창에 말을 보낼 때, 그 창이 마지막으로 일한 뒤 **다른 창에서 있었던 일의 짧은 요약**을 앞에 붙인다
  - 요약 = 모델을 다시 부르지 않고 서버가 기록에서 뽑음: 사용자가 한 말, 바뀐 파일 이름, 마지막 답의 앞부분
  - 상한: 창 하나당 600자, 전체 1,500자 (약 500~700토큰)
- 붙인 요약은 화면에 "다른 창 소식을 같이 보냈어요 (펼쳐 보기)"로 작게

### 13.6 주고받기 (DESIGN 10장의 MCP 메시지함 대신 서버가 순서대로 넘김)

- **묶음 전체에 부탁 (역할 분담)**: 만들기 담당에게만 일을 보낸다. 검토 담당 창에는 "만들기 담당이 끝나면 검토해요"
- **만들기 담당이 끝나면 → 검토 담당에게 자동으로 넘김**: "○○가 끝냈어요. 바뀐 파일: … 검토해 주세요" + 요약. 카드: "Codex에게 보냄 / Claude에게서 받음"
- **검토 결과**: 검토 담당은 답 끝에 짧은 명세를 쓴다 (블록 규칙에 추가, 토큰 수십 개)
  ```agentdesk-review
  {"ok": false, "fixes": ["로그인 실패 메시지가 영어예요", "버튼 색이 규칙과 달라요"]}
  ```
  - 화면은 ✓ 좋아요 / 고칠 것 목록 카드로 그린다
  - 고칠 것이 있으면 만들기 담당에게 자동으로 다시 넘긴다
- **상한 (끝없이 주고받지 않게)**: 부탁 하나당 **넘기기 2번**, **토큰 15만**까지. 넘으면 멈추고 "계속할까요?" (메신저 알림도)
- 자동 넘기기는 묶음 설정에서 끌 수 있다 (끄면 "검토 맡기기" 버튼으로 직접)
- **같이 방식**: 묶음 전체 부탁은 모두에게 가고, 같은 폴더면 13.4의 차례대로

MCP 메시지함(에이전트가 스스로 서로에게 보내기)은 하지 않는다: 세 CLI 모두에 MCP 설정을 넣어야 하고(2단계에서 MCP를 끈 이유와 충돌), 언제 몇 번 주고받을지 예측하기 어려워 토큰이 커진다. 서버가 넘기면 순서·횟수·토큰을 화면이 정확히 보여 줄 수 있다.

### 13.7 폴더가 다를 때

- "○○ 폴더로 모으기": 검토 담당 창을 만들기 담당 폴더에서 **새 대화로 다시 실행**(이전 대화는 화면에 남고, 요약을 첫 말에 붙임). 실제 에이전트의 작업 폴더는 실행 중에 바꿀 수 없어서
- "각자 폴더 그대로": 검토 담당에게 만들기 담당 폴더를 읽어도 되는지 묻는다 (읽기는 "주의" 질문이 됨)

### 13.8 카카오톡 알림 (나에게 보내기)

- 공식 API: `POST https://kapi.kakao.com/v2/api/talk/memo/default/send` (카카오 로그인 + 동의항목 `talk_message`)
- 사용자가 할 일 (설정 → 알림 → 카카오톡에 3단계 안내): ① developers.kakao.com에서 앱 만들기 ② 카카오 로그인 켜고 리다이렉트 주소 `http://localhost:8795/oauth/kakao` 등록, 동의항목 "카카오톡 메시지 전송" ③ REST API 키를 붙여 넣고 "카카오 로그인"
- 서버: 로그인 주소로 보냄(`state`로 위조 방지) → 돌아온 코드로 토큰 받기 → 키체인(`msg:kakao`, `msg:kakao-refresh`) → 만료되면 리프레시 토큰으로 자동 갱신
- 나가는 주소 허용 목록에 `kauth.kakao.com`, `kapi.kakao.com` 추가
- 화면에 미리 알림: "카톡 '나와의 채팅'에 쌓여서 폰 알림이 안 울릴 수 있어요"

### 13.9 화면에서 바뀌는 것 (1단계 정리 원칙 유지)

- 검토 담당 창 머리: "검토만 · 읽기 전용"
- 주고받기 카드(보냄/받음), 검토 결과 카드(좋아요/고칠 것), 줄 선 말 "차례 기다리는 중"
- 묶음 요약 줄에 "주고받기 1/2"
- 묶음 설정에 한 줄 추가: "끝나면 검토로 자동 넘기기"
- 새 버튼은 자동 넘기기를 껐을 때의 "검토 맡기기"와 상한에 걸렸을 때의 "계속하기"뿐

### 13.10 시험

- 가짜 CLI 3종(Claude·Codex·ACP)으로 묶음 흐름 전체: 역할에 따른 권한 방식, 줄 서기, 요약 붙이기, 자동 넘기기·상한, 검토 명세 읽기
- S3 실제 시험: Claude(만들기) + Codex(검토) 묶음에 작은 부탁 1번 (각자 몇만 토큰)
- 카카오: 가짜 서버로 로그인·토큰 갱신·보내기 모양 확인, 실제는 사용자 앱으로 한 번

### 13.11 진행 순서

| 순서 | 할 일 | 확인 |
|---|---|---|
| T1 묶음 서버로 ✓ | groups.json, WS `group`, 화면 연결 | 기존 묶기 화면 그대로 동작 |
| T2 역할 지키기 ✓ | 검토 담당 = 계획만, 바뀌면 다시 실행 | 가짜 3종으로 실행 인자 확인 |
| T3 대화 공유·차례 ✓ | 요약 붙이기(상한), 같은 폴더 줄 서기 | 요약 길이·순서 시험 |
| T4 주고받기 ✓ | 묶음 부탁, 자동 넘기기, 검토 명세, 상한 | 가짜로 2번 왕복 후 멈춤 |
| S3 실제 시험 (나중에) | 실제 묶음 1번 | 사용자 허락 후 |
| T5 카카오톡 ✓ (실제 로그인·전송은 사용자 앱 필요) | OAuth·갱신·보내기 | 가짜 서버 + 사용자 앱 |
| T6 마무리 ✓ | 4개 폭, 보고서 | 검사 0건 |

### 13.12 결정이 필요한 것

- **D3-1 주고받기 방식** → **서버가 순서대로 넘김** (2026-11-20 사용자 결정)
- **D3-2 자동 넘기기** → **켜짐, 부탁 하나당 넘기기 2번·토큰 15만** (사용자 결정)
- **D3-3 S3 실제 시험** → **나중에** (사용자 결정). 이번엔 가짜 CLI로만 확인. Codex는 무료 요금제로도 동작함(S2) → 실제 시험 때 Claude + Gemini(Antigravity) 조합도 고려

### 13.13 3단계 결과 (2026-11-20)

- 새 파일: `server/groups.ts`(검사·요약·검토 명세·역할 줄, 상태 없는 계산), `test/t3.test.ts`. `sessions.ts`에 묶음 흐름, `notify.ts`에 카카오, `main.ts`에 `/oauth/kakao`
- 저장: `~/.agentdesk/groups.json`, `runs.json` (0600). 서버를 껐다 켜도 묶음·"계속하기"가 남음 (진행 중이던 것은 "멈춤"으로)
- 실제로 지키는 것: 검토 담당 = 계획만(읽기 전용)으로 다시 실행 + 고치려는 권한 질문은 자동 거절, 같이 방식 같은 폴더 줄 서기, 다른 창 소식 요약(창 600자·전체 1,500자), 자동 넘기기(만들기→검토→고칠 것→만들기)와 상한(넘기기 2번·토큰 15만, 넘으면 멈추고 메신저 알림), 폴더 모으기 = 새 대화로
- 카카오: 로그인에서 돌아올 때 SameSite=Strict 쿠키가 오지 않아 **한 번용 state(10분)로만 확인**하는 `/oauth/kakao` (아무것도 돌려주지 않고 결과 글만). 토큰·리프레시·만료는 키체인, 만료 1분 전 자동 갱신
- 시험 83개 통과(가짜 Claude 만들기 + 가짜 Codex 검토로 전체 흐름·상한·재시작 뒤 계속하기, 카카오 가짜 서버). 4개 폭 × 8개 화면 0건
- 확인 못 한 것: 실제 에이전트 묶음(S3, 사용자 결정으로 나중에), 실제 카카오 로그인·전송(사용자 개발자 앱 필요)
- 실제 사용 피드백 (2026-11-21, "왼쪽 메뉴를 눌러도 반응이 없고 UI가 이상"): 창이 없을 때 왼쪽 메뉴에 누를 것이 없었음 → 홈·새 작업 창·창 목록·(아래) 설정, ☰은 넓은 화면에서 펼쳐 고정(옆으로 밂, 기억)·좁은 화면에서 덮개. 빈 홈은 시작 3단계 안내, 창이 없으면 숫자 줄·소식판 접음. 다크 테마는 남색(#111827) → 중성(#0f0f11/#19191c). 숫자 줄의 뜻 없는 ○ 제거, 날짜는 작은 회색. Gemini CLI는 API 키를 넣기 전엔 고를 수 없게(apiOnly)
- 이름·로고 (2026-11-21 사용자 결정): **Atelier 아틀리에** (후보 Baton·Tandem·Ensemble 중). 왼쪽 위 ☰+이름 자리는 로고 하나(이젤 표시 + Atelier, 누르면 홈, 좁은 화면에서는 목록 열기). 왼쪽 아래 설정은 오른쪽 위와 겹쳐서 빼고 **메뉴 버튼**(펼쳐 두기/접기, 기억)으로. 화면 안 이름·메신저 알림 머리말도 [아틀리에]
- 이름 변경 (2026-12-02 사용자 결정): **두레 Dure**. 화면 이름·탭 제목·알림 머리말 [두레]. 임시 표시는 둥글게 둘러선 세 획(두르다·둘레에서 착안), 정식 로고는 Gemini 시안을 받아 교체

## 14. 프로젝트·대화 개편 (v1.3, 승인됨 2026-12-02)

시안: `docs/보고서/20_프로젝트_대화_시안_v2_20261202.html` (사용자 승인 "시안 괜찮아 그대로 진행"). 결정은 시안의 추천안 그대로.

### 14.1 말 바꾸기
- 작업 창 → **대화**, 묶음 → **프로젝트**. 혼자 하는 작업이라는 말은 쓰지 않음. 만들기 버튼은 "새 대화", "새 프로젝트"
- 에이전트에게 보내는 지시(역할·소식)는 그대로 둔다 (화면 말만 바꿈)

### 14.2 자료
- 묶음(Group)에 `color`(프로젝트 색 7가지 중 하나, `#rrggbb`) 추가. 대화가 1개만 남아도 프로젝트는 남는다(0개면 없어짐)
- 같이 일하기(역할·넘기기·소식 붙이기)는 **대화 2개 이상**인 프로젝트에서만. 서버 `groupOf`가 1개짜리는 없는 것으로 본다
- 대화(세션)에 `title`(60자) 추가. 열 때 받고, 저장·복원하고, `{t:"title"}`로 바꾼다. 비우면 첫 부탁 앞 20자를 화면이 이름으로 씀
- 프로젝트 하나에 폴더 하나가 기본 (새 프로젝트는 한 폴더에서 모든 대화를 연다)

### 14.3 화면
- 왼쪽 줄: 홈 / 프로젝트(프로젝트 아이콘, 프로젝트 색) / 새 프로젝트 / 대화(말풍선 아이콘, 에이전트 색) / 새 대화. 글자 표시(빵·가)는 없앰
- 대화 둘 이상을 묶으면 바로 프로젝트가 되고 안 쓴 색이 붙음
- 홈: 카드 격자 대신 프로젝트별 목록(대화, 마지막 소식, 상태, 시간)
- 새 프로젝트: 이름, 색, 폴더(Finder), 에이전트 여러 개(첫째가 Maker), 방식. 고른 수만큼 대화를 한꺼번에 연다
- 새 대화: 무슨 일인지(이름), 에이전트, 폴더, (선택) 넣을 프로젝트

### 14.4 디자인 점검 반영 (design-taste-frontend 앱 화면 규칙)
- 모서리 4단계(16/14/10~12/알약), 가만히 있는 것의 그림자 없앰, 대화 머리·카드의 에이전트 색 바탕 없앰(색은 아이콘·상태에만)
- 가운데 점(·) 연결 글 없앰, 빈 화면 번호 카드 없앰, 글자 크기 12/14/16/20
- 외부 글꼴(Google Fonts·jsDelivr) 접속 없앰: 시스템 글꼴(+설치돼 있으면 Pretendard)
- 로고는 사용자가 Gemini로 새로 만들 예정. 그때까지 이젤 선 마크

## 15. 휴대폰 연결 보안 (PRD 16.2, 승인됨 2026-12-03, 보고서 42)

### 15.1 연결 길
- 두레 본 서버는 그대로 `127.0.0.1:8795`에만 연다 (5.3 유지)
- 휴대폰 전용 입구를 따로 `127.0.0.1:8796`(비어 있지 않으면 다음 번호)에 연다. 설정 → 휴대폰 연결을 켠 동안만 열고, 끄거나 두레를 끄면 닫는다
- 휴대폰은 Tailscale Serve가 내 tailnet 안에서만 `https://<컴퓨터>.<tailnet>.ts.net` → 휴대폰 입구로 이어 준다. 진짜 HTTPS라 PWA(홈 화면 추가 · 웹 푸시)가 된다
- 같은 와이파이(사설 IP http) 방식은 넣지 않는다. Funnel(공개)이 켜져 있으면 연결을 거절한다
- 두레가 `tailscale serve`를 직접 켜고 끈다 (셸 없이 실행, 두레가 켠 설정만 지운다). 맥은 PATH의 `tailscale` 또는 `/Applications/Tailscale.app/Contents/MacOS/Tailscale`
- Tailscale 로그인 · HTTPS 인증서 켜기는 사용자가 한다. 두레는 계정 정보를 받지 않는다

### 15.2 휴대폰 입구가 받는 요청
- Host가 내 컴퓨터의 ts.net 이름일 때만. Origin이 있으면 같은 https 주소여야 한다
- Tailscale이 붙이는 `Tailscale-User-Login`이 이 맥의 Tailscale 계정과 같을 때만 (tailnet을 남과 나눠 써도 막힘)
- 본 서버의 접속 토큰(`?t=`) · 쿠키 · VS Code Bearer는 받지 않는다. 기기 열쇠만 받는다

### 15.3 짝짓기와 기기 열쇠
- 설정에서 QR을 띄운다. QR 주소의 `#` 뒤에 짝짓기 값(1회용, 5분)을 넣어 서버 기록에 남지 않게 한다
- 휴대폰과 컴퓨터에 같은 6자리 숫자가 뜨고, **컴퓨터에서** "맞아요"를 눌러야 짝이 지어진다. 틀린 시도 5번이면 그 QR은 버린다
- 짝이 지어지면 기기 열쇠(32바이트 임의값)를 만든다. 휴대폰은 `HttpOnly; Secure; SameSite=Strict` 쿠키, 컴퓨터는 SHA-256 지문만 `<dataDir>/devices.json`(600)에 남긴다
- 30일 안 쓰면 저절로 끊는다. 설정의 기기 목록: 이름 · 짝지은 날 · 마지막 사용 · 마지막 한 일 · 끊기, 모두 끊기

### 15.4 휴대폰에서 되는 일 (나머지는 403)
- 대화 목록 · 대화 내용 보기 (WebSocket 읽기 포함)
- 권한 허용 · 거부. **위험 카드는 내용을 다시 보여 주고 한 번 더 눌러야 허용**
- 이미 열린 대화에 부탁 보내기
- 웹 푸시 구독 · 해지
- 안 되는 것: 설정 · 메신저 키 · 폴더 고르기 · 만들기 · 편집기 열기 · 새 대화 · 프로젝트 만들기 · 에이전트 설치
- 휴대폰에서 한 허용 · 거부 · 부탁은 대화 안에 "휴대폰에서"로 남긴다

### 15.5 잠금 화면 알림 (웹 푸시)
- VAPID 키는 두레가 처음 한 번 만들어 dataDir(600)에 둔다. 알림 내용은 암호화되어 Apple · Google 서버가 읽지 못한다
- 알림에는 "확인 필요 n개 · 프로젝트(대화) 이름"만. 대화 내용 · 파일 이름 · 명령은 넣지 않는다
- 아이폰은 홈 화면에 추가한 뒤(iOS 16.4+)만 된다

### 15.6 시험
- 자동 시험은 가짜 Tailscale 헤더와 가짜 `tailscale` 명령으로. 실제 tailscale 설정은 시험에서 건드리지 않는다
- 실제 휴대폰 시험은 사용자가 휴대폰 Tailscale 로그인 · QR 찍기를 해 준 뒤
