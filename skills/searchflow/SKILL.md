---
name: searchflow
description: Use when a research question needs sourced, cross-checked findings — fact-checks, market/company/tech/policy research, comparisons, or open exploration. The commissioner, the independent reviewers, the searchers and the writer are separate agents. An unclear question is clarified with the requester (operator) through the Ouroboros interview, an Ouroboros seed becomes the search plan, a reviewer checks the plan before any searching, evidence is graded each round and the weakest axis re-searched, and the commissioner checks the finished report against the person's own words before it goes out. Replaces /deep-research.
---

# SearchFlow

## 순서 — 이대로 한다

```
1 발주 → 2 기획(시드) → 3 기획 검토 → 4 검색 → 5 검색 검토 → 6 쓰기 → 7 발주자 평가 → 사람에게
              ↑    └─ NP ──┘            ↑ 모자란 축만 ┘                     │ NP
              └────────────── 8 독립 검토자가 기획을 고침 ←─────────────────┘
```

| 차례 | 누가 | 부르는 도구 | 넘어가는 조건 |
|---|---|---|---|
| 1 발주 | **발주자** = 이 스킬을 부른 세션 | `searchflow_start` | 질문 판정 4항목 전부 O(§2) |
| 2 기획 | 발주자가 우로보로스(Ouroboros)에 맡김 | `ouroboros_generate_seed` → `searchflow_plan` | 끝 기준이 시드와 같은 글 · 조사 축(나누어 살필 갈래)이 끝 기준을 다 맡음(§3) |
| 3 기획 검토 | **독립 검토자** — 새로 연 에이전트 | `searchflow_plan_review` | P. NP 면 고쳐서 2 로(§3) |
| 4 검색 | **검색 워커** — 축마다 하나, 동시에 | — | 근거만 모음(§4) |
| 5 검색 검토 | **독립 채점자** — 라운드마다 새로 연 에이전트 | `searchflow_submit` → `searchflow_gate` | `done`. 모자라면 그 축만 4 로(§5) |
| 6 쓰기 | **글쓴이** — 따로 연 에이전트 | `searchflow_report` | 통과한 근거만으로 씀(§6) |
| 7 평가 | **발주자** | `searchflow_accept` | 사람 말의 조각마다 답이 있음 → 끝(§7) |
| 8 기획 고침 | **독립 검토자** | `searchflow_plan` | 고친 기획은 발주자가 봄 → 바뀐 축만 4 로(§7) |

- **한 사람이 두 일을 하지 않는다.** 기획을 쓴 이는 그 기획을 검토하지도, 검색하지도 않고, 찾은 이는 기획도 채점도 하지 않고, 발주자는 검색·채점·글쓰기를 하지 않고, 글쓴이는 앞에서 다른 일을 하지 않은 에이전트다(작은 조사만 채점자가 답을 써도 된다). 에이전트마다 이름을 붙여 도구에 적는다 — 서버가 같은 이름이면 거부한다.
- **차례를 건너뛸 수 없다.** 검토 P 가 없으면 워커에게 줄 글이 나오지 않고, 발주자 평가 전에는 끝나지 않는다. 막히면 거부 글이 지금 차례를 알려 준다.
- **넘기는 글은 서버가 써 준다**: `review_brief` · `worker_brief` · `writer_brief` · `accept_brief` · `revision_brief`. 같은 글이 파일로도 오니(`…_file`) **에이전트에게는 그 경로를 읽고 그대로 하라고만 적는다**(파일을 못 읽는 환경이면 글자 그대로 붙인다). 다시 쓰거나 요약하지 않고, 돌아온 답도 고치지 않고 낸다. 발주자가 보탠 문장에 채점 기준이나 바라는 결론이 실린다.
- **되풀이 횟수는 조사마다 조정할 수 있다.** 기본 = 추가 검색 모두 합쳐 3번(`extra_searches`) · 발주자 되돌림 2번(`send_backs`). 시작할 때 0~9 로 정한다. 다 쓰면 «못 찾은 것»을 맨 위에 적고 끝낸다.
- **작은 조사는 서버가 자동으로 가린다**(`route`). 한 가지 사실만 묻고 끝 기준도 하나인 것이 분명하면 `small` — 끝 기준 하나·축 둘로 기획을 내고 3 을 건너뛴다(시드 없어도 됨). 근거와 출처는 그대로 독립 채점자가 확인한다. 헷갈리면 `full`. 두 번 찾고도 모자라거나 발주자가 돌려보내면 서버가 `full` 로 올린다. 발주자는 `route: full` 로 올릴 수만 있다.
- 깊이를 사람에게 묻지 않는다. 쉬운 질문은 첫 라운드에서 끝나고 어려운 질문만 다시 돈다.

## 1. 서버가 있을 때와 없을 때

| | 조건 | 채점 기준이 사는 곳 | 순서를 지키게 하는 것 |
|---|---|---|---|
| **server-owned** | `searchflow_start` 와 `searchflow_plan` 이 둘 다 도구 목록에 있다 | 서버 안(파일로 없음) | 서버 |
| **skill-owned** | 없다 | `references/scoring.md` — 독립 채점자만 읽음 | 이 글 |

- 어느 쪽인지는 자기 도구 목록을 보고 정한다(목록에 이름만 있고 아직 안 불러온 도구도 있는 것이다). `searchflow_start` 만 있고 `searchflow_plan` 이 없으면 새 버전을 넣기 전에 켠 세션이라 서버가 옛 순서다 — 그 서버를 쓰지 말고 skill-owned 로 한다(새로 켠 세션이면 server-owned). 보고서에 `process_owner: skill|server` 를 적는다.
- server-owned 면 발주자는 `scoring.md` 를 열지 않는다. 채점자는 등급 기준을 보려고 읽는다.
- skill-owned 면 넘기는 글을 `references/roles.md` 의 틀로 만들고, 단계마다 `out/flow.jsonl` 에 한 줄(`{step, version, by, verdict, at}`)을 남긴다. 순서·이름 가르기·횟수는 같다. 답 끝에는 `closing_line` 대신 한 줄을 직접 붙인다: `검색 라운드 <n> · 재조사 <n>회 · 판정 <done|done_with_gaps> · 기획 <n>판(검토 <n>번) · 발주자 평가 <P|NP> · 추가 검색 <쓴 수>/<정한 수> · 발주자 되돌림 <쓴 수>/<정한 수>(횟수는 조사마다 조정 가능)`.
- **core** = 추가 서버나 확장 도구 없이 기본 Claude Code 나 Codex CLI 와 이 스킬 묶음만으로 끝까지 돈다. **enhanced** = 우로보로스·브라우저 도구처럼 있으면 쓰는 것. 없으면 멈추지 않고 라벨을 보고서에 남긴다.
- 하위 에이전트를 못 여는 환경이면 `searchflow_start` 에 `no_subagents_reason`(까닭 한 줄)을 넣고 차례로 혼자 한다. 이름 검사가 풀리는 대신 끝 줄에 `roles=degraded` 가 붙는다. 열 수 있는 환경에서는 쓰지 않는다.

시작할 때 한 번: `bash scripts/preflight.sh --json`(§9). 이후 `node scripts/…` 는 그 JSON 의 `node` 경로로 부른다.

## 2. 발주 — 질문이 조사할 만큼 분명한가

사람이 처음 한 말을 **글자 그대로** 두고 네 항목을 O/X + 근거 한 줄로 매긴다. 전부 O 여야 시작한다. `gate` = `verdicts`(지금 질문) · `initial_verdicts`(사람이 처음 한 말을 매긴 것 — 처음부터 분명했으면 같은 값) · `evidence` · `original_question`.

| 항목 | 묻는 것 |
|---|---|
| ① 할 일 | 무엇을 알아내라는 말이 있나 |
| ② 범위 | 어디까지가 대상인가. 가리키는 것이 글 안에 없는 «이거·그거» = X |
| ③ 끝 기준 | 무엇이 나오면 끝인가 · 답의 크기가 정해지나. «여러 개»처럼 크기 없는 말 = X |
| ④ 제약 | 기준일·관할·버전처럼 답을 가르는 값이 필요한데 없으면 X |

- **하나라도 X** → 조사하지 않는다. X 채점을 `searchflow_start` 에 내면 `<<<INTERVIEW_INITIAL_CONTEXT` 와 `INTERVIEW_INITIAL_CONTEXT>>>` 사이에 인터뷰 시작 글이 온다. 그 글 그대로 `ouroboros_interview` 를 열고, 질문을 `searchflow_await_operator` 에 적은 뒤 요청자에게 하나도 빠짐없이 그대로 보내고 턴을 끝낸다(기다리는 시간 제한 없음). 답이 오면 `searchflow_pending` 으로 찾아 넣는다. 봇이 대신 답하지 않는다(예외 = 인터뷰의 자동 모드 칸에 요청자가 «예»라고 한 때).
- 사람이 시킨 조사는 `gate.original_question` 에 처음 한 말을 그대로 넣는다. 다듬은 질문을 쓰려면 인터뷰가 있어야 한다. 봇이 옮겨 온 사람 지시면 `gate.relay_source` 에 원문 좌표(메시지 ts · 링크 · 파일:줄)를 넣는다 — 지금 질문의 X 는 그래도 인터뷰. 사람이 안 시킨 조사만 `origin: bot` + 까닭.
- 시한은 사람이 정한다. 말 속에 있으면 그 구절을 글자 그대로 `deadline_quote` 에, 인터뷰에서 답했으면 `deadline_source: operator`. 없으면 같은 인터뷰에서 함께 묻는다.
- 요청자 확인에 «네»가 왔으면 같은 확인을 다시 묻지 않는다. 인터뷰가 한 번 더 요구하면 `done` 을 넣는다.
- 인터뷰 도구가 안 되면 두 번 다시 열어 보고, 그래도 안 되면 «질문을 좁혀 다시 주시면 진행합니다» 한 줄로 알린다.
- 세부(항목별 세칙 · 받는 시한 꼴 · 자동 모드 조건 · 서버가 못 보는 것) = `references/ambiguity-gate.md`. 서버의 거부 글이 같은 규칙을 준다.

`commissioner` 에 이 세션의 이름을 적는다. `evidence.done` 에는 설명이 아니라 **끝 기준 자체**를 적는다 — 뒤에서 이 글의 부분이 기획에 다 옮겨졌는지 본다.

## 3. 기획과 기획 검토

**시드**: 인터뷰를 했으면 `ouroboros_generate_seed(session_id)`, 질문이 처음부터 분명했으면 `session_context: {goal, acceptance_criteria, constraints}`(범위·기준일·시한은 constraints). 돌려받은 글 전문을 `seed: {source:"ouroboros", seed_id, seed_yaml}` 로 낸다. 우로보로스가 없거나 불렀는데 끊겼으면 같은 칸을 직접 채우고 `seed: {source:"plan-file", reason}`(무슨 오류였는지 · 끝 줄에 남는다). 시드의 끝 기준은 하나도 빠뜨리지 않고 옮긴다 — 뺄 것이면 뺀 글로 다시 만든다. 끝 기준이 앞 판과 같으면 `seed` 를 생략한다(앞 시드를 그대로 씀).

| 칸 | 쓰는 법 |
|---|---|
| `criteria` | 끝 기준. 시드의 acceptance_criteria 를 글자 그대로. 한 줄에 하나, 보고서만 보고 «채워졌나»에 예·아니오로 답할 수 있게. 없을 수도 있는 것이면 «없으면 찾아 본 곳을 적는다»까지. `from` = 사람 말이나 끝 기준의 어느 부분에서 왔나(글자 그대로) |
| `axes` | 조사 축 2~6개. 유형을 먼저 정하고(서버의 `research_type` · 서버가 없으면 `references/frames.md` §1) 유형별 기본 축은 `references/frames.md` §2 · 서버의 `suggested_axes`. `find` 에 무엇을 어디서 찾을지. 끝 기준마다 맡은 축이 있고, **반대 근거를 찾는 축**(`refute: true`)이 하나는 있어야 한다 |
| `goal`·`scope`·`as_of` | 찾을 것 · 범위 · 기준일 |

이 글은 검색 워커에게 간다. 몇 개 모으면 통과라거나 점수·등급 이야기를 쓰지 않는다.

**검토**: `review_brief` 를 이 기획을 쓰지 않은 **새 에이전트**에게 준다. 이 대화의 다른 이야기는 붙이지 않는다. 검토자는 사람 말(인터뷰에서 한 답까지)을 처음부터 끝까지 조각내 조각마다 어느 끝 기준에 이어지는지 표(`coverage`)로 답한다 — 안 이어진 말이 남으면 서버가 P 를 받지 않는다. NP 면 `problems` 대로 고쳐 다시 낸다(`changes` 필요). 세 번째 NP 도 같은 곳이면 더 돌지 않고 사람에게 한 번 묻는다(§10). 발주자 쪽에서 고친 기획은 또 다른 새 검토자가, 독립 검토자가 고친 기획은 발주자가 본다.

## 4. 검색

축마다 워커 하나를 동시에 연다(여는 법 = §8). 워커에게는 `worker_brief_file` 과 산출을 적을 파일 경로만 준다.

- 워커에게 **주지 않는 것**: 등급 점수 · 가중치 · 문턱 · 다른 축의 산출 · 바라는 결론. 문턱을 아는 조사자는 원본을 찾는 대신 원본이라고 주장한다. 반환에 `grade` 칸이 없는 것도 같은 까닭이다.
- **열기 전에 막힌 곳인지 본다**: `node scripts/robots-gate.mjs <URL>...`(0 = 다 열어도 됨 · 1 = 막힌 곳 있음, 정상 결과다 · 2 = 스크립트 오류). `tos_notice` 가 붙으면 원문을 읽고 정한다. 로그인·페이월·CAPTCHA 는 이 스크립트가 못 본다 — 만나면 적는다. 기본 user-agent 판정(`*` 만이 아니라 AI 이름 규칙까지)을 완화하지 않는다.
- 여는 차례 = `references/acquisition.md`(공식 API → 일반 열기 → 브라우저 → 미도달). 최신 발행분부터, 2차 자료는 원본 추적 한 번.
- 워커는 산출을 파일로 돌려준다. 원장(기록 파일)에는 발주자만 쓴다(`sources.jsonl` · 쓴 뒤 `node scripts/grade-ledger.mjs <경로>` — 1 = 고침, 2 = 통과 아님).
- 워커가 되묻는 것이 있으면 모아서 라운드 경계에 한 번만 요청자에게 묻는다(§10).

skill-owned 의 워커 글 틀과 검사(`hide-check.mjs`) = `references/roles.md` §2.

## 5. 검색 검토

라운드마다 **새로 연 채점자**가 질문·유형·끝 기준·워커 산출 파일·`references/scoring.md` 를 받아 `out/grades-r<N>.json` 을 쓴다. 앞 라운드의 채점 이야기를 물려주지 않는다.

- 출처마다 `grade` · `status` · `stance`(support/refute/neutral) · `published`(모르면 뺌) · 판단 근거. 답을 떠받치는 수치 3건 이상은 원문을 다시 열어 대조하고, 못 열었으면 못 열었다고 적는다.
- 끝까지 못 연 페이지에는 `acquired_via: browser|aside`(브라우저 도구로 해 봄 — `aside` 는 그 도구 가운데 하나의 이름)나 `aside_skip: hard-gate|no-browser-tool`(안 한 까닭) 가운데 하나를 단다. 둘 다 없으면 서버가 그 제출을 받지 않는다.
- 아무것도 못 찾은 축도 낸다: `sources: []` + `nothing_found`(어디를 어떤 말로 찾았나). 출처를 지어내지 않는다.
- `done_check`: 기획의 끝 기준마다 `{item: 끝 기준 번호("c1"), met, evidence_urls: [used 출처]}`. 추이·변화를 묻는 줄은 `points` 에 날짜가 다른 관측 둘 이상.

발주자는 이 값을 **고치지 않고** 축마다 `searchflow_submit`(찾은 이·채점한 이 이름과 함께), 이어서 `searchflow_gate`. 틀린 꼴의 파일은 채점자에게 돌려보낸다.

| `decision` | 할 일 |
|---|---|
| `reinvestigate` | 그 축만 다시. 받은 `worker_brief_file` 을 그 축 워커에게 주고 채점자는 새로 연다. 그 축을 새로 내기 전에는 `searchflow_gate` 를 다시 부르지 않는다(서버가 거부한다 · 횟수로 안 셈). 다시 찾아도 없으면 `sources: []` + `nothing_found` 로 낸다 |
| `done_check_required` · `incomplete` | 빠지거나 잘못 적힌 대조표, 빠진 축을 낸다(라운드로 안 셈) |
| `escalate` | 작은 조사가 두 번 모자람 → 기획부터 전체 순서로 |
| `closed_no_search` | 기획이 P 를 받기 전에 시한이 됨 → «조사하지 못했다»고 알림(§7) |
| `done` · `done_with_gaps` | 6 으로. `done_with_gaps` 를 «조사 끝»이라고 쓰지 않는다 |

skill-owned 면 채점자가 `scoring.md` 로 판정까지 적고 그대로 따른다. `scoring.md` 의 수치는 전부 잠정값이다.

## 6. 쓰기

`writer_brief_file` 을 채점 파일·워커 산출 파일의 경로, 환경·한계 칸에 옮길 라벨, **보고서를 저장할 절대 경로**와 함께 글쓴이에게 준다. 글쓴이가 그 파일에 직접 쓴다. 실행 환경이 하위 에이전트의 파일 쓰기를 막으면 글쓴이는 보고서 전문을 답으로 돌려주고, 발주자는 한 글자도 고치지 않고 그 파일에 저장한다. 글쓴이는 새로 검색하지 않고, 받은 근거에 없는 것을 쓰지 않는다. 칸 = `references/report-contract.md`, 배열 = `references/synthesis.md`(템플릿을 채우려고 더 찾지 않는다). 다 쓰면 `node scripts/report-check.mjs out/report.md --labels "<라벨>"` 로 칸이 비었는지 보고(내용이 맞는지는 안 본다), 지적이 나오면 글쓴이에게 돌려 고친다 — 발주자가 고치지 않는다. 통과하면 `searchflow_report` 로 낸다(`report_path` = 절대 경로). `unlisted_urls` 가 오면 근거 목록에 없는 주소다 — 글쓴이에게 돌려 고친다.

## 7. 발주자 평가와 되돌리기

발주자는 `accept_brief` 대로 **사람이 한 말(처음 한 말과 인터뷰 답)과 보고서만** 놓고 본다. 조각마다:

- `met` — 보고서가 답한다. `where` 에 그 문장을 글자 그대로.
- `not_found_disclosed` — 못 찾았다고, 어디까지 찾았는지와 함께 적혀 있다. `where` 에 그 문장.
- `unmet` — 답이 없거나 얼버무렸거나 다른 것에 답했다. `why` 에 무엇이 없는지.

`unmet` 이 하나라도 있으면 NP. 그러면 `revision_brief` 를 독립 검토자에게 준다 — 기획을 처음 쓴 이·채점자·글쓴이·검색한 이는 안 된다. 검토자는 먼저 가른다: **근거가 없어서**면 끝 기준·축을 고치고, **근거는 있는데 글이 못 담아서**면 기획은 그대로 두고 `writing_notes` 만 적는다(바로 6 으로). 고친 기획은 발주자가 `review_brief` 대로 보고, 바뀐 축만 다시 찾는다. 발주자 대신 새 검토자가 보게 하려면 시작할 때 `replan_reviewer: new_reviewer`.

사람에게 드릴 때: `put_on_top` 이 오면 답 맨 위에 «못 찾은 것»으로, `closing_line` 은 답 끝에 그대로.

**시한에 걸리면** 지금 차례가 검색이든 되돌린 기획이든 `searchflow_gate` 에 `deadline_reached: true`(있으면 `done_check` 도) → 모인 근거로 쓰고 → `searchflow_accept` 에도 `deadline_reached: true`. 못 찾은 것을 맨 위에 밝힌다. 기획이 한 번도 P 를 못 받았으면 그 자리에서 닫힌다 — «조사하지 못했다»고 알린다.

## 8. 에이전트 여는 법

| 실행 환경(하네스) | 1순위 | 2순위 | 폴백 |
|---|---|---|---|
| Claude Code | **`Workflow` 도구**로 축별 팬아웃(`cc-workflow`) — 이 스킬이 이름으로 부르라고 지시한다 | `Task`/`Agent` 병렬(`cc-subagent`) | 순차 + `sequential` 라벨 |
| Codex CLI | 공개 `multi_agent` API | `collab_v2`(`spawn_agent`·`followup_task`·`wait_agent`) | 순차 + `parallelism=sequential` |

- 도구가 있는지는 자기 도구 목록으로 정한다(`scripts/env-detect.mjs` 는 참고값). 하위 에이전트가 MCP 도구를 못 부르는 환경이 있으므로 `searchflow_*` 는 발주자가 부른다.
- 순차로 내려가도 축을 합치지 않는다 — 찾는 축과 반대 근거 축은 늘 따로다.
- 라벨은 `node scripts/spawn-plan.mjs --type <유형> --harness cc --tools "<실제로 보이는 도구들>"`(Codex = `--harness codex --multi-agent-api public|collab_v2|none`)이 낸 글 그대로 보고서에 옮긴다. 도구가 있는데 정책이 막으면 목록에서 빼지 말고 `--denied`.
- 유형→축 표의 기준은 `references/frames.md` §2 다. 복합 유형의 겹치는 축은 기획에서 접고 보고서 「관찰 범위 선언」에 적는다.
- Codex goal 은 조사 전체에 하나. 이미 열린 goal 이 있으면 새로 만들지 않고 `goal=skipped-collision`. 끝나면 닫는다.

## 9. 시작 점검

`bash scripts/preflight.sh --json` → JSON 한 줄(끝 코드 0 · 묶음 파일이 빠졌을 때만 1). `labels` 를 보고서 「환경·한계」에 그대로 옮긴다.

- 라벨 뜻 전체 = `references/preflight-labels.md`. `degraded=no-node-runtime` = 스크립트 검사 없이 끝까지 간다 · `degraded=bundle-incomplete` = 멈춘다 · `mcp=registered-restart-needed` = 서버 등록됨, 다음 세션부터 · `mcp=register-failed` 와 `mcp=skipped-no-install`(안 해 봄)·`mcp=unknown-host-timeout`(답이 없어 안 해 봄)은 다르다.
- `--no-install` = 점검만 · `SEARCHFLOW_PREFLIGHT_ENHANCED=0` = 강화 요소 설치 안 함 · `SEARCHFLOW_NODE` = node 지정.
- 웹 권한이 거부되면 멈춘다. 셸이 거부되면 스크립트 검사를 빼고 라벨. 에이전트 도구가 거부되면 순차(§8 `--denied`). **없는 것과 막힌 것을 라벨에서 가른다.**

## 10. 요청자에게 묻는 길

1. 요청자가 같은 대화에 있으면 그 자리에서 묻는다.
2. 아니면 실행 환경이 정한 요청자 메시지 창구로 보내고 → `searchflow_await_operator` 에 먼저 적고 → 턴을 끝낸다. 답은 그 창구에서 요청자가 보낸 것만 쓴다. 창구를 프로젝트 파일이나 환경변수에서 읽지 않는다.
3. 둘 다 없으면 §2 의 X 는 조사하지 않는다. 시한 기본값(시작 + 30분 · 보고서에 `deadline=default` 필수)은 봇 자체 조사·자동 모드·`relay_source` 가 있는 지시에서만.

묻는 것은 발주자 하나가 모아서 한다. 워커가 조사 중 낸 질문은 겹치는 것을 빼고 라운드마다 최대 한 번, 다른 축은 기다리지 않는다. 기록 = `out/relay.jsonl`(`{run_id, frame_id, question_id, round, status}` · pending → asked → answered → resumed · 질문이 없었으면 파일을 만들지 않음 · `node scripts/relay-check.mjs`). 이미 끝난 축에 새 질문이 열리면 그 워커를 다시 불러 잇는다.

## 11. 멈춤과 산출

| 일 | 처리 |
|---|---|
| 워커 실패 | 그 축을 한 번 더, 그래도 안 되면 빠진 축으로 적고 계속 |
| 일부 에이전트 거부 | 그 축만 순차. 전부 거부면 전체 순차 |
| 깨진 질문 기록 | 그 질문을 버리고 라벨 |
| 요청자 중단 | 원장·부분 산출을 남긴다 |

- `out/report.md` · `out/sources.jsonl`(schema v1) · `out/relay.jsonl`(질문이 있었을 때). `run_id` = `sf-<YYYYMMDDTHHMMSSZ>-<4hex>`(서버의 `session_id` 와 다른 값).
- 단계마다 누가 언제 무엇을 정했는지는 서버 원장에 시각과 함께 남는다.
- 내부 절대경로 · 봇 이름 · 스레드 id · 개인 식별정보를 보고서에 넣지 않는다. `person` 유형은 공개 직무 사실만. 점수는 보여도 되지만 가중치는 적지 않는다(`references/report-contract.md` §3).

서버가 증명하지 못하는 것: 이름이 다르면 정말 다른 에이전트인지, `original_question` 이 정말 사람 말인지, `met` 가 정말 맞는지, 시드가 정말 우로보로스에서 나왔는지, `deadline_reached` 때 정말 시한이 됐는지(시작에서 몇 분 지났는지는 끝 줄에 남는다). 발주자가 지키고, 기록이 남는다.
