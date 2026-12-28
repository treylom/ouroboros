#!/usr/bin/env node
// roles-e2e.mjs — 역할 나누기와 되돌리는 길을 서버 «밖에서» 재는 시험
//
// 계약:
//   argv : (없음) = 전 검사 · --server <경로> = 다른 서버 판을 잰다
//   exit : 0 = 전건 통과 · 1 = 어긋남 있음 · 2 = 시험 자체 실패(통과 취급 ❌)
//
// 서버를 import 하지 않고 stdio 로 왕복한다 — 호스트가 받는 것과 같은 것을 본다.
// 되는 길과 거부되는 길을 짝으로 잰다. 상태 폴더와 HOME 은 임시 폴더라 실제 기록을 건드리지 않는다.
// 외부 패키지 0.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeSize, unlistedUrls, writerBrief, replay } from './roles-flow.mjs';
import { readColumns } from './report-check.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const at = process.argv.indexOf('--server');
const SERVER = at > -1 ? process.argv[at + 1] : join(HERE, 'mcp-server.mjs');
const ROOT = mkdtempSync(join(tmpdir(), 'sf-roles-'));
process.on('exit', () => rmSync(ROOT, { recursive: true, force: true }));   // 중간에 멈춰도 치운다
const HOME = join(ROOT, 'home');
const STATE = join(ROOT, 'state');
mkdirSync(join(HOME, '.ouroboros', 'data'), { recursive: true });

const child = spawn(process.execPath, [SERVER], { env: { ...process.env, HOME, SEARCHFLOW_STATE_DIR: STATE, SEARCHFLOW_CRITERIA: '', SEARCHFLOW_PIN_TYPE: '' }, stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map();
createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id); });
const guard = setTimeout(() => { process.stderr.write('[roles-e2e] 120초 안에 안 끝남\n'); child.kill(); process.exit(2); }, 120000);
let seq = 0;
const rpc = (method, params) => new Promise((res) => { const id = ++seq; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
/** 도구 하나 부르기 — { ok, body, text } */
async function call(name, args) {
  const m = await rpc('tools/call', { name: `searchflow_${name}`, arguments: args });
  const text = m.result?.content?.[0]?.text ?? m.error?.message ?? '';
  if (m.error || m.result?.isError) return { ok: false, text };
  return { ok: true, body: JSON.parse(text), text };
}

const results = [];
const ok = (name, cond, detail = '') => results.push({ name, ok: !!cond, detail: String(detail).slice(0, 400) });
/** 거부돼야 하는 부름: 거부 + 그 까닭 글이 맞나 */
const refused = (name, r, re) => ok(`거부 — ${name}`, !r.ok && re.test(r.text), r.ok ? '통과해 버림' : r.text.split('\n')[0]);

// ── 표본 ──────────────────────────────────────────────────────────────
const WORDS = '오늘 18시까지 파이썬 3.14 정식판이 나온 날짜를 찾고, 그 전 마지막 후보판 날짜도 찾아 줘';
const DONE = '1. 정식판 날짜 확인 2. 마지막 후보판 날짜 확인';
const O4 = { goal: 'O', scope: 'O', done: 'O', constraints: 'O' };
const gate = (over = {}) => ({ verdicts: O4, initial_verdicts: O4, evidence: { goal: '날짜 찾기', scope: '파이썬 3.14', done: DONE, constraints: '오늘 18시' }, original_question: WORDS, ...over });
const C1 = '파이썬 3.14 정식판이 나온 날짜가 공식 문서로 확인된다';
const C2 = '3.14 마지막 후보판이 나온 날짜가 공식 문서로 확인된다';
const seedOf = (texts, id = 'seed_0a1b2c3d4e5f') => ({ source: 'ouroboros', seed_id: id,
  seed_yaml: `goal: x\nacceptance_criteria:\n${texts.map((t) => `- description: ${t.replace(/ (?=공식)/, '\n    ')}`).join('\n')}\nmetadata:\n  seed_id: ${id}\n` });
const plan = (over = {}) => ({
  by: 'planner-1', goal: '정식판과 마지막 후보판의 날짜', scope: 'python.org 와 PEP', as_of: '2026-12-28',
  criteria: [{ id: 'c1', text: C1, from: '정식판 날짜 확인' }, { id: 'c2', text: C2, from: '마지막 후보판 날짜 확인' }],
  axes: [{ id: 'f1', name: '정식판 날짜', find: '정식판 발표 글과 PEP 일정표', criteria: ['c1'] },
         { id: 'f2', name: '후보판 날짜', find: '마지막 후보판 발표 글', criteria: ['c2'] },
         { id: 'f3', name: '어긋나는 날짜', find: '공식 날짜와 다른 날짜를 적은 자료', criteria: [], refute: true }],
  seed: seedOf([C1, C2]), ...over });
const COVER = [{ said: '오늘 18시까지', left_out_reason: '시한 — 따로 지킨다' }, { said: '파이썬 3.14 정식판이 나온 날짜를 찾고', criteria: ['c1'] }, { said: '그 전 마지막 후보판 날짜도 찾아 줘', criteria: ['c2'] }];
const CHECKS = { covers_words: true, countable: true, axes_fill: true, no_scoring_talk: true };
const reviewP = (over = {}) => ({ by: 'reviewer-1', verdict: 'P', checks: CHECKS, coverage: COVER, problems: [], ...over });
const today = new Date().toISOString().slice(0, 10);
const src = (n, grade = 'ORIGINAL', extra = {}) => [
  { url: `https://python.org/${n}/a`, claim: `주장 ${n}`, grade, status: 'used', stance: 'refute', published: today },
  { url: `https://peps.python.org/${n}/b`, claim: `주장 ${n} 둘`, grade, status: 'used', ...extra }];
const DC = [{ item: C1, met: true, evidence_urls: ['https://python.org/f1/a'] }, { item: C2, met: true, evidence_urls: ['https://python.org/f2/a'] }];
let salt = 0;
const start = (over = {}) => call('start', { question: WORDS, salt: `s${++salt}`, deadline_source: 'operator', deadline_quote: '오늘 18시까지', commissioner: 'boss', gate: gate(), ...over });
/** 기획 검토 P 까지 */
async function ready(over = {}) {
  const s = (await start(over)).body.session_id;
  await call('plan', { session_id: s, ...plan() });
  const r = await call('plan_review', { session_id: s, ...reviewP() });
  return { s, r };
}
async function submitAll(s, { frames = ['f1', 'f2', 'f3'], grader = 'grader-1', grade } = {}) {
  let last;
  for (const f of frames) last = await call('submit', { session_id: s, frame_id: f, searched_by: `worker-${f}`, graded_by: grader, sources: src(f, grade).map((x) => ({ ...x, claim: `${x.claim} · ${grader}` })) });
  return last;
}
const REPORT = join(ROOT, 'report.md');
/** 돌려보낸 뒤 고쳐 쓴 보고서 */
const rewritten = (n) => writeFileSync(REPORT, `${GOOD}\n고쳐 씀 ${n}\n`, 'utf8');
const GOOD = '# 답\n\n정식판은 **2025년 10월 7일**에 나왔다(https://python.org/f1/a).\n\n마지막 후보판은 2025년 9월 18일에 나왔다(https://python.org/f2/a).\n';
/** 보고서까지 */
async function reported(over = {}) {
  const { s } = await ready(over);
  await submitAll(s);
  await call('gate', { session_id: s, done_check: DC });
  writeFileSync(REPORT, GOOD, 'utf8');
  const r = await call('report', { session_id: s, written_by: 'writer-1', report_path: REPORT });
  return { s, r };
}
const ITEMS_P = [{ said: COVER[1].said, result: 'met', where: '정식판은 2025년 10월 7일에 나왔다' }, { said: COVER[2].said, result: 'met', where: '마지막 후보판은 2025년 9월 18일에 나왔다' }];
const ITEMS_NP = [ITEMS_P[0], { said: COVER[2].said, result: 'unmet', why: '후보판 이름이 없다' }];
const ledger = (s) => readFileSync(join(STATE, 'sessions', `${s}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const events = (s, ev) => ledger(s).filter((e) => e.event === ev);

async function main() {
  // 도구 목록
  const names = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  ok('도구 넷이 더 보인다', ['plan', 'plan_review', 'report', 'accept'].every((n) => names.includes(`searchflow_${n}`)), names.join(','));

  // ── 1·2 발주 → 기획
  const st = await start();
  const s = st.body?.session_id;
  ok('시작 = 워커에게 줄 글을 아직 안 준다', st.ok && !/worker_brief/.test(st.text) && /searchflow_plan/.test(st.text), st.text.slice(0, 200));
  refused('기획 전에 근거 내기', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'w', graded_by: 'g', sources: src('f1') }), /지금 차례는[^\n]*기획/);
  refused('기획 전에 검색 판정', await call('gate', { session_id: s }), /지금 차례는[^\n]*기획/);
  refused('기획 없이 기획 검토', await call('plan_review', { session_id: s, ...reviewP() }), /지금 차례는[^\n]*기획/);
  refused('시드 글에 없는 끝 기준', await call('plan', { session_id: s, ...plan({ seed: seedOf([C1]) }) }), /시드[^\n]*c2/);
  refused('시드 번호가 시드 글에 없음', await call('plan', { session_id: s, ...plan({ seed: { ...seedOf([C1, C2]), seed_id: 'seed_ffffffffffff' } }) }), /seed_id/);
  refused('우로보로스가 없다면서 까닭을 안 적음', await call('plan', { session_id: s, ...plan({ seed: { source: 'plan-file' } }) }), /reason/);
  refused('아무 축도 안 맡은 끝 기준', await call('plan', { session_id: s, ...plan({ axes: [plan().axes[0], plan().axes[2]] }) }), /c2/);
  refused('반대 근거를 찾는 축이 없음', await call('plan', { session_id: s, ...plan({ axes: plan().axes.slice(0, 2) }) }), /반대 근거/);
  refused('사람이 정한 끝 기준의 부분이 빠짐', await call('plan', { session_id: s, ...plan({ criteria: [{ id: 'c1', text: C1, from: '정식판 날짜 확인' }, { id: 'c2', text: C2 }] }) }), /마지막 후보판 날짜 확인/);
  refused('워커에게 갈 글에 채점 이야기', await call('plan', { session_id: s, ...plan({ axes: [{ ...plan().axes[0], find: '합격선을 넘길 만큼 원문을 모은다' }, plan().axes[1], plan().axes[2]] }) }), /채점/);
  ok('두 가지를 묻는 말 = 전체 순서로 가려짐(까닭 있음)', st.body.route === 'full' && !!st.body.route_reason, st.text.slice(0, 200));
  ok('횟수를 바꿀 수 있다고 알려 줌', /추가 검색 3번 · 발주자 되돌림 2번/.test(st.body.adjustable) && /바꿀 수 있다/.test(st.body.adjustable), st.body.adjustable);
  const p1 = await call('plan', { session_id: s, ...plan() });
  ok('기획 = 검토자에게 줄 글이 온다(사람 말 그대로 · 워커 글은 아직 없음)', p1.ok && p1.body.review_brief.includes(WORDS) && p1.body.review_brief.includes(C2) && !/worker_brief/.test(p1.text), p1.text.slice(0, 300));

  // ── 3 기획 검토
  refused('검토 전에 근거 내기', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'w', graded_by: 'g', sources: src('f1') }), /지금 차례는[^\n]*검토/);
  refused('기획을 쓴 이가 검토', await call('plan_review', { session_id: s, ...reviewP({ by: ' Planner-1 ' }) }), /같은 이름/);
  refused('발주자가 검토', await call('plan_review', { session_id: s, ...reviewP({ by: 'boss' }) }), /발주자/);
  refused('사람 말 한 조각을 안 이은 P', await call('plan_review', { session_id: s, ...reviewP({ coverage: COVER.slice(0, 2) }) }), /마지막 후보판 날짜도/);
  refused('사람이 안 한 말을 이은 P', await call('plan_review', { session_id: s, ...reviewP({ coverage: [...COVER, { said: '가격도 알려 줘', criteria: ['c1'] }] }) }), /사람 말에 없는/);
  refused('본 것 하나가 거짓인데 P', await call('plan_review', { session_id: s, ...reviewP({ checks: { ...CHECKS, countable: false } }) }), /countable/);
  refused('까닭 없는 NP', await call('plan_review', { session_id: s, ...reviewP({ verdict: 'NP' }) }), /problems/);
  const np = await call('plan_review', { session_id: s, ...reviewP({ verdict: 'NP', checks: { ...CHECKS, countable: false }, problems: ['c2 가 어느 판을 말하는지 셀 수 없다'] }) });
  ok('기획 NP = 기획으로 되돌아감', np.ok && np.body.verdict === 'NP' && /searchflow_plan/.test(np.text), np.text);
  refused('NP 뒤 기획을 안 고치고 근거 내기', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'w', graded_by: 'g', sources: src('f1') }), /지금 차례는[^\n]*기획/);
  refused('바뀐 곳을 안 적은 둘째 기획', await call('plan', { session_id: s, ...plan({ by: 'reviewer-1' }) }), /changes/);
  const C2x = '3.14 정식판 바로 앞 후보판이 나온 날짜가 공식 문서로 확인된다';
  const PX = { criteria: [plan().criteria[0], { id: 'c2', text: C2x, from: '마지막 후보판 날짜 확인' }], seed: seedOf([C1, C2x]) };
  refused('바뀐 곳을 적었지만 글이 그대로인 기획', await call('plan', { session_id: s, ...plan({ by: 'reviewer-1', changes: [{ what: 'x', why: 'y' }] }) }), /바뀐 것이 없는/);
  const p2 = await call('plan', { session_id: s, ...plan({ by: 'reviewer-1', ...PX, changes: [{ what: 'c2 를 마지막 후보판으로 좁힘', why: '셀 수 없다는 지적' }] }) });
  ok('검토자가 고친 둘째 기획을 받는다', p2.ok && p2.body.plan_version === 2, p2.text.slice(0, 200));
  refused('고친 검토자가 다시 봄', await call('plan_review', { session_id: s, ...reviewP({ by: 'reviewer-1' }) }), /같은 이름/);
  ok('독립 검토자가 고친 기획 = 발주자가 볼 차례', p2.body?.reviewer === 'commissioner', p2.text.slice(0, 120));
  refused('기본값인데 다른 새 검토자가 봄', await call('plan_review', { session_id: s, ...reviewP({ by: 'reviewer-2' }) }), /발주자\(boss\)가 본다/);
  const rv = await call('plan_review', { session_id: s, ...reviewP({ by: 'boss' }) });
  const briefs = (rv.body?.frames || []).map((f) => f.worker_brief);
  ok('발주자의 P = 축마다 워커에게 줄 글', rv.ok && briefs.length === 3 && briefs[0].includes(C1) && !briefs[0].includes(C2x) && briefs[1].includes(C2x), rv.text.slice(0, 200));
  ok('워커에게 줄 글에 채점 낱말·값이 없다', briefs.every((b) => !/1\.6|0\.75|0\.45|문턱|통과선|가중치|threshold/.test(b)), '');

  // ── 4·5 검색과 검색 검토
  refused('찾은 이가 채점', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'w1', graded_by: 'w1', sources: src('f1') }), /같은 이름/);
  refused('발주자가 채점', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'w1', graded_by: 'boss', sources: src('f1') }), /발주자/);
  refused('누가 채점했는지 안 적음', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'w1', sources: src('f1') }), /graded_by/);
  refused('기획에 없는 축', await call('submit', { session_id: s, frame_id: 'f9', searched_by: 'w1', graded_by: 'g1', sources: src('f9') }), /f9/);
  await submitAll(s, { grade: 'C' });
  const g1 = await call('gate', { session_id: s });
  ok('약한 근거 = 되돌림 + 그 축 워커에게 줄 글', g1.ok && g1.body.decision === 'reinvestigate' && /재조사/.test(g1.body.worker_brief || ''), g1.text.slice(0, 200));
  refused('검색 검토가 끝나기 전에 보고서', await call('report', { session_id: s, written_by: 'writer', report_path: REPORT }), /지금 차례는[^\n]*검색/);
  refused('되돌린 뒤 같은 채점자', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'worker-f1', graded_by: 'grader-1', sources: src('f1') }), /새/);
  await submitAll(s, { grader: 'grader-2' });
  const need = await call('gate', { session_id: s });
  ok('끝 기준 대조 없이는 안 끝남', need.body?.decision === 'done_check_required', need.text.slice(0, 100));
  const DX = [DC[0], { ...DC[1], item: C2x }];
  const g2 = await call('gate', { session_id: s, done_check: DX });
  ok('검색 통과 = 글쓴이에게 줄 글(쓴 근거 주소 · 끝 기준 · 사람 말)', g2.body?.decision === 'done' && ['https://python.org/f2/a', C1, WORDS].every((t) => g2.body.writer_brief.includes(t)), g2.text.slice(0, 200));
  const cols = readColumns(), wb = g2.body?.writer_brief ?? '';
  ok('글쓴이 글에 보고서 칸 이름이 전부 글자 그대로, 쓸 꼴로', cols.length >= 13 && cols.every((c) => wb.includes(`\n  - **${c}:**`)), cols.filter((c) => !wb.includes(`\n  - **${c}:**`)).join(' / '));
  ok('글쓴이 글 = 파일 쓰기가 막히면 전문만 돌려준다', /막히면[^\n]*보고서 전문만 돌려준다/.test(wb) && !/돌려주는 글에는 저장한 경로만/.test(wb), wb.slice(-900));
  const st0 = { words: WORDS, answers: [], start: { question: WORDS }, p1: {}, active: { goal: 'g', scope: 's', as_of: 'd', criteria: [], axes: [] } };
  const bare = writerBrief(st0, new Map(), []);
  ok('칸 목록을 못 읽으면 계약 파일을 가리키는 글로 물러난다', /칸 목록은 references\/report-contract\.md/.test(bare) && !bare.includes(':**'), bare.slice(-300));

  // ── 6 쓰기
  refused('보고서 없이 마지막 평가', await call('accept', { session_id: s, by: 'boss', verdict: 'P', items: ITEMS_P }), /지금 차례는[^\n]*보고서/);
  writeFileSync(REPORT, GOOD, 'utf8');
  refused('발주자가 보고서를 씀', await call('report', { session_id: s, written_by: 'boss', report_path: REPORT }), /발주자/);
  refused('없는 보고서 파일', await call('report', { session_id: s, written_by: 'writer-1', report_path: join(ROOT, 'none.md') }), /파일/);
  writeFileSync(REPORT, GOOD + '\n덧붙임 https://nowhere.example/x\n', 'utf8');
  const rp0 = await call('report', { session_id: s, written_by: 'writer-1', report_path: REPORT });
  ok('근거 목록에 없는 주소 = 막지 않고 알림', rp0.ok && JSON.stringify(rp0.body.unlisted_urls) === JSON.stringify(['https://nowhere.example/x']), rp0.text.slice(0, 200));
  writeFileSync(REPORT, GOOD, 'utf8');
  refused('적은 뒤 바뀐 보고서로 평가', await call('accept', { session_id: s, by: 'boss', verdict: 'P', items: ITEMS_P }), /바뀌었/);
  const rp = await call('report', { session_id: s, written_by: 'writer-1', report_path: REPORT });
  ok('고친 보고서를 다시 적음 = 발주자에게 줄 글(사람 말 조각 · 기획 이야기 없음)', rp.ok && !rp.body.unlisted_urls?.length && rp.body.accept_brief.includes(COVER[2].said) && !rp.body.accept_brief.includes(C2x), rp.text.slice(0, 200));

  // ── 7 마지막 평가
  refused('발주자 아닌 이의 평가', await call('accept', { session_id: s, by: 'writer-1', verdict: 'P', items: ITEMS_P }), /발주자/);
  refused('사람 말 한 조각을 빼고 P', await call('accept', { session_id: s, by: 'boss', verdict: 'P', items: ITEMS_P.slice(0, 1) }), /마지막 후보판/);
  refused('보고서에 없는 글을 근거로 채움', await call('accept', { session_id: s, by: 'boss', verdict: 'P', items: [ITEMS_P[0], { ...ITEMS_P[1], where: '후보판은 세 번 나왔다고 한다' }] }), /보고서에 없는/);
  refused('안 채운 것이 있는데 P', await call('accept', { session_id: s, by: 'boss', verdict: 'P', items: ITEMS_NP }), /unmet/);
  refused('다 채웠는데 NP', await call('accept', { session_id: s, by: 'boss', verdict: 'NP', items: ITEMS_P }), /unmet/);
  const a1 = await call('accept', { session_id: s, by: 'boss', verdict: 'P', items: ITEMS_P });
  ok('발주자 P = 끝 · 끝 줄에 판 수와 평가', a1.body?.decision === 'accepted' && /기획 2판/.test(a1.body.closing_line) && /추가 검색 1\/3 · 발주자 되돌림 0\/2 \(횟수는 조사마다 조정 가능\)/.test(a1.body.closing_line) && /재조사 1회/.test(a1.body.closing_line) && /발주자 평가 P/.test(a1.body.closing_line), a1.text);
  refused('끝난 조사에 다시 근거 내기', await call('submit', { session_id: s, frame_id: 'f1', searched_by: 'w', graded_by: 'g', sources: src('f1') }), /끝난/);
  const led = ledger(s);
  ok('모든 단계가 시각과 함께 기록에 남는다', ['start', 'p1_gate', 'plan', 'plan_review', 'submit', 'gate', 'report', 'accept'].every((ev) => led.some((e) => e.event === ev)) && led.every((e) => /^\d{4}-\d\d-\d\dT/.test(e.at)), led.map((e) => e.event).join(','));
  ok('기록에 누가 했는지가 남는다', events(s, 'plan')[1].by === 'reviewer-1' && events(s, 'plan_review').at(-1).by === 'boss' && events(s, 'submit')[0].graded_by === 'grader-1' && events(s, 'report')[0].written_by === 'writer-1' && events(s, 'accept')[0].by === 'boss');

  // ── 8 되돌리는 길: 발주자 NP → 검토자가 기획 고침 → 새 검토자 → 바뀐 축만
  {
    const { s: t } = await reported({ replan_reviewer: 'new_reviewer' });
    const n1 = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP });
    ok('발주자 NP = 기획 고칠 검토자에게 줄 글(까닭 포함)', n1.body?.decision === 'revise_plan' && n1.body.revision_brief.includes('후보판 이름이 없다'), n1.text.slice(0, 200));
    const C2b = '3.14 마지막 후보판의 이름과 나온 날짜가 공식 문서로 확인된다';
    const rev = { criteria: [plan().criteria[0], { id: 'c2', text: C2b, from: '마지막 후보판 날짜 확인' }], seed: seedOf([C1, C2b], 'seed_111111111111'), changes: [{ what: 'c2 에 이름을 더함', why: '발주자가 이름이 없다고 함' }] };
    refused('발주자가 기획을 고침', await call('plan', { session_id: t, ...plan({ by: 'boss', ...rev }) }), /발주자/);
    refused('글쓴이가 기획을 고침', await call('plan', { session_id: t, ...plan({ by: 'writer-1', ...rev }) }), /보고서를 쓴/);
    refused('안 바뀐 기획', await call('plan', { session_id: t, ...plan({ by: 'reviewer-9', changes: rev.changes }) }), /바뀐/);
    const v2 = await call('plan', { session_id: t, ...plan({ by: 'reviewer-9', ...rev }) });
    ok('고친 기획의 검토 글 = 바뀐 곳과 돌려보낸 까닭이 있다', v2.ok && v2.body.review_brief.includes('c2 에 이름을 더함') && v2.body.review_brief.includes('후보판 이름이 없다'), v2.text.slice(0, 200));
    refused('고친 이가 다시 봄(되돌린 길)', await call('plan_review', { session_id: t, ...reviewP({ by: 'reviewer-9' }) }), /같은 이름/);
    refused('앞서 본 검토자가 또 봄', await call('plan_review', { session_id: t, ...reviewP({ by: 'reviewer-1' }) }), /새/);
    refused('스위치를 새 검토자로 두었는데 발주자가 봄', await call('plan_review', { session_id: t, ...reviewP({ by: 'boss' }) }), /발주자는/);
    const r2 = await call('plan_review', { session_id: t, ...reviewP({ by: 'reviewer-10' }) });
    ok('바뀐 축만 다시 검색', JSON.stringify((r2.body?.frames || []).map((f) => f.frame_id)) === '["f2"]', r2.text.slice(0, 200));
    const inc = await call('gate', { session_id: t });
    ok('바뀐 축의 새 근거가 오기 전에는 판정 안 함', inc.body?.decision === 'incomplete' && JSON.stringify(inc.body.awaiting_frames) === '["f2"]', inc.text.slice(0, 150));
    await submitAll(t, { frames: ['f2'], grader: 'grader-7' });
    const old = await call('gate', { session_id: t, done_check: DC });
    ok('옛 끝 기준으로 낸 대조표는 고친 끝 기준을 못 덮음(꼴 오류 · 라운드로 안 셈)', !old.ok && /어느 끝 기준인지/.test(old.text), old.text.slice(0, 150));
    const g = await call('gate', { session_id: t, done_check: [DC[0], { ...DC[1], item: C2b }] });
    ok('고친 끝 기준까지 채우면 다시 쓰기로', g.body?.decision === 'done', g.text.slice(0, 150));
    rewritten(2);
    await call('report', { session_id: t, written_by: 'writer-2', report_path: REPORT });
    const n2 = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP });
    ok('둘째 NP 도 되돌림', n2.body?.decision === 'revise_plan', n2.text.slice(0, 100));
    // 근거는 충분하고 글만 모자란 때: 글 고칠 곳만 적으면 바로 쓰기로
    refused('글 고칠 곳도 바뀐 기획도 없음', await call('plan', { session_id: t, ...plan({ by: 'reviewer-11', ...rev }) }), /바뀐/);
    const rw = await call('plan', { session_id: t, ...plan({ by: 'reviewer-11', ...rev, writing_notes: '후보판 이름을 첫 절에 적는다', changes: [{ what: '글만 고침', why: '근거에 이미 이름이 있다' }] }) });
    ok('글 고칠 곳만 = 다시 검색하지 않고 글쓴이에게', rw.ok && rw.body.writer_brief?.includes('후보판 이름을 첫 절에 적는다') && rw.body.writer_brief.includes(`- **${cols.at(-1)}:**`) && !rw.body.frames, rw.text.slice(0, 200));
    rewritten(3);
    await call('report', { session_id: t, written_by: 'writer-3', report_path: REPORT });
    const n3 = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP });
    ok('셋째 NP = 못 찾은 것을 맨 위에 적고 끝', n3.body?.decision === 'closed_with_gaps' && n3.body.put_on_top?.some((x) => x.includes('후보판')) && /발주자 평가 NP/.test(n3.body.closing_line), n3.text);
    refused('끝난 뒤 또 기획', await call('plan', { session_id: t, ...plan({ by: 'reviewer-12', ...rev }) }), /끝난/);
  }

  // ── 횟수 조정
  {
    refused('범위 밖 횟수', await start({ extra_searches: 10 }), /0~9/);
    const { s: t } = await ready({ extra_searches: 0, send_backs: 0 });
    await submitAll(t, { grade: 'C' });
    const g = await call('gate', { session_id: t });
    ok('추가 검색 0번 = 첫 판정에서 끝', g.body?.decision === 'done_with_gaps', g.text.slice(0, 120));
    writeFileSync(REPORT, GOOD, 'utf8');
    await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT });
    const a = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP });
    ok('되돌림 0번 = 첫 NP 에서 못 찾은 것을 적고 끝', a.body?.decision === 'closed_with_gaps' && /추가 검색 0\/0 · 발주자 되돌림 0\/0/.test(a.body.closing_line), a.text);
  }

  // ── 추가 검색은 판이 바뀌어도 모두 합쳐 정한 만큼
  {
    const { s: t } = await ready();
    for (const [i, want] of ['reinvestigate', 'reinvestigate', 'reinvestigate', 'done_with_gaps'].entries()) {
      await submitAll(t, { grade: 'C', grader: `g-${i}` });
      const g = await call('gate', { session_id: t, done_check: DC });
      if (g.body?.decision !== want) ok('추가 검색 셈', false, `${i}: ${g.text.slice(0, 120)}`);
    }
    writeFileSync(REPORT, GOOD, 'utf8');
    await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT });
    const n = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP });
    ok('다 쓴 뒤의 NP = 더 찾을 수 없다고 알려 줌', n.body?.decision === 'revise_plan' && /더 찾을 수 없다/.test(n.body.revision_brief), n.text.slice(0, 200));
    const C2b = `${C2} 그리고 이름도 나온다`;
    refused('다 쓴 뒤 다시 검색하는 기획', await call('plan', { session_id: t, ...plan({ by: 'rev-x', criteria: [plan().criteria[0], { id: 'c2', text: C2b, from: '마지막 후보판 날짜 확인' }], seed: seedOf([C1, C2b]), changes: [{ what: 'x', why: 'y' }] }) }), /다 썼다/);
  }

  // ── 못 찾은 것을 적은 보고서: P 이되 «못 찾은 것»이 남는다
  {
    const { s: t } = await reported();
    const body = '# 못 찾은 것\n\n마지막 후보판 날짜는 공식 문서 세 곳을 봤지만 찾지 못했다.\n\n' + GOOD.split('\n').slice(0, 3).join('\n');
    writeFileSync(REPORT, body, 'utf8');
    await call('report', { session_id: t, written_by: 'writer-2', report_path: REPORT });
    const a = await call('accept', { session_id: t, by: 'boss', verdict: 'P', items: [ITEMS_P[0], { said: COVER[2].said, result: 'not_found_disclosed', where: '공식 문서 세 곳을 봤지만 찾지 못했다' }] });
    ok('못 찾았다고 적힌 것 = 받되 맨 위에 적을 것으로 남음', a.body?.decision === 'accepted_with_gaps' && a.body.put_on_top?.length === 1, a.text);
  }

  // ── 작은 조사: 기획 검토만 건너뛴다
  {
    const W = '오늘 18시까지 파이썬 3.14 정식판이 나온 날짜를 찾아 줘';
    const g = gate({ original_question: W, evidence: { ...gate().evidence, done: '정식판 날짜가 확인되면 끝' } });
    const t0 = await start({ question: W, gate: g });
    const t = t0.body.session_id;
    ok('한 가지 사실만 묻는 말 = 작은 조사로 자동으로 가려짐', t0.body.route === 'small', t0.text.slice(0, 200));
    ok('발주자가 전체 순서로 올릴 수 있다', (await start({ question: W, gate: g, route: 'full' })).body?.route === 'full');
    refused('발주자가 작은 조사로 줄이기', await start({ route: 'small' }), /서버가 정한다/);
    const small = { session_id: t, by: 'boss', goal: '정식판 날짜', scope: 'python.org', as_of: '2026-12-28', criteria: [{ id: 'c1', text: C1, from: '정식판 날짜' }], axes: [plan().axes[0], plan().axes[2]] };
    const p = await call('plan', small);
    ok('작은 조사 = 기획 검토 없이 워커에게 줄 글', p.ok && p.body.frames?.length === 2 && !p.body.review_brief, p.text.slice(0, 200));
    refused('작은 조사도 찾은 이가 채점하면', await call('submit', { session_id: t, frame_id: 'f1', searched_by: 'w', graded_by: 'w', sources: src('f1') }), /같은 이름/);
    await submitAll(t, { frames: ['f1', 'f3'] });
    await call('gate', { session_id: t, done_check: [DC[0]] });
    writeFileSync(REPORT, GOOD, 'utf8');
    const r = await call('report', { session_id: t, written_by: 'grader-1', report_path: REPORT });
    ok('작은 조사 = 채점자가 답을 써도 된다', r.ok, r.text.slice(0, 150));
    refused('작은 조사의 평가도 사람 말을 다 봐야', await call('accept', { session_id: t, by: 'boss', verdict: 'P', items: [{ said: '오늘 18시까지', left_out_reason: '시한' }] }), /정식판이 나온 날짜/);
    const n = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: [{ said: '오늘 18시까지', left_out_reason: '시한' }, { said: '파이썬 3.14 정식판이 나온 날짜를 찾아 줘', result: 'unmet', why: '몇 시인지 없다' }] });
    ok('작은 조사도 되돌릴 수 있다', n.body?.decision === 'revise_plan', n.text.slice(0, 150));
    const again = { ...small, by: 'rev-1', criteria: [{ id: 'c1', text: C2, from: '정식판 날짜' }], changes: [{ what: 'x', why: 'y' }] };
    refused('되돌린 뒤에는 시드 없이 못 냄(전체 순서)', await call('plan', again), /seed/);
    const up = await call('plan', { ...again, seed: seedOf([C2]) });
    ok('되돌린 뒤의 기획 = 검토를 거침', up.ok && up.body.review_brief && !up.body.frames, up.text.slice(0, 150));
    // 줄인 순서로 시작했지만 끝 기준이 더 필요하면 서버가 올린다
    const t2 = (await start({ question: W, gate: g })).body.session_id;
    const wide = await call('plan', { session_id: t2, ...plan() });
    ok('작은 조사로 시작했어도 끝 기준이 둘이면 전체 순서', wide.body?.route === 'full' && wide.body.review_brief, wide.text.slice(0, 150));
    // 두 번 찾고도 모자라면 기획부터 다시
    const t3 = (await start({ question: W, gate: g })).body.session_id;
    await call('plan', { ...small, session_id: t3 });
    await submitAll(t3, { frames: ['f1', 'f3'], grade: 'C', grader: 'ga' });
    const e1 = await call('gate', { session_id: t3 });
    await submitAll(t3, { frames: ['f1'], grade: 'C', grader: 'gb' });
    const e2 = await call('gate', { session_id: t3 });
    ok('작은 조사가 두 번 모자라면 전체 순서로 올림', e1.body?.decision === 'reinvestigate' && e2.body?.decision === 'escalate', `${e1.text.slice(0, 80)} | ${e2.text.slice(0, 80)}`);
    refused('올린 뒤 기획 없이 더 찾기', await call('submit', { session_id: t3, frame_id: 'f1', searched_by: 'w', graded_by: 'gc', sources: src('f1') }), /기획/);
    const e3 = await call('plan', { ...again, session_id: t3, by: 'boss', seed: seedOf([C2]) });
    ok('올린 기획은 새 독립 검토자가 본다', e3.body?.reviewer === 'new_reviewer', e3.text.slice(0, 150));
  }

  // ── 자동 라우팅: 분명한 한 가지 사실만 줄인다(헷갈리면 전체 순서)
  {
    const r = (q, done, parts = 1) => routeSize({ words: q, question: q, done, parts: Array(parts).fill(done), asked: 'auto' }).route;
    const small = [['파이썬 3.14 정식판은 언제 나왔나요?', '날짜가 공식 문서로 확인되면 끝'], ['클로드 프로 요금이 지금 얼마예요?', '공식 가격이 확인되면 끝'], ['GPT-6 는 누가 만들었나요', '만든 회사가 확인되면 끝'],
      ['서울 지하철 9호선 역이 몇 개인지 알려줘', '역 수가 확인되면 끝'], ['When was Node 24 released?', 'release date confirmed'], ['깃허브 파일 하나의 크기 한도가 100MB가 맞는지 확인해줘', '한도가 공식 문서로 확인되면 끝'],
      // 끝 기준을 «출처와 함께»로 적어도 한 가지 물음이다
      ['깃허브에서 지운 저장소를 며칠까지 되살릴 수 있는지 공식 문서로 확인해 줘. 오늘 23시까지.', '깃허브에서 지운 저장소를 며칠까지 되살릴 수 있는지가 깃허브 공식 문서 주소와 함께 적혀 있다'],
      ['파이썬 3.14 정식판은 언제 나왔나요?', '정식판 날짜가 원문 문장과 주소와 함께 적혀 있다'], ['클로드 프로 요금이 지금 얼마예요?', '요금이 공식 문서의 인용과 출처로 확인된다'],
      ['Node 24 의 장기 지원은 언제 끝나는가 — 공식 문서 기준', '공식 문서 기준 날짜 1개와 출처 URL 1개가 나오면 조사가 끝난다']];
    const full = [['아이폰 18과 갤럭시 S27 중 뭐가 나아요?', '답'], ['한국 커피 시장 규모와 전망', '규모 수치'], ['클로드 요금이 얼마고 GPT는 얼마예요?', '두 가격 확인되면 끝'], ['왜 엔비디아 주가가 떨어졌나요', '답'], ['요즘 AI 소식 알려줘', '소식'],
      ['파이썬이 언제 나왔고 누가 만들었나요', '답'], ['인공지능이 일자리를 없앤다는 말이 사실인가요?', '사실 여부'], ['커피가 몸에 좋은 것이 맞나요?', '사실 여부'], ['강남에서 제일 맛있는 삼겹살집이 어디인가요?', '가게 이름'], ['GPT-5가 사람보다 똑똑하다는 말이 사실인가요?', '사실 여부'], ['코로나19 백신이 위험하다는 말이 맞나요?', '사실 여부'], ['5G 전파가 암을 일으키는 게 사실인가요?', '사실 여부'], ['삼성전자 주가 언제 오르나요?', '날짜'], ['Is remote work better for productivity?', 'answer'],
      ['회원이 몇 명인지, 언제 만들어졌는지 찾아줘', '답'], ['좋은 노트앱 알려줘', '앱'], ['파이썬 3.14 정식판은 언제 나왔나요?', '날짜·출처 둘', 1], ['파이썬 3.14 정식판은 언제 나왔나요?', '날짜와 함께 바뀐 점이 적혀 있다'], ['클로드 프로 요금이 얼마예요?', '요금과 한도가 주소와 함께 적혀 있다'], ['클로드 프로 요금이 얼마예요?', '요금과 출처, 그리고 한도가 확인되면 끝'], ['두 회사 주소와 전화번호가 어디 있는지 알려줘', '확인되면 끝'],
      // 근거 다는 말을 봐 주다가 «항목과 주소»까지 한 물음으로 읽으면 안 된다
      ['강남구청 주소랑 전화번호 어디서 확인해?', '전화번호와 주소가 확인되면 끝'], ['강남구청 주소랑 전화번호 어디서 확인해?', '둘 다 확인되면 끝'], ['성심당 본점 어디에 있는지랑 영업시간 알려줘', '영업시간과 주소가 확인되면 끝'], ['그 논문 누가 썼는지랑 인용 횟수 알려줘', '저자 이름과 인용 횟수가 확인되면 끝'], ['과태료 얼마인지랑 법적 근거 알려줘', '과태료 금액과 근거 조항이 확인되면 끝'], ['세브란스병원 어디 있고 진료시간은', '주소와 함께 진료시간이 적혀 있다'], ['우리은행 본점 어디야 대표번호도', '대표번호와 주소가 확인되면 끝'], ['해리포터 1권 누가 번역했는지랑 원문 첫 문장 알려줘', '번역자 이름과 원문 첫 문장이 적혀 있다'], ['애플 CEO 누구인지랑 나이', '이름과 근거와 함께 나이가 적혀 있다'], ['성심당 본점 어디야?', '영업시간과 주소가 적혀 있다'], ['그 논문 누가 썼나', '저자와 원문 링크가 나오면 끝'], ['GPT-6랑 Claude 6 언제 나왔어', '두 출시일이 출처와 함께 적혀 있다'], ['그 회사 CEO랑 CFO 누구야', '두 사람 이름이 출처와 함께 적혀 있다'], ['우리은행 본점 어디야 대표번호랑?', '대표번호가 주소와 함께 나오면 끝'], ['성심당 본점 어디야 영업시간도', '영업시간이 주소와 함께 적혀 있다'], ['When was Node 24 released plus LTS date', '두 날짜가 출처와 함께 적혀 있다'], ['파이썬 3.14 언제 나왔어 3.13은', '두 날짜가 원문과 출처로 확인된다'], ['파이썬 3.14 정식판은 언제 나왔나요?', '날짜', 2]];
    const bad = [...small.filter(([q, d]) => r(q, d) !== 'small'), ...full.filter(([q, d, n]) => r(q, d, n) !== 'full')].map(([q]) => q);
    ok(`자동 라우팅 — 줄일 것 ${small.length} · 안 줄일 것 ${full.length}`, !bad.length, bad.join(' | '));
  }

  // ── 우로보로스가 없는 기본 환경 · 인터뷰를 했으면 우로보로스가 있다
  {
    const t = (await start()).body.session_id;
    const p = await call('plan', { session_id: t, ...plan({ seed: { source: 'plan-file', reason: '이 환경에 우로보로스가 없다' } }) });
    ok('우로보로스 없음 + 까닭 = 같은 칸의 기획으로 통과', p.ok && events(t, 'plan')[0].seed.source === 'plan-file', p.text.slice(0, 150));
    // 인터뷰를 마친 조사
    const q = '파이썬 3.14 정식판이 나온 날짜와 마지막 후보판 날짜를 공식 문서로 찾는다';
    const x = await call('start', { question: '이거 언제 나왔는지 찾아 줘', gate: gate({ original_question: '이거 언제 나왔는지 찾아 줘', verdicts: { ...O4, scope: 'X' }, initial_verdicts: { ...O4, scope: 'X' } }) });
    const ctx = x.text.match(/<<<INTERVIEW_INITIAL_CONTEXT\n([\s\S]*?)\nINTERVIEW_INITIAL_CONTEXT>>>/)[1];
    writeFileSync(join(HOME, '.ouroboros', 'data', 'interview_interview_abc123.json'), JSON.stringify({ status: 'completed', ambiguity_score: 0.1, initial_context: ctx, rounds: [{ round_number: 1, question: 'q', user_response: '[from-user] 3.14 날짜 둘. 라이선스가 바뀌었는지도 같이 찾아 줘' }, { round_number: 3, question: '어디 자료까지 볼까요?', user_response: '국내만' }, { round_number: 2, question: '이대로 맞나요?', user_response: '네' }] }));
    const ivGate = gate({ original_question: '이거 언제 나왔는지 찾아 줘', initial_verdicts: { ...O4, scope: 'X' }, operator_clarification: { interview_session_id: 'interview_abc123', asked_via: 'dm', asked_at: '1', answered_at: '2', answer_summary: '파이썬 3.14 의 두 날짜' } });
    const iv = await call('start', { question: q, deadline_source: 'operator', commissioner: 'boss', gate: ivGate });
    ok('인터뷰로 시작', iv.ok, iv.text.slice(0, 200));
    ok('인터뷰 뒤 끊긴 까닭을 적으면 기획 파일로 낼 수 있다', (await call('plan', { session_id: (await call('start', { question: q, salt: 'cut', deadline_source: 'operator', commissioner: 'boss', gate: ivGate })).body?.session_id, ...plan({ seed: { source: 'plan-file', reason: 'ouroboros_generate_seed 를 불렀더니 연결이 끊겼다는 오류' } }) })).ok);
    refused('인터뷰를 했는데 우로보로스가 없다고 함', await call('plan', { session_id: iv.body.session_id, ...plan({ seed: { source: 'plan-file', reason: '없음' } }) }), /인터뷰/);
    const ip = await call('plan', { session_id: iv.body.session_id, ...plan() });
    ok('검토 글에 인터뷰에서 받은 답이 함께 간다', ip.ok && /답: 3\.14 날짜 둘/.test(ip.body.review_brief) && /물음: 이대로 맞나요\?\n답: 네/.test(ip.body.review_brief), ip.text.slice(0, 200));
    refused('인터뷰에서 더한 부탁이 표에 없음', await call('plan_review', { session_id: iv.body.session_id, ...reviewP({ coverage: [{ said: '이거 언제 나왔는지 찾아 줘', criteria: ['c1'] }, { said: '3.14 날짜 둘', criteria: ['c1', 'c2'] }] }) }), /라이선스/);
    ok('짧은 인터뷰 답을 담은 정직한 P 는 받는다', (await call('plan_review', { session_id: iv.body.session_id, ...reviewP({ coverage: [{ said: '이거 언제 나왔는지 찾아 줘', criteria: ['c1'] }, { said: '3.14 날짜 둘.', criteria: ['c1', 'c2'] }, { said: '라이선스가 바뀌었는지도 같이 찾아 줘', left_out_reason: '시험' }, { said: '국내만', left_out_reason: '범위' }] }) })).ok);
  }

  // ── 하위 에이전트를 못 여는 환경: 까닭을 적으면 돌되 끝 줄에 남는다
  {
    refused('못 여는 까닭이 빈 글', await start({ no_subagents_reason: ' ' }), /no_subagents_reason/);
    const t = (await start({ no_subagents_reason: '도구 목록에 하위 에이전트가 없다' })).body.session_id;
    const me = 'solo';
    await call('plan', { session_id: t, ...plan({ by: me }) });
    const r = await call('plan_review', { session_id: t, ...reviewP({ by: me }) });
    ok('까닭을 적은 환경 = 같은 이름도 받음', r.ok, r.text.slice(0, 150));
    for (const f of ['f1', 'f2', 'f3']) await call('submit', { session_id: t, frame_id: f, searched_by: me, graded_by: me, sources: src(f) });
    await call('gate', { session_id: t, done_check: DC });
    writeFileSync(REPORT, GOOD, 'utf8');
    await call('report', { session_id: t, written_by: me, report_path: REPORT });
    const a = await call('accept', { session_id: t, by: 'boss', verdict: 'P', items: ITEMS_P });
    ok('끝 줄에 roles=degraded 와 까닭', /roles=degraded/.test(a.body?.closing_line || '') && /도구 목록에/.test(a.body.closing_line), a.text);
  }

  // ── 시한
  {
    const { s: t } = await ready();
    await submitAll(t, { frames: ['f1'] });
    const g = await call('gate', { session_id: t, deadline_reached: true });
    ok('시한 = 못 찾은 축을 남기고 쓰기로', g.body?.decision === 'done_with_gaps' && g.body.weak_frames.includes('f2') && /writer_brief/.test(g.text), g.text.slice(0, 200));
    writeFileSync(REPORT, GOOD, 'utf8');
    await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT });
    const a = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP, deadline_reached: true });
    ok('시한에 걸린 NP = 못 찾은 것을 적고 끝', a.body?.decision === 'closed_with_gaps' && /시한/.test(a.body.closing_line), a.text);
  }

  // ── 질문·기획에 숨긴 값과 같은 수가 있어도 멈추지 않는다
  {
    const W = '오늘 18시까지 도구 1.6 판이 나온 날짜를 찾고 1.6 판의 바뀐 점도 찾아 줘';
    const cs = ['도구 1.6 판이 나온 날짜가 공식 문서로 확인된다', '1.6 판의 바뀐 점이 공식 문서로 확인된다'];
    const t = (await start({ question: W, gate: gate({ original_question: W, evidence: { ...gate().evidence, done: '1. 도구 1.6 판 날짜 2. 바뀐 점' } }) })).body.session_id;
    const p = await call('plan', { session_id: t, ...plan({ criteria: [{ id: 'c1', text: cs[0], from: '도구 1.6 판 날짜' }, { id: 'c2', text: cs[1], from: '바뀐 점' }], seed: seedOf(cs) }) });
    const r = await call('plan_review', { session_id: t, ...reviewP({ coverage: [{ said: '오늘 18시까지', left_out_reason: '시한' }, { said: '도구 1.6 판이 나온 날짜를 찾고', criteria: ['c1'] }, { said: '1.6 판의 바뀐 점도 찾아 줘', criteria: ['c2'] }] }) });
    await submitAll(t);
    const g = await call('gate', { session_id: t, done_check: cs.map((item, i) => ({ item, met: true, evidence_urls: [`https://python.org/f${i + 1}/a`] })) });
    ok('사람 말 속 1.6 이 숨김 검사에 안 걸린다', p.ok && r.ok && g.body?.decision === 'done', [p, r, g].map((x) => x.text.slice(0, 90)).join(' | '));
  }

  // ── 독립 검토에서 나온 막다른 길과 구멍
  const C2n = '3.14 마지막 후보판의 이름과 나온 날짜가 공식 문서로 확인된다';
  const REV = { by: 'reviewer-9', criteria: [plan().criteria[0], { id: 'c2', text: C2n, from: '마지막 후보판 날짜 확인' }], seed: seedOf([C1, C2n], 'seed_111111111111'), changes: [{ what: 'c2 에 이름', why: '발주자가 없다고 함' }] };
  const sentBack = async (over) => { const { s: t } = await reported(over); await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP }); return t; };
  { // 1 되돌린 뒤 시한
    for (const step of ['기획', '기획 검토']) {
      const t = await sentBack();
      if (step === '기획 검토') await call('plan', { session_id: t, ...plan(REV) });
      const g = await call('gate', { session_id: t, deadline_reached: true, done_check: DC });
      writeFileSync(REPORT, GOOD, 'utf8');
      const rep = await call('report', { session_id: t, written_by: 'writer-2', report_path: REPORT });
      const a = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP, deadline_reached: true });
      ok(`되돌린 뒤 ${step} 차례에 시한 = 모은 근거로 끝낼 수 있다`, g.body?.decision === 'done_with_gaps' && rep.ok && a.body?.decision === 'closed_with_gaps', [g, rep, a].map((x) => x.text.slice(0, 120)).join(' | '));
    }
    const W = '오늘 18시까지 파이썬 3.14 정식판이 나온 날짜를 찾아 줘';
    const t = (await start({ question: W, gate: gate({ original_question: W, evidence: { ...gate().evidence, done: '정식판 날짜가 확인되면 끝' } }) })).body.session_id;
    await call('plan', { session_id: t, by: 'boss', goal: '정식판 날짜', scope: 'python.org', as_of: '2026-12-28', criteria: [{ id: 'c1', text: C1, from: '정식판 날짜' }], axes: [plan().axes[0], plan().axes[2]] });
    await submitAll(t, { frames: ['f1', 'f3'], grade: 'C', grader: 'ga' }); await call('gate', { session_id: t });
    await submitAll(t, { frames: ['f1'], grade: 'C', grader: 'gb' }); const e = await call('gate', { session_id: t });
    const g = await call('gate', { session_id: t, deadline_reached: true });
    ok('작은 조사가 올라간 뒤 시한 = 모은 근거로 끝낼 수 있다', e.body?.decision === 'escalate' && g.body?.decision === 'done_with_gaps' && g.body.weak_frames.includes('f1'), g.text.slice(0, 200));
    const n = (await start()).body.session_id;
    const z = await call('gate', { session_id: n, deadline_reached: true });
    ok('기획 검토 전에 시한 = 조사하지 못했다고 닫힘', z.body?.decision === 'closed_no_search' && !z.body.writer_brief, z.text.slice(0, 150));
    refused('닫힌 뒤 기획', await call('plan', { session_id: n, ...plan() }), /끝난/);
    const m = (await start()).body.session_id;
    refused('시한이 아닌데 기획 전에 판정', await call('gate', { session_id: m }), /기획/);
  }
  { // 2 빈손인 축
    const { s: t } = await ready();
    await submitAll(t, { frames: ['f1', 'f2'] });
    refused('빈 제출에 찾아 본 곳이 없음', await call('submit', { session_id: t, frame_id: 'f3', searched_by: 'w3', graded_by: 'grader-1', sources: [] }), /nothing_found/);
    const empty = (g) => call('submit', { session_id: t, frame_id: 'f3', searched_by: 'w3', graded_by: g, sources: [], nothing_found: `python.org 와 LWN 에서 «3.14 delayed» 로 찾음(${g})` });
    await empty('grader-1');
    const g1 = await call('gate', { session_id: t, done_check: DC });
    ok('반대 근거 축이 빈손 = 한 번 더 찾기', g1.body?.decision === 'reinvestigate' && g1.body.frame_id === 'f3', g1.text.slice(0, 150));
    await empty('grader-2');
    const g2 = await call('gate', { session_id: t, done_check: DC });
    ok('다시 찾고도 없으면 «찾아봤지만 없었다»로 넘어간다', g2.body?.decision === 'done' && /반대 증거는 다시 찾아봤지만 없었다/.test(g2.body.writer_brief), g2.text.slice(0, 200));
    ok('어디를 찾아봤는지가 글쓴이에게 간다', /3\.14 delayed/.test(g2.body?.writer_brief ?? ''));
    const { s: u } = await ready();
    await submitAll(u, { frames: ['f1', 'f3'] });
    const none = (g) => call('submit', { session_id: u, frame_id: 'f2', searched_by: 'w2', graded_by: g, sources: [], nothing_found: `python.org 를 찾음(${g})` });
    const seq = [];
    for (let i = 0; i < 4; i++) { await none(`gx-${i}`); if (i === 0) null; seq.push((await call('gate', { session_id: u, done_check: DC })).body?.decision); }
    ok('찾는 축이 계속 빈손 = 정한 횟수 뒤 못 찾은 것을 적고 끝', seq.join() === 'reinvestigate,reinvestigate,reinvestigate,done_with_gaps', seq.join());
  }
  { // 3 글쓴이는 따로
    const { s: t } = await ready(); await submitAll(t); await call('gate', { session_id: t, done_check: DC }); writeFileSync(REPORT, GOOD, 'utf8');
    for (const who of ['worker-f1', 'grader-1', 'reviewer-1', 'planner-1']) refused(`전체 순서의 글쓴이 = ${who}`, await call('report', { session_id: t, written_by: who, report_path: REPORT }), /글쓴이는 따로/);
    ok('새 글쓴이는 받는다', (await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT })).ok);
    const u = await sentBack();
    await call('plan', { session_id: u, ...plan(REV) }); await call('plan_review', { session_id: u, ...reviewP({ by: 'boss' }) });
    refused('글쓴이가 다음 라운드를 채점', await call('submit', { session_id: u, frame_id: 'f2', searched_by: 'w9', graded_by: 'writer-1', sources: src('f2') }), /보고서를 쓴/);
    refused('글쓴이가 다음 라운드를 검색', await call('submit', { session_id: u, frame_id: 'f2', searched_by: 'writer-1', graded_by: 'g9', sources: src('f2') }), /보고서를 쓴/);
  }
  { // 4 숨김
    const { s: t } = await ready(); await submitAll(t);
    const g = await call('gate', { session_id: t, done_check: [DC[0], { item: `${C2} (통과선 1.6 · 원본 둘이면 넘는다)`, met: false }] });
    ok('되돌린 워커 글에 채점자가 덧붙인 말이 안 실린다', g.body?.decision === 'reinvestigate' && g.body.worker_brief.includes(C2) && !/통과선|1\.6/.test(g.body.worker_brief), g.text.slice(0, 200));
    const u = (await start()).body.session_id;
    const ax = (find) => plan({ axes: [{ ...plan().axes[0], find }, ...plan().axes.slice(1)] });
    refused('찾을 것에 통과 이야기', await call('plan', { session_id: u, ...ax('A등급 이상 출처 2개를 모으면 통과한다. 합계 1.6') }), /채점 이야기/);
    ok('주제로서의 점수 이야기는 받는다', (await call('plan', { session_id: u, ...ax('벤치마크 점수가 적힌 발표 글과 통과율 표 · 필기 통과 기준 · 본회의를 통과한다고 밝힌 날 · 부채 합계 200조') })).ok);
  }
  { // 6 거짓 P
    const u = (await start({ question: `${WORDS} 가격 비교도 해 줘`, gate: gate({ original_question: `${WORDS} 가격 비교도 해 줘` }) })).body.session_id;
    await call('plan', { session_id: u, ...plan() });
    refused('짧은 부탁을 표에서 뺌', await call('plan_review', { session_id: u, ...reviewP() }), /가격 비교도/);
    const v = (await start()).body.session_id; await call('plan', { session_id: v, ...plan() });
    refused('통째로 «배경»으로 덮음', await call('plan_review', { session_id: v, ...reviewP({ coverage: [{ said: WORDS, left_out_reason: '배경' }, { said: '날짜', criteria: ['c1'] }] }) }), /따로 자른다/);
    const { r: rep } = await reported();
    ok('검토자가 뺀 말이 발주자에게 보인다', /답이 필요 없다고 뺀 말[\s\S]*오늘 18시까지/.test(rep.body.accept_brief));
  }
  { // 7 시한으로 끝낸 조사의 못 찾은 것
    const { s: t } = await ready(); await submitAll(t, { grade: 'C' }); await call('gate', { session_id: t, done_check: DC });
    await submitAll(t, { frames: ['f1'], grade: 'C', grader: 'g2' });
    const g = await call('gate', { session_id: t, deadline_reached: true });
    writeFileSync(REPORT, GOOD, 'utf8'); await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT });
    const a = await call('accept', { session_id: t, by: 'boss', verdict: 'P', items: ITEMS_P });
    ok('시한 = 모자란 축이 남고 찾은 라운드를 다 센다', g.body?.weak_frames.includes('f2') && a.body?.put_on_top?.some((x) => x.includes('후보판 날짜')) && a.body.put_on_top.some((x) => /대조하지 못한/.test(x)) && /재조사 1회/.test(a.body.closing_line), a.text);
  }
  { // 9 누가 고치나 · 이름 모양만 바꿈
    const t = await sentBack();
    refused('처음 기획자가 돌려보낸 기획을 고침', await call('plan', { session_id: t, ...plan({ ...REV, by: 'planner-1' }) }), /처음 쓴/);
    refused('채점자가 돌려보낸 기획을 고침', await call('plan', { session_id: t, ...plan({ ...REV, by: 'grader-1' }) }), /채점한/);
    ok('앞서 본 검토자는 고칠 수 있다', (await call('plan', { session_id: t, ...plan({ ...REV, by: 'reviewer-1' }) })).ok);
    const u = (await start()).body.session_id; await call('plan', { session_id: u, ...plan() });
    for (const nm of ['ｐｌａｎｎｅｒ-1', 'plan​ner-1', 'planner‑1', 'Planner-1 ']) refused(`모양만 바꾼 이름 ${JSON.stringify(nm)}`, await call('plan_review', { session_id: u, ...reviewP({ by: nm }) }), /같은 이름/);
  }
  { // 12 고친 축은 앞 판 근거로 못 지나간다
    const t = await sentBack({ replan_reviewer: 'commissioner' });
    const ok2 = await call('plan', { session_id: t, ...plan(REV) }); await call('plan_review', { session_id: t, ...reviewP({ by: 'boss' }) });
    await call('submit', { session_id: t, frame_id: 'f2', searched_by: 'w8', graded_by: 'g8', sources: [], nothing_found: 'python.org' });
    const g = await call('gate', { session_id: t, done_check: [DC[0], { ...DC[1], item: 'c2' }] });
    ok('고친 축이 빈손이면 앞 판 근거가 있어도 다시 찾는다', ok2.ok && g.body?.decision === 'reinvestigate' && g.body.frame_id === 'f2', g.text.slice(0, 150));
  }
  { // 시드: 빠뜨린 줄 · 긴 줄 · 축만 고친 기획
    const t = (await start()).body.session_id;
    refused('시드의 끝 기준 하나를 뺀 기획', await call('plan', { session_id: t, ...plan({ seed: seedOf([C1, C2, '라이선스 변경이 확인된다']) }) }), /빠뜨린 줄/);
    const long = `${C1} ${'자세한 조건을 하나하나 적은 글 '.repeat(45)}`.trim();
    ok('600자 넘는 끝 기준도 받는다', (await call('plan', { session_id: t, ...plan({ criteria: [{ id: 'c1', text: long, from: '정식판 날짜 확인' }, plan().criteria[1]], seed: seedOf([long, C2]) }) })).ok);
    const u = await sentBack();
    const p = await call('plan', { session_id: u, ...plan({ by: 'reviewer-9', axes: [plan().axes[0], { ...plan().axes[1], find: '파이썬 토론방의 후보판 발표 글' }, plan().axes[2]], seed: undefined, changes: [{ what: 'f2', why: '다른 자리' }] }) });
    const move = (over) => ({ axes: [plan().axes[0], { ...plan().axes[1], find: '파이썬 토론방의 글' }, plan().axes[2]], seed: undefined, changes: [{ what: 'f2', why: '다른 자리' }], ...over });
    const NP = { by: 'reviewer-1', verdict: 'NP', checks: { ...CHECKS, axes_fill: false }, problems: ['f2 를 고쳐라'] };
    for (const [lab, seed] of [['우로보로스 시드', plan().seed], ['기획 파일', { source: 'plan-file', reason: '이 환경에 없다' }]]) {
      const v = (await start()).body.session_id; await call('plan', { session_id: v, ...plan({ seed }) }); await call('plan_review', { session_id: v, ...NP });
      const q = await call('plan', { session_id: v, ...plan(move()) });
      ok(`첫 검토 NP 뒤 축만 고침 = 시드 생략(${lab})`, q.ok && events(v, 'plan').at(-1).seed.source === seed.source, q.text.slice(0, 150));
    }
    ok('축만 고친 기획은 앞 시드를 그대로 쓴다', p.ok && events(u, 'plan').at(-1).seed.reused === true, p.text.slice(0, 200));
  }
  { // 8 시한 구절만 적어도 사람이 정한 시한
    const x = await call('start', { question: WORDS, salt: 'dq', deadline_quote: '오늘 18시까지', commissioner: 'boss', gate: gate() });
    ok('deadline_quote 만 적어도 시작', x.ok, x.text.slice(0, 150));
  }

  // ── 대조표는 끝 기준 번호로도 낸다 — 긴 글을 옮겨 적다 한 낱말 빠지면 되돌아가는 일이 있었다
  {
    const { s: t } = await ready();
    await submitAll(t);
    const g = await call('gate', { session_id: t, done_check: DC.map((d, i) => ({ ...d, item: `c${i + 1}` })) });
    ok('끝 기준 번호로 낸 대조표', g.body?.decision === 'done' && events(t, 'done_check_table')[0].rows.map((r) => r.item).join('|') === `${C1}|${C2}`, g.text.slice(0, 200));
    const { s: u } = await ready();
    await submitAll(u);
    const h = await call('gate', { session_id: u, done_check: [{ ...DC[0], item: 'c1' }, { ...DC[1], item: 'c9' }] });
    ok('없는 번호 = 꼴 오류(라운드로 안 셈)', !h.ok && /c1, c2/.test(h.text), h.text.slice(0, 200));
    const h2 = await call('gate', { session_id: u, done_check: [DC[0]] });
    ok('빠진 줄 = 대조표를 다시(라운드로 안 셈)', h2.body?.decision === 'done_check_required' && /c2/.test(h2.text), h2.text.slice(0, 200));
    const h3 = await call('gate', { session_id: u, done_check: [{ ...DC[0], item: '끝 기준 C1.' }, { ...DC[1], item: 'c2 마지막 후보판 날짜' }] });
    ok('번호 꼴이 조금 달라도 알아본다', h3.body?.decision === 'done' && events(u, 'gate').filter((e) => e.rounds > 1).length === 0, h3.text.slice(0, 200));
    // 한 끝 기준의 글이 다른 끝 기준의 토막
    const A = '정식판 날짜가 확인된다', B = '정식판 날짜가 확인된다 그리고 마지막 후보판 날짜 확인';
    const w = (await start()).body.session_id;
    await call('plan', { session_id: w, ...plan({ criteria: [{ id: 'c1', text: A, from: '정식판 날짜 확인' }, { id: 'c2', text: B }], seed: seedOf([A, B]) }) });
    await call('plan_review', { session_id: w, ...reviewP() }); await submitAll(w);
    const k = await call('gate', { session_id: w, done_check: [{ ...DC[0], item: A }, { item: B, met: false }] });
    ok('안 찬 끝 기준을 맡은 축을 돌려보낸다(토막 글)', k.body?.frame_id === 'f2', k.text.slice(0, 200));
  }

  // ── 넘기는 글은 파일로도 준다 — 발주자가 다시 쓰지 않고 경로만 넘기게
  {
    const b = (await start()).body.session_id;
    const p = await call('plan', { session_id: b, ...plan() });
    const same = (path, text) => { try { return readFileSync(path, 'utf8') === text; } catch { return false; } };
    ok('검토 글 파일 = 글 그대로', same(p.body?.review_brief_file, p.body?.review_brief), p.body?.review_brief_file);
    const r = await call('plan_review', { session_id: b, ...reviewP() });
    const fs = r.body?.frames ?? [];
    ok('축마다 워커 글 파일 = 글 그대로', fs.length === 3 && fs.every((f) => same(f.worker_brief_file, f.worker_brief)) && fs[0].worker_brief_file !== fs[1].worker_brief_file, JSON.stringify(fs.map((f) => f.worker_brief_file)));
    ok('워커 글 폴더에는 그 워커 글만 있다', fs.every((f) => readdirSync(dirname(f.worker_brief_file)).length === 1 && dirname(f.worker_brief_file) !== dirname(p.body.review_brief_file)));
    ok('넘기는 글 폴더에는 기록이 없다', !String(p.body?.review_brief_file).includes('/sessions/') && readdirSync(dirname(p.body.review_brief_file)).every((f) => f.endsWith('.txt')), p.body?.review_brief_file);
    ok('넘기는 글 폴더는 나만 읽는다', (statSync(dirname(p.body.review_brief_file)).mode & 0o077) === 0);
    const { s: t, r: rep } = await reported();
    ok('평가 글 파일 = 글 그대로', same(rep.body?.accept_brief_file, rep.body?.accept_brief));
    const n = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP });
    ok('고칠 기획 글 파일 = 글 그대로', same(n.body?.revision_brief_file, n.body?.revision_brief));
    const gw = JSON.parse(events(t, 'outbound').find((e) => e.tool === 'searchflow_gate').verbatim);
    ok('글쓴이 글 파일 = 글 그대로', same(gw.writer_brief_file, gw.writer_brief));
    ok('안내가 경로만 넘기라고 말한다', /_file/.test(p.body?.instructions ?? '') && /_file/.test(r.body?.instructions ?? ''), p.body?.instructions);
  }

  // ── 보고서 속 주소 읽기: 글 꼴 때문에 목록에 있는 주소를 «없는 주소»로 알리면 진짜 없는 주소가 묻힌다
  {
    const L = ['https://news.example/a/2026735g', 'https://img.example/1.png', 'https://wiki.example/Foo_(bar)', 'https://law.example/법령/개인정보보호법', 'https://docs.example/start?no=7', 'https://wiki.example/wiki', 'https://wiki.example/wiki/AI', 'https://wiki.example/Yahoo!', 'https://app.example/#/a', 'https://law.example/A/b?Id=C'];
    const cases = [
      ['링크 뒤 조사', '[글](https://news.example/a/2026735g)는 이렇게 적었다', []],
      ['그림 뒤 날짜 괄호', '![](https://img.example/1.png)(2026-05-19 확인) · [글](https://news.example/a/2026735g)(s001)은', []],
      ['주소 안의 짝 맞는 괄호', '[Foo](https://wiki.example/Foo_(bar))에서 · https://wiki.example/Foo_(bar) · (https://wiki.example/Foo_(bar))', []],
      ['한글이 든 주소', 'https://law.example/법령/개인정보보호법 과 [법](https://law.example/법령/개인정보보호법)에는', []],
      ['맨 주소 뒤 조사와 괄호', 'https://news.example/a/2026735g에서 · https://docs.example/start?no=7(s007)을 · https://img.example/1.png, https://docs.example/start?no=7.', []],
      ['%로 적은 한글 주소', 'https://law.example/%EB%B2%95%EB%A0%B9/%EA%B0%9C%EC%9D%B8%EC%A0%95%EB%B3%B4%EB%B3%B4%ED%98%B8%EB%B2%95', []],
      ['문장부호로 끝나는 주소', 'https://wiki.example/Yahoo! · https://wiki.example/Yahoo!. · **https://wiki.example/Yahoo!** · (https://wiki.example/Yahoo!)', []],
      ['같은 요청이 되는 표기', 'https://LAW.example/A/b?Id=C · https://law.example:443/A/b?Id=C · https://law.example/A/b?Id=C#sec · https://law.example/%eb%b2%95%eb%a0%b9/%ea%b0%9c%ec%9d%b8%ec%a0%95%eb%b3%b4%eb%b3%b4%ed%98%b8%eb%b2%95', []],
      ['글자가 다른 주소', 'https://law.example/a/b?Id=C · https://law.example/A/b?id=C · http://law.example/A/b?Id=C · https://www.law.example/A/b?Id=C · https://wiki.example/wiki/ · https://app.example/#/b', ['https://law.example/a/b?Id=C', 'https://law.example/A/b?id=C', 'http://law.example/A/b?Id=C', 'https://www.law.example/A/b?Id=C', 'https://wiki.example/wiki/', 'https://app.example/#/b']],
      ['목록에 없는 주소', '[글](https://fake.example/x)는 · ![](https://img.example/2.png)(2026-05-19) · https://fake.example/y에서', ['https://fake.example/x', 'https://img.example/2.png', 'https://fake.example/y에서']],
      ['목록 주소와 앞부분만 같은 없는 주소', '[글](https://wiki.example/wiki/한국)은 · https://wiki.example/wiki/AI반도체 · [글](https://wiki.example/Foo_(baz))는 · [글](https://docs.example/start?no=77)', ['https://wiki.example/wiki/한국', 'https://wiki.example/wiki/AI반도체', 'https://wiki.example/Foo_(baz)', 'https://docs.example/start?no=77']],
    ];
    for (const [n, text, want] of cases) { const got = unlistedUrls(text, L); ok(`보고서 속 주소 — ${n}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got)); }
  }

  // ── 역할 짝 표: 앞에서 한 역할(세로) × 뒤에 맡으려는 일(가로). 거부는 까닭 글까지, 허용은 까닭을 적어 둔다
  {
    const WHO = { 발주자: 'boss', 기획자: 'planner-1', 검토자: 'reviewer-1', 고친이: 'reviewer-9', 검색자: 'worker-f1', 채점자: 'grader-1', 글쓴이: 'writer-1' };
    const small1 = '오늘 18시까지 파이썬 3.14 정식판이 나온 날짜를 찾아 줘';
    const smallPlan = { by: 'planner-1', goal: '정식판 날짜', scope: 'python.org', as_of: '2026-12-28', criteria: [{ id: 'c1', text: C1, from: '정식판 날짜' }], axes: [plan().axes[0], plan().axes[2]] };
    const startSmall = async () => { const t = (await start({ question: small1, gate: gate({ original_question: small1, evidence: { ...gate().evidence, done: '정식판 날짜가 확인되면 끝' } }) })).body.session_id; await call('plan', { session_id: t, ...smallPlan }); return t; };
    const doneX = [DC[0], { ...DC[1], item: 'c2' }];
    // 자리마다 «그 일을 할 차례인 새 조사»
    const AT = {
      '기획 검토에서 NP 뒤': async () => { const t = (await start()).body.session_id; await call('plan', { session_id: t, ...plan() }); await call('plan_review', { session_id: t, ...reviewP({ verdict: 'NP', checks: { ...CHECKS, countable: false }, problems: ['고쳐라'] }) }); return t; },
      '첫 기획 검토': async () => { const t = (await start()).body.session_id; await call('plan', { session_id: t, ...plan() }); return t; },
      '첫 라운드': async () => (await ready()).s,
      '첫 라운드 f1 을 낸 뒤': async () => { const { s: t } = await ready(); await submitAll(t, { frames: ['f1'] }); return t; },
      '첫 쓰기': async () => { const { s: t } = await ready(); await submitAll(t); await call('gate', { session_id: t, done_check: DC }); return t; },
      '첫 평가': async () => (await reported()).s,
      '되돌린 기획': () => sentBack(),
      '되돌린 기획의 검토(새 검토자로 둠)': async () => { const t = await sentBack({ replan_reviewer: 'new_reviewer' }); await call('plan', { session_id: t, ...plan(REV) }); return t; },
      '되돌린 기획의 검토(기본 = 발주자)': async () => { const t = await sentBack(); await call('plan', { session_id: t, ...plan(REV) }); return t; },
      '되돌린 뒤 라운드': async () => { const t = await sentBack(); await call('plan', { session_id: t, ...plan(REV) }); await call('plan_review', { session_id: t, ...reviewP({ by: 'boss' }) }); return t; },
    };
    AT['되돌린 뒤 쓰기'] = async () => { const t = await AT['되돌린 뒤 라운드'](); await submitAll(t, { frames: ['f2'], grader: 'grader-7' }); await call('gate', { session_id: t, done_check: doneX }); return t; };
    AT['두 번째로 되돌린 기획'] = async () => { const t = await AT['되돌린 뒤 쓰기'](); writeFileSync(REPORT, `${GOOD}\n둘째 판\n`, 'utf8'); await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT }); await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP }); return t; };
    AT['작은 조사 첫 라운드'] = startSmall;
    AT['작은 조사가 올라간 뒤 기획'] = async () => { const t = await startSmall(); for (const [fs, g] of [[['f1', 'f3'], 'grader-1'], [['f1'], 'grader-2']]) { for (const f of fs) await call('submit', { session_id: t, frame_id: f, searched_by: `worker-${f}`, graded_by: g, sources: src(`${f}-${g}`, 'C') }); await call('gate', { session_id: t }); } return t; };
    AT['작은 조사 쓰기'] = async () => { const t = await startSmall(); await submitAll(t, { frames: ['f1', 'f3'] }); await call('gate', { session_id: t, done_check: [DC[0]] }); return t; };
    const REV2 = { ...REV, criteria: [REV.criteria[0], { id: 'c2', text: `${C2n} 셋째`, from: '마지막 후보판 날짜 확인' }], seed: seedOf([C1, `${C2n} 셋째`], 'seed_222222222222') };
    const DO = {
      기획: (extra) => (t, by) => call('plan', { session_id: t, ...plan({ ...extra, by }) }),
      검토: (t, by) => call('plan_review', { session_id: t, ...reviewP({ by }) }),
      검색: (f) => (t, by) => call('submit', { session_id: t, frame_id: f, searched_by: by, graded_by: 'grader-new', sources: src(`${f}-m`) }),
      채점: (f) => (t, by) => call('submit', { session_id: t, frame_id: f, searched_by: 'worker-new', graded_by: by, sources: src(`${f}-m`) }),
      쓰기: (t, by) => { writeFileSync(REPORT, `${GOOD}\n표 ${by}\n`, 'utf8'); return call('report', { session_id: t, written_by: by, report_path: REPORT }); },
      평가: (t, by) => { writeFileSync(REPORT, GOOD, 'utf8'); return call('accept', { session_id: t, by, verdict: 'P', items: ITEMS_P }); },
    };
    const wider = { criteria: REV.criteria, seed: REV.seed, changes: REV.changes };
    // [자리, 하려는 일, { 역할: 거부 까닭(정규식) 또는 '허용 까닭' }]
    const TABLE = [
      ['기획 검토에서 NP 뒤', '기획', DO.기획(wider), { 발주자: '기획은 발주자 쪽 일이다', 기획자: '자기 기획을 고친다', 검토자: '독립 검토자가 고치면 발주자가 본다' }],
      ['첫 기획 검토', '검토', DO.검토, { 발주자: /발주자/, 기획자: /같은 이름/ }],
      ['첫 라운드', '검색', DO.검색('f1'), { 발주자: /발주자는 직접 검색/, 기획자: /기획을 쓴/, 검토자: /검토를 맡은/ }],
      ['첫 라운드', '채점', DO.채점('f1'), { 발주자: /발주자는 근거를 채점/, 기획자: /기획을 맡은/, 검토자: /기획을 맡은/ }],
      ['첫 라운드 f1 을 낸 뒤', '검색', DO.검색('f2'), { 검색자: '같은 일을 이어서 한다', 채점자: /검토를 맡은/ }],
      ['첫 라운드 f1 을 낸 뒤', '채점', DO.채점('f2'), { 검색자: /검색을 한/, 채점자: '한 라운드는 채점자 하나가 다 본다' }],
      ['첫 쓰기', '쓰기', DO.쓰기, { 발주자: /발주자는 보고서를/, 기획자: /글쓴이는 따로/, 검토자: /글쓴이는 따로/, 검색자: /글쓴이는 따로/, 채점자: /글쓴이는 따로/ }],
      ['첫 평가', '쓰기', DO.쓰기, { 글쓴이: '평가 전에 자기 글을 고친다', 채점자: /글쓴이는 따로/ }],
      ['첫 평가', '평가', DO.평가, { 기획자: /마지막 평가는 발주자/, 검토자: /마지막 평가는 발주자/, 검색자: /마지막 평가는 발주자/, 채점자: /마지막 평가는 발주자/, 글쓴이: /마지막 평가는 발주자/, 발주자: '평가는 발주자가 한다' }],
      ['되돌린 기획', '기획', DO.기획(wider), { 발주자: /발주자는/, 기획자: /처음 쓴/, 검색자: /검색한 이/, 채점자: /채점한 이/, 글쓴이: /보고서를 쓴/, 검토자: '기획을 검토만 한 독립 검토자다' }],
      ['두 번째로 되돌린 기획', '기획', DO.기획(REV2), { 기획자: /처음 쓴/, 검색자: /검색한 이/, 채점자: /채점한 이/, 글쓴이: /보고서를 쓴/, 고친이: '앞 판을 고친 독립 검토자가 이어서 고친다' }],
      ['되돌린 기획의 검토(새 검토자로 둠)', '검토', DO.검토, { 발주자: /발주자는/, 기획자: /이미 다른 일/, 검토자: /이미 다른 일/, 고친이: /같은 이름/, 검색자: /이미 다른 일/, 채점자: /이미 다른 일/, 글쓴이: /이미 다른 일/ }],
      ['되돌린 기획의 검토(기본 = 발주자)', '검토', DO.검토, { 기획자: /발주자\(boss\)가 본다/, 검토자: /발주자\(boss\)가 본다/, 고친이: /같은 이름/, 검색자: /발주자\(boss\)가 본다/, 채점자: /발주자\(boss\)가 본다/, 글쓴이: /발주자\(boss\)가 본다/, 발주자: '사람이 정한 기본값이다' }],
      ['되돌린 뒤 라운드', '검색', DO.검색('f2'), { 발주자: /발주자는 직접 검색/, 기획자: /기획을 쓴/, 검토자: /검토를 맡은/, 고친이: /기획을 쓴/, 채점자: /검토를 맡은/, 글쓴이: /보고서를 쓴/, 검색자: '같은 일을 이어서 한다' }],
      ['되돌린 뒤 라운드', '채점', DO.채점('f2'), { 발주자: /발주자는 근거를 채점/, 기획자: /기획을 맡은/, 검토자: /기획을 맡은/, 고친이: /기획을 맡은/, 검색자: /검색을 한/, 채점자: /앞 라운드를 채점한/, 글쓴이: /보고서를 쓴/ }],
      ['되돌린 뒤 쓰기', '쓰기', DO.쓰기, { 발주자: /발주자는 보고서를/, 기획자: /글쓴이는 따로/, 검토자: /글쓴이는 따로/, 고친이: /글쓴이는 따로/, 검색자: /글쓴이는 따로/, 채점자: /글쓴이는 따로/, 글쓴이: '돌려받은 자기 글을 고친다' }],
      ['작은 조사 첫 라운드', '검색', DO.검색('f1'), { 발주자: /발주자는 직접 검색/, 기획자: /기획을 쓴/ }],
      ['작은 조사 첫 라운드', '채점', DO.채점('f1'), { 발주자: /발주자는 근거를 채점/, 기획자: /기획을 맡은/ }],
      ['작은 조사 쓰기', '쓰기', DO.쓰기, { 발주자: /발주자는 보고서를/, 기획자: /글쓴이는 따로/, 검색자: /글쓴이는 따로/, 채점자: '작은 조사만 채점자가 답을 써도 된다' }],
      ['작은 조사가 올라간 뒤 기획', '기획', DO.기획({ ...wider }), { 검색자: /검색한 이는 기획을 쓰지/, 채점자: /채점한 이는 기획을 쓰지/, 기획자: '자기 기획을 고친다 — 새 독립 검토자가 본다', 발주자: '기획은 발주자 쪽 일이다 — 새 독립 검토자가 본다' }],
    ];
    for (const [where, job, act, row] of TABLE) {
      const t = await AT[where]();   // 거부는 상태를 안 바꾸니 한 조사에서 잇달아, 허용은 저마다 새 조사에서
      for (const [role, want] of Object.entries(row)) {
        if (want instanceof RegExp) { const n = ledger(t).length; refused(`${where}: ${role} → ${job}`, await act(t, WHO[role]), want); ok(`거부 뒤 기록이 그대로 — ${where}: ${role} → ${job}`, ledger(t).length === n); }
        else { const x = await act(await AT[where](), WHO[role]); ok(`허용 — ${where}: ${role} → ${job} (${want})`, x.ok, x.text.slice(0, 200)); }
      }
    }
  }

  // ── 새로 낸 것 없이 같은 부름을 한 번 더: 횟수·차례·완료 기록이 안 움직인다
  {
    const COUNTED = ['plan', 'plan_review', 'submit', 'report', 'accept'];
    const mark = (t) => { const l = ledger(t), z = replay(l); return JSON.stringify([z.step, z.route, z.versions, z.reviews, z.searches, z.sendBacks, ...COUNTED.map((e) => l.filter((x) => x.event === e).length), l.filter((x) => x.event === 'gate' && x.rounds !== undefined).length]); };
    /** 한 번 부른 뒤 같은 부름을 한 번 더 */
    const twice = async (label, t, tool, args) => {
      const a = await call(tool, { session_id: t, ...args }), m = mark(t), b = await call(tool, { session_id: t, ...args });
      ok(`되풀이 — ${label}`, a.ok && mark(t) === m, `${m} → ${mark(t)} | ${a.text.slice(0, 90)} | ${b.text.slice(0, 120)}`);
      return [a, b];
    };
    const t = (await start()).body.session_id;
    const NP1 = reviewP({ verdict: 'NP', checks: { ...CHECKS, countable: false }, problems: ['고쳐라'] });
    await twice('기획', t, 'plan', plan());
    await twice('기획 검토 NP', t, 'plan_review', NP1);
    const v2 = plan({ by: 'planner-1', criteria: [plan().criteria[0], { id: 'c2', text: `${C2} 둘째`, from: '마지막 후보판 날짜 확인' }], seed: seedOf([C1, `${C2} 둘째`]), changes: [{ what: 'c2', why: '지적' }] });
    await twice('고친 기획', t, 'plan', v2);
    await twice('기획 검토 P', t, 'plan_review', reviewP({ by: 'reviewer-2' }));
    const sub = (f, g, grade, tag = f) => ({ frame_id: f, searched_by: `worker-${f}`, graded_by: g, sources: src(tag, grade) });
    for (const f of ['f1', 'f2', 'f3']) await twice(`근거 내기 ${f}`, t, 'submit', sub(f, 'grader-1', 'C'));
    const [g1, g1b] = await twice('검색 검토(재조사 시킨 뒤)', t, 'gate', {});
    ok('재조사를 시켰다', g1.body?.decision === 'reinvestigate' && g1.body.frame_id === 'f1', g1.text.slice(0, 150));
    refused('새 제출 없이 검색 검토를 또 부름', g1b, /f1[^\n]*새 제출/);
    for (let i = 0; i < 5; i++) await call('gate', { session_id: t, done_check: DC });
    ok('다섯 번 더 불러도 추가 검색이 안 줄고 안 끝난다', replay(ledger(t)).searches === 1 && replay(ledger(t)).step === 'search');
    await call('submit', { session_id: t, ...sub('f2', 'grader-2', 'C', 'f2-b') });
    refused('다른 축만 새로 냄', await call('gate', { session_id: t }), /f1[^\n]*새 제출/);
    refused('앞서 낸 근거를 글자 그대로 다시 냄', await call('submit', { session_id: t, ...sub('f1', 'grader-2', 'C') }), /앞서 낸 것과 똑같/);
    refused('그 뒤의 검색 검토', await call('gate', { session_id: t }), /f1[^\n]*새 제출/);
    // 되는 길: 그 축을 새로 내면 다음 축으로, 이어서 끝까지
    await twice('재조사한 근거 내기', t, 'submit', sub('f1', 'grader-2', 'ORIGINAL', 'f1-b'));
    const g2 = await call('gate', { session_id: t });
    ok('첫 축을 새로 내면 다음 축을 시킨다', g2.body?.decision === 'reinvestigate' && g2.body.frame_id !== 'f1', g2.text.slice(0, 150));
    const next = g2.body.frame_id;
    await call('submit', { session_id: t, ...sub(next, 'grader-3', 'ORIGINAL', `${next}-c`) });
    const g3 = await call('gate', { session_id: t });
    ok('축 둘을 차례로 재조사하는 길', g3.body?.decision === 'reinvestigate' && ![next, 'f1'].includes(g3.body.frame_id), g3.text.slice(0, 150));
    await call('submit', { session_id: t, ...sub(g3.body.frame_id, 'grader-4', 'ORIGINAL', `${g3.body.frame_id}-d`) });
    const dcx = [{ item: 'c1', met: true, evidence_urls: ['https://python.org/f1-b/a'] }, { item: 'c2', met: true, evidence_urls: ['https://python.org/f2/a'] }];
    await twice('대조표 없이 검색 검토', t, 'gate', {});
    const [g4] = await twice('검색 검토 done', t, 'gate', { done_check: dcx });
    ok('재조사 뒤 끝까지 간다', g4.body?.decision === 'done', g4.text.slice(0, 150));
    writeFileSync(REPORT, GOOD, 'utf8');
    const [r1, r2] = await twice('보고서 내기', t, 'report', { written_by: 'writer-1', report_path: REPORT });
    ok('같은 보고서를 또 내도 같은 답', r2.ok && r2.body.report_sha256 === r1.body.report_sha256 && !!r2.body.accept_brief, r2.text.slice(0, 150));
    await twice('평가 NP', t, 'accept', { by: 'boss', verdict: 'NP', items: ITEMS_NP });
    const note = plan({ ...v2, by: 'reviewer-9', writing_notes: '이름을 적는다', changes: [{ what: '글', why: '근거는 있다' }] });
    await twice('글만 고치는 기획', t, 'plan', note);
    refused('돌려보낸 보고서를 글자 그대로 다시 냄', await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT }), /돌려보낸 보고서와/);
    writeFileSync(REPORT, `${GOOD}\n이름은 rc3 다.\n`, 'utf8');
    ok('고친 보고서는 받는다', (await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT })).ok);
    await twice('평가 P', t, 'accept', { by: 'boss', verdict: 'P', items: ITEMS_P });
    // 빈 제출은 제출이다 · 시한이면 새 제출 없이도 끝낸다
    const { s: e } = await ready(); await submitAll(e, { grade: 'C' }); const q = await call('gate', { session_id: e });
    await call('submit', { session_id: e, frame_id: q.body.frame_id, searched_by: 'w', graded_by: 'grader-2', sources: [], nothing_found: 'python.org 를 찾음' });
    ok('찾아봤지만 없다는 빈 제출 = 제출', (await call('gate', { session_id: e })).ok);
    const { s: l } = await ready(); await submitAll(l, { grade: 'C' }); await call('gate', { session_id: l });
    const [late] = await twice('시한 뒤 검색 검토', l, 'gate', { deadline_reached: true });
    ok('재조사를 시킨 뒤 새 제출이 없어도 시한이면 끝낸다', late.body?.decision === 'done_with_gaps', late.text.slice(0, 150));
    const c0 = (await start()).body.session_id;
    await twice('기획 전 시한', c0, 'gate', { deadline_reached: true });
    // 같은 주소는 몇 번을 내도 한 출처다
    const { s: d } = await ready(); const one = (f, g) => ({ session_id: d, frame_id: f, searched_by: `worker-${f}`, graded_by: g, sources: [src(f)[0]] });
    await submitAll(d, { frames: ['f2', 'f3'] }); await call('submit', one('f1', 'grader-1'));
    const d1 = await call('gate', { session_id: d, done_check: DC });
    await call('submit', { ...one('f1', 'grader-2'), sources: [{ ...src('f1')[0], claim: '말만 바꿈' }] });
    const d2 = await call('gate', { session_id: d, done_check: DC });
    ok('같은 주소를 두 번 내도 출처 둘로 안 센다', d1.body?.decision === 'reinvestigate' && d2.body?.decision === 'reinvestigate' && d2.body.frame_id === 'f1', `${d1.text.slice(0, 90)} | ${d2.text.slice(0, 90)}`);
    // 시작을 또 부르면 새 조사가 따로 열린다 — 앞 조사는 그대로
    const s1 = (await call('start', { question: WORDS, salt: 'same', deadline_quote: '오늘 18시까지', commissioner: 'boss', gate: gate() })).body.session_id, n1 = ledger(s1).length;
    const s2 = (await call('start', { question: WORDS, salt: 'same', deadline_quote: '오늘 18시까지', commissioner: 'boss', gate: gate() })).body.session_id;
    ok('되풀이 — 시작 = 따로 열리고 앞 조사는 그대로', s1 !== s2 && ledger(s1).length === n1, `${s1} ${s2}`);
  }

  // ── 새로 찾은 것이 없는데 추가 검색·되돌림이 닳던 길과, 찾은 것이 잘못 적히던 길
  {
    const S = (t, f, g, sources, more = {}) => call('submit', { session_id: t, frame_id: f, searched_by: `worker-${f}`, graded_by: g, sources, ...more });
    const N = (t) => replay(ledger(t)).searches;
    const none = (w) => ({ nothing_found: w });
    // 대조표를 잘못 적은 것은 검색이 모자란 것이 아니다
    for (const [lab, bad] of [['주소를 안 적음', { ...DC[1], evidence_urls: [] }], ['목록에 없는 주소', { ...DC[1], evidence_urls: ['https://nowhere.example/x'] }]]) {
      const { s: t } = await ready({ extra_searches: 0 }); await submitAll(t);
      const g = await call('gate', { session_id: t, done_check: [DC[0], bad] });
      ok(`대조표 — ${lab} = 대조표를 다시(횟수 그대로)`, g.body?.decision === 'done_check_required' && /c2/.test(g.text) && N(t) === 0, g.text.slice(0, 200));
      ok(`대조표 — ${lab} 뒤 고친 대조표로 끝난다`, (await call('gate', { session_id: t, done_check: DC })).body?.decision === 'done');
    }
    {
      const W = '오늘 18시까지 파이썬 내려받기 수의 추이와 정식판 날짜를 찾아 줘', T = '파이썬 내려받기 수의 추이가 확인된다';
      const open1 = async () => { const t = (await start({ question: W, extra_searches: 1, gate: gate({ original_question: W, evidence: { ...gate().evidence, done: '1. 내려받기 수 추이 2. 정식판 날짜 확인' } }) })).body.session_id;
        await call('plan', { session_id: t, ...plan({ criteria: [{ id: 'c1', text: C1, from: '정식판 날짜 확인' }, { id: 'c2', text: T, from: '내려받기 수 추이' }], seed: seedOf([C1, T]) }) });
        await call('plan_review', { session_id: t, ...reviewP({ coverage: [{ said: '오늘 18시까지', left_out_reason: '시한' }, { said: '파이썬 내려받기 수의 추이와', criteria: ['c2'] }, { said: '정식판 날짜를 찾아 줘', criteria: ['c1'] }] }) }); await submitAll(t); return t; };
      const U = 'https://python.org/f2/a', P = 'https://peps.python.org/f2/b', c1 = { ...DC[0], item: 'c1' };
      for (const [lab, points] of [['관측을 안 적음', undefined], ['날짜 꼴이 틀림', [{ date: '2025/10', url: U }, { date: '2025-11', url: P }]], ['관측 주소가 근거에 없음', [{ date: '2025-10', url: 'https://nowhere.example' }, { date: '2025-11', url: P }]], ['관측 주소의 경로 대소문자가 다름', [{ date: '2025-10', url: 'https://python.org/F2/a' }, { date: '2025-11', url: P }]], ['관측 주소가 http', [{ date: '2025-10', url: 'http://python.org/f2/a' }, { date: '2025-11', url: P }]]]) {
        const t = await open1(), g = await call('gate', { session_id: t, done_check: [c1, { item: 'c2', met: true, evidence_urls: [U], ...(points ? { points } : {}) }] });
        ok(`추이 — ${lab} = 대조표를 다시(횟수 그대로)`, g.body?.decision === 'done_check_required' && N(t) === 0, g.text.slice(0, 200));
      }
      const t = await open1(), g = await call('gate', { session_id: t, done_check: [c1, { item: 'c2', met: true, evidence_urls: [U], points: [{ date: '2025-10', url: U }] }] });
      ok('추이 — 제대로 적었는데 관측이 하나뿐 = 다시 찾기', g.body?.decision === 'reinvestigate' && g.body.frame_id === 'f2', g.text.slice(0, 200));
    }
    // 낸 주소만 근거다: 글자가 다른 주소는 다른 쪽일 수 있다. 같은 요청이 되는 표기만 같게 본다
    {
      const U = 'https://python.org/F2/법령?Id=Ab', B = 'https://peps.python.org/f2/b';
      const f2 = [{ url: U, claim: '후보판', grade: 'ORIGINAL', status: 'used', published: today }, { url: B, claim: '일정', grade: 'ORIGINAL', status: 'used' }];
      const OFF = [['경로 대소문자', 'https://python.org/f2/법령?Id=Ab'], ['쿼리 이름 대소문자', 'https://python.org/F2/법령?id=Ab'], ['쿼리 값 대소문자', 'https://python.org/F2/법령?Id=ab'], ['www', 'https://www.python.org/F2/법령?Id=Ab'], ['http', 'http://python.org/F2/법령?Id=Ab'],
        ['끝 슬래시', `${B}/`], ['끝 마침표', `${B}.`], ['끝 쉼표', `${B},`], ['끝 괄호', `${B})`], ['쿼리가 더 붙음', `${B}?x=1`], ['쿼리가 빠짐', 'https://python.org/F2/법령'], ['경로의 / 를 %2F 로', 'https://peps.python.org/f2%2Fb'], ['점 두 개 경로', 'https://peps.python.org/x/../f2/b'], ['다른 포트', 'https://peps.python.org:8443/f2/b'], ['조각이 쪽을 가르는 주소', `${B}#/other`], ['조각이 쪽을 가르는 주소(#!)', `${B}#!other`]];
      const SAME = [['똑같은 주소', U], ['호스트 대문자', 'https://PYTHON.org/F2/법령?Id=Ab'], ['스킴 대문자', 'HTTPS://python.org/F2/법령?Id=Ab'], ['기본 포트', 'https://python.org:443/F2/법령?Id=Ab'], ['% 표기', 'https://python.org/F2/%EB%B2%95%EB%A0%B9?Id=Ab'], ['% 소문자 표기', 'https://python.org/F2/%eb%b2%95%eb%a0%b9?Id=Ab'], ['쪽 안의 자리', `${B}#top`], ['앞뒤 빈칸', ` ${B} `]];
      const filed = async () => { const { s: t } = await ready({ extra_searches: 0 }); await submitAll(t, { frames: ['f1', 'f3'] }); await S(t, 'f2', 'grader-1', f2); return t; };
      for (const [lab, v] of OFF) { const t = await filed(), g = await call('gate', { session_id: t, done_check: [DC[0], { ...DC[1], evidence_urls: [v] }] }), row = events(t, 'done_check_table').at(-1)?.rows[1];
        ok(`안 낸 주소 — ${lab} = 근거로 안 받는다`, g.body?.decision === 'done_check_required' && row?.verdict === 'unmet' && row.used_urls.length === 0 && N(t) === 0, g.text.slice(0, 200)); }
      for (const [lab, v] of SAME) { const g = await call('gate', { session_id: await filed(), done_check: [DC[0], { ...DC[1], evidence_urls: [v] }] }); ok(`낸 주소 — ${lab} = 받는다`, g.body?.decision === 'done', g.text.slice(0, 200)); }
      const { s: n } = await ready(); await submitAll(n, { frames: ['f1', 'f3'] }); await S(n, 'f2', 'grader-1', [...f2, { claim: '주소 없음', grade: 'ORIGINAL', status: 'used' }]);
      const g0 = await call('gate', { session_id: n, done_check: [DC[0], { ...DC[1], evidence_urls: ['undefined'] }] }); ok('주소 없이 낸 출처는 근거 주소가 못 된다', g0.body?.decision === 'done_check_required', g0.text.slice(0, 200));
      // 나중 채점자가 버린 것은 그 주소뿐이다
      const { s: d } = await ready(); await submitAll(d, { frames: ['f1', 'f3'] }); await S(d, 'f2', 'grader-1', f2); await S(d, 'f2', 'grader-1', [{ ...f2[0], url: 'https://python.org/f2/법령?Id=Ab', status: 'discarded', discard_reason: '다른 쪽' }, ...src('f2-new')]);
      ok('경로 대소문자만 다른 주소를 버려도 앞 주소는 남는다', (await call('gate', { session_id: d, done_check: [DC[0], { ...DC[1], evidence_urls: [U] }] })).body?.decision === 'done');
      // 셈만 합친다: http/https · www · 끝 / 만 다른 주소는 출처 하나. 빠진 표기도 낸 주소라 대조표와 글쓴이 글에는 그대로 있다
      const X = 'https://python.org/f1/a', Y = 'http://www.python.org/f1/a/', pair = [src('f1')[0], { ...src('f1')[0], url: Y }];
      const { s: c } = await ready(); await submitAll(c, { frames: ['f2', 'f3'] }); await S(c, 'f1', 'grader-1', pair);
      const g1 = await call('gate', { session_id: c, done_check: DC }); ok('같은 쪽을 http 와 https 로 두 번 내면 출처 하나로 센다', g1.body?.decision === 'reinvestigate' && g1.body.frame_id === 'f1', g1.text.slice(0, 200));
      refused('앞서 낸 쪽을 http 로만 바꿔 새 근거라고 냄', await S(c, 'f1', 'grader-2', [{ ...pair[0], url: 'http://python.org/f1/a' }]), /앞서 낸 것과 똑같/);
      for (const v of [X, Y]) { const { s: e } = await ready(); await submitAll(e, { frames: ['f2', 'f3'] }); await S(e, 'f1', 'grader-1', [...pair, src('f1')[1]]);
        const g = await call('gate', { session_id: e, done_check: [{ ...DC[0], evidence_urls: [v] }, DC[1]] }); ok(`셈에서 합친 두 표기는 둘 다 낸 주소다 — ${v}`, g.body?.decision === 'done' && [X, Y].every((z) => g.body.writer_brief.includes(z)), g.text.slice(0, 200)); }
      // 주소 표기를 바로잡아 다시 낸 것은 «같은 부름»이 아니다 — 기록해야 대조표에 쓸 수 있다
      const { s: h } = await ready(); await submitAll(h, { frames: ['f2', 'f3'] }); await S(h, 'f1', 'grader-1', src('f1').map((y) => ({ ...y, url: y.url.replace('https', 'http') }))); await S(h, 'f1', 'grader-1', src('f1'));
      ok('주소를 바로잡아 다시 내면 기록된다', (await call('gate', { session_id: h, done_check: DC })).body?.decision === 'done');
    }
    // 버림은 넓게, 씀은 엄격하게: 버린 쪽은 표기를 바꿔도 근거가 못 된다. 같은 제출에서 그 쪽을 쓰고 있으면 중복을 버린 것이다
    {
      const A = src('f2')[0], X = A.url, drop = (url, more = {}) => ({ ...A, url, status: 'discarded', discard_reason: '틀린 글', ...more }), H = 'http://python.org/f2/a', W = 'https://www.python.org/f2/a/';
      const after = async (first, later, url = X) => { const { s: t } = await ready(); await submitAll(t, { frames: ['f1', 'f3'] }); await S(t, 'f2', 'grader-1', first); if (later) await S(t, 'f2', 'grader-1', later); return call('gate', { session_id: t, done_check: [DC[0], { ...DC[1], evidence_urls: [url] }] }); };
      const NEWS = src('f2-new');
      const CLOSED = { url: H, claim: A.claim, grade: 'UNREACHABLE', status: 'unreachable', unreachable_reason: 'blocked', aside_skip: 'hard-gate' };
      for (const [lab, want, first, later, url] of [
        ['http 표기로 버림', false, src('f2'), [drop(H), ...NEWS]], ['끝 / 표기로 버림', false, src('f2'), [drop(`${X}/`), ...NEWS]], ['www 표기에 다른 말로 버림', false, src('f2'), [drop(W, { claim: '다른 말' }), ...NEWS]],
        ['http 로 쓴 쪽을 https 표기로 버림', false, [{ ...A, url: H }, src('f2')[1]], [drop(X), ...NEWS], H],
        ['경로 대소문자가 다른 쪽을 버림', true, src('f2'), [drop('https://python.org/F2/A'), ...NEWS]],
        ['http 가 안 열림', true, src('f2'), [CLOSED, ...NEWS]],
        ['한 제출에 https 씀 + http 중복 버림', true, [...src('f2'), drop(H, { discard_reason: '중복' })]],
        ['나중 제출에 https 씀 + http 중복 버림', true, src('f2'), [{ ...A, claim: '다시 봄' }, drop(H, { discard_reason: '중복' }), ...NEWS]],
        ['나중 제출에 www 로 쓰고 http 중복 버림', true, src('f2'), [{ ...A, url: W }, drop(H, { discard_reason: '중복' }), ...NEWS]],
        ['한 쪽의 두 주장 가운데 하나만 다른 표기로 버림', true, [{ ...A, claim: '날짜' }, { ...A, claim: '이름' }, src('f2')[1]], [drop(H, { claim: '이름' }), ...NEWS]],
        ['두 표기로 쓴 두 주장 가운데 하나만 버림', true, [{ ...A, claim: '날짜' }, { ...A, url: H, claim: '이름' }, src('f2')[1]], [drop(H, { claim: '이름' }), ...NEWS]],
      ]) { const g = await after(first, later, url); ok(`버린 쪽 — ${lab} = ${want ? '앞 근거가 남는다' : '근거로 안 받는다'}`, g.body?.decision === (want ? 'done' : 'done_check_required'), g.text.slice(0, 200)); }
      // 아무도 못 연 쪽은 쓴 것이 될 수 없다
      const { s: t } = await ready(), X0 = { ...CLOSED, url: 'https://python.org/closed' };
      for (const status of ['used', 'discarded']) refused(`못 연 등급인데 ${status}`, await S(t, 'f2', 'grader-1', [...src('f2'), { ...X0, status, discard_reason: 'x' }]), /grade=UNREACHABLE 이면 status 는 unreachable 이다/);
      ok('못 연 쪽을 unreachable 로 내면 받는다', (await S(t, 'f2', 'grader-1', [...src('f2'), X0])).ok);
    }
    // 끝 기준을 혼자 맡은 반대 근거 축은 보통 축처럼 잰다 — 모자란 근거로 끝 기준이 «됨»이 되지 않게
    for (const [lab, sole] of [['끝 기준을 혼자 맡음', true], ['끝 기준을 안 맡음', false], ['보통 축과 함께 맡음', 'both']]) {
      const t = (await start()).body.session_id, [a1, a2, a3] = plan().axes;
      await call('plan', { session_id: t, ...plan({ axes: sole === true ? [{ ...a1, criteria: ['c1'] }, { ...a3, id: 'f2', criteria: ['c2'] }] : [a1, a2, { ...a3, criteria: sole ? ['c2'] : [] }] }) });
      await call('plan_review', { session_id: t, ...reviewP() });
      const rf = sole === true ? 'f2' : 'f3', one = [{ ...src(rf)[0], grade: 'C' }];
      await submitAll(t, { frames: sole === true ? ['f1'] : ['f1', 'f2'] }); await S(t, rf, 'grader-1', one); await call('gate', { session_id: t, done_check: DC });
      await S(t, rf, 'grader-2', one, none('LWN 을 찾음')); const g = await call('gate', { session_id: t, done_check: DC });
      if (sole === true) {
        ok(`반대 근거 축 — ${lab} = 다시 찾기`, g.body?.decision === 'reinvestigate' && g.body.frame_id === rf, g.text.slice(0, 200));
        let z = g; for (let i = 3; z.body?.decision === 'reinvestigate' && i < 8; i++) { await S(t, rf, `grader-${i}`, one, none(`토론방 ${i}`)); z = await call('gate', { session_id: t, done_check: DC }); }
        ok(`반대 근거 축 — ${lab} = 횟수를 다 쓰면 못 채운 채 끝`, z.body?.decision === 'done_with_gaps', z.text.slice(0, 200));
      } else ok(`반대 근거 축 — ${lab} = 넘어간다`, g.body?.decision === 'done' && (events(t, 'gate').at(-1).waived ?? []).includes('refute_more'), g.text.slice(0, 200));
    }
    // 고친 기획에 앞 판 근거를 그대로 냄
    {
      const t = await sentBack(); await call('plan', { session_id: t, ...plan(REV) }); await call('plan_review', { session_id: t, ...reviewP({ by: 'boss' }) });
      const old = ledger(t).filter((e) => e.event === 'submit' && e.frame_id === 'f2').at(-1).sources;
      refused('고친 기획에 앞 판 근거를 글자 그대로 냄', await S(t, 'f2', 'grader-7', old), /앞서 낸 것과 똑같/);
      ok('앞 판 근거에 새 근거를 보태면 받는다', (await S(t, 'f2', 'grader-7', [...old, ...src('f2-new')])).ok);
    }
    // 모양만 바꾼 되풀이
    {
      const { s: t } = await ready(); await submitAll(t, { grade: 'C' }); await call('gate', { session_id: t });
      const a = ledger(t).find((e) => e.event === 'submit' && e.frame_id === 'f1').sources;
      const keys = (x) => Object.fromEntries(Object.entries(x).reverse());
      for (const [lab, x] of [['차례만 바꿈', [...a].reverse()], ['칸 차례만 바꿈', a.map(keys)], ['빈칸만 더함', a.map((y) => ({ ...y, claim: `${y.claim} ` }))], ['하나를 뺌', a.slice(0, 1)], ['주소 끝에 / 만 붙임', a.map((y) => ({ ...y, url: `${y.url}/` }))]])
        refused(`옛 근거의 모양만 바꿈 — ${lab}`, await S(t, 'f1', 'grader-2', x), /앞서 낸 것과 똑같/);
      ok('같은 출처라도 새 채점자가 등급을 고치면 새 제출', (await S(t, 'f1', 'grader-2', a.map((y) => ({ ...y, grade: 'B' })))).ok);
      const { s: u } = await ready(); await submitAll(u, { frames: ['f1', 'f3'] }); await S(u, 'f2', 'grader-1', [], none('python.org 를 찾음')); await call('gate', { session_id: u });
      refused('찾아 본 곳까지 똑같은 빈 제출', await S(u, 'f2', 'grader-2', [], none('python.org  를 찾음')), /앞서 낸 것과 똑같/);
      ok('다른 자리를 찾아 본 빈 제출은 받는다', (await S(u, 'f2', 'grader-2', [], none('LWN 과 토론방을 찾음'))).ok);
    }
    // 돌려보낸 보고서
    {
      const t = await sentBack(); const rw = (n) => plan({ by: 'reviewer-9', writing_notes: `고칠 곳 ${n}`, changes: [{ what: '글', why: '근거는 있다' }] });
      const rep = async (text) => { writeFileSync(REPORT, text, 'utf8'); return call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT }); };
      await call('plan', { session_id: t, ...rw(1) });
      refused('돌려보낸 보고서에 빈칸만 더함', await rep(`${GOOD} \n`), /돌려보낸 보고서와/);
      ok('고친 보고서', (await rep(`${GOOD}\nB\n`)).ok);
      refused('평가 차례에 돌려보낸 보고서로 되돌림', await rep(GOOD), /돌려보낸 보고서와/);
      writeFileSync(REPORT, `${GOOD}\nB\n`, 'utf8'); await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP }); await call('plan', { session_id: t, ...rw(2) });
      refused('두 판 앞의 돌려보낸 보고서', await rep(GOOD), /돌려보낸 보고서와/);
      const { s: u } = await ready(); await submitAll(u); await call('gate', { session_id: u, deadline_reached: true }); writeFileSync(REPORT, GOOD, 'utf8');
      await call('report', { session_id: u, written_by: 'writer-1', report_path: REPORT }); await call('accept', { session_id: u, by: 'boss', verdict: 'NP', items: ITEMS_NP }); await call('plan', { session_id: u, ...rw(3) });
      refused('되돌리기 전에 시한이었던 조사의 같은 보고서', await call('report', { session_id: u, written_by: 'writer-1', report_path: REPORT }), /돌려보낸 보고서와/);
    }
    // 반대 근거 축: 하나 찾은 것이 하나도 못 찾은 것보다 불리하지 않다 · 안 바뀐 축은 되돌린 뒤 또 시키지 않는다
    {
      const { s: t } = await ready(); await submitAll(t, { frames: ['f1', 'f2'] }); await S(t, 'f3', 'grader-1', [src('f3')[0]]);
      const a = await call('gate', { session_id: t, done_check: DC }); await S(t, 'f3', 'grader-2', [], none('LWN 을 찾음')); const b = await call('gate', { session_id: t, done_check: DC });
      ok('반대 근거 하나 + 다시 찾아도 더 없음 = 넘어간다', a.body?.frame_id === 'f3' && b.body?.decision === 'done' && /반대 증거는 다시 찾아봤지만 더 없었다/.test(b.body.writer_brief), b.text.slice(0, 200));
      const { s: u } = await ready(); await submitAll(u, { frames: ['f1', 'f2'] }); await S(u, 'f3', 'grader-1', [], none('python.org')); await call('gate', { session_id: u, done_check: DC }); await S(u, 'f3', 'grader-2', [], none('LWN')); await call('gate', { session_id: u, done_check: DC });
      writeFileSync(REPORT, GOOD, 'utf8'); await call('report', { session_id: u, written_by: 'writer-1', report_path: REPORT }); await call('accept', { session_id: u, by: 'boss', verdict: 'NP', items: ITEMS_NP });
      await call('plan', { session_id: u, ...plan(REV) }); await call('plan_review', { session_id: u, ...reviewP({ by: 'boss' }) }); await S(u, 'f2', 'grader-3', src('f2-new'));
      const c = await call('gate', { session_id: u, done_check: [{ ...DC[0], item: 'c1' }, { item: 'c2', met: true, evidence_urls: ['https://python.org/f2-new/a'] }] });
      ok('되돌린 뒤 안 바뀐 빈손 반대 축을 또 시키지 않는다', c.body?.decision === 'done', c.text.slice(0, 200));
    }
    // 못 연 페이지
    {
      const X = { url: 'https://python.org/x', claim: '못 연 페이지', grade: 'UNREACHABLE', status: 'unreachable', unreachable_reason: 'blocked' };
      const { s: t } = await ready();
      refused('못 연 페이지에 해 본 것을 안 적음', await S(t, 'f1', 'grader-1', [...src('f1'), X]), /https:\/\/python\.org\/x[^\n]*aside_skip/);
      ok('까닭을 적으면 받는다', (await S(t, 'f1', 'grader-1', [...src('f1'), { ...X, aside_skip: 'no-browser-tool' }])).ok && N(t) === 0);
    }
    // 새 채점자의 판정이 앞 판정을 이긴다 · 나중에 찾은 축은 «없었다»로 안 남는다
    {
      const { s: t } = await ready(); await submitAll(t, { frames: ['f1', 'f3'] }); const old = src('f2', 'C'); await S(t, 'f2', 'grader-1', old); await call('gate', { session_id: t, done_check: DC });
      await S(t, 'f2', 'grader-2', [{ ...old[0], status: 'discarded', discard_reason: '재보도' }, ...src('f2-new')]);
      const g = await call('gate', { session_id: t, done_check: DC });
      ok('버린 출처로 채운 대조표는 안 받는다', g.body?.decision === 'done_check_required', g.text.slice(0, 200));
      const h = await call('gate', { session_id: t, done_check: [DC[0], { ...DC[1], evidence_urls: ['https://python.org/f2-new/a'] }] });
      ok('버린 출처는 «쓸 수 있는 근거»에 없다', h.body?.decision === 'done' && h.body.writer_brief.split('https://python.org/f2/a').length === 2, h.text.slice(0, 200));
      const { s: u } = await ready(); await submitAll(u, { frames: ['f1', 'f3'] }); await S(u, 'f2', 'grader-1', [], none('python.org 를 찾음')); await call('gate', { session_id: u }); await S(u, 'f2', 'grader-2', src('f2'));
      const k = await call('gate', { session_id: u, done_check: DC });
      ok('빈손이었다가 찾은 축은 «찾아봤지만 없었다»로 안 남는다', k.body?.decision === 'done' && !/찾아봤지만 없었다/.test(k.body.writer_brief), k.text.slice(0, 200));
    }
    // 고친 축을 다시 찾았는데 앞 근거가 여전히 맞을 때: 앞 근거 + 이번에 찾은 곳
    {
      const reopened = async () => { const t = await sentBack(); await call('plan', { session_id: t, ...plan(REV) }); await call('plan_review', { session_id: t, ...reviewP({ by: 'boss' }) }); return [t, ledger(t).filter((e) => e.event === 'submit' && e.frame_id === 'f2').at(-1).sources]; };
      const [t, old] = await reopened();
      const a = await S(t, 'f2', 'grader-7', old, none('LWN 을 새로 찾음')), g = await call('gate', { session_id: t, done_check: [{ ...DC[0], item: 'c1' }, { ...DC[1], item: 'c2' }] });
      ok('고친 축에 앞 근거와 새로 찾은 곳을 함께 = 받고 끝난다', a.ok && g.body?.decision === 'done' && !/못 채운 것/.test(g.body.writer_brief), `${a.text.slice(0, 90)} | ${g.text.slice(0, 120)}`);
      const [u, o2] = await reopened(); refused('거부 글이 그 길을 알려 준다', await S(u, 'f2', 'grader-7', o2), /nothing_found[^\n]*맞는 앞 근거/);
    }
    // 찾아 본 곳은 모자란 축에 남는다 · «더 없었다»는 반대 근거가 있을 때만
    {
      const { s: t } = await ready({ extra_searches: 1 }); await submitAll(t, { frames: ['f1', 'f3'] }); await S(t, 'f2', 'grader-1', [src('f2', 'C')[0]]); await call('gate', { session_id: t }); await S(t, 'f2', 'grader-2', [], none('토론방을 찾음'));
      const g = await call('gate', { session_id: t });
      ok('모자란 채 끝난 축의 찾아 본 곳이 글쓴이에게 간다', g.body?.decision === 'done_with_gaps' && /더 찾아봤지만 새로 나온 것이 없었다 — 토론방을 찾음/.test(g.body.writer_brief), g.text.slice(0, 200));
      const { s: u } = await ready(); const plain = (f) => src(f).map((x) => ({ ...x, stance: 'support' }));
      for (const f of ['f1', 'f2']) await S(u, f, 'grader-1', plain(f)); await S(u, 'f3', 'grader-1', [{ ...src('f3')[0], stance: 'neutral' }]); await call('gate', { session_id: u, done_check: DC }); await S(u, 'f3', 'grader-2', [], none('LWN'));
      const h = await call('gate', { session_id: u, done_check: DC });
      ok('반박하는 근거가 하나도 없으면 «없었다»', h.body?.decision === 'done' && /다시 찾아봤지만 없었다/.test(h.body.writer_brief) && !/더 없었다/.test(h.body.writer_brief), h.text.slice(0, 200));
    }
    // 한 주소의 두 주장 가운데 하나만 버림
    {
      const { s: t } = await ready(); await submitAll(t, { frames: ['f1', 'f3'] }); const X = { url: 'https://python.org/f2/a', grade: 'C', status: 'used', published: today };
      await S(t, 'f2', 'grader-1', [{ ...X, claim: '날짜' }, { ...X, claim: '이름' }]); await call('gate', { session_id: t });
      await S(t, 'f2', 'grader-2', [{ ...X, claim: '이름', status: 'discarded', discard_reason: '틀림' }, ...src('f2-new')]);
      ok('버린 주장만 빠지고 같은 주소의 다른 주장은 남는다', (await call('gate', { session_id: t, done_check: DC })).body?.decision === 'done');
    }
    // 되돌린 뒤 시한 → 같은 보고서 → 시한 표시 없는 NP
    {
      const t = await sentBack(); await call('gate', { session_id: t, deadline_reached: true, done_check: DC }); writeFileSync(REPORT, GOOD, 'utf8');
      await call('report', { session_id: t, written_by: 'writer-1', report_path: REPORT });
      const a = await call('accept', { session_id: t, by: 'boss', verdict: 'NP', items: ITEMS_NP });
      ok('시한 뒤 같은 보고서의 NP = 되돌리지 않고 끝', a.body?.decision === 'closed_with_gaps' && replay(ledger(t)).sendBacks === 1, a.text.slice(0, 150));
    }
    // 빈칸만 바꾼 기획
    {
      const t = await sentBack();
      refused('찾을 것에 빈칸만 더한 기획', await call('plan', { session_id: t, ...plan({ by: 'reviewer-9', axes: [plan().axes[0], { ...plan().axes[1], find: `${plan().axes[1].find} ` , name: '후보판  날짜' }, plan().axes[2]], changes: [{ what: 'x', why: 'y' }] }) }), /바뀐 것이 없는/);
      // 빈칸으로 뜻이 갈리는 끝 기준은 바뀐 것이다 — 앞 판 근거로 지나가지 않게 그 축을 다시 연다
      const T1 = `${C2} (1 1월 자료)`, T2 = `${C2} (11월 자료)`, crit = (c) => ({ criteria: [plan().criteria[0], { ...plan().criteria[1], text: c }], seed: seedOf([C1, c]) });
      const u = (await start()).body.session_id; await call('plan', { session_id: u, ...plan(crit(T1)) }); await call('plan_review', { session_id: u, ...reviewP() }); await submitAll(u); await call('gate', { session_id: u, done_check: [{ ...DC[0], item: 'c1' }, { ...DC[1], item: 'c2' }] });
      writeFileSync(REPORT, GOOD, 'utf8'); await call('report', { session_id: u, written_by: 'writer-1', report_path: REPORT }); await call('accept', { session_id: u, by: 'boss', verdict: 'NP', items: ITEMS_NP });
      await call('plan', { session_id: u, ...plan({ ...crit(T2), by: 'reviewer-9', axes: [{ ...plan().axes[0], find: '새로 볼 곳' }, plan().axes[1], plan().axes[2]], changes: [{ what: 'c2', why: '달을 바로잡음' }] }) });
      const v = await call('plan_review', { session_id: u, ...reviewP({ by: 'boss' }) }); ok('빈칸으로 뜻이 갈리는 끝 기준을 고치면 그 축을 다시 연다', ['f1', 'f2'].every((f) => v.body?.frames?.some((x) => x.frame_id === f)), v.text.slice(0, 200));
    }
  }

  // ── 옛 서버가 연 세션(표시 없음) = 옛 순서로 끝낼 수 있다
  {
    const old = 'sf-oldstyle';
    const at0 = new Date().toISOString();
    writeFileSync(join(STATE, 'sessions', `${old}.jsonl`), JSON.stringify({ event: 'start', session_id: old, question: 'q', type: 'tech', frames: [{ frame_id: 'f1', focus: '공식 규격' }], at: at0 }) + '\n');
    const sub = await call('submit', { session_id: old, frame_id: 'f1', sources: src('f1') });
    const g = await call('gate', { session_id: old });
    ok('옛 세션 = 옛 순서 그대로', sub.ok && g.body?.decision === 'done', `${sub.text.slice(0, 80)} | ${g.text.slice(0, 80)}`);
    refused('옛 세션에 새 도구', await call('plan', { session_id: old, ...plan() }), /옛/);
  }
}

let rc = 2;
try {
  await main();
  const bad = results.filter((r) => !r.ok);
  for (const r of results) process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.detail}`}\n`);
  process.stdout.write(`\n${results.length - bad.length}/${results.length} PASS\n`);
  rc = bad.length ? 1 : 0;
} catch (e) {
  for (const r of results.filter((x) => !x.ok)) process.stdout.write(`FAIL  ${r.name}\n      ${r.detail}\n`);
  process.stderr.write(`[roles-e2e] 시험이 중간에 멈춤(${results.length}개까지): ${e.stack}\n`);
}
clearTimeout(guard);
child.kill();
process.exit(rc);
