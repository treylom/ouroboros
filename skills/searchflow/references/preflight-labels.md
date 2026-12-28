# preflight 라벨 뜻

> `bash scripts/preflight.sh --json` 의 `labels` 를 보고서 「환경·한계」에 그대로 옮길 때 보는 표. 부르는 법과 막혔을 때 할 일 = SKILL.md §9.

| 라벨 | 뜻 |
|---|---|
| `node=path` · `node=portable` · `node=portable-cached` · `node=brew` · `node=apt` · `node=winget` | node 실행기를 어디서 확보했나 |
| `degraded=no-node-runtime` · `degraded=bundle-incomplete` | `no-node-runtime` = node 확보 실패 — 막지 않고 격하로 완주 · `bundle-incomplete` = 번들 파일 결손 — 진행하지 않고 exit 1 |
| `selftest=pass` · `selftest=skip` · `selftest=fail` | 확보한 node 로 돌린 번들 자체시험 |
| `state=home` · `state=tmp` | 상태 폴더를 홈에 잡았나 tmp 로 강등했나 |
| `mcp=present` · `mcp=registered-restart-needed` · `mcp=skipped-no-install` · `mcp=skipped-no-host` · `mcp=register-failed` · `mcp=unknown-host-timeout` | searchflow MCP 서버 등록 상태 — `skipped-no-install` = 호스트는 있는데 `--no-install` 이라 «시도하지 않음» — 시도했다가 실패한 것은 `register-failed` · `unknown-host-timeout` = 호스트가 시한 안에 답하지 않아 등록을 «시도하지 않음»(부재로 단정하지 않는다) |
| `enhanced=codex:…` · `enhanced=ooo:…` | 강화 요소 — `present`·`installed`·`absent`·`failed` 4값 |
| `enhanced=hook:…` | 외부 지식 조회 훅(선택 기능) — 탐지만 한다: `present`·`absent` 2값 |

- codex 등록 대상은 `~/.codex/config.toml`(`CODEX_HOME` 이 있으면 그 아래).
- 상태 폴더를 tmp 로 내릴 때 이름은 preflight 가 `searchflow`, MCP 서버가 `searchflow-sessions` 로 다르다 — 무해하다.
