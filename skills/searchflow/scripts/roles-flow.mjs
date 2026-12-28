// roles-flow.mjs — 누가 무엇을 언제 하나: 역할 나누기 · 순서 · 되돌리는 길 (mcp-server.mjs 가 쓴다)
//
//   발주(start) → 기획(plan) → 기획 검토(plan_review) → 검색(submit) → 검색 검토(gate) → 쓰기(report) → 발주자 평가(accept)
//                    ↑ NP                                   ↑ 모자란 축만                                  │ NP
//                    └──────────────── 독립 검토자가 기획을 고침 ←──────────────────────────────────────┘
//
// 여기 있는 것은 전부 순수 함수다: 세션 기록(원장 줄)을 받아 «지금 차례»를 되짚고, 받아들일 것이면 새 기록 줄과
// 응답을 돌려주고, 아니면 까닭을 던진다. 파일은 읽지도 쓰지도 않는다(보고서 글은 서버가 읽어 넘긴다).
//
// 한계: 이름(by · searched_by · graded_by · written_by)은 발주자가 적은 값이다. 서버는 «다른 이름인가»까지만 보고
// «정말 다른 에이전트인가»는 증명하지 못한다 — 기록에는 남는다.
//
// 외부 패키지 0.

const nfc = (s) => String(s ?? '').normalize('NFC');
const squash = (s) => nfc(s).replace(/\s+/g, '');
const even = (s) => nfc(s).replace(/\s+/g, ' ').trim();   // 빈칸 수만 고르게 — «1 1월»과 «11월»은 다르다
// 이름 견주기: 전각·폭 없는 글자·붙임표 모양·빈칸·대소문자만 다르면 같은 이름이다(생김새가 같은 다른 글자는 못 잡는다).
const nameKey = (s) => String(s ?? '').normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\p{Pd}/gu, '-').trim().replace(/\s+/g, ' ').toLowerCase();
const LINE_BREAK = /[\r\n\u000b\u000c\u001c-\u001e\u0085\u2028\u2029]/;
const need = (cond, msg) => { if (!cond) throw new Error(msg); };

export const DEFAULT_COMMISSIONER = '발주자';
export const REPLAN_REVIEWERS = ['commissioner', 'new_reviewer'];
export const DEFAULT_SEND_BACKS = 2;
const LIMIT_MAX = 9;

function name(v, field) {
  const s = typeof v === 'string' ? nfc(v).trim() : '';
  need(s && s.length <= 80 && !LINE_BREAK.test(s), `${field} 가 필요하다 — 이 일을 한 에이전트의 이름 한 줄(80자 이하)`);
  return s;
}
function line(v, field, max = 600) {
  const s = typeof v === 'string' ? nfc(v).trim() : '';
  need(s && s.length <= max, `${field} 가 비었거나 너무 길다(${max}자 이하)`);
  return s;
}

// ── 발주: 사람이 정할 수 있는 것과 자동 라우팅 ─────────────────────────────
/** 시작 인자 가운데 역할·횟수. extraDefault = 서버 기준의 추가 검색 기본 횟수. */
export function startOptions(args, extraDefault) {
  const lim = (v, d, field) => {
    if (v === undefined || v === null) return d;
    need(Number.isInteger(v) && v >= 0 && v <= LIMIT_MAX, `${field} 는 0~${LIMIT_MAX} 의 정수여야 한다`);
    return v;
  };
  const rr = args.replan_reviewer ?? 'commissioner';
  need(REPLAN_REVIEWERS.includes(rr), `replan_reviewer 는 ${REPLAN_REVIEWERS.join('|')} 가운데 하나다`);
  const route = args.route ?? 'auto';
  need(route === 'auto' || route === 'full', 'route 는 auto|full 만 — 작은 조사로 줄이는 것은 서버가 정한다(발주자는 full 로 올릴 수만 있다)');
  let degraded;
  if (args.no_subagents_reason !== undefined && args.no_subagents_reason !== null) {
    degraded = nfc(args.no_subagents_reason).trim();
    need(degraded && !LINE_BREAK.test(degraded) && degraded.length <= 200, 'no_subagents_reason 은 하위 에이전트를 못 여는 까닭 한 줄이어야 한다 — 열 수 있는 환경이면 빼라');
  }
  return {
    commissioner: args.commissioner === undefined ? DEFAULT_COMMISSIONER : name(args.commissioner, 'commissioner'),
    limits: { extra_searches: lim(args.extra_searches, extraDefault, 'extra_searches'), send_backs: lim(args.send_backs, DEFAULT_SEND_BACKS, 'send_backs') },
    replan_reviewer: rr,
    route_asked: route,
    ...(degraded ? { roles_degraded: degraded } : {}),
  };
}

// 자동 라우팅 — 작은 조사(small) = 한 가지 사실만 묻는 것이 «분명할 때»만. 헷갈리면 full(잘못 줄이면 빠뜨리고, 잘못 늘리면 몇 분 더 걸린다).
// 낱말만 본다. «사실 확인» 유형의 조사도 거의 다 여러 물음이라 full 이 맞다 — 그래서 유형으로 가르지 않는다.
// 맞는지 묻는 말(«맞나»·«사실인가»·is/does)은 날짜·판·수처럼 확인할 값이 글 안에 있을 때만 — «커피가 몸에 좋은 게 맞나»는 한 가지 사실이 아니다.
const ONE_FACT_RE = /언제|며칠|몇\s*(?:년|월|일|시|명|개|번|살|층|도)|얼마|누구|누가|어디|나왔나|날짜|버전|가격|\b(?:when|who|where|how\s+(?:much|many|old|long))\b/i;
const YES_NO_RE = /맞(?:나|아|는지|습니까|을까)|사실인|인가|있나|되나|\b(?:is|does|did|was)\b/i;
const VALUE_RE = /\d+(?:[.,]\d+)*\s*(?:년|월|일|원|달러|%|퍼센트|명|개|시간|시|분|주|배|위|층|살|[KMGT]B)|\d+\.\d+|\d{4}-\d\d|\$\s*\d/i;   // «GPT-5»·«5G»·«코로나19» 의 숫자는 확인할 값이 아니다
const JUDGE_RE = /위험|안전|똑똑|일으키|오르|내리|오를|내릴|떨어질|될까|제일|가장|최고|최선|좋은|좋을|좋나|나은|낫|나쁜|맛있|추천|효과|영향|전망|better|best|worse|worth|good|bad|should|effective/i;
const ASK_RE = /언제|며칠|몇|얼마|누구|누가|어디|무엇|뭐가|뭔/g;
const MANY_RE = /비교|견주|견줘|\bvs\b|대비|차이|장단점|추천|순위|목록|리스트|사례|동향|현황|추이|시장|전망|분석|조사|정리|검토|방법|어떻게|왜|까닭|이유|모두|전부|전수|각각|마다|항목|가지|그리고|및|또한|뿐만|하고\s|고,|며,|와\s|과\s|\(\s*\d\s*\)|[①-⑳]|(?:^|\s)\d[.)]\s|[;；\n]|\b(?:compare|versus|list|trend|market|why|and|each|all)\b/i;
// 끝 기준에서 근거를 다는 말만 봐준다: «주소와 함께 적혀 있다» · «원문 문장과 주소» · «…와 출처» · «조사가 끝난다». «전화번호와 주소»·«주소와 함께 진료시간»은 두 물음이라 그대로 둔다
const CITED_RE = /(?:주소|출처|링크|근거|원문|문장|인용|URL)[와과]\s+(?=함께\s*(?:적|확인|나오|제시|붙))|(?<=문장|인용)[와과]\s+(?=(?:그\s*|공식\s*)?(?:주소|출처|링크|URL))|[와과]\s+(?=(?:그\s*|공식\s*)?출처)|조사[가는]?\s*(?=끝)/gi;
const JOIN_RE = /\S랑(?=\s|[?？]|$)|도(?=\s*(?:[?？.]|$))|\bplus\b/i;   // 사람 말의 «주소랑 전화번호» · «어디야 영업시간도»
const TWO_RE = /(?:^|\s)(?:두|둘|세|셋)\s/;   // 끝 기준의 «두 날짜가 …»
export function routeSize({ words, question, done, parts, asked }) {
  if (asked === 'full') return { route: 'full', route_reason: '발주자가 전체 순서를 골랐다' };
  const texts = [nfc(words).trim(), nfc(question).trim()].filter(Boolean);
  const why = (r) => ({ route: 'full', route_reason: r });
  if (parts.length !== 1) return why('끝 기준이 한 부분이 아니다');
  if (texts.some((t) => squash(t).length > 70)) return why('묻는 말이 길다');
  if (texts.some((t) => (t.match(/[?？]/g) || []).length > 1)) return why('물음표가 둘 이상이다');
  if ([...texts, nfc(done).replace(CITED_RE, '')].some((t) => MANY_RE.test(t)) || /[·,+/]/.test(nfc(done)) || TWO_RE.test(nfc(done))) return why('여럿을 찾거나 견주는 말이 있다');
  if (texts.some((t) => /[,·]/.test(t) || JOIN_RE.test(t) || (t.match(ASK_RE) || []).length > 1)) return why('물은 것이 둘 이상이다');
  if (texts.some((t) => JUDGE_RE.test(t))) return why('따져 봐야 하는 말이 있다');
  if (!texts.some((t) => ONE_FACT_RE.test(t) || (YES_NO_RE.test(t) && VALUE_RE.test(t)))) return why('한 가지 사실을 묻는 말이 뚜렷하지 않다');
  return { route: 'small', route_reason: '한 가지 사실만 묻고 끝 기준도 하나다' };
}

// ── 기록 되짚기 ─────────────────────────────────────────────────────────
const STEP_KO = {
  plan: '기획 — searchflow_plan 으로 검색 기획을 낸다',
  plan_review: '기획 검토 — 기획을 쓰지 않은 검토자의 답을 searchflow_plan_review 로 낸다',
  search: '검색과 검색 검토 — searchflow_submit 으로 근거를 내고 searchflow_gate 를 부른다',
  report: '보고서 쓰기 — 글쓴이가 쓴 보고서를 searchflow_report 로 낸다',
  accept: '발주자의 마지막 평가 — searchflow_accept 를 부른다',
  closed: '없다 — 이미 끝난 조사다. 새로 찾을 것이 있으면 searchflow_start 로 새로 연다',
};

/** 원장 → 지금 상태. 역할 순서가 없는 옛 세션이면 null. */
export function replay(led) {
  const start = led.find((e) => e.event === 'start');
  if (!start || start.flow !== 'roles') return null;
  const p1 = led.find((e) => e.event === 'p1_gate') || {};
  const st = {
    start, p1, words: nfc(p1.original_question || start.question).trim(), answers: p1.interview?.answers ?? [], doneText: p1.evidence?.done ?? '',
    commissioner: start.commissioner, degraded: start.roles_degraded, limits: start.limits, route: start.route,
    step: 'plan', plan: null, active: null, activatedAt: -1, since: new Map(), revising: null, reviewNotes: null, coverage: null,
    versions: 0, reviews: 0, sendBacks: 0, searches: 0, pending: false, report: null, lastGate: null, rejected: new Set(), lateSinceNP: false,
    used: { author: new Set(), planner: new Set(), reviewer: new Set(), searcher: new Set(), grader: new Set(), writer: new Set() }, roundGraders: new Set(),
  };
  // 사람이 한 말 전부 = 처음 한 말 + 인터뷰에서 한 답(한 낱말 답은 물음 없이는 뜻이 없어 뺀다)
  st.said = [st.words, ...st.answers.map((x) => x.a).filter((t) => letters(t) > 4)].join('\n');
  st.short = st.answers.map((x) => x.a).filter((t) => letters(t) <= 4).join('\n');   // 표에 담아도 되고 안 담아도 된다
  // since = 축마다 «이 자리 뒤의 근거만 새 근거»인 자리 — 고친 축이 앞 판 근거로 지나가지 않게
  const activate = (i, open) => { st.active = st.plan; st.activatedAt = i; for (const id of open) st.since.set(id, i); st.step = 'search'; st.reviewNotes = null; };
  led.forEach((e, i) => {
    if (e.event === 'plan') {
      st.plan = e; st.versions = e.version; st.used.author.add(nameKey(e.by));
      if (!st.revising) st.used.planner.add(nameKey(e.by));
      if (e.mode === 'rewrite') { st.active = e; st.step = 'report'; }
      else if (e.mode === 'small') activate(i, e.open_frames);
      else st.step = 'plan_review';
    } else if (e.event === 'plan_review') {
      st.reviews += 1;
      if (nameKey(e.by) !== nameKey(st.commissioner)) st.used.reviewer.add(nameKey(e.by));
      if (e.verdict === 'P') { st.coverage = e.coverage; activate(i, e.open_frames); }
      else { st.step = 'plan'; st.reviewNotes = e.problems; }
    } else if (e.event === 'submit') {
      if (e.searched_by) st.used.searcher.add(nameKey(e.searched_by));
      if (e.graded_by) { st.used.grader.add(nameKey(e.graded_by)); st.roundGraders.add(nameKey(e.graded_by)); }
      st.pending = true;
    } else if (e.event === 'gate') {
      if (e.decision === 'incomplete' || e.decision === 'done_check_required') return;
      st.lastGate = e; st.roundGraders = new Set();
      if (e.rule !== 'deadline' || st.pending) st.searches += 1;   // 시한으로 멈춰도 찾은 라운드는 센다
      st.pending = false;
      if (e.decision === 'closed_no_search') { st.step = 'closed'; return; }
      if (e.rule === 'deadline') { st.plan = st.active; st.lateSinceNP = true; }   // 고치던 기획은 버리고 근거를 모은 기획으로 쓴다
      if (e.decision === 'done' || e.decision === 'done_with_gaps') st.step = 'report';
      if (e.decision === 'escalate') { st.step = 'plan'; st.route = 'full'; st.reviewNotes = ['줄인 순서로 두 번 찾았지만 모자랐다 — 무엇을 어디서 찾을지부터 다시 짠다']; }
    } else if (e.event === 'report') { st.report = e; st.used.writer.add(nameKey(e.written_by)); st.step = 'accept'; }
    else if (e.event === 'accept') {
      if (e.decision !== 'revise_plan') { st.step = 'closed'; return; }
      st.rejected.add(st.report.text_key ?? e.report_sha256); st.lateSinceNP = false;
      st.sendBacks += 1; st.revising = e; st.step = 'plan'; st.route = 'full';
    }
  });
  if (st.plan && st.plan.mode === 'full') st.route = 'full';
  return st;
}
/** 다시 검색할 수 있나 — 처음 검색 1번 + 추가 검색(판이 바뀌어도 모두 합쳐 셈). */
const letters = (t) => (nfc(t).match(/[\p{L}\p{N}]/gu) || []).length;
export const canSearch = (st) => st.searches <= st.limits.extra_searches;
export function at(st, step) {
  need(st.step === step, st.step === 'closed' ? `이미 끝난 조사다. 지금 차례는 ${STEP_KO.closed}` : `순서가 아니다. 지금 차례는 ${STEP_KO[st.step]}`);
}
/** 이름 겹침 검사 — 하위 에이전트를 못 여는 환경(까닭 기록됨)에서는 풀린다. */
function apart(st, by, others, msg) { if (!st.degraded) need(!others.has(nameKey(by)), msg); }
const only = (...xs) => new Set(xs.filter(Boolean).map(nameKey));

// ── 사람 말 조각 대조 ────────────────────────────────────────────────────
const GLUE_RE = /그리고|또한|그다음|다음|(?:찾아|알려|적어|정리해|확인해|조사해|비교해|해)\s*(?:줘|주세요|주십시오|주시고|주고|봐)요?|찾(?:고|아서)|(?:알아)?봐\s*줄래요?|줄래요?|감사(?:합니다|해요)?|좀|부탁\s*(?:해요?|드려요|드립니다|합니다)?|첫째|둘째|셋째|\b(?:and|also|please|then)\b/giu;
/** 조각들이 사람 말을 다 덮나. 돌려줌 = 안 덮인 말들(잇는 말·맺는 말만 남은 것은 뺀다). 사람 말에 없는 조각이면 던진다. */
function leftover(words, saids, optional = '') {
  const chars = [...nfc(words)].map((c, i) => ({ c, i })).filter(({ c }) => !/\s/.test(c));
  const flat = chars.map(({ c }) => c).join('');
  const units = chars.flatMap(({ c }, k) => Array(c.length).fill(k)); // 코드 단위 자리 → 글자 자리
  const hit = new Array(chars.length).fill(false);
  for (const s of saids) {
    const q = squash(s);
    if (q && !flat.includes(q) && squash(optional).includes(q)) continue;
    need(q.length >= 2 && flat.includes(q), `사람 말에 없는 조각이다: «${nfc(s).slice(0, 80)}» — said 는 사람이 한 말을 글자 그대로 잘라 담는다`);
    for (let p = flat.indexOf(q); p !== -1; p = flat.indexOf(q, p + 1)) for (let u = p; u < p + q.length; u++) hit[units[u]] = true;
  }
  const all = [...nfc(words)];
  const out = [];
  let run = [];
  const flush = () => {
    const t = run.length ? all.slice(run[0].i, run.at(-1).i + 1).join('') : '';
    if (letters(t.replace(GLUE_RE, '')) > 2) out.push(t);
    run = [];
  };
  chars.forEach((x, k) => { if (hit[k]) flush(); else run.push(x); });
  flush();
  return out;
}

// ── 2 기획 ──────────────────────────────────────────────────────────────
const SCORING_TALK = /문\s*턱|합격선|통과\s*(?:선|점)|채점표|채점\s*기준|(?:출처|근거)\s*점수|(?:출처|근거|자료|원본)[^.\n]{0,25}통과|[A-F]\s*등급|등급\s*점수|합계\s*\d+\.\d|가중치|모으면\s*(?:충분|끝)|pass[_ ]?threshold|\bthreshold\s*[:=]|passing\s+score/i;
const bare = (s) => nfc(s).replace(/[\s'"\\]+/g, '');

/** 시드 글의 acceptance_criteria 줄 수(못 읽으면 0 — 세지 못한 것으로 막지 않는다). */
function seedItems(yaml) {
  const m = yaml.match(/^acceptance_criteria:[ \t]*\n((?:[ \t]*-[^\n]*\n?|[ \t]+[^\n]*\n?|[ \t]*\n)*)/m);
  const first = m?.[1].match(/^([ \t]*)- /m);
  return first ? m[1].split('\n').filter((l) => l.startsWith(`${first[1]}- `)).length : 0;
}
function readSeed(seed, st, criteria) {
  // 끝 기준은 그대로 두고 축만 고쳤으면 앞 판의 시드(또는 기획 파일이라는 까닭)가 그대로 맞다.
  const texts = (cs) => JSON.stringify(cs.map((c) => bare(c.text)).sort());
  if (!seed && st.plan && st.plan.seed?.source !== 'small' && texts(criteria) === texts(st.plan.criteria)) return { ...st.plan.seed, reused: true };
  need(seed && typeof seed === 'object', 'seed 가 필요하다 — ouroboros_generate_seed 로 만든 시드({source:"ouroboros", seed_id, seed_yaml}). 우로보로스가 없는 환경이면 {source:"plan-file", reason:"없는 까닭 한 줄"}');
  if (seed.source === 'plan-file') {
    need(typeof seed.reason === 'string' && seed.reason.trim() && !LINE_BREAK.test(seed.reason.trim()), 'seed.reason 이 필요하다 — 우로보로스를 못 쓰는 까닭 한 줄');
    need(!st.p1.operator_clarification || letters(seed.reason) >= 8, '이 조사는 우로보로스 인터뷰로 시작했다 — ouroboros_generate_seed 로 시드를 만들어 낸다. 그 뒤 우로보로스가 끊겼으면 reason 에 무엇을 불렀고 무슨 오류가 났는지 적는다(끝 줄에 남는다)');
    return { source: 'plan-file', reason: seed.reason.trim() };
  }
  need(seed.source === 'ouroboros', 'seed.source 는 ouroboros|plan-file 가운데 하나다');
  const yaml = typeof seed.seed_yaml === 'string' ? seed.seed_yaml : '';
  need(/^seed_[0-9a-z]{6,40}$/.test(seed.seed_id || '') && yaml.includes(`seed_id: ${seed.seed_id}`), 'seed.seed_id 가 seed_yaml 안의 seed_id 와 같아야 한다 — 도구가 돌려준 시드 글 전문을 그대로 넣는다');
  const missing = criteria.filter((c) => !bare(yaml).includes(bare(c.text)));
  need(!missing.length, `시드 글에 없는 끝 기준: ${missing.map((c) => c.id).join(', ')} — 기획의 끝 기준은 시드의 acceptance_criteria 를 글자 그대로 쓴다. 끝 기준을 고쳤으면 고친 글로 시드를 다시 만든다`);
  const items = seedItems(yaml);
  need(items <= criteria.length, `시드의 끝 기준은 ${items}개인데 기획에는 ${criteria.length}개다 — 빠뜨린 줄을 옮기거나, 뺄 것이면 뺀 글로 시드를 다시 만든다`);
  return { source: 'ouroboros', seed_id: seed.seed_id, seed_yaml: yaml };
}

function readPlan(args, ctx, st) {
  const criteria = (Array.isArray(args.criteria) ? args.criteria : []).map((c, i) => {
    need(c && /^c\d{1,2}$/.test(c.id || ''), `criteria[${i}].id 는 c1, c2 … 꼴이어야 한다`);
    return { id: c.id, text: line(c.text, `criteria ${c.id}.text`, 2000), ...(c.from ? { from: line(c.from, `criteria ${c.id}.from`, 2000) } : {}) };
  });
  need(criteria.length >= 1 && criteria.length <= 12, '끝 기준(criteria)은 1~12개다 — 하나씩 «채워졌나»를 예·아니오로 답할 수 있는 줄');
  need(new Set(criteria.map((c) => c.id)).size === criteria.length, 'criteria 의 id 가 겹친다');
  const ids = new Set(criteria.map((c) => c.id));
  const axes = (Array.isArray(args.axes) ? args.axes : []).map((a, i) => {
    need(a && /^f\d{1,2}$/.test(a.id || ''), `axes[${i}].id 는 f1, f2 … 꼴이어야 한다`);
    const cs = Array.isArray(a.criteria) ? a.criteria : [];
    for (const c of cs) need(ids.has(c), `축 ${a.id} 가 없는 끝 기준 ${c} 를 가리킨다`);
    return { id: a.id, name: line(a.name, `axes ${a.id}.name`, 80), find: line(a.find, `axes ${a.id}.find`, 2000), criteria: cs, ...(a.refute === true ? { refute: true } : {}) };
  });
  need(axes.length >= 2 && axes.length <= 6, '조사 축(axes)은 2~6개다');
  need(new Set(axes.map((a) => a.id)).size === axes.length, 'axes 의 id 가 겹친다');
  need(axes.some((a) => a.refute) && axes.some((a) => !a.refute), '반대 근거를 찾는 축(refute: true)이 적어도 하나, 그렇지 않은 축도 적어도 하나 있어야 한다 — 찾는 이와 뒤집는 이를 나눈다');
  const orphan = criteria.filter((c) => !axes.some((a) => a.criteria.includes(c.id)));
  need(!orphan.length, `아무 축도 맡지 않은 끝 기준: ${orphan.map((c) => c.id).join(', ')}`);
  const goal = line(args.goal, 'goal(찾을 것)'), scope = line(args.scope, 'scope(범위)'), as_of = line(args.as_of, 'as_of(기준일)', 120);
  // 사람이 정한 끝 기준(모호도 게이트 evidence.done)의 부분이 기획에 빠짐없이 옮겨졌나 — 뒤의 끝 기준 대조가 기획의 끝 기준을 자로 쓰므로 여기서 본다.
  const has = criteria.flatMap((c) => [c.text, c.from]).filter(Boolean).map((t) => squash(t).toLowerCase());
  const lost = ctx.doneParts(st.doneText).filter((p) => !has.some((t) => t.includes(squash(p).toLowerCase())));
  need(!lost.length, `사람이 정한 끝 기준 가운데 기획에 없는 부분: ${lost.map((p) => `«${p}»`).join(' · ')} — 그 부분을 채우는 criteria 의 from 에 글자 그대로 적는다`);
  // 기획은 워커에게 가는 글의 재료다 — 채점 이야기가 여기로 새면 숨김이 깨진다. 사람 말에 있는 낱말(주제)은 뺀다.
  const own = `${st.said} ${st.start.question} ${st.doneText}`;
  const talk = [goal, scope, as_of, ...criteria.map((c) => c.text), ...axes.flatMap((a) => [a.name, a.find])].map((t) => t.match(SCORING_TALK)?.[0]).filter((w) => w && !squash(own).includes(squash(w)));
  need(!talk.length, `기획에 채점 이야기가 있다(«${talk[0]}») — 이 글은 검색 워커에게 간다. 무엇을 찾을지만 적는다`);
  return { goal, scope, as_of, criteria, axes };
}

/** 바뀐 축 = 새 축 · 이름이나 찾을 것이 바뀐 축 · 맡은 끝 기준(목록이나 글)이 바뀐 축 */
function changedAxes(prev, next) {
  const sig = (p) => new Map(p.axes.map((a) => [a.id, JSON.stringify([even(a.name), even(a.find), !!a.refute, a.criteria.map((id) => even(p.criteria.find((c) => c.id === id).text)).sort()])]));
  // 범위나 기준일이 바뀌면 모든 축의 워커 글이 바뀐다
  const was = prev && even(prev.scope) === even(next.scope) && even(prev.as_of) === even(next.as_of) ? sig(prev) : new Map();
  return [...sig(next)].filter(([id, s]) => was.get(id) !== s).map(([id]) => id);
}
// 빈칸만 다르면 같은 기획이다
const planKey = (p) => JSON.stringify([p.goal, p.scope, p.as_of].map(squash).concat(p.criteria.map((c) => [c.id, squash(c.text)]), p.axes.map((a) => [a.id, squash(a.name), squash(a.find), !!a.refute, a.criteria])));

export function planStep(st, args, ctx) {
  at(st, 'plan');
  const by = name(args.by, 'by');
  const body = readPlan(args, ctx, st);
  const version = st.versions + 1;
  let changes;
  if (version > 1) {
    changes = (Array.isArray(args.changes) ? args.changes : []).map((c) => ({ what: line(c?.what, 'changes.what'), why: line(c?.why, 'changes.why') }));
    need(changes.length, '두 번째 기획부터는 changes[{what, why}] 가 필요하다 — 무엇을 왜 바꿨나');
  }
  if (!st.revising) {
    // 작은 조사가 전체 순서로 올라가면 검색·채점한 이가 있는 채로 기획을 다시 쓴다
    apart(st, by, st.used.grader, '채점한 이는 기획을 쓰지 않는다 — 채점 기준을 아는 이의 글이 워커에게 간다. 발주자나 새 에이전트가 쓴다');
    apart(st, by, st.used.searcher, '검색한 이는 기획을 쓰지 않는다 — 발주자나 새 에이전트가 쓴다');
  } else {
    apart(st, by, only(st.commissioner), '발주자는 돌려보낸 기획을 직접 고치지 않는다 — 독립 검토자가 고친다');
    apart(st, by, st.used.planner, '돌려보낸 기획을 처음 쓴 이가 다시 고치지 않는다 — 독립 검토자가 고친다');
    apart(st, by, st.used.grader, '채점한 이는 기획을 고치지 않는다 — 채점 기준을 아는 이의 글이 워커에게 간다. 독립 검토자가 고친다');
    apart(st, by, st.used.writer, '보고서를 쓴 이는 기획을 고치지 않는다 — 독립 검토자가 고친다');
    apart(st, by, st.used.searcher, '검색한 이는 기획을 고치지 않는다 — 독립 검토자가 고친다');
  }
  const sameAs = (p) => !!p && planKey(p) === planKey(body);
  const notes = typeof args.writing_notes === 'string' ? nfc(args.writing_notes).trim() : '';
  if (sameAs(st.active) || sameAs(st.plan)) {
    // 근거는 충분한데 글이 못 담은 때 — 기획이 그대로라 다시 볼 것도 다시 찾을 것도 없다.
    need(st.revising && sameAs(st.active) && notes, '바뀐 것이 없는 기획이다 — 끝 기준·축을 고치거나, 근거는 충분한데 보고서만 모자라면 writing_notes 에 글 고칠 곳을 적는다');
    return { event: { event: 'plan', mode: 'rewrite', version, by, ...body, seed: st.active.seed, changes, writing_notes: notes } };
  }
  const open = changedAxes(st.active, body);
  need(!st.active || open.length, '바뀐 축이 없다 — 끝 기준이나 축의 찾을 것을 고쳐야 다시 찾는다');
  need(canSearch(st), '추가 검색을 다 썼다 — 새로 찾게 하는 기획은 낼 수 없다. 기획은 그대로 두고 writing_notes 에 글 고칠 곳만 적는다(못 찾은 것은 보고서 맨 위에 적는다)');
  const small = st.route === 'small' && !st.active && body.criteria.length === 1 && body.axes.length === 2;
  const seed = small && !args.seed ? { source: 'small' } : readSeed(args.seed, st, body.criteria);
  return { event: { event: 'plan', mode: small ? 'small' : 'full', version, by, ...body, seed, ...(changes ? { changes } : {}), ...(notes ? { writing_notes: notes } : {}), ...(small ? { open_frames: open } : {}) } };
}

// ── 3 기획 검토 ─────────────────────────────────────────────────────────
/** 이 기획을 누가 봐야 하나: 독립 검토자가 고친 기획 = 정한 대로(기본 발주자) · 그 밖(발주자 쪽이 쓴 기획) = 새 독립 검토자 */
export function reviewerFor(st) {
  const byReviewer = !!st.revising || st.used.reviewer.has(nameKey(st.plan.by));
  return byReviewer && st.start.replan_reviewer === 'commissioner' ? 'commissioner' : 'new_reviewer';
}
const CHECK_KEYS = ['covers_words', 'countable', 'axes_fill', 'no_scoring_talk'];
export function reviewStep(st, args) {
  at(st, 'plan_review');
  const by = name(args.by, 'by');
  apart(st, by, only(st.plan.by), `기획을 쓴 이와 보는 이가 같은 이름이다(${by}) — 쓰지 않은 이가 본다`);
  if (reviewerFor(st) === 'commissioner') {
    if (!st.degraded) need(nameKey(by) === nameKey(st.commissioner), `독립 검토자가 고친 기획은 발주자(${st.commissioner})가 본다 — 새 검토자에게 맡기려면 시작할 때 replan_reviewer=new_reviewer`);
  } else {
    apart(st, by, only(st.commissioner), '발주자는 자기 쪽에서 쓴 기획을 스스로 검토하지 않는다 — 새 독립 검토자를 연다');
    const seen = new Set([...st.used.author, ...st.used.reviewer, ...st.used.searcher, ...st.used.grader, ...st.used.writer]);
    apart(st, by, seen, `이 조사에서 이미 다른 일을 한 이름이다(${by}) — 새 검토자를 연다`);
  }
  need(args.verdict === 'P' || args.verdict === 'NP', 'verdict 는 P|NP 다');
  const checks = {};
  for (const k of CHECK_KEYS) { need(typeof args.checks?.[k] === 'boolean', `checks.${k} 가 없다 — ${CHECK_KEYS.join('·')} 넷을 true|false 로`); checks[k] = args.checks[k]; }
  const problems = (Array.isArray(args.problems) ? args.problems : []).filter((p) => typeof p === 'string' && p.trim()).map((p) => nfc(p).trim());
  const ids = new Set(st.plan.criteria.map((c) => c.id));
  const coverage = (Array.isArray(args.coverage) ? args.coverage : []).map((r) => {
    const said = line(r?.said, 'coverage.said', 4000);
    const cs = Array.isArray(r.criteria) ? r.criteria : [];
    for (const c of cs) need(ids.has(c), `coverage 가 없는 끝 기준 ${c} 를 가리킨다`);
    const out = typeof r.left_out_reason === 'string' ? nfc(r.left_out_reason).trim() : '';
    need(cs.length || out, `«${said.slice(0, 60)}» 조각에 이은 끝 기준도 뺀 까닭(left_out_reason)도 없다`);
    need(squash(said).length <= (cs.length ? 160 : 300), `«${said.slice(0, 40)}…» 조각이 너무 길다 — 한 조각에 하나씩 잘라 끝 기준에 잇거나 뺀 까닭을 적는다`);
    return { said, ...(cs.length ? { criteria: cs } : { left_out_reason: out }) };
  });
  for (const x of coverage.filter((c) => !c.criteria)) {
    const inner = coverage.find((c) => c.criteria && squash(x.said).includes(squash(c.said)));
    need(!inner, `뺀 조각 «${x.said.slice(0, 60)}» 안에 끝 기준에 이은 말 «${inner?.said}» 이 들어 있다 — 뺄 말과 이을 말을 따로 자른다`);
  }
  if (args.verdict === 'NP') {
    need(problems.length, 'NP 에는 problems(무엇이 왜 모자란가 · 어떻게 고치면 되나)가 하나 이상 필요하다');
    return { event: { event: 'plan_review', version: st.plan.version, by, verdict: 'NP', checks, coverage, problems } };
  }
  const bad = CHECK_KEYS.filter((k) => !checks[k]);
  need(!bad.length, `P 인데 checks 가 false 다: ${bad.join(', ')} — 모자라면 NP 로 낸다`);
  need(coverage.some((r) => r.criteria), 'P 에는 coverage(사람 말 조각 → 끝 기준) 표가 필요하다');
  const rest = leftover(st.said, coverage.map((r) => r.said), st.short);
  need(!rest.length, `coverage 가 안 덮은 사람 말: ${rest.map((t) => `«${t.slice(0, 120)}»`).join(' · ')} — 끝 기준에 잇거나 뺀 까닭을 적는다. 이을 끝 기준이 없으면 NP 다`);
  return { event: { event: 'plan_review', version: st.plan.version, by, verdict: 'P', checks, coverage, problems, open_frames: changedAxes(st.active, st.plan) } };
}

// ── 4·5 검색 · 검색 검토 ─────────────────────────────────────────────────
export function submitStep(st, args) {
  at(st, 'search');
  need(st.active.axes.some((a) => a.id === args.frame_id), `기획에 없는 축이다: ${args.frame_id} — ${st.active.axes.map((a) => a.id).join(', ')} 가운데 하나`);
  const s = name(args.searched_by, 'searched_by'), g = name(args.graded_by, 'graded_by');
  apart(st, g, only(s), `찾은 이와 채점한 이가 같은 이름이다(${g}) — 찾지 않은 이가 채점한다`);
  apart(st, g, only(st.commissioner), '발주자는 근거를 채점하지 않는다 — 새 독립 채점자를 연다');
  apart(st, s, only(st.commissioner), '발주자는 직접 검색하지 않는다 — 검색 워커를 연다');
  apart(st, g, st.used.searcher, `이 조사에서 검색을 한 이름이다(${g}) — 새 독립 채점자를 연다`);
  apart(st, g, new Set([...st.used.author, ...st.used.reviewer]), `이 조사에서 기획을 맡은 이름이다(${g}) — 새 독립 채점자를 연다`);
  if (!st.roundGraders.has(nameKey(g))) apart(st, g, st.used.grader, `앞 라운드를 채점한 이름이다(${g}) — 다시 찾을 때마다 새 채점자를 연다`);
  apart(st, g, st.used.writer, `이 조사에서 보고서를 쓴 이름이다(${g}) — 새 독립 채점자를 연다`);
  apart(st, s, st.used.writer, `이 조사에서 보고서를 쓴 이름이다(${s}) — 검색은 다른 이가 한다`);
  apart(st, s, new Set([...st.used.grader, ...st.used.reviewer]), `이 조사에서 검토를 맡은 이름이다(${s}) — 검색은 다른 이가 한다`);
  apart(st, s, st.used.author, `이 조사에서 기획을 쓴 이름이다(${s}) — 검색은 다른 이가 한다`);
  return { searched_by: s, graded_by: g };
}

/** 재조사를 시킨 축에 그 뒤로 새 제출이 없으면 그 축 번호 — 같은 근거를 다시 재면 추가 검색만 헛되이 쓰인다. */
export function awaitedAxis(led, st) {
  if (st.lastGate?.decision !== 'reinvestigate') return null;
  const since = led.indexOf(st.lastGate);
  return led.some((e, i) => i > since && e.event === 'submit' && e.frame_id === st.lastGate.frame_id) ? null : st.lastGate.frame_id;
}
const recKey = (key, text) => (x) => JSON.stringify(Object.keys(x ?? {}).sort().map((k) => [k, k === 'url' ? key(x[k]) : typeof x[k] === 'string' ? text(x[k]) : x[k]]));
/** 그 축에 이미 낸 것뿐인가 — 새로 나온 것이 하나도 없는 제출. */
export function onlyOld(led, frame_id, sources) {
  const rec = recKey(pageKey, squash), seen = new Set(led.filter((e) => e.event === 'submit' && e.frame_id === frame_id).flatMap((e) => e.sources.map(rec)));
  return sources.every((x) => seen.has(rec(x)));
}
/** 같은 축에 앞서 낸 것과 같은 제출(차례·빈칸만 바꾼 것도 같다): 'repeat' = 같은 부름을 또 한 것 · 'stale' = 새로 찾을 차례에 옛것만 낸 것. */
export function sameSubmit(led, st, { frame_id, searched_by, graded_by }, sources, nothing) {
  const mine = led.map((e, i) => ({ e, i })).filter(({ e }) => e.event === 'submit' && e.frame_id === frame_id);
  const last = mine.at(-1), since = st.since.get(frame_id) ?? -1;
  // 주소나 글을 바로잡아 다시 낸 것을 «같은 부름»으로 치면 고친 것이 기록에 안 남는다
  const rec = recKey(urlKey, even), keys = new Set(sources.map(rec)), nk = squash(nothing);
  if (last && last.i > since && last.i > led.indexOf(st.lastGate) && last.e.searched_by === searched_by && last.e.graded_by === graded_by) {
    const was = new Set(last.e.sources.map(rec));
    if (was.size === keys.size && [...keys].every((k) => was.has(k)) && squash(last.e.nothing_found) === nk) return 'repeat';
  }
  // 새로 찾을 차례 = 재조사를 시킨 축이거나, 기획을 고쳐 다시 여는 축인데 아직 낸 것이 없을 때
  if (!mine.length || !(awaitedAxis(led, st) === frame_id || last.i < since)) return null;
  if (!onlyOld(led, frame_id, sources)) return null;
  // 새로 나온 것이 없어도, 이번에 어디를 찾았는지가 있으면 다시 찾은 것이다
  return !nk || mine.some(({ e }) => e.nothing_found && squash(e.nothing_found) === nk) ? 'stale' : null;
}

// ── 6 쓰기 ──────────────────────────────────────────────────────────────
const URL_RE = /https?:\/\/[^\s<>"'`|[\]（）«»「」『』“”‘’，。、]+/g;
/** 짝 없는 닫는 괄호가 처음 나온 자리에서 자른다: «[글](https://a/x)는» → https://a/x · «https://a/Foo_(bar)» 는 그대로. */
function cutParen(u) {
  let depth = 0;
  for (let i = 0; i < u.length; i++) {
    if (u[i] === '(') depth++;
    else if (u[i] === ')' && --depth < 0) return u.slice(0, i);
  }
  return u;
}
const TAIL_RE = /[.,;:!?*_·]+$/;
/** % 표기만 고르게 — 한글 그대로와 %EB…, 글자와 그 글자의 % 표기는 같은 바이트다. / 와 %2F 처럼 뜻이 갈리는 글자는 안 푼다. */
const pct = (s) => s.replace(/[^\x21-\x7e]+/g, encodeURIComponent)
  .replace(/%[0-9a-f]{2}/gi, (h) => { const c = String.fromCharCode(parseInt(h.slice(1), 16)); return /[\w.~-]/.test(c) ? c : h.toUpperCase(); });
/** «정말 낸 주소인가»를 가르는 열쇠. 어느 서버에서나 같은 요청이 되는 표기만 같게 본다(스킴·호스트 대소문자 · 기본 포트 · % 표기 · 쪽 안의 자리 #…).
 *  경로와 쿼리의 대소문자 · http/https · www · 끝 / 는 서버에 따라 다른 쪽이다 — 합치면 안 연 주소가 근거로 지나간다. */
export function urlKey(u) {
  const raw = String(u ?? '').trim(), m = raw.match(/^(https?):\/\/([^/?#\s\\]+)([^\s#]*)(#\S*)?$/i);
  if (!m) return raw;
  try { return new URL(`${m[1]}://${m[2]}/`).href.slice(0, -1) + pct((m[3].startsWith('/') ? '' : '/') + m[3]) + (/^#[/!]/.test(m[4] ?? '') ? pct(m[4]) : ''); } catch { return raw; }
}
/** «같은 쪽을 두 번 세나»·«새로 나온 것이 있나»를 가르는 열쇠 — http/https · www · 끝 / 까지 합친다. 셈에만 쓴다:
 *  여기서 합쳐져 빠진 주소도 낸 주소라, 대조표를 맞춰 보는 목록과 글쓴이에게 줄 근거에서는 빼지 않는다. */
export const pageKey = (u) => urlKey(u).replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/+$/, '');
// 맨 주소에 붙여 쓴 조사(«https://a/x에서»)와 괄호(«https://a/x(s007)을»). 조사가 주소의 일부인지는 글만 보고 모르니, 떼면 근거 목록에 있을 때만 뗀다
const JOSA_RE = /(?<=[A-Za-z0-9/)])(?:은|는|이|가|을|를|에|의|도|와|과|만|로|으로|에서|에는|에도|에서는|에서도|부터|까지|라고|이다|입니다)$/;
const PAREN_RE = /(?<=[A-Za-z0-9/])\([^()]*\)?[가-힣]*$/;
/** 보고서 속 주소 가운데 근거 목록에 없는 것. */
export function unlistedUrls(text, urls) {
  const known = new Set(urls.map(urlKey));
  // 날것부터, 꼬리 문장부호를 하나씩 떼며 맞춰 본다(«…/Yahoo!» 처럼 부호로 끝나는 주소도 있다)
  const listed = (u) => { for (let x = u; ; x = x.slice(0, -1)) { if (known.has(urlKey(x))) return true; if (!TAIL_RE.test(x)) return false; } };
  return [...new Set([...text.matchAll(URL_RE)].flatMap(([raw]) => {
    const cut = cutParen(raw), show = cut.replace(TAIL_RE, '');
    return [raw, cut, show.replace(JOSA_RE, ''), show.replace(PAREN_RE, '')].some(listed) ? [] : [show];
  }))];
}
export function reportStep(st, args, { text, sha256, path, key }, sources) {
  need(st.step === 'report' || st.step === 'accept', `순서가 아니다. 지금 차례는 ${STEP_KO[st.step]}`); // 평가 전에는 고친 보고서를 다시 낼 수 있다
  const by = name(args.written_by, 'written_by');
  apart(st, by, only(st.commissioner), '발주자는 보고서를 쓰지 않는다 — 평가할 이가 쓴 글이 된다. 글 쓰는 에이전트를 연다');
  apart(st, by, st.used.searcher, `이 조사에서 검색을 한 이름이다(${by}) — 글쓴이는 따로 연다`);
  // 작은 조사만 채점자가 답을 써도 된다
  apart(st, by, new Set([...st.used.author, ...st.used.reviewer, ...(st.route === 'small' ? [] : st.used.grader)]), `이 조사에서 기획·검토·채점을 맡은 이름이다(${by}) — 글쓴이는 따로 연다`);
  need(text.trim(), '보고서 파일이 비어 있다');
  // 돌려보낸 글을 그대로(빈칸만 바꿔) 다시 내면 되돌림 한 번이 헛되이 쓰인다. 돌려보낸 뒤 시한이 됐으면 모은 것으로 끝내야 하니 받는다.
  need(st.lateSinceNP || !(st.rejected.has(key) || st.rejected.has(sha256)), '발주자가 돌려보낸 보고서와 글자가 똑같다 — 돌려보낸 까닭대로 고친 보고서를 낸다');
  const unlisted = unlistedUrls(text, sources.map((x) => x.url));
  return { event: { event: 'report', version: st.plan.version, written_by: by, report_path: path, sha256, text_key: key, bytes: Buffer.byteLength(text, 'utf8'), unlisted_urls: unlisted } };
}

// ── 7 발주자 평가 ───────────────────────────────────────────────────────
const RESULTS = ['met', 'not_found_disclosed', 'unmet'];
const plain = (s) => squash(s).replace(/[*_`#>|~\\]/g, '');
export function acceptStep(st, args, { text, sha256 }) {
  at(st, 'accept');
  const by = name(args.by, 'by');
  need(nameKey(by) === nameKey(st.commissioner), `마지막 평가는 발주자(${st.commissioner})가 한다`);
  need(sha256 === st.report.sha256, '보고서가 적은 뒤에 바뀌었다 — searchflow_report 로 다시 적고 평가한다');
  need(args.verdict === 'P' || args.verdict === 'NP', 'verdict 는 P|NP 다');
  const body = plain(text);
  const items = (Array.isArray(args.items) ? args.items : []).map((r) => {
    const said = line(r?.said, 'items.said', 4000);
    if (r.result === undefined && r.left_out_reason) return { said, left_out_reason: line(r.left_out_reason, 'items.left_out_reason') };
    need(RESULTS.includes(r.result), `items.result 는 ${RESULTS.join('|')} 가운데 하나다(«${said.slice(0, 40)}»)`);
    if (r.result === 'unmet') return { said, result: r.result, why: line(r.why, `«${said.slice(0, 40)}» 의 why(무엇이 안 채워졌나)`) };
    const where = line(r.where, `«${said.slice(0, 40)}» 의 where(그 답이 적힌 보고서 글)`);
    need(plain(where).length >= 8 && body.includes(plain(where)), `where 가 보고서에 없는 글이다: «${where.slice(0, 80)}» — 보고서에서 글자 그대로 따 온다`);
    return { said, result: r.result, where };
  });
  // 기획 검토가 나눈 조각이 있으면 그 조각 전부, 없으면(작은 조사) 사람 말 전체를 덮어야 한다.
  if (st.coverage) {
    const got = items.filter((r) => r.result).map((r) => squash(r.said));
    const lost = st.coverage.filter((r) => r.criteria && !got.some((g) => g.includes(squash(r.said))));
    need(!lost.length, `평가가 빠뜨린 사람 말: ${lost.map((r) => `«${r.said}»`).join(' · ')}`);
  } else {
    const rest = leftover(st.said, items.map((r) => r.said), st.short);
    need(!rest.length, `평가가 빠뜨린 사람 말: ${rest.map((t) => `«${t}»`).join(' · ')}`);
    need(items.some((r) => r.result), 'items 에 result 가 하나도 없다');
  }
  const unmet = items.filter((r) => r.result === 'unmet');
  need(args.verdict === 'NP' || !unmet.length, 'P 인데 unmet 이 있다 — 안 채워진 말이 있으면 NP 다');
  need(args.verdict === 'P' || unmet.length, 'NP 인데 unmet 이 없다 — 어느 말이 왜 안 채워졌는지 items 에 적는다');
  const soft = items.filter((r) => r.result === 'not_found_disclosed');
  // 돌려보낸 글자 그대로의 보고서는 시한 뒤에만 여기까지 온다 — 또 돌려보내도 달라질 것이 없으니 끝낸다
  const late = args.deadline_reached === true || st.rejected.has(st.report.text_key ?? st.report.sha256);
  let decision;
  if (args.verdict === 'P') decision = soft.length || st.lastGate?.decision === 'done_with_gaps' ? 'accepted_with_gaps' : 'accepted';
  else decision = late || st.sendBacks >= st.limits.send_backs ? 'closed_with_gaps' : 'revise_plan';
  const gaps = [...unmet.map((r) => `${r.said} — ${r.why}`), ...soft.map((r) => `${r.said} — ${r.where}`)];
  return { event: { event: 'accept', version: st.plan.version, by, verdict: args.verdict, decision, items, report_sha256: sha256, ...(late ? { deadline_reached: true } : {}) }, gaps };
}

/** 사람에게 보내는 답에 붙는 끝 줄 — 몇 번 돌았고 누가 평가했는지. 횟수는 조사마다 바꿀 수 있다는 것까지 적는다. */
export function closingLine(st, ev, startedAt, now) {
  const extra = Math.max(0, st.searches - 1);
  const min = Math.round((now - Date.parse(startedAt)) / 60000);
  return [
    `검색 라운드 ${st.searches} · 재조사 ${extra}회`, `판정 ${st.lastGate?.decision ?? '없음'}`,
    st.active.mode === 'small' ? `기획 ${st.versions}판(작은 조사 — 기획 검토 생략)` : `기획 ${st.versions}판(검토 ${st.reviews}번)`,
    `발주자 평가 ${ev.verdict}${ev.decision === 'closed_with_gaps' ? (ev.deadline_reached ? '(시한에 걸려 끝냄)' : '(되돌릴 횟수를 다 씀)') : ''}`,
    `추가 검색 ${extra}/${st.limits.extra_searches} · 발주자 되돌림 ${st.sendBacks}/${st.limits.send_backs} (횟수는 조사마다 조정 가능)`,
    ...(st.active?.seed?.source === 'plan-file' ? [`시드 없이 기획 파일(${st.active.seed.reason.slice(0, 80)})`] : []),
    `${min}분`, ...(st.degraded ? [`roles=degraded(${st.degraded})`] : []),
  ].join(' · ');
}

// ── 에이전트에게 그대로 넘기는 글 ─────────────────────────────────────────
// 발주자가 문장을 지어내면 그 문장에 판단이 실린다 — 워커 글과 같은 까닭으로 서버가 완성해 준다.
const box = (title, text) => `[${title}]\n<<<\n${text}\n>>>`;
const planText = (p) => [
  `찾을 것: ${p.goal}`, `범위: ${p.scope}`, `기준일: ${p.as_of}`, '끝 기준:',
  ...p.criteria.map((c) => `  ${c.id}. ${c.text}${c.from ? ` (사람 말·끝 기준에서: ${c.from})` : ''}`), '조사 축:',
  ...p.axes.map((a) => `  ${a.id}. ${a.name}${a.refute ? ' [반대 근거 축]' : ''} — ${a.find} (맡은 끝 기준: ${a.criteria.join(', ') || '없음'})`),
].join('\n');
const human = (st) => [
  box('사람이 한 말 — 글자 그대로', st.words),
  ...(nfc(st.start.question).trim() !== st.words ? [box('다듬은 질문', st.start.question)] : []),
  ...(st.answers.length ? [box('사람이 인터뷰에서 답한 것 — 글자 그대로', st.answers.map((x) => `물음: ${x.q}\n답: ${x.a}`).join('\n\n'))]
    : st.p1.operator_clarification ? [box('사람이 인터뷰에서 답한 것', st.p1.operator_clarification.answer_summary)] : []),
];
const sentBack = (st) => st.revising ? [box('발주자가 돌려보낸 까닭', st.revising.items.filter((r) => r.result === 'unmet').map((r) => `- «${r.said}» — ${r.why}`).join('\n'))] : [];

export function reviewBrief(st, plan) {
  return [
    '당신은 이 검색 기획을 쓰지 않은 검토자다. 아래 글만 보고 판단한다. 검색은 하지 않는다. 기획을 대신 고치지 말고 무엇이 모자란지 적는다.',
    ...human(st), box('사람이 정한 끝 기준', st.doneText || '(없음)'), box(`검색 기획 ${plan.version}판`, planText(plan)),
    ...(plan.changes ? [box('앞 판에서 바뀐 곳', plan.changes.map((c) => `- ${c.what} — ${c.why}`).join('\n'))] : []), ...sentBack(st),
    '볼 것:\n' +
    '1. covers_words — 사람이 한 말의 모든 부분이 끝 기준에 있나. 사람 말(인터뷰에서 답한 것 포함)을 처음부터 끝까지 조각내 coverage 에 담고, 조각마다 이어지는 끝 기준을 적는다. 조각은 조사와 맺음말까지 담아 자른다(«날짜»가 아니라 «날짜를 찾고»). 끝 기준이 필요 없는 조각(인사·시한·배경)은 left_out_reason 을 적는다. 이을 끝 기준이 없는 부탁이 있으면 NP.\n' +
    '2. countable — 끝 기준 하나하나를 보고서만 보고 «채워졌나»에 예·아니오로 답할 수 있나. «충분히»·«여러»처럼 셀 수 없는 말, 세상에 없을 수도 있는데 «못 찾으면 어디를 찾았는지»가 없는 줄은 NP.\n' +
    '3. axes_fill — 축대로 찾으면 끝 기준이 다 채워지나. 어디서 찾을지 짐작할 수 있나. 반대 근거 축이 이 질문의 답을 실제로 뒤집을 만한 것을 찾나.\n' +
    '4. no_scoring_talk — 출처를 몇 개 모으면 통과라거나 점수·등급 이야기가 섞이지 않았나(이 기획은 검색 워커에게 간다). 사람이 직접 개수를 정한 것은 괜찮다.',
    '돌려줄 것(JSON 하나만):\n{"verdict":"P|NP","checks":{"covers_words":true,"countable":true,"axes_fill":true,"no_scoring_talk":true},"coverage":[{"said":"사람 말 조각 그대로","criteria":["c1"]},{"said":"…","left_out_reason":"…"}],"problems":["무엇이 왜 모자라고 어떻게 고치면 되나"]}\n' +
    '넷 가운데 하나라도 false 면 NP. 고치면 좋겠지만 없어도 답이 나오는 것은 P 로 두고 problems 에 적는다.',
  ].join('\n\n');
}

/** columns = 보고서 칸 이름(report-contract.md §1). 서버가 읽어 넘기고, 못 읽었으면 빈 목록이다. */
export function writerBrief(st, byFrame, gaps, columns = []) {
  const p = st.active, rows = [], thrown = [];
  for (const a of p.axes) for (const s of byFrame.get(a.id) || []) {
    const r = `- [${a.id}] ${s.url}${s.claim ? ` — ${s.claim}` : ''}${s.published ? ` (발행 ${s.published})` : ''}`;
    if (s.status === 'used') rows.push(`${r} · 등급 ${s.grade}${s.stance ? ` · ${s.stance}` : ''}`); else thrown.push(`${r} · ${s.discard_reason || s.unreachable_reason || s.status}`);
  }
  return [
    '당신은 이 조사의 보고서를 쓰는 사람이다. 새로 검색하지 않고, 통과 여부도 판단하지 않는다. 평가는 발주자가 사람 말과 이 보고서만 놓고 한다.',
    ...human(st), box('검색 기획', planText(p)),
    box('쓸 수 있는 근거 — 원문 인용은 함께 받은 채점 파일과 워커 산출 파일에 있다', [...new Set(rows)].join('\n') || '(없음)'),
    ...(thrown.length ? [box('버렸거나 못 연 것 — «사용불가 원장» 칸에만 쓴다', [...new Set(thrown)].join('\n'))] : []),
    ...(gaps.length ? [box('못 채운 것 — 보고서 맨 위 «못 찾은 것» 절에 어디까지 찾았는지와 함께 적는다', gaps.map((g) => `- ${g}`).join('\n'))] : []),
    ...(p.writing_notes ? [box('이번에 고칠 곳', p.writing_notes)] : []), ...sentBack(st),
    '쓰는 법:\n' +
    '- 보고서는 발주자가 준 경로에 직접 파일로 저장한다. 이 파일이 산출물이고, 발주자는 이 파일만 읽고 평가한다. 저장했으면 저장한 경로만 돌려준다. 파일 쓰기가 막히면 다른 도구로 쓰려 하지 말고 보고서 전문만 돌려준다. 앞뒤에 다른 말을 붙이지 않는다.\n' +
    '- 첫 절에서 사람이 물은 것에 바로 답한다. 사람 말의 조각마다 답이 어디 있는지 눈에 보이게 쓴다.\n' +
    '- 위 근거에 없는 주장·주소·숫자를 쓰지 않는다. 근거가 약하면 약하다고, 없으면 «못 찾음 + 찾아 본 곳»이라고 쓴다.\n' +
    '- 이 결론을 흔드는 근거를 적고, 그래도 왜 이 결론인지(또는 왜 못 정하는지) 쓴다.\n' +
    (columns.length
      ? '- 아래 칸을 하나도 빼지 않고 쓴다. 줄 머리에 `- **칸 이름:** 내용` 꼴로 쓰고, 칸 이름은 바꾸거나 줄이지 않는다. 적을 것이 없는 칸은 «해당 없음»과 그 까닭을 쓴다. 칸마다 적을 내용은 references/report-contract.md 에 있다.\n' +
        columns.map((c) => `  - **${c}:**`).join('\n') + '\n- 유형별 배열은 references/synthesis.md 를 따른다.'
      : '- 칸 목록은 references/report-contract.md, 유형별 배열은 references/synthesis.md 를 따른다.'),
  ].join('\n\n');
}

export function acceptBrief(st, report) {
  const rows = st.coverage ? st.coverage.filter((r) => r.criteria).map((r) => `- «${r.said}»`).join('\n') : '(사람 말을 처음부터 끝까지 직접 조각낸다 — 답이 필요 없는 조각은 left_out_reason)';
  const cut = (st.coverage || []).filter((r) => !r.criteria).map((r) => `- «${r.said}» — ${r.left_out_reason}`).join('\n');
  return [
    '발주자의 마지막 평가다. 사람이 한 말과 보고서, 이 둘만 놓고 본다. 기획·채점 결과·워커 보고는 근거로 삼지 않는다 — 그대로 사람에게 드려도 되는지를 정한다.',
    ...human(st), box('하나씩 볼 조각', rows),
    ...(cut ? [box('검토자가 답이 필요 없다고 뺀 말 — 답이 필요한 것이 있으면 items 에 넣어 함께 본다', cut)] : []), `보고서: ${report.report_path}`,
    ...(report.unlisted_urls.length ? [box('근거 목록에 없는 주소가 보고서에 있다 — 지어낸 것인지 본다', report.unlisted_urls.join('\n'))] : []),
    '조각마다 하나: met = 보고서가 답한다(where 에 그 글을 글자 그대로) · not_found_disclosed = 못 찾았다고 어디까지 찾았는지와 함께 적혀 있다(where 에 그 글) · unmet = 답이 없거나 얼버무렸거나 묻지 않은 것에 답했다(why 에 무엇이 없는지). unmet 이 하나라도 있으면 NP.',
  ].join('\n\n');
}

export function revisionBrief(st, ev) {
  const more = canSearch(st);
  return [
    '당신은 독립 검토자다. 발주자가 보고서를 돌려보냈다. 돌려보낸 까닭을 보고 검색 기획을 고친다. 직접 검색하거나 보고서를 쓰지 않는다.',
    ...human(st), ...sentBack({ revising: ev }), box(`지금 기획 ${st.plan.version}판`, planText(st.plan)), `보고서: ${st.report.report_path}`,
    '먼저 가른다:\n' +
    '(가) 근거가 없어서 못 채웠다 → 끝 기준이나 축의 «찾을 것»을 고친다. 같은 곳을 한 번 더 찾게 하지 말고 다른 자리·다른 말로 찾게 한다. 바뀐 축만 다시 검색한다.\n' +
    '(나) 근거는 있는데 보고서가 못 담았다 → 기획은 그대로 두고 writing_notes 에 글 고칠 곳만 적는다.' +
    (more ? '' : '\n추가 검색을 다 써서 더 찾을 수 없다 — (나)만 된다. 못 찾은 것은 보고서 맨 위 «못 찾은 것»에 어디까지 찾았는지와 함께 적게 한다.'),
    '사람이 한 말에서 멀어지게 끝 기준을 낮추지 않는다. 세상에 없는 자료일 수 있으면 «없으면 찾아 본 곳을 적는다»를 끝 기준에 넣는다.',
    '돌려줄 것(JSON 하나만): 고친 기획 전체 {"goal","scope","as_of","criteria":[{"id","text","from"}],"axes":[{"id","name","find","criteria","refute"}],"changes":[{"what","why"}],"writing_notes":"(나)일 때"} — 안 바꾼 칸은 지금 글 그대로.',
  ].join('\n\n');
}
