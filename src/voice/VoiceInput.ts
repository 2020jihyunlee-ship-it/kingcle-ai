import * as vscode from 'vscode';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';

/**
 * 대화창 🎤 받아쓰기 (2026-12-23)
 *
 * 녹음과 받아쓰기는 이 PC의 로컬 받아쓰기 서비스(KC 터미널과 같은 것, faster-whisper · GPU)가 맡는다.
 * VS Code 웹뷰는 마이크를 직접 열 수 없어서, 확장(호스트)이 127.0.0.1 서비스에 toggle을 보낸다.
 * mode:"return" — 서비스는 글을 어디에도 넣지 않고 응답으로만 돌려주며, 대화창이 입력칸에 넣는다.
 * 음성은 PC 밖으로 나가지 않는다. 전송(Enter)은 사용자가 한다.
 */
type Post = (msg: object) => void;
type Reply = { status: number; body: any };

function cfg() {
  const c = vscode.workspace.getConfiguration('kingcle.voice');
  const home = process.env.USERPROFILE || process.env.HOME || '';
  return {
    port: c.get<number>('port', 47913),
    python: c.get<string>('python', '') || path.join(home, 'AppData', 'Local', 'Programs', 'Python', 'Python310', 'pythonw.exe'),
    service: c.get<string>('servicePath', '') || 'C:\\dev\\javis\\tools\\kc_dictation\\dictation_service.py',
  };
}

function request(method: 'GET' | 'POST', p: string, body: object | undefined, timeoutMs: number): Promise<Reply> {
  const { port } = cfg();
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
    const req = http.request({ host: '127.0.0.1', port, path: p, method, timeout: timeoutMs,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {} }, res => {
      const chunks: Buffer[] = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => {
        let parsed: any = {};
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { /* keep empty */ }
        resolve({ status: res.statusCode || 0, body: parsed });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class VoiceInput {
  private busy = false;
  constructor(private readonly post: Post) {}

  /** 서비스가 꺼져 있으면 켜고, 엔진이 준비될 때까지 기다린다. */
  private async ensureService(): Promise<boolean> {
    try { const r = await request('GET', '/status', undefined, 2500); if (r.body?.ready) return true; }
    catch {
      const { python, service } = cfg();
      if (!fs.existsSync(python) || !fs.existsSync(service)) {
        this.post({ command: 'voiceState', state: 'idle', ok: false,
          message: '받아쓰기 서비스를 찾지 못했습니다 — 설정 kingcle.voice.python · kingcle.voice.servicePath 확인' });
        return false;
      }
      spawn(python, [service], { cwd: path.dirname(service), detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    this.post({ command: 'voiceState', state: 'starting', message: '받아쓰기 엔진 준비 중… (처음 한 번만 30초쯤 걸려요)' });
    for (let i = 0; i < 90; i++) {
      await sleep(2000);
      try { const r = await request('GET', '/status', undefined, 2500); if (r.body?.ready) return true; } catch { /* still starting */ }
    }
    this.post({ command: 'voiceState', state: 'idle', ok: false, message: '받아쓰기 엔진을 올리지 못했습니다' });
    return false;
  }

  async toggle() {
    if (this.busy) return;
    this.busy = true;
    try {
      let st: any = {};
      try { st = (await request('GET', '/status', undefined, 2500)).body; } catch { /* not running */ }
      if (st.state === 'recording' && st.ptyId) {
        this.post({ command: 'voiceState', state: 'idle', ok: false, message: 'KC 터미널에서 받아쓰기 중입니다 — 끝난 뒤 눌러 주세요' });
        return;
      }
      if (st.state !== 'recording' && !(await this.ensureService())) return;
      if (st.state === 'recording') this.post({ command: 'voiceState', state: 'processing', message: '받아 적는 중…' });
      const r = await request('POST', '/toggle', { mode: 'return' }, 120000);
      const b = r.body || {};
      if (b.state === 'recording') this.post({ command: 'voiceState', state: 'recording', message: '듣는 중… 다시 누르면 멈춰요' });
      else this.post({ command: 'voiceState', state: 'idle', ok: !!b.ok, text: b.ok ? b.text : '', message: b.ok ? '' : (b.message || '받아쓰기 실패') });
    } catch (e: any) {
      this.post({ command: 'voiceState', state: 'idle', ok: false, message: '받아쓰기 서비스 연결 실패: ' + (e?.message || e) });
    } finally {
      this.busy = false;
    }
  }
}

/* ---- 웹뷰 쪽 조각 (템플릿 문자열 안에 그대로 넣는다 · 백틱과 ${ 금지) ---- */

export const VOICE_CSS = `
.mic-btn { width: 38px; height: 38px; flex-shrink: 0; border-radius: 10px; border: 1px solid #2a2a40; background: #16162a; color: #c9c3ff;
  cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background .15s, box-shadow .15s; padding: 0; }
.mic-btn:hover { background: #1f1f38; }
.mic-btn svg { width: 17px; height: 17px; }
.mic-btn.recording { background: #e5484d; border-color: #e5484d; color: #fff; animation: micPulse 1.2s ease-in-out infinite; }
.mic-btn.processing, .mic-btn.starting { opacity: .6; cursor: progress; }
@keyframes micPulse { 0%,100% { box-shadow: 0 0 0 0 #e5484d88; } 50% { box-shadow: 0 0 0 7px #e5484d00; } }
.mic-note { font-size: 11px; color: #8a86b0; padding: 4px 2px 0; min-height: 0; }
.mic-note:empty { display: none; }
`;

export const MIC_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="22"/></svg>';

export function micButton(btnId = 'micBtn'): string {
  return '<button class="mic-btn" id="' + btnId + '" type="button" title="말로 입력 (누르고 말한 뒤 다시 누르기)" aria-label="음성 입력">' + MIC_SVG + '</button>';
}

/** inputId: 받아쓴 글을 넣을 입력칸, noteId: 상태 한 줄을 보여 줄 칸(없으면 만든다). */
export function voiceScript(inputId: string, btnId = 'micBtn', noteId = 'micNote'): string {
  return `
(function () {
  var btn = document.getElementById('${btnId}');
  var box = document.getElementById('${inputId}');
  if (!btn || !box) return;
  var note = document.getElementById('${noteId}');
  if (!note) { note = document.createElement('div'); note.id = '${noteId}'; note.className = 'mic-note'; var host = btn.closest('.input-wrap, .composer, .input-area') || btn.parentElement; host.appendChild(note); }
  var timer = null, t0 = 0;
  function setNote(s) { note.textContent = s || ''; }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  btn.addEventListener('click', function () {
    if (btn.classList.contains('processing') || btn.classList.contains('starting')) return;
    vscode.postMessage({ command: 'voiceToggle' });
  });
  window.addEventListener('message', function (e) {
    var m = e.data || {};
    if (m.command !== 'voiceState') return;
    btn.classList.remove('recording', 'processing', 'starting');
    stopTimer();
    if (m.state === 'recording') {
      btn.classList.add('recording'); t0 = Date.now();
      setNote('● 듣는 중 0초 — 다시 누르면 멈춰요');
      timer = setInterval(function () { setNote('● 듣는 중 ' + Math.floor((Date.now() - t0) / 1000) + '초 — 다시 누르면 멈춰요'); }, 500);
      return;
    }
    if (m.state === 'processing' || m.state === 'starting') { btn.classList.add(m.state); setNote(m.message || ''); return; }
    if (m.ok && m.text) {
      var v = box.value, s = box.selectionStart, en = box.selectionEnd;
      if (typeof s !== 'number' || document.activeElement !== box) { s = en = v.length; }
      var before = v.slice(0, s), after = v.slice(en);
      var ins = (before && !/\\s$/.test(before) ? ' ' : '') + m.text;
      box.value = before + ins + after;
      box.focus(); var pos = (before + ins).length; box.setSelectionRange(pos, pos);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      setNote('');
    } else {
      setNote(m.message || '');
      setTimeout(function () { if (!btn.classList.contains('recording')) setNote(''); }, 6000);
    }
  });
})();
`;
}
