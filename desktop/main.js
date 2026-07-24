// 킹클 AI 데스크톱 — 메인 프로세스 (P1 골격)
// CYS 계승: 로컬 설치 프로그램 + 자체 실행 엔진 내장 + 맞춤 부서 UI. DESKTOP_APP_DESIGN.md 참고.
const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const API_BASE = 'https://www.ai-growth-map.xyz';

// ── 영속 저장 (익스텐션 globalState 대체) ──
let storePath = '';
let store = {};
function loadStore() {
  try { store = JSON.parse(fs.readFileSync(storePath, 'utf8')); } catch { store = {}; }
}
function saveStore() {
  try { fs.writeFileSync(storePath, JSON.stringify(store, null, 2)); } catch { /* noop */ }
}

// ── CLI 실행 엔진 (익스텐션 CliProvider 이식 — 셸 인젝션 차단 동일) ──
const CLI_DEFAULTS = { claude: 'claude -p', codex: 'codex exec', gemini: 'gemini -p' };
const CLI_LABEL = { claude: '클로드 코드', codex: '코덱스', gemini: '제미나이' };
const CLI_BIN_WHITELIST = ['claude', 'codex', 'gemini'];
const SAFE_TOKEN = /^[A-Za-z0-9_./\\:=-]+$/;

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

// ── 직원 템플릿 (마케팅 7인 — 껍데기. 두뇌(systemPrompt)는 코드 검증 후 서버 발급, 메인에만 보관) ──
const MARKETING_SHELL = [
  { id: 0, name: '전략기획',   role: '부서장 · 캘린더·소재 기획', icon: '🎯' },
  { id: 1, name: '카피라이터', role: '채널별 문안',      icon: '✍️' },
  { id: 2, name: '콘텐츠 제작', role: '숏폼·카드 재가공', icon: '🎬' },
  { id: 3, name: '분석가',     role: '지표·대시보드',    icon: '📊' },
  { id: 4, name: '발행 관리자', role: '예약·확인·후속',   icon: '📮' },
  { id: 5, name: 'QC 게이트',  role: '발행 전 검수',     icon: '🛡️' },
  { id: 6, name: '고객관리',   role: '캠페인·CRM·접객',  icon: '🤝' },
];
const PRINCIPLES = '작업 원칙: ① 품질 절대우선 — 콘텐츠 품질이 가장 중요하다. 네가 낼 수 있는 최고 품질로 만들어라. ② 정직 원칙 — 실측·확정 정보가 없으면 지어내지 말고 [추정]으로 표기하라.';

// ── 상태 ──
let win = null;
let agents = [];          // { ...shell, systemPrompt } — systemPrompt는 렌더러로 보내지 않음(IP 보호)
let histories = [];
let track = null;

function send(data) { if (win && !win.isDestroyed()) win.webContents.send('kingcle-event', data); }

// ── 서버 연동 (익스텐션 이식) ──
async function verifyCode(code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return { success: false, message: '코드를 입력해주세요' };
  try {
    const res = await fetch(`${API_BASE}/api/kingcle/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey: normalized, machineId: `desktop-${require('os').hostname()}` }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) return { success: false, message: data.error || '유효하지 않은 코드입니다' };

    track = data.track || null;
    store.track = track;
    store.token = data.token || null;
    saveStore();

    agents = MARKETING_SHELL.map(s => ({ ...s, systemPrompt: '' }));
    histories = agents.map(() => []);
    // 브레인팩 발급 (실패해도 껍데기로 근무 — 익스텐션과 동일한 관용)
    if (store.token) {
      try {
        const bp = await fetch(`${API_BASE}/api/kingcle/brainpack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: store.token }),
        });
        const pack = await bp.json();
        if (pack && pack.success && Array.isArray(pack.agents)) {
          const map = {};
          for (const a of pack.agents) map[a.id] = a.systemPrompt;
          agents = agents.map(a => ({ ...a, systemPrompt: map[a.id] || '' }));
        }
      } catch { /* 두뇌 없이 근무 */ }
    }
    return {
      success: true, track,
      agents: agents.map(a => ({ id: a.id, name: a.name, role: a.role, icon: a.icon })),
    };
  } catch (e) {
    return { success: false, message: `서버에 연결할 수 없습니다: ${e.message}` };
  }
}

// ── 채팅 (P1: 호출식 스트리밍 — 부서 릴레이·실물 제작은 P2에서 이식) ──
function messagesToPrompt(messages) {
  const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const convo = messages.filter(m => m.role !== 'system')
    .map(m => `${m.role === 'user' ? '사용자' : 'assistant'}: ${m.content}`).join('\n\n');
  return sys ? `${sys}\n\n---\n\n${convo}` : convo;
}
async function handleChat(index, text) {
  const agent = agents[index];
  if (!agent) return;
  const engine = store.engine || 'claude';
  const sysParts = [];
  if (agent.systemPrompt && agent.systemPrompt.trim()) sysParts.push(agent.systemPrompt);
  sysParts.push(PRINCIPLES);
  const messages = [{ role: 'system', content: sysParts.join('\n\n') }];
  histories[index].push({ role: 'user', content: text });
  messages.push(...histories[index].slice(-12));

  send({ command: 'thinking', index, enabled: true });
  let full = '';
  let started = false;
  try {
    await runCli(parseCli(CLI_DEFAULTS[engine] || CLI_DEFAULTS.claude), messagesToPrompt(messages), {
      onChunk: (chunk) => {
        if (!started) {
          started = true;
          send({ command: 'thinking', index, enabled: false });
          send({ command: 'streamStart', index, icon: agent.icon });
        }
        full += chunk;
        send({ command: 'streamChunk', index, text: chunk });
      },
    });
    histories[index].push({ role: 'assistant', content: full });
    send({ command: 'streamEnd', index });
  } catch (e) {
    send({ command: 'thinking', index, enabled: false });
    send({ command: 'streamEnd', index });
    send({ command: 'error', index, message: `⚠️ ${e.message}` });
  }
}

// ── IPC 라우팅 ──
ipcMain.handle('kingcle', async (_e, msg) => {
  switch (msg.command) {
    case 'boot': {
      // 재실행 시 저장된 track으로 자동 복귀는 P2에서(브레인팩 재발급 포함). P1은 락 화면부터.
      return { engine: store.engine || 'claude' };
    }
    case 'detectEngine': {
      const engine = msg.engine || store.engine || 'claude';
      const d = await detectCli(parseCli(CLI_DEFAULTS[engine] || CLI_DEFAULTS.claude));
      return { engine, label: CLI_LABEL[engine] || engine, ...d };
    }
    case 'setEngine':
      store.engine = msg.engine;
      saveStore();
      return { ok: true };
    case 'verifyCode':
      return verifyCode(msg.code);
    case 'chat':
      handleChat(msg.index, msg.text); // 비동기 — 스트림은 이벤트로
      return { ok: true };
    case 'clearHistory':
      if (histories[msg.index]) histories[msg.index] = [];
      return { ok: true };
    default:
      return { error: `알 수 없는 명령: ${msg.command}` };
  }
});

app.whenReady().then(() => {
  storePath = path.join(app.getPath('userData'), 'state.json');
  loadStore();
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    title: '킹클 AI',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
});

app.on('window-all-closed', () => app.quit());
