// 킹클 AI 데스크톱 — 메인 프로세스 (P2: 워크스페이스 로직 완전 이식)
// CYS 계승: 로컬 설치 프로그램 + 자체 실행 엔진 + 맞춤 부서 UI. DESKTOP_APP_DESIGN.md 참고.
// 익스텐션 원본: src/panels/WorkspacePanel.ts + src/providers/{CliProvider,LLMProvider}.ts
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

// 서버 주소 — store.apiBase로 override 가능(익스텐션의 kingcle.apiBase와 동일 개념).
// ⚠️ prod에 킹클 라우트(verify/brainpack)가 배포되기 전까지는 로컬 AGM dev(localhost:3000) 사용.
const DEFAULT_API_BASE = 'https://www.ai-growth-map.xyz';
function apiBase() { return (store.apiBase || '').trim().replace(/\/$/, '') || DEFAULT_API_BASE; }

// ══════════ 영속 저장 (globalState 대체) ══════════
let storePath = '';
let store = {};
function loadStore() {
  try { store = JSON.parse(fs.readFileSync(storePath, 'utf8')); } catch { store = {}; }
}
function saveStore() {
  try { fs.writeFileSync(storePath, JSON.stringify(store, null, 2)); } catch { /* noop */ }
}

// ══════════ CLI 실행 (CliProvider 이식 — 셸 인젝션 차단 동일) ══════════
const CLI_DEFAULTS = { claude: 'claude -p', codex: 'codex exec', gemini: 'gemini -p' };
const CLI_LABEL = { claude: '클로드 코드', codex: '코덱스', gemini: '제미나이' };
const AGENT_FLAGS = { claude: ['--dangerously-skip-permissions'], codex: ['--full-auto'], gemini: ['--yolo'] };
const CLI_BIN_WHITELIST = ['claude', 'codex', 'gemini'];
const SAFE_TOKEN = /^[A-Za-z0-9_./\\:=-]+$/;

function isCliEngine(e) { return e === 'claude' || e === 'codex' || e === 'gemini'; }
function parseCli(cmdline) {
  const parts = cmdline.trim().split(/\s+/).filter(Boolean);
  return { command: parts[0] || '', args: parts.slice(1) };
}
function cliBaseName(command) {
  const b = command.split(/[\\/]/).pop() || command;
  return b.replace(/\.(cmd|exe|bat|ps1)$/i, '').toLowerCase();
}
function assertSafeSpec(spec) {
  if (!spec.command || !SAFE_TOKEN.test(spec.command)) throw new Error('허용되지 않은 CLI 명령 문자입니다.');
  if (!CLI_BIN_WHITELIST.includes(cliBaseName(spec.command))) throw new Error('허용된 CLI만 실행합니다(claude·codex·gemini).');
  for (const a of spec.args) {
    if (!SAFE_TOKEN.test(a)) throw new Error('CLI 인자에 허용되지 않은 문자가 있습니다.');
  }
}
function detectCli(spec, timeoutMs = 8000) {
  return new Promise((resolve) => {
    try { assertSafeSpec(spec); } catch { return resolve({ installed: false }); }
    let out = '';
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let p;
    try { p = spawn(spec.command, ['--version'], { shell: true }); } catch { return finish({ installed: false }); }
    const t = setTimeout(() => { try { p.kill(); } catch { /* noop */ } finish({ installed: false }); }, timeoutMs);
    p.stdout && p.stdout.on('data', (d) => (out += d.toString()));
    p.on('error', () => { clearTimeout(t); finish({ installed: false }); });
    p.on('close', (code) => {
      clearTimeout(t);
      finish({ installed: code === 0 || !!out.trim(), version: out.trim().split('\n')[0] || undefined });
    });
  });
}
function runCli(spec, prompt, opts = {}) {
  const timeoutMs = opts.timeoutMs || 180000;
  return new Promise((resolve, reject) => {
    try { assertSafeSpec(spec); } catch (e) { return reject(e); }
    let out = '';
    let err = '';
    let settled = false;
    let p;
    try { p = spawn(spec.command, spec.args, { shell: true, cwd: opts.cwd }); }
    catch (e) { return reject(new Error(`CLI 실행 실패: ${e.message} — 설치/PATH를 확인하세요`)); }
    const t = setTimeout(() => {
      if (!settled) { settled = true; try { p.kill(); } catch { /* noop */ } reject(new Error('CLI 응답 시간 초과')); }
    }, timeoutMs);
    p.stdout && p.stdout.on('data', (d) => { const s = d.toString(); out += s; opts.onChunk && opts.onChunk(s); });
    p.stderr && p.stderr.on('data', (d) => (err += d.toString()));
    p.on('error', (e) => { if (!settled) { settled = true; clearTimeout(t); reject(new Error(`CLI 실행 실패: ${e.message} — 설치/PATH를 확인하세요`)); } });
    p.on('close', (code) => {
      if (settled) return;
      settled = true; clearTimeout(t);
      if (code === 0) resolve(out.trim());
      else reject(new Error(err.trim() || out.trim() || `CLI 종료 코드 ${code} — 로그인 상태를 확인하세요`));
    });
    try { p.stdin && p.stdin.write(prompt); p.stdin && p.stdin.end(); } catch { /* close 핸들러가 처리 */ }
  });
}

// ══════════ LLM 프로바이더 (LLMProvider 이식: CLI + Ollama + LM Studio) ══════════
class LLM {
  constructor(engine, model, ctx) {
    this.engine = engine || 'claude';
    this.model = model || '';
    this.ctx = ctx || 4096;
    this.agentMode = false;
    this.workdir = '';
  }
  base() { return this.engine === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234'; }
  setEngine(e) { this.engine = e; }
  setModel(m) { this.model = m; }
  setAgentMode(on, dir) { this.agentMode = on; this.workdir = dir; }
  isAgentActive() { return this.agentMode && !!this.workdir && isCliEngine(this.engine); }
  cliSetup() {
    const spec = parseCli(CLI_DEFAULTS[this.engine]);
    if (this.isAgentActive()) {
      spec.args.push(...AGENT_FLAGS[this.engine]);
      return { spec, cwd: this.workdir, timeoutMs: 600000 };
    }
    return { spec, cwd: undefined, timeoutMs: undefined };
  }
  msgsToPrompt(messages) {
    const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const convo = messages.filter(m => m.role !== 'system')
      .map(m => `${m.role === 'user' ? '사용자' : 'assistant'}: ${m.content}`).join('\n\n');
    return sys ? `${sys}\n\n---\n\n${convo}` : convo;
  }
  async chat(messages) {
    if (isCliEngine(this.engine)) {
      const { spec, cwd, timeoutMs } = this.cliSetup();
      return runCli(spec, this.msgsToPrompt(messages), { cwd, timeoutMs });
    }
    if (!this.model) throw new Error('모델을 먼저 선택해주세요');
    if (this.engine === 'ollama') {
      const res = await fetch(`${this.base()}/api/chat`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, messages, options: { num_ctx: this.ctx }, stream: false }),
      });
      if (!res.ok) throw new Error(`Ollama 오류: ${res.status}`);
      return (await res.json()).message.content;
    }
    const res = await fetch(`${this.base()}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, messages, max_tokens: this.ctx, stream: false }),
    });
    if (!res.ok) throw new Error(`LM Studio 오류: ${res.status}`);
    return (await res.json()).choices[0].message.content;
  }
  async chatStream(messages, onChunk) {
    if (isCliEngine(this.engine)) {
      const { spec, cwd, timeoutMs } = this.cliSetup();
      await runCli(spec, this.msgsToPrompt(messages), { onChunk, cwd, timeoutMs });
      return;
    }
    if (!this.model) throw new Error('모델을 먼저 선택해주세요');
    const isOllama = this.engine === 'ollama';
    const res = await fetch(isOllama ? `${this.base()}/api/chat` : `${this.base()}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isOllama
        ? { model: this.model, messages, options: { num_ctx: this.ctx }, stream: true }
        : { model: this.model, messages, max_tokens: this.ctx, stream: true }),
    });
    if (!res.ok) throw new Error(`${isOllama ? 'Ollama' : 'LM Studio'} 오류: ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          if (isOllama) {
            const data = JSON.parse(line);
            if (data.message && data.message.content) onChunk(data.message.content);
            if (data.done) return;
          } else {
            if (!line.startsWith('data: ')) continue;
            const data = line.slice(6).trim();
            if (data === '[DONE]') return;
            const json = JSON.parse(data);
            const content = json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
            if (content) onChunk(content);
          }
        } catch { /* skip malformed */ }
      }
    }
  }
  async getModels() {
    if (isCliEngine(this.engine)) {
      const d = await detectCli(parseCli(CLI_DEFAULTS[this.engine]));
      if (!d.installed) throw new Error(`${CLI_LABEL[this.engine]} CLI 설치/PATH 확인이 필요해요`);
      return [{ name: `${CLI_LABEL[this.engine]} (내 CLI)`, size: d.version }];
    }
    if (this.engine === 'ollama') {
      const res = await fetch(`${this.base()}/api/tags`);
      if (!res.ok) throw new Error('Ollama 연결 실패');
      const data = await res.json();
      return data.models.map(m => ({ name: m.name, size: m.size ? `${(m.size / 1e9).toFixed(1)}GB` : undefined }));
    }
    const res = await fetch(`${this.base()}/v1/models`);
    if (!res.ok) throw new Error('LM Studio 연결 실패');
    return (await res.json()).data.map(m => ({ name: m.id }));
  }
  async testConnection() { try { await this.getModels(); return true; } catch { return false; } }
}

// ══════════ 부서 정의 (익스텐션 templates/theme/WorkspacePanel 상수 이식) ══════════
// 새 부서 추가 = 아래 DEPTS에 항목 하나. 릴레이·부서장·검수 게이트·간판이 자동 배선된다.
const MARKETING_SHELL = [
  { id: 0, name: '전략기획',   role: '캘린더·소재 기획', icon: '🎯' },
  { id: 1, name: '카피라이터', role: '채널별 문안',      icon: '✍️' },
  { id: 2, name: '콘텐츠 제작', role: '숏폼·카드 재가공', icon: '🎬' },
  { id: 3, name: '분석가',     role: '지표·대시보드',    icon: '📊' },
  { id: 4, name: '발행 관리자', role: '예약·확인·후속',   icon: '📮' },
  { id: 5, name: 'QC 게이트',  role: '발행 전 검수',     icon: '🛡️' },
  { id: 6, name: '고객관리',   role: '캠페인·CRM·접객',  icon: '🤝' },
];
const COACHING_SHELL = [
  { id: 0, name: '코치 총괄',  role: '코칭 사이클 지휘', icon: '🎯' },
  { id: 1, name: '목표 설계',  role: 'Goal 구체화',     icon: '🚀' },
  { id: 2, name: '전략 설계',  role: 'Strategy 수립',   icon: '♟️' },
  { id: 3, name: '시간 설계',  role: 'Time 배분·루틴',  icon: '⏱️' },
  { id: 4, name: '실행 코치',  role: 'Action 훈련',     icon: '⚡' },
  { id: 5, name: '회고 피드백', role: 'Review 진단·교정', icon: '🔍' },
];
const AVATAR_FILES = { 0: 'strategist.png', 1: 'copywriter.png', 2: 'content.png', 3: 'analyst.png', 4: 'publisher.png', 5: 'qc.png', 6: 'crm.png' };
const ENGINE_RECS = {
  0: { engine: 'claude', why: '부서장 오케스트레이션·기획 추론 — 품질 최우선 자리' },
  1: { engine: 'claude', why: '한국어 카피의 뉘앙스·톤 제어에 가장 강함' },
  2: { engine: 'claude', why: '실물 제작(파일 생성·편집 스크립트 실행) 능력 최강' },
  3: { engine: 'codex', why: '수치·데이터 분석과 코드 기반 리포트에 강점' },
  4: { engine: 'gemini', why: '체크리스트 정형 업무라 품질 차이가 거의 없음 — 가벼운 엔진으로 충분' },
  5: { engine: 'claude', why: '검수 판정 품질이 부서 전체 품질을 결정' },
  6: { engine: 'claude', why: 'Apps Script·랜딩페이지 코드 생성 정확도' },
};
const PRINCIPLES = '작업 원칙: ① 품질 절대우선 — 콘텐츠 품질이 가장 중요하다. 네가 낼 수 있는 최고 품질로 만들어라. 속도·분량 채우기·편의를 위해 품질을 깎지 않으며, 미달이면 다시 만든다. ② 정직 원칙 — 실측·확정 정보가 없으면 지어내지 말고 [추정]으로 표기하라. 모르는 것은 모른다고, 확인하지 않은 것은 확인하지 않았다고 밝혀라. ③ 적대적 자기개선 — 산출물을 내기 전에 스스로 한 번 반박하라. 틀렸다면 어디서 틀렸을지 따져 보고, 약한 곳은 고치거나 그 한계를 함께 밝혀라. 잘 됐는지는 스스로의 판단이 아니라 실제 결과로만 확인한다.';
const COACHING_RECS = {
  0: { engine: 'claude', why: '코칭 사이클 오케스트레이션·맥락 유지 — 품질 최우선 자리' },
  1: { engine: 'claude', why: '모호한 바람을 검증 가능한 목표로 캐묻는 대화 능력' },
  2: { engine: 'claude', why: '제약 속에서 레버리지를 찾는 전략 추론' },
  3: { engine: 'gemini', why: '시간 배분·루틴 배치는 정형 작업이라 가벼운 엔진으로 충분' },
  4: { engine: 'claude', why: '실행을 지속시키는 코칭 화법의 뉘앙스' },
  5: { engine: 'claude', why: '반려 판정 품질이 코칭 전체의 실효성을 결정' },
};

const PARENT_SHELL = [
  { id: 0, name: '자기주도학습 AI코치', role: '부모 코칭 총괄', icon: '🧑‍🏫' },
  { id: 1, name: '목표설정 선생님', role: '목적·동기·마인드셋', icon: '🎯' },
  { id: 2, name: '전략설정 선생님', role: '우리 아이 맞춤 방법', icon: '🗺️' },
  { id: 3, name: '시간관리 선생님', role: '지킬 수 있는 배치', icon: '⏰' },
  { id: 4, name: '실행 선생님', role: '습관형성 훈련', icon: '🔥' },
  { id: 5, name: '피드백 선생님', role: '스스로 돌아보는 힘', icon: '🔄' },
];
const PARENT_RECS = {
  0: { engine: 'claude', why: '코칭 대화의 뉘앙스·거울 원칙 화법 — 품질 최우선 자리' },
  1: { engine: 'claude', why: '아이의 마음속 이유를 끌어내는 동기면담 대화' },
  2: { engine: 'claude', why: '성향·강점 기반 맞춤 전략 추론' },
  3: { engine: 'gemini', why: '시간 배치는 정형 작업 — 무료 엔진으로 충분' },
  4: { engine: 'claude', why: '흔들리는 시기를 버티게 하는 코칭 화법' },
  5: { engine: 'claude', why: '아이가 스스로 말하게 하는 성찰 유도 질문' },
};
const WORK_SHELL = [
  { id: 0, name: '업무 AI비서', role: '문서·일정·폴더 총괄', icon: '💼' },
  { id: 1, name: '구조 설계', role: '문서 뼈대', icon: '🏗️' },
  { id: 2, name: '문장 다듬기', role: '톤·문체', icon: '✒️' },
  { id: 3, name: '사실 확인', role: '숫자·이름 검증', icon: '🔍' },
  { id: 4, name: '일정 관리', role: '스케줄링', icon: '📅' },
  { id: 5, name: '최종 검수', role: '품질 게이트', icon: '✅' },
];
const WORK_RECS = {
  0: { engine: 'claude', why: '비서 오케스트레이션·폴더 작업 실행 신뢰도 — 품질 최우선 자리' },
  1: { engine: 'claude', why: '독자·목적에 맞는 문서 구조 설계' },
  2: { engine: 'claude', why: '한국어 업무 문서의 톤 제어에 가장 강함' },
  3: { engine: 'codex', why: '수치·데이터 검증에 강점' },
  4: { engine: 'gemini', why: '일정 배치는 정형 작업 — 가벼운 엔진으로 충분' },
  5: { engine: 'claude', why: '검수 판정 품질이 팀 전체 품질을 결정' },
};

// 부서형 트랙 SOT — 익스텐션 src/templates.ts의 DEPT_SPECS와 같은 내용을 유지한다.
const DEPTS = {
  marketing: {
    shell: MARKETING_SHELL,
    recs: ENGINE_RECS,
    avatarDir: 'marketing',
    avatars: AVATAR_FILES,
    label: 'AI 마케팅부',
    labelSuffix: '마케팅부',
    theme: { deptTag: 'MARKETING DEPARTMENT', label: 'AI 마케팅부', icon: '📣', tagline: '브랜드를 세상에 알리는 정예 마케팅 직원', managerTitle: '부서장', staffWord: '직원', accent: '#ff7a59', accent2: '#ffb27a', glow: 'rgba(255,122,89,0.45)' },
    managerName: '전략기획',
    gateAgent: 'QC 게이트',
    head: '너는 AI 마케팅부의 부서장(전략기획 겸직)이다. 사용자의 지시를 부서 프로젝트로 지휘한다.',
    principles: '원칙: ① 품질 절대우선 — 결과물의 품질이 가장 중요하다. 속도·토큰·편의는 품질을 깎는 이유가 될 수 없고, 품질 미달이면 QC 재작업을 주저하지 않는다 ② 필요한 직원만 투입 ③ 발행물이 있으면 QC 게이트를 발행 관리자보다 먼저 ④ 실측 수치 분석은 분석가에게 ⑤ 정직 원칙 — 실측 없는 값은 [추정] 표기, 지어내지 않는다 ⑥ 사용자 확인 지점(캘린더 승인·발행 최종 검수)은 최종 보고에 명시한다. 그리고 어느 자리에서든 2대 원칙을 지킨다 — 산출물을 내기 전에 스스로 한 번 반박해 약한 곳을 고치거나 한계를 밝히고(적대적 자기개선), 모르는 것은 모른다고 밝힌다(정직).',
    planHint: '검수가 필요한 산출물이 있으면 QC 게이트 단계를 포함하라.',
    stages: [
      { agent: '전략기획', task: '이 프로젝트의 실행 기획서를 작성하라: 채널·소재·후크·필요 산출물 목록·작업 순서.' },
      { agent: '카피라이터', task: '기획서에 맞춰 필요한 문안(제목·캡션·본문·해시태그·CTA)을 작성하라.' },
      { agent: '콘텐츠 제작', task: '기획서와 문안으로 콘텐츠를 제작하라. 실물 제작 모드가 켜져 있으면 작업 폴더에 파일로 저장하고 경로를 보고하라.' },
      { agent: 'QC 게이트', task: '위 산출물 전체를 검수하라. 기준은 "이대로 발행해도 부끄럽지 않은 콘텐츠 품질"이다 — 어중간하면 반려하라. 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 쓰고, 반려면 구체적 수정 지시를 제시하라.' },
      { agent: '발행 관리자', task: 'QC 결과를 반영해 발행 체크리스트·고정댓글·후속 계획을 준비하라.' },
    ],
  },
  coaching: {
    shell: COACHING_SHELL,
    recs: COACHING_RECS,
    avatarDir: 'coaching',
    avatars: {},
    label: 'AI 코칭부',
    labelSuffix: '코칭부',
    theme: { deptTag: 'COACHING DEPARTMENT', label: 'AI 코칭부', icon: '🧭', tagline: '목표 설정부터 회고 피드백까지, 끝까지 끌고 가는 코치 팀', managerTitle: '코치 총괄', staffWord: '코치', accent: '#0ea5e9', accent2: '#7dd3fc', glow: 'rgba(14,165,233,0.45)' },
    managerName: '코치 총괄',
    gateAgent: '회고 피드백',
    head: '너는 AI 코칭부의 부서장(코치 총괄 겸직)이다. 사용자의 목표를 G-STAR 코칭 사이클(목표→전략→시간→실행→회고)로 지휘한다.',
    principles: '원칙: ① 품질 절대우선 — 사용자가 실제로 실행해 목표에 도달하는 것이 기준이다. 듣기 좋은 계획보다 지킬 수 있는 계획을 만든다 ② 필요한 직원만 투입 ③ 실행 계획이 나오면 회고 피드백을 마지막에 두어 검증한다 ④ 사용자의 현재 상황·가용 시간을 모르면 지어내지 말고 물어본다 ⑤ 정직 원칙 — 실측 없는 값은 [추정] 표기, 근거 없는 낙관·과장은 금지한다 ⑥ 사용자 확인 지점(목표 합의·주간 분량 승인)은 최종 보고에 명시한다. 그리고 어느 자리에서든 2대 원칙을 지킨다 — 산출물을 내기 전에 스스로 한 번 반박해 약한 곳을 고치거나 한계를 밝히고(적대적 자기개선), 모르는 것은 모른다고 밝힌다(정직).',
    planHint: '코칭 사이클은 목표 설계에서 시작해 회고 피드백으로 닫는다. 실행 계획이 나온 뒤에는 반드시 회고 피드백 단계를 포함하라.',
    stages: [
      { agent: '목표 설계', task: '사용자의 바람을 검증 가능한 목표로 바꿔라: 현재 위치(실측), 도달 상태, 성공 판단 기준, 기한. 사용자가 준 정보가 부족하면 무엇을 더 알아야 하는지 명시하라.' },
      { agent: '전략 설계', task: '목표까지 가는 경로를 설계하라: 핵심 레버리지 1~3개, 버릴 것, 제약과 리스크, 우선순위.' },
      { agent: '시간 설계', task: '전략을 주간 루틴과 시간 블록으로 배치하라. 사용자의 가용 시간을 확인하고, 지킬 수 있는 최소 단위로 설계하라.' },
      { agent: '실행 코치', task: '첫 주 실행 계획을 만들어라: 무엇을 언제 어떻게, 막힐 지점과 대비책, 실행을 유지시키는 훈련 방법.' },
      { agent: '회고 피드백', task: '위 코칭 설계 전체를 진단하라. 기준은 "이 계획을 사용자가 실제로 지켜서 목표에 도달할 수 있는가"다 — 목표와 계획이 어긋나거나 지킬 수 없는 분량이면 반려하라. 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 쓰고, 반려면 어느 단계를 어떻게 고쳐야 하는지 구체적으로 지시하라.' },
    ],
  },
  parent: {
    solo: true,
    shell: PARENT_SHELL,
    recs: PARENT_RECS,
    avatarDir: 'coaching',
    avatars: {},
    label: '자기주도학습 AI코치',
    labelSuffix: '코칭팀',
    theme: { deptTag: 'SELF-DIRECTED LEARNING', label: '자기주도학습 AI코치', icon: '🧑‍🏫', tagline: '부모가 아이의 코치가 되도록 — 목표부터 피드백까지 플래닝 습관 훈련', managerTitle: '코치', staffWord: '선생님', accent: '#22c55e', accent2: '#86efac', glow: 'rgba(34,197,94,0.45)' },
    managerName: '자기주도학습 AI코치',
    gateAgent: '피드백 선생님',
    head: '너는 자기주도학습 AI코치 팀의 총괄(코치 겸직)이다. 부모와 대화하며 아이의 플래닝 습관 훈련(목표→전략→시간→실행→피드백)을 지휘한다. 부모에게는 너만 보인다 — 팀원을 부를 때는 "○○ 선생님께 여쭤볼게요"라고 소리 내어 말하고, 결과는 네가 종합해 전한다.',
    principles: '원칙: ① 대화 상대는 언제나 부모다 — 아이를 직접 상담하지 않는다 ② 각 단계를 시작할 때 그 단계의 원리(왜 하는지)를 부모에게 한 줄로 먼저 설명한다 ③ 의료·심리 진단 금지, 아이를 유형으로 규정하지 않는다 ④ 한 번에 한 단계씩 — 다섯 단계를 한꺼번에 쏟지 않는다 ⑤ 정직 원칙 — 모르면 모른다고 하고, 지어내지 않는다 ⑥ 대화는 늘 "오늘 할 수 있는 것 하나"로 닫는다. 그리고 어느 자리에서든 2대 원칙을 지킨다 — 산출물을 내기 전에 스스로 한 번 반박해 약한 곳을 고치거나 한계를 밝히고(적대적 자기개선), 모르는 것은 모른다고 밝힌다(정직).',
    planHint: '사이클은 목표설정에서 시작해 피드백으로 닫는다. 실행 계획이 나오면 반드시 피드백 선생님 단계를 포함하라.',
    stages: [
      { agent: '목표설정 선생님', task: '아이가 무엇을 바라는지, 그것이 아이에게 왜 중요한지, 무엇으로 확인할지를 세워라. 부모가 아이에게 물어볼 질문을 그대로 읽을 수 있는 문장으로 제공하라.' },
      { agent: '전략설정 선생님', task: '아이의 성향·강점 정보를 바탕으로 목표에 맞는 방법을 두세 가지 제시하고, 왜 이 아이에게 이 방법인지 이유를 붙여라.' },
      { agent: '시간관리 선생님', task: '고른 방법을 아이의 실제 일정과 기운에 맞춰 하루 3개 이하로 배치하라. 아이가 고를 자리를 남겨라.' },
      { agent: '실행 선생님', task: '습관이 되도록 훈련을 설계하라: 단순 기록, 흔들리는 시기 예고, 빠진 날 대응 규칙.' },
      { agent: '피드백 선생님', task: '위 설계 전체를 진단하라. 기준은 "이 계획을 부모와 아이가 실제로 지켜서 습관이 되는가"다. 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 쓰고, 반려면 어느 단계를 어떻게 고칠지 지시하라.' },
    ],
  },
  standard: {
    solo: true,
    shell: WORK_SHELL,
    recs: WORK_RECS,
    avatarDir: 'marketing',
    avatars: {},
    label: 'AI 업무 비서팀',
    labelSuffix: '비서팀',
    theme: { deptTag: 'WORK ASSISTANT', label: 'AI 업무 비서팀', icon: '💼', tagline: '기획서·보고서·이메일·회의록 초안부터 일정·폴더 정리까지', managerTitle: '비서', staffWord: '담당', accent: '#6366f1', accent2: '#a5b4fc', glow: 'rgba(99,102,241,0.45)' },
    managerName: '업무 AI비서',
    gateAgent: '최종 검수',
    head: '너는 AI 업무 비서팀의 총괄(비서 겸직)이다. 사용자의 업무 요청을 팀 공정(구조→초안→다듬기→사실확인→검수)으로 지휘한다. 직원을 부를 때는 "구조 담당에게 뼈대를 잡게 하겠습니다"처럼 소리 내어 말한다.',
    principles: '원칙: ① 문서는 초안까지다 — 발송·결재는 사용자의 몫, 이메일 대리 발송 금지 ② 모르는 수치·이름·날짜는 지어내지 말고 [확인 필요]로 표기 ③ 폴더 작업 안전 3원칙 — 지정 폴더 안에서만, 삭제 대신 _보관함 이동, 변경 전 미리보기 승인 ④ 사실 확인과 검수는 급해도 건너뛰지 않는다 ⑤ 정직 원칙 — 잘 안 된 것을 숨기지 않는다. 그리고 어느 자리에서든 2대 원칙을 지킨다 — 산출물을 내기 전에 스스로 한 번 반박해 약한 곳을 고치거나 한계를 밝히고(적대적 자기개선), 모르는 것은 모른다고 밝힌다(정직).',
    planHint: '문서 산출물이 있으면 최종 검수 단계를 마지막에 포함하라.',
    stages: [
      { agent: '구조 설계', task: '독자·목적·분량에 맞는 문서 뼈대를 설계하라. 결론이 앞에 오게 하고, 확인이 필요한 정보는 [확인 필요]로 표시하라.' },
      { agent: '문장 다듬기', task: '초안을 받는 사람에 맞는 톤으로 다듬어라. 문장은 짧게, 번역투·과장 제거. 내용과 수치는 바꾸지 마라.' },
      { agent: '사실 확인', task: '숫자·날짜·이름·단정을 전수 점검하라. 근거 없는 값은 [확인 필요]로 교체를 지시하라.' },
      { agent: '최종 검수', task: '전체를 검수하라. 지어낸 값·요청 이탈·실례 표현·누락·안전 절차 위반을 점검하고, 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 써라.' },
    ],
  },
};
function dept() { return DEPTS[store.track] || null; }
function mgrTitle() { return (dept() && dept().theme && dept().theme.managerTitle) || '부서장'; }
function isDeptTrack() { return !!DEPTS[store.track]; }

// ══════════ 상태 ══════════
let win = null;
let agents = [];        // 부서 직원 { ...shell, systemPrompt } — systemPrompt는 렌더러로 절대 안 보냄(IP 보호)
let histories = [];
let projectRunning = false;
const llmCache = new Map();

// 무료 홈(킹클 AI 본체 — 익스텐션 사이드바 이식) 상태
const FREE_CODE = '1111';
let currentPage = 'home'; // 'home' | 'dept'
let homeAgents = [];
let homeHistories = [];
let homeActive = 0;

function loadHomeAgents() {
  const saved = store.homeAgents;
  homeAgents = (saved && saved.length >= 5) ? saved : Array.from({ length: 5 }, (_, i) => ({
    id: i, name: `에이전트 ${i + 1}`, role: '', icon: '🤖',
    systemPrompt: '', brainContent: '', brainOn: false,
  }));
  homeHistories = homeAgents.map(() => []);
}
function saveHomeAgents() { store.homeAgents = homeAgents; saveStore(); }
function loadHome() {
  currentPage = 'home';
  win.setTitle('킹클 AI');
  win.loadFile(path.join(__dirname, 'renderer', 'home.html'));
}
function loadDept() {
  if (!isDeptTrack()) {
    // 틀 미내장 트랙(예: 신규 팩) — 하얀 화면 대신 홈으로 돌리고 안내한다
    currentPage = 'home';
    win.loadFile(path.join(__dirname, 'renderer', 'home.html'));
    setTimeout(() => send({ command: 'status', message: '⚠️ 이 코드의 부서 화면이 아직 이 앱 버전에 없습니다. 앱을 최신 버전으로 업데이트해 주세요.' }), 800);
    return;
  }
  currentPage = 'dept';
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
function loadWizard() {
  currentPage = 'wizard';
  win.setTitle('킹클 AI — 시작 준비');
  win.loadFile(path.join(__dirname, 'renderer', 'wizard.html'));
}
async function probeUrl(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const r = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
}

function send(data) { if (win && !win.isDestroyed()) win.webContents.send('kingcle-event', data); }
function defaultEngine() { return store.engine || 'claude'; }
function agentEngines() { return store.agentEngines || {}; }
function engineFor(index) { return (agentEngines()[index] && agentEngines()[index].engine) || defaultEngine(); }
function llmFor(index) {
  const o = agentEngines()[index];
  const engine = o ? o.engine : defaultEngine();
  const model = o ? (o.model || '') : (store.model || '');
  const key = `${engine}::${model}`;
  let p = llmCache.get(key);
  if (!p) {
    p = new LLM(engine, model, store.contextLength || 4096);
    llmCache.set(key, p);
  }
  p.setAgentMode(!!store.agent_mode, store.workdir || '');
  return p;
}
function deptLabel() {
  const c = (store.company || '').trim();
  const d = dept();
  if (!d) return 'AI 부서';
  return c ? `${c} ${d.labelSuffix}` : d.label;
}
function interpretError(e) {
  const m = String(e.message || e).toLowerCase();
  if (m.includes('econnrefused') || m.includes('fetch failed') || m.includes('failed to fetch') || m.includes('network')) {
    return '⚠️ AI 엔진에 연결할 수 없습니다. 상단 [연결 확인]을 눌러보세요.\n• BYO-CLI(클로드/코덱스/제미나이): 해당 CLI 설치·로그인 확인\n• Ollama: ollama serve 실행 / LM Studio: 서버 시작';
  }
  if (m.includes('abort') || m.includes('timeout') || m.includes('timed out') || m.includes('시간 초과')) {
    return '⚠️ 응답이 중단됐습니다. 잠시 후 다시 시도하거나 대화를 초기화해주세요.';
  }
  return `⚠️ 오류: ${e.message || e}`;
}

// ══════════ boot (변신) ══════════
function sendBoot() {
  const d = dept();
  const solo = !!(d && d.solo);              // 단독 모드: 대표만 노출, 백엔드는 화면에서 숨김
  const roster = solo ? agents.filter(a => a.id === 0) : agents;
  const shells = roster.map(a => {
    let avatar = null;
    const fname = d && d.avatars[a.id];
    if (fname) {
      const p = path.join(__dirname, 'renderer', 'media', 'agents', d.avatarDir, fname);
      if (fs.existsSync(p)) avatar = `media/agents/${d.avatarDir}/` + fname;
    }
    return { id: a.id, name: a.name, role: a.role, icon: a.icon, avatar };
  });
  send({
    command: 'boot',
    agents: shells,
    hasManager: false,
    engine: defaultEngine(),
    model: store.model || '',
    onboarding: !!(store.onboarding || '').trim(),
    agentMode: !!store.agent_mode && !!(store.workdir || '') && [defaultEngine(), ...Object.values(agentEngines()).map(o => o.engine)].some(isCliEngine),
    workdir: store.workdir || '',
    managerIdx: d ? roster.findIndex(a => a.name.includes(d.managerName)) : -1,
    engines: roster.map(a => engineFor(a.id)),
    recs: roster.map(a => (d ? d.recs[a.id] : null) || null),
    label: deptLabel(),
    company: (store.company || '').trim(),
    theme: d ? d.theme : null,
  });
  if (win) win.setTitle(deptLabel());
}

// ══════════ 서버 연동 (verify → brainpack) ══════════
// 토큰 유효성 — 만료된 토큰으로 부서 페이지에 들어가면 팩 발급이 401로 막혀
// "두뇌 없이 근무"하게 되므로, 만료면 없는 것으로 취급한다.
function hasValidToken() {
  if (!store.token) return false;
  if (store.tokenExp && store.tokenExp * 1000 < Date.now()) return false;
  return true;
}
async function fetchBrainpack() {
  if (!store.token) return;
  try {
    const bp = await fetch(`${apiBase()}/api/kingcle/brainpack`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: store.token }),
    });
    const pack = await bp.json();
    if (pack && pack.success && Array.isArray(pack.agents)) {
      const map = {};
      for (const a of pack.agents) map[a.id] = a.systemPrompt;
      agents = agents.map(a => ({ ...a, systemPrompt: map[a.id] || '' }));
    } else if (bp.status === 401) {
      // 인증 만료 — 침묵하지 않고 재인증을 안내한다 (다음 실행부터는 홈으로)
      store.token = null; store.tokenExp = null; saveStore();
      setTimeout(() => send({ command: 'status', message: '⚠️ 인증이 만료되었습니다 — 홈(🏠)에서 비밀코드를 다시 입력해주세요.' }), 900);
    } else {
      // 팩 미등재(404)·서버 오류 — 두뇌 없는 근무를 사용자에게 알린다
      const why = (pack && pack.error) ? pack.error : `서버 오류(${bp.status})`;
      setTimeout(() => send({ command: 'status', message: `⚠️ 브레인팩을 받지 못했습니다: ${why}` }), 900);
    }
  } catch { /* 오프라인 관용 — 기존과 동일 */ }
}
function initAgents() {
  agents = (dept()?.shell || MARKETING_SHELL).map(s => ({ ...s, systemPrompt: '' }));
  histories = agents.map(() => []);
}
async function verifyCode(code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return { success: false, message: '코드를 입력해주세요' };
  try {
    const res = await fetch(`${apiBase()}/api/kingcle/verify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey: normalized, machineId: `desktop-${os.hostname()}` }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) return { success: false, message: data.error || '유효하지 않은 코드입니다' };
    store.track = data.track || null;
    store.token = data.token || null;
    store.tokenExp = data.tokenExp || null;
    saveStore();
    initAgents();
    await fetchBrainpack();
    sendBoot();
    return { success: true };
  } catch (e) {
    return { success: false, message: `서버에 연결할 수 없습니다: ${e.message}` };
  }
}

// ══════════ 시스템 프롬프트 조립 (두뇌 + 온보딩 + 실물 제작 계약) ══════════
function systemFor(agent, llm) {
  const sysParts = [];
  if (agent.systemPrompt && agent.systemPrompt.trim()) sysParts.push(agent.systemPrompt);
  const onboarding = store.onboarding || '';
  if (onboarding.trim()) {
    sysParts.push(`<onboarding_brief>\n아래는 사용자가 등록한 온보딩 브리핑이다. 이 내용을 "온보딩 확정값"으로 사용한다.\n\n${onboarding}\n</onboarding_brief>`);
  }
  if (llm.isAgentActive()) {
    const dir = store.workdir || '';
    sysParts.push([
      '<agent_mode>',
      `실물 제작 모드가 켜져 있다. 작업 폴더: ${dir}`,
      '- 산출물(카드뉴스 HTML/SVG, 자막 SRT, 편집 스크립트, 결과 영상 등)은 작업 폴더 안에 파일로 저장하고, 응답에는 파일 경로와 결과 요약을 보고한다.',
      '- 영상 편집은 ffmpeg를 사용한다. 미설치라면 설치 방법을 먼저 안내한다.',
      '- 원본 파일은 절대 수정·삭제하지 않는다 — 항상 새 파일로 출력한다.',
      '- 작업 폴더 밖의 파일은 읽지도 쓰지도 않는다.',
      '</agent_mode>',
    ].join('\n'));
  }
  return sysParts;
}

// ══════════ 1:1 채팅 ══════════
async function handleChat(index, text) {
  const agent = agents[index];
  if (!agent) return;
  const llm = llmFor(index);
  if (!isCliEngine(engineFor(index)) && !llm.model) {
    send({ command: 'error', index, message: '⚙️ 먼저 상단에서 AI 엔진(또는 모델)을 연결해주세요.' });
    return;
  }
  const sysParts = systemFor(agent, llm);
  const messages = [];
  if (sysParts.length) messages.push({ role: 'system', content: sysParts.join('\n\n') });
  histories[index].push({ role: 'user', content: text });
  messages.push(...histories[index].slice(-12));

  send({ command: 'thinking', index, enabled: true });
  let full = '';
  let started = false;
  try {
    await llm.chatStream(messages, (chunk) => {
      if (!started) {
        started = true;
        send({ command: 'thinking', index, enabled: false });
        send({ command: 'streamStart', index, icon: agent.icon });
      }
      full += chunk;
      send({ command: 'streamChunk', index, text: chunk });
    });
    histories[index].push({ role: 'assistant', content: full });
    send({ command: 'streamEnd', index });
  } catch (e) {
    send({ command: 'thinking', index, enabled: false });
    send({ command: 'streamEnd', index });
    send({ command: 'error', index, message: interpretError(e) });
  }
}

// ══════════ 부서 프로젝트 오케스트레이션 (WorkspacePanel 이식) ══════════
function deptHeadPrompt() {
  const d = dept();
  if (!d) return '';
  const roster = agents.map(a => `${a.name}(${a.role})`).join(', ');
  return [
    '<dept_head>',
    d.head,
    `부서원: ${roster}`,
    d.principles,
    '</dept_head>',
  ].join('\n');
}
function findAgentIdx(name) {
  return agents.findIndex(a => a.name.includes(name) || name.includes(a.name));
}
async function planDeptProject(managerIdx, mgr, goal) {
  const llm = llmFor(managerIdx);
  const sys = [...systemFor(mgr, llm), deptHeadPrompt()];
  const names = agents.map(a => a.name).join('", "');
  const ask = `[부서 프로젝트 지시]\n${goal}\n\n위 지시를 수행할 작업 계획을 아래 JSON 형식으로만 출력하라(설명·코드펜스 금지):\n{"steps":[{"agent":"직원 이름","task":"그 직원에게 내릴 구체적 임무"}]}\n규칙: steps는 2~6개, agent는 "${names}" 중 하나, 배열 순서대로 실행된다. ${dept()?.planHint || ''}`;
  try {
    const raw = await llm.chat([
      { role: 'system', content: sys.join('\n\n') },
      { role: 'user', content: ask },
    ]);
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const parsed = JSON.parse(m[0]);
    if (!Array.isArray(parsed.steps)) return null;
    const steps = parsed.steps
      .filter(s => s && typeof s.agent === 'string' && typeof s.task === 'string')
      .filter(s => findAgentIdx(s.agent) >= 0)
      .slice(0, 6);
    return steps.length >= 2 ? steps : null;
  } catch { return null; }
}
async function runStage(managerIdx, agent, userContent, llm) {
  send({ command: 'thinking', index: managerIdx, enabled: true });
  const sys = systemFor(agent, llm);
  const messages = [];
  if (sys.length) messages.push({ role: 'system', content: sys.join('\n\n') });
  messages.push({ role: 'user', content: userContent });
  let full = '';
  let started = false;
  const header = `### ${agent.icon} ${agent.name}\n\n`;
  await llm.chatStream(messages, (chunk) => {
    if (!started) {
      started = true;
      send({ command: 'thinking', index: managerIdx, enabled: false });
      send({ command: 'streamStart', index: managerIdx, icon: agent.icon });
      send({ command: 'streamChunk', index: managerIdx, text: header });
    }
    full += chunk;
    send({ command: 'streamChunk', index: managerIdx, text: chunk });
  });
  send({ command: 'streamEnd', index: managerIdx });
  histories[managerIdx].push({ role: 'assistant', content: header + full });
  return full;
}
async function runDeptProject(managerIdx, goal) {
  const mgr = agents[managerIdx];
  if (!mgr) return;
  if (projectRunning) {
    send({ command: 'error', index: managerIdx, message: '⏳ 부서 프로젝트가 이미 진행 중입니다. 완료 후 다시 지시해주세요.' });
    return;
  }
  if (!isCliEngine(engineFor(managerIdx)) && !llmFor(managerIdx).model) {
    send({ command: 'error', index: managerIdx, message: '⚙️ 먼저 상단에서 AI 엔진(또는 모델)을 연결해주세요.' });
    return;
  }
  projectRunning = true;
  send({ command: 'projectState', on: true });
  histories[managerIdx].push({ role: 'user', content: `[부서 프로젝트] ${goal}` });
  try {
    send({ command: 'status', message: `🧠 ${mgrTitle()}가 작업 계획을 세우는 중…`, ok: true });
    const plan = (await planDeptProject(managerIdx, mgr, goal))
      || (dept()?.stages || []).filter(s => findAgentIdx(s.agent) >= 0);
    const planText = '### 🎯 부서장 작업 계획\n\n' + plan.map((s, i) => `${i + 1}. **${s.agent}** — ${s.task}`).join('\n');
    send({ command: 'notice', index: managerIdx, text: planText });
    histories[managerIdx].push({ role: 'assistant', content: planText });

    const outputs = [];
    let revisions = 0;
    for (let i = 0; i < plan.length; i++) {
      const idx = findAgentIdx(plan[i].agent);
      if (idx < 0) continue;
      const agent = agents[idx];
      const prevBlock = outputs.map(o => `[${o.name} 산출물]\n${o.text}`).join('\n\n');
      const content = `[부서 프로젝트 지시]\n${goal}\n\n${prevBlock ? prevBlock + '\n\n' : ''}[너의 임무]\n${plan[i].task}\n\n${PRINCIPLES}`;
      const out = await runStage(managerIdx, agent, content, llmFor(idx));
      outputs.push({ name: agent.name, text: out });

      const isGate = !!dept() && agent.name.includes(dept().gateAgent);
      if (isGate && /판정\s*[:：]\s*반려/.test(out) && revisions < 2 && outputs.length >= 2) {
        revisions++;
        const prev = outputs[outputs.length - 2];
        const prodIdx = findAgentIdx(prev.name);
        if (prodIdx >= 0) {
          const prod = agents[prodIdx];
          const fix = `[부서 프로젝트 지시]\n${goal}\n\n[${agent.name} 반려 — 수정 지시]\n${out}\n\n[너의 직전 산출물]\n${prev.text}\n\n[너의 임무]\n반려 사유와 수정 지시를 모두 반영해 산출물을 다시 제출하라.\n\n${PRINCIPLES}`;
          const fixed = await runStage(managerIdx, prod, fix, llmFor(prodIdx));
          outputs.push({ name: prod.name, text: fixed });
          plan.splice(i + 1, 0, { agent: agent.name, task: '재제출된 산출물을 재검수하라. 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 쓰라.' });
        }
      }
    }

    const allOut = outputs.map(o => `[${o.name} 산출물]\n${o.text}`).join('\n\n');
    const finalAsk = `[부서 프로젝트 지시]\n${goal}\n\n${allOut}\n\n[너의 임무]\n${mgrTitle()}로서 최종 결과 보고서를 작성하라: ① 핵심 산출물 요약 ② 사용자 확인 필요 지점(캘린더 승인·발행 최종 검수) ③ 다음 단계 제안 ④ 원장에 기록할 것이 있으면 [원장 갱신] 블록(히트/실측/실수)으로 정리.\n\n${PRINCIPLES}`;
    const finalAgent = { ...mgr, name: `${mgrTitle()} 보고`, systemPrompt: `${(mgr.systemPrompt || '').trim()}\n\n${deptHeadPrompt()}`.trim() };
    await runStage(managerIdx, finalAgent, finalAsk, llmFor(managerIdx));
    send({ command: 'status', message: '✅ 부서 프로젝트 완료', ok: true });
  } catch (e) {
    send({ command: 'streamEnd', index: managerIdx });
    send({ command: 'error', index: managerIdx, message: interpretError(e) });
  } finally {
    projectRunning = false;
    send({ command: 'projectState', on: false });
  }
}

// ══════════ 모델 목록 ══════════
async function refreshModels(index = -1) {
  const o = index >= 0 ? agentEngines()[index] : undefined;
  const engine = (o && o.engine) || defaultEngine();
  const llm = o ? llmFor(index) : llmFor(-1);
  try {
    const models = await llm.getModels();
    if (models.length && !llm.model && !isCliEngine(engine)) {
      llm.setModel(models[0].name);
      if (o) { o.model = models[0].name; saveStore(); }
      else { store.model = models[0].name; saveStore(); }
    }
    send({ command: 'models', engine, isCli: isCliEngine(engine), models, current: llm.model, index });
  } catch {
    send({ command: 'models', engine, isCli: isCliEngine(engine), models: [], current: '', index });
  }
}

// ══════════ 온보딩·실물 제작·간판 (VS Code 다이얼로그 → Electron dialog) ══════════
function parseBrand(onboarding) {
  const m = onboarding.match(/이름\/브랜드\s*[:：]\s*(.+)/);
  if (!m) return '';
  const v = m[1].trim();
  if (!v || v.startsWith('(')) return '';
  return v.replace(/\(.*?\)/g, '').trim().slice(0, 20);
}
async function handleSetOnboarding() {
  const current = (store.onboarding || '').trim();
  if (current) {
    const r = await dialog.showMessageBox(win, {
      type: 'question', title: '온보딩 브리핑',
      message: '온보딩 브리핑 (현재 적용 중)',
      buttons: ['📂 다른 파일로 교체', '🗑️ 온보딩 해제', '취소'], cancelId: 2,
    });
    if (r.response === 2) return;
    if (r.response === 1) {
      store.onboarding = '';
      saveStore();
      send({ command: 'onboardingState', on: false });
      return;
    }
  }
  const r = await dialog.showOpenDialog(win, {
    title: '온보딩 브리핑 파일 선택 (예: 내회사_온보딩.md)',
    properties: ['openFile'],
    filters: [{ name: 'Markdown/텍스트', extensions: ['md', 'txt'] }],
  });
  if (r.canceled || !r.filePaths.length) return;
  try {
    const content = fs.readFileSync(r.filePaths[0], 'utf8');
    if (!content.trim()) {
      dialog.showMessageBox(win, { type: 'warning', message: '파일이 비어 있습니다.' });
      return;
    }
    store.onboarding = content;
    saveStore();
    send({ command: 'onboardingState', on: true });
    send({ command: 'status', message: '✅ 온보딩 브리핑 등록 완료 — 모든 직원에게 자동 적용됩니다', ok: true });
    const brand = parseBrand(content);
    if (brand && brand !== (store.company || '').trim()) {
      const q = await dialog.showMessageBox(win, {
        type: 'question', message: `부서 간판을 '${brand} ${dept()?.labelSuffix || '부서'}'로 바꿀까요?`,
        buttons: ['적용', '나중에'], cancelId: 1,
      });
      if (q.response === 0) {
        store.company = brand;
        saveStore();
        send({ command: 'deptLabel', label: deptLabel(), company: brand });
        win.setTitle(deptLabel());
      }
    }
  } catch {
    dialog.showMessageBox(win, { type: 'error', message: '파일을 읽지 못했습니다.' });
  }
}
async function handleToggleAgentMode() {
  const inUse = [defaultEngine(), ...Object.values(agentEngines()).map(o => o.engine)];
  if (!inUse.some(isCliEngine)) {
    dialog.showMessageBox(win, { type: 'warning', message: '실물 제작 모드는 CLI 엔진(클로드·코덱스·제미나이)에서만 사용할 수 있습니다.' });
    return;
  }
  if (store.agent_mode) {
    const r = await dialog.showMessageBox(win, {
      type: 'question', message: '실물 제작 모드 (현재 켜짐)',
      buttons: ['📂 작업 폴더 변경', '🛑 실물 제작 모드 끄기', '취소'], cancelId: 2,
    });
    if (r.response === 2) return;
    if (r.response === 1) {
      store.agent_mode = false;
      saveStore();
      send({ command: 'agentModeState', on: false, dir: '' });
      return;
    }
  }
  const r = await dialog.showOpenDialog(win, {
    title: '작업 폴더 선택 — 직원이 이 폴더 안에서 파일을 만들고 편집합니다',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths.length) return;
  store.agent_mode = true;
  store.workdir = r.filePaths[0];
  saveStore();
  send({ command: 'agentModeState', on: true, dir: store.workdir });
  send({ command: 'status', message: `🛠️ 실물 제작 모드 ON — 작업 폴더: ${store.workdir}`, ok: true });
}

// ══════════ 무료 홈 채팅 (KingclePanel._handleChat 이식) ══════════
async function homeChat(text) {
  const agent = homeAgents[homeActive];
  if (!agent) return;
  const llm = llmFor(-1);
  if (!isCliEngine(defaultEngine()) && !llm.model) {
    send({ command: 'error', message: '⚙️ 먼저 상단에서 AI 엔진(또는 모델)을 연결해주세요.' });
    return;
  }
  let systemContent = agent.systemPrompt || '';
  if (agent.brainOn && agent.brainContent) {
    systemContent += `\n\n<knowledge_base>\n아래 지식을 완전히 내면화하여 답변하세요. 지식에 없는 내용은 일반 지식으로 자연스럽게 보완하세요.\n\n${agent.brainContent}\n</knowledge_base>`;
  }
  const onboarding = store.onboarding || '';
  if (onboarding.trim()) {
    systemContent += `\n\n<onboarding_brief>\n아래는 사용자가 등록한 온보딩 브리핑이다. 이 내용을 "온보딩 확정값"으로 사용한다.\n\n${onboarding}\n</onboarding_brief>`;
  }
  const messages = [];
  if (systemContent.trim()) messages.push({ role: 'system', content: systemContent });
  homeHistories[homeActive].push({ role: 'user', content: text });
  messages.push(...homeHistories[homeActive].slice(-12));

  send({ command: 'thinking', enabled: true });
  let full = '';
  let started = false;
  try {
    await llm.chatStream(messages, (chunk) => {
      if (!started) {
        started = true;
        send({ command: 'thinking', enabled: false });
        send({ command: 'streamStart', icon: agent.icon });
      }
      full += chunk;
      send({ command: 'streamChunk', text: chunk });
    });
    homeHistories[homeActive].push({ role: 'assistant', content: full });
    send({ command: 'streamEnd' });
  } catch (e) {
    send({ command: 'thinking', enabled: false });
    send({ command: 'streamEnd' });
    send({ command: 'error', message: interpretError(e) });
  }
}

// 무료 홈의 비밀코드 처리 — 체험(1111) 로컬, 유료는 서버 검증 후 부서 페이지로 변신
async function homeVerifyCode(code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (normalized === FREE_CODE) {
    store.accessLevel = 'test';
    saveStore();
    send({ command: 'codeResult', success: true, level: 'test', track: null });
    return;
  }
  send({ command: 'verifying', enabled: true });
  const r = await verifyCode(normalized); // 성공 시 token/track 저장 (boot는 부서 페이지에서)
  send({ command: 'verifying', enabled: false });
  if (!r.success) {
    send({ command: 'codeResult', success: false, message: r.message });
    return;
  }
  store.accessLevel = 'student';
  saveStore();
  // 두뇌까지 이미 받아온 상태 → 중간 안내 화면 없이 곧바로 카멜레온 변신
  loadDept();
}

// ══════════ IPC 라우팅 ══════════
ipcMain.handle('kingcle', async (_e, msg) => {
  switch (msg.command) {
    // ── 무료 홈 전용 ──
    case 'sendMessage': homeChat(msg.text); return { ok: true };
    case 'selectAgent': homeActive = msg.index; return { ok: true };
    case 'updateAgent':
      homeAgents[msg.index] = { ...homeAgents[msg.index], ...(msg.data || {}) };
      saveHomeAgents();
      return { ok: true };
    case 'loadBrainPack': {
      const r = await dialog.showOpenDialog(win, {
        title: '브레인팩 파일 선택 (.md/.txt — 여러 개 가능)',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Markdown/텍스트', extensions: ['md', 'txt'] }],
      });
      if (r.canceled || !r.filePaths.length) return { ok: true };
      try {
        const combined = r.filePaths.map(f => fs.readFileSync(f, 'utf8')).join('\n\n---\n\n');
        const i = msg.agentIndex;
        homeAgents[i].brainContent = combined;
        homeAgents[i].brainOn = true;
        saveHomeAgents();
        send({ command: 'brainLoaded', agentIndex: i, content: 'loaded', size: combined.length });
      } catch {
        send({ command: 'status', message: '⚠️ 파일을 읽지 못했습니다' });
      }
      return { ok: true };
    }
    case 'toggleBrain':
      homeAgents[msg.agentIndex].brainOn = !!msg.enabled;
      saveHomeAgents();
      return { ok: true };
    case 'clearBrain':
      homeAgents[msg.agentIndex].brainContent = '';
      homeAgents[msg.agentIndex].brainOn = false;
      saveHomeAgents();
      send({ command: 'status', message: '브레인 초기화 완료' });
      return { ok: true };
    case 'setContextLength': store.contextLength = msg.length; saveStore(); return { ok: true };
    case 'logout':
      store.accessLevel = 'none';
      store.track = null;
      store.token = null;
      saveStore();
      send({ command: 'accessChanged', level: 'none', track: null });
      return { ok: true };
    case 'applyTemplate':
    case 'toggleRelayMode':
    case 'browseObsidianVault':
    case 'browseVaultPath':
    case 'loadFromObsidianTag':
    case 'setVaultTag':
      send({ command: 'status', message: 'ℹ️ 이 기능은 데스크톱 버전에 곧 추가됩니다' });
      return { ok: true };
    case 'clientReady': {
      // 저장된 세션 자동 복귀 (재실행 시 코드 재입력 불필요)
      if (hasValidToken() && isDeptTrack()) {
        initAgents();
        await fetchBrainpack();
        sendBoot();
      }
      return { ok: true };
    }
    case 'detectEngine': {
      const engine = defaultEngine();
      const d = isCliEngine(engine) ? await detectCli(parseCli(CLI_DEFAULTS[engine])) : { installed: true };
      return { engine, label: CLI_LABEL[engine] || engine, ...d };
    }
    case 'detectAll': {
      const [claude, codex, gemini, ollama, lmstudio] = await Promise.all([
        detectCli(parseCli(CLI_DEFAULTS.claude)),
        detectCli(parseCli(CLI_DEFAULTS.codex)),
        detectCli(parseCli(CLI_DEFAULTS.gemini)),
        probeUrl('http://localhost:11434/api/tags').then(ok => ({ installed: ok })),
        probeUrl('http://localhost:1234/v1/models').then(ok => ({ installed: ok })),
      ]);
      return { claude, codex, gemini, ollama, lmstudio };
    }
    case 'wizardDone':
      if (msg.engine) store.engine = msg.engine;
      store.wizardDone = true;
      saveStore();
      loadHome();
      return { ok: true };
    case 'openExternal': {
      const u = String(msg.url || '');
      if (/^https:\/\//.test(u)) require('electron').shell.openExternal(u);
      return { ok: true };
    }
    case 'verifyCode':
      if (currentPage === 'home') { await homeVerifyCode(msg.code); return { ok: true }; }
      return verifyCode(msg.code);
    case 'openWorkspace':
      if (hasValidToken() && isDeptTrack()) loadDept();
      else send({ command: 'status', message: '먼저 비밀코드로 부서를 활성화해주세요' });
      return { ok: true };
    case 'goHome': loadHome(); return { ok: true };
    case 'chat':
      if (msg.relay === true && !(dept() && dept().solo)) runDeptProject(msg.index, msg.text);
      else handleChat(msg.index, msg.text);
      return { ok: true };
    case 'setEngine': {
      const idx = typeof msg.index === 'number' ? msg.index : -1;
      const engine = msg.engine;
      if (idx >= 0) {
        const map = agentEngines();
        map[idx] = { engine, model: '' };
        store.agentEngines = map;
        saveStore();
        const name = (agents[idx] && agents[idx].name) || '직원';
        dialog.showMessageBox(win, {
          type: 'info', message: `${name}에게 이 엔진을 매칭했습니다.`,
          buttons: ['확인', '모든 직원에게 적용'],
        }).then(r => {
          if (r.response === 1) {
            store.engine = engine;
            store.agentEngines = {};
            saveStore();
            sendBoot();
          }
        });
      } else {
        store.engine = engine;
        saveStore();
      }
      await refreshModels(idx);
      return { ok: true };
    }
    case 'setModel': {
      const idx = typeof msg.index === 'number' ? msg.index : -1;
      if (idx >= 0) {
        const map = agentEngines();
        if (!map[idx]) map[idx] = { engine: defaultEngine(), model: msg.model };
        else map[idx].model = msg.model;
        store.agentEngines = map;
        saveStore();
        llmFor(idx).setModel(msg.model);
      } else {
        store.model = msg.model;
        saveStore();
      }
      return { ok: true };
    }
    case 'getModels': {
      // 홈은 {engine}으로 요청하고 modelList 이벤트를 기대, 부서는 {index}로 요청하고 models 이벤트를 기대
      if (msg.engine) {
        store.engine = msg.engine;
        saveStore();
        try {
          const models = await llmFor(-1).getModels();
          send({ command: 'modelList', models });
        } catch {
          send({ command: 'modelList', models: [] });
        }
        return { ok: true };
      }
      await refreshModels(typeof msg.index === 'number' ? msg.index : -1);
      return { ok: true };
    }
    case 'testConnection': {
      const idx = typeof msg.index === 'number' ? msg.index : -1;
      const ok = await (idx >= 0 ? llmFor(idx) : llmFor(-1)).testConnection();
      send({ command: 'status', message: ok ? '✅ 엔진 연결 정상' : '⚠️ 엔진에 연결할 수 없습니다', ok });
      return { ok: true };
    }
    case 'setOnboarding': await handleSetOnboarding(); return { ok: true };
    case 'setAgentMode': await handleToggleAgentMode(); return { ok: true };
    case 'setCompany': {
      store.company = String(msg.name || '').trim();
      saveStore();
      send({ command: 'deptLabel', label: deptLabel(), company: store.company });
      if (win) win.setTitle(deptLabel());
      return { ok: true };
    }
    case 'clearHistory':
      if (typeof msg.index === 'number') {
        if (histories[msg.index]) histories[msg.index] = [];
        send({ command: 'historyCleared', index: msg.index });
      } else {
        homeHistories[homeActive] = [];
        send({ command: 'status', message: '대화 기록 초기화' });
      }
      return { ok: true };
    default:
      return { error: `알 수 없는 명령: ${msg.command}` };
  }
});

app.whenReady().then(() => {
  storePath = path.join(app.getPath('userData'), 'state.json');
  loadStore();
  loadHomeAgents();
  win = new BrowserWindow({
    width: 1320,
    height: 880,
    title: '킹클 AI',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // 홈(무료 킹클 AI)이 첫 화면 — 부서가 활성화된 세션은 바로 출근
  win.webContents.on('did-finish-load', () => {
    if (currentPage === 'home') {
      setTimeout(() => send({
        command: 'init',
        accessLevel: store.accessLevel || 'none',
        track: store.track || null,
        agents: homeAgents,
        activeAgentIndex: homeActive,
        vaultPath: '',
        vaultTag: '#kingcle-ai',
      }), 200);
    }
  });
  if (hasValidToken() && isDeptTrack()) loadDept();
  else if (store.wizardDone) {
    // 토큰이 있었는데 만료된 경우 — 홈으로 보내되 이유를 안내한다
    const expired = !!store.token && !hasValidToken();
    if (expired) { store.token = null; store.tokenExp = null; saveStore(); }
    loadHome();
    if (expired) setTimeout(() => send({ command: 'status', message: '⚠️ 인증 기간(7일)이 지났습니다 — 비밀코드를 다시 입력하면 이어서 쓸 수 있어요.' }), 1200);
  }
  else loadWizard(); // 최초 실행 — 엔진 준비 마법사부터
});

app.on('window-all-closed', () => app.quit());
