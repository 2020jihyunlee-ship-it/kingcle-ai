"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.KingcleViewProvider = void 0;
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const LLMProvider_1 = require("../providers/LLMProvider");
const GitHubProvider_1 = require("../providers/GitHubProvider");
class KingcleViewProvider {
    constructor(_context) {
        this._context = _context;
        this._secondBrainOn = false;
        this._secondBrainContent = '';
        this._brainFiles = [];
        this._chatHistory = [];
        this._brainFileCount = 0;
        this._brainSize = 0;
        this._llm = new LLMProvider_1.LLMProvider('ollama', '', 2048);
        this._github = new GitHubProvider_1.GitHubProvider();
        this._loadSavedConfig();
    }
    _loadSavedConfig() {
        const token = this._context.globalState.get('github.token');
        const owner = this._context.globalState.get('github.owner');
        const repo = this._context.globalState.get('github.repo');
        if (token && owner && repo) {
            this._github.setConfig({ token, owner, repo });
        }
    }
    resolveWebviewView(webviewView) {
        this._view = webviewView;
        webviewView.webview.options = { enableScripts: true };
        webviewView.webview.html = this._getHtml();
        webviewView.webview.onDidReceiveMessage(msg => this._handleMessage(msg));
        // GitHub 연동 되어있으면 자동 다운로드
        if (this._github.getConfig()) {
            setTimeout(() => this._autoDownloadBrain(), 1000);
        }
    }
    async _autoDownloadBrain() {
        this._postStatus('🔄 GitHub에서 지식 자동 로딩 중...');
        try {
            const files = await this._github.downloadBrainFiles();
            if (files.length === 0)
                return;
            this._brainFiles = files;
            let combined = '';
            for (const f of files)
                combined += `\n\n## ${f.name}\n${f.content}`;
            this._secondBrainContent = combined;
            this._brainFileCount = files.length;
            this._brainSize = Math.round(combined.length / 1000);
            this._post({ command: 'brainPackLoaded', fileCount: this._brainFileCount, size: this._brainSize });
            this._postStatus(`✅ 지식 자동 로딩 완료 — ${files.length}개 파일`);
        }
        catch {
            this._postStatus('GitHub 자동 로딩 실패 — 수동으로 다운로드해주세요');
        }
    }
    async _handleMessage(msg) {
        switch (msg.command) {
            case 'getModels':
                await this._handleGetModels(msg.engine);
                break;
            case 'setEngine':
                this._llm.setEngine(msg.engine);
                break;
            case 'setModel':
                this._llm.setModel(msg.model);
                this._postStatus(`✅ 모델 선택: ${msg.model}`);
                break;
            case 'setContextLength':
                this._llm.setContextLength(msg.length);
                break;
            case 'testConnection':
                await this._handleTestConnection();
                break;
            case 'sendMessage':
                await this._handleChat(msg.text);
                break;
            case 'toggleSecondBrain':
                this._secondBrainOn = msg.enabled;
                this._postStatus(this._secondBrainOn ? '🧠 세컨드 브레인 활성화' : '세컨드 브레인 비활성화');
                break;
            case 'loadBrainPack':
                await this._handleLoadBrainPack();
                break;
            case 'clearHistory':
                this._chatHistory = [];
                this._postStatus('대화 기록 초기화');
                break;
            case 'clearBrain':
                this._secondBrainContent = '';
                this._brainFiles = [];
                this._brainFileCount = 0;
                this._brainSize = 0;
                this._secondBrainOn = false;
                this._post({ command: 'brainCleared' });
                this._postStatus('세컨드 브레인 초기화');
                break;
            case 'saveGitHubConfig':
                await this._handleSaveGitHubConfig(msg.token, msg.owner, msg.repo);
                break;
            case 'uploadBrain':
                await this._handleUploadBrain();
                break;
            case 'downloadBrain':
                await this._handleDownloadBrain();
                break;
            case 'loadGitHubConfig':
                this._sendGitHubConfig();
                break;
            case 'saveVaultPath':
                await this._context.globalState.update('obsidian.vaultPath', msg.path);
                this._postStatus(`✅ 볼트 연결: ${msg.path}`);
                this._post({ command: 'vaultSaved', path: msg.path });
                break;
            case 'loadVaultConfig':
                this._post({ command: 'vaultConfig', path: this._context.globalState.get('obsidian.vaultPath') ?? '' });
                break;
            case 'loadFromVault':
                await this._handleLoadFromVault();
                break;
            case 'loadByTag':
                await this._handleLoadByTag(msg.tag);
                break;
        }
    }
    async _handleGetModels(engine) {
        try {
            this._llm.setEngine(engine);
            this._postStatus('모델 목록 로딩 중...');
            const models = await this._llm.getModels();
            this._post({ command: 'modelList', models });
            this._postStatus(`${models.length}개 모델 로드 완료`);
        }
        catch (e) {
            this._postStatus(`❌ ${e.message}`);
            this._post({ command: 'modelList', models: [] });
        }
    }
    async _handleTestConnection() {
        this._postStatus('연결 확인 중...');
        const ok = await this._llm.testConnection();
        this._postStatus(ok ? '✅ 연결 성공' : '❌ 연결 실패 — Ollama가 없으면 ollama.com에서 설치 후 재시도하세요');
        this._post({ command: 'connectionResult', ok });
    }
    async _handleChat(text) {
        const messages = [];
        const rules = `규칙:
- 대화체로 간결하게 답하세요
- 이모티콘, 볼드체(**), 헤더(###), 목록(-) 등 마크다운 서식을 사용하지 마세요
- 짧고 자연스러운 문장으로 말하세요
- 핵심만 말하고 불필요한 설명은 하지 마세요`;
        if (this._secondBrainOn && this._secondBrainContent) {
            messages.push({
                role: 'system',
                content: `당신은 아래 지식과 철학으로 설계된 AI 에이전트입니다. 이 내용을 완전히 내면화하여 답변하세요.\n\n${this._secondBrainContent}\n\n${rules}`
            });
        }
        else {
            messages.push({ role: 'system', content: `당신은 사용자가 직접 설계할 수 있는 AI 에이전트입니다. 지식이 주입되지 않은 상태입니다.\n${rules}\n\n지식에 대한 질문을 받으면 반드시 아래 두 가지를 순서대로 설명하세요:\n1. 학습 데이터를 통해 다양한 분야의 방대한 일반 지식을 보유하고 있다고 설명하세요.\n2. 사용자가 세컨드 브레인(마크다운 파일)을 주입하면 그 지식이 나만의 특화된 지식이 되어 완전히 다른 에이전트로 변한다고 안내하세요. 뇌 버튼(🧠)을 눌러 브레인팩을 불러올 수 있다고 알려주세요.` });
        }
        this._chatHistory.push({ role: 'user', content: text });
        messages.push(...this._chatHistory);
        this._post({ command: 'thinking', enabled: true });
        try {
            const reply = await this._llm.chat(messages);
            this._chatHistory.push({ role: 'assistant', content: reply });
            this._post({ command: 'reply', text: reply });
        }
        catch (e) {
            this._post({ command: 'error', message: e.message });
        }
        finally {
            this._post({ command: 'thinking', enabled: false });
        }
    }
    async _handleLoadBrainPack() {
        const files = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectMany: true,
            filters: { 'Markdown / Text': ['md', 'txt'] },
            title: '브레인팩 파일 선택'
        });
        if (!files || files.length === 0)
            return;
        this._brainFiles = [];
        let combined = '';
        for (const file of files) {
            const content = fs.readFileSync(file.fsPath, 'utf-8');
            const name = path.basename(file.fsPath);
            this._brainFiles.push({ name, content, path: file.fsPath });
            combined += `\n\n## ${name}\n${content}`;
        }
        this._secondBrainContent = combined;
        this._brainFileCount = files.length;
        this._brainSize = Math.round(combined.length / 1000);
        this._post({ command: 'brainPackLoaded', fileCount: this._brainFileCount, size: this._brainSize });
        this._postStatus(`✅ 지식 주입 완료 — ${files.length}개 파일 (${this._brainSize}KB)`);
    }
    async _handleSaveGitHubConfig(token, owner, repo) {
        if (!token || !owner || !repo) {
            this._postStatus('❌ 토큰, 소유자, 레포 이름을 모두 입력해주세요');
            return;
        }
        this._github.setConfig({ token, owner, repo });
        await this._context.globalState.update('github.token', token);
        await this._context.globalState.update('github.owner', owner);
        await this._context.globalState.update('github.repo', repo);
        this._postStatus('연결 확인 중...');
        const result = await this._github.testConnection();
        if (result.ok) {
            this._postStatus(`✅ GitHub 연결 성공 — ${result.username}`);
            this._post({ command: 'githubConnected', username: result.username });
        }
        else {
            this._postStatus(`❌ ${result.error}`);
        }
    }
    async _handleUploadBrain() {
        if (!this._github.getConfig()) {
            this._postStatus('❌ GitHub 설정을 먼저 해주세요');
            return;
        }
        if (this._brainFiles.length === 0) {
            this._postStatus('❌ 업로드할 브레인팩이 없어요 — 먼저 파일을 불러오세요');
            return;
        }
        this._postStatus('📤 GitHub에 업로드 중...');
        const result = await this._github.uploadBrainFiles(this._brainFiles);
        this._postStatus(`✅ 업로드 완료 — ${result.success}개 성공${result.failed > 0 ? `, ${result.failed}개 실패` : ''}`);
    }
    async _handleDownloadBrain() {
        if (!this._github.getConfig()) {
            this._postStatus('❌ GitHub 설정을 먼저 해주세요');
            return;
        }
        this._postStatus('📥 GitHub에서 다운로드 중...');
        try {
            const files = await this._github.downloadBrainFiles();
            if (files.length === 0) {
                this._postStatus('레포에 브레인팩 파일이 없어요');
                return;
            }
            this._brainFiles = files;
            let combined = '';
            for (const f of files) {
                combined += `\n\n## ${f.name}\n${f.content}`;
            }
            this._secondBrainContent = combined;
            this._brainFileCount = files.length;
            this._brainSize = Math.round(combined.length / 1000);
            this._post({ command: 'brainPackLoaded', fileCount: this._brainFileCount, size: this._brainSize });
            this._postStatus(`✅ 다운로드 완료 — ${files.length}개 파일 (${this._brainSize}KB)`);
        }
        catch (e) {
            this._postStatus(`❌ ${e.message}`);
        }
    }
    _sendGitHubConfig() {
        const config = this._github.getConfig();
        this._post({
            command: 'githubConfig',
            owner: config?.owner ?? '',
            repo: config?.repo ?? '',
            connected: !!config
        });
    }
    async _handleLoadFromVault() {
        const vaultPath = this._context.globalState.get('obsidian.vaultPath');
        const defaultUri = vaultPath ? vscode.Uri.file(vaultPath) : undefined;
        const files = await vscode.window.showOpenDialog({
            canSelectFiles: true, canSelectMany: true,
            filters: { 'Markdown': ['md'] },
            title: '옵시디언 볼트에서 노트 선택',
            defaultUri
        });
        if (!files || files.length === 0)
            return;
        this._brainFiles = [];
        let combined = '';
        for (const file of files) {
            const content = fs.readFileSync(file.fsPath, 'utf-8');
            const name = path.basename(file.fsPath);
            this._brainFiles.push({ name, content, path: file.fsPath });
            combined += `\n\n## ${name}\n${content}`;
        }
        this._secondBrainContent = combined;
        this._brainFileCount = files.length;
        this._brainSize = Math.round(combined.length / 1000);
        this._post({ command: 'brainPackLoaded', fileCount: this._brainFileCount, size: this._brainSize });
        this._postStatus(`✅ 볼트에서 ${files.length}개 노트 주입 완료 (${this._brainSize}KB)`);
    }
    async _handleLoadByTag(tag) {
        const vaultPath = this._context.globalState.get('obsidian.vaultPath');
        if (!vaultPath) {
            this._postStatus('❌ 볼트 경로를 먼저 설정해주세요');
            return;
        }
        const searchTag = tag.startsWith('#') ? tag : `#${tag}`;
        this._postStatus(`🔍 ${searchTag} 태그 노트 검색 중...`);
        const matched = [];
        const scanDir = (dir) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name.startsWith('.'))
                    continue;
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    scanDir(full);
                    continue;
                }
                if (!entry.name.endsWith('.md'))
                    continue;
                const content = fs.readFileSync(full, 'utf-8');
                if (content.includes(searchTag))
                    matched.push({ name: entry.name, content, path: full });
            }
        };
        try {
            scanDir(vaultPath);
        }
        catch {
            this._postStatus('❌ 볼트 읽기 실패 — 경로를 확인해주세요');
            return;
        }
        if (matched.length === 0) {
            this._postStatus(`${searchTag} 태그가 달린 노트가 없어요`);
            return;
        }
        this._brainFiles = matched;
        let combined = '';
        for (const f of matched)
            combined += `\n\n## ${f.name}\n${f.content}`;
        this._secondBrainContent = combined;
        this._brainFileCount = matched.length;
        this._brainSize = Math.round(combined.length / 1000);
        this._post({ command: 'brainPackLoaded', fileCount: this._brainFileCount, size: this._brainSize });
        this._postStatus(`✅ ${searchTag} 노트 ${matched.length}개 주입 완료 (${this._brainSize}KB)`);
    }
    _postStatus(message) {
        this._post({ command: 'status', message });
    }
    _post(msg) {
        this._view?.webview.postMessage(msg);
    }
    _getHtml() {
        return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>킹클 AI</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    background: #0a0a0f;
    color: #e0e0e0;
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  /* ── 홈 화면 ── */
  #homeScreen {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 24px 20px;
    gap: 0;
    position: relative;
  }

  .home-top-btns {
    position: absolute;
    top: 12px;
    right: 12px;
    display: flex;
    gap: 6px;
  }

  .glow-orb {
    width: 90px;
    height: 90px;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 20px;
    animation: crownPulse 3s ease-in-out infinite;
    cursor: pointer;
    transition: transform 0.2s;
    filter: drop-shadow(0 0 12px #3b82f6aa) drop-shadow(0 0 28px #2563eb66) drop-shadow(0 0 50px #1d4ed833);
  }
  .glow-orb:hover { transform: scale(1.08); }
  .glow-orb svg { width: 80px; height: 56px; }
  @keyframes crownPulse {
    0%, 100% { filter: drop-shadow(0 0 12px #3b82f6aa) drop-shadow(0 0 28px #2563eb66); }
    50% { filter: drop-shadow(0 0 20px #60a5facc) drop-shadow(0 0 45px #3b82f699) drop-shadow(0 0 70px #2563eb44); }
  }

  .home-title {
    font-size: 22px;
    font-weight: 700;
    color: #fff;
    letter-spacing: -0.5px;
    margin-bottom: 8px;
  }
  .home-title span { color: #a78bfa; }

  .home-desc {
    font-size: 12px;
    color: #555;
    text-align: center;
    line-height: 1.7;
    margin-bottom: 28px;
  }

  .home-prompt {
    font-size: 13px;
    color: #888;
    margin-bottom: 12px;
  }

  /* ── 상태바 ── */
  .status-bar {
    font-size: 11px;
    color: #555;
    text-align: center;
    padding: 4px 16px 8px;
    min-height: 20px;
    transition: color 0.3s;
    flex-shrink: 0;
  }
  .status-bar.on { color: #a78bfa; }

  /* ── 채팅 화면 ── */
  #chatScreen {
    flex: 1;
    display: none;
    flex-direction: column;
    overflow: hidden;
  }

  /* 헤더 */
  .chat-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid #1a1a2e;
    flex-shrink: 0;
  }
  .chat-header-left { display: flex; align-items: center; gap: 8px; }
  .mini-orb {
    width: 26px; height: 26px;
    border-radius: 50%;
    background: radial-gradient(circle at 40% 35%, #a78bfa, #7c3aed);
    box-shadow: 0 0 10px #7c3aed66;
    font-size: 12px;
    display: flex; align-items: center; justify-content: center;
  }
  .chat-title { font-size: 13px; font-weight: 600; color: #fff; }
  .model-badge {
    font-size: 10px;
    background: #1a1a2e;
    color: #a78bfa;
    padding: 2px 7px;
    border-radius: 8px;
    border: 1px solid #a78bfa33;
  }
  .header-btns { display: flex; gap: 6px; }
  .hbtn {
    background: none;
    border: 1px solid #1e1e30;
    color: #666;
    width: 26px; height: 26px;
    border-radius: 6px;
    cursor: pointer;
    font-size: 12px;
    display: flex; align-items: center; justify-content: center;
    transition: all 0.15s;
  }
  .hbtn:hover { background: #1a1a2e; color: #fff; }
  .hbtn.on { background: #a78bfa22; color: #a78bfa; border-color: #a78bfa55; }

  /* 메시지 */
  .messages {
    flex: 1;
    overflow-y: auto;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .messages::-webkit-scrollbar { width: 3px; }
  .messages::-webkit-scrollbar-thumb { background: #2a2a3e; border-radius: 2px; }

  .msg { display: flex; gap: 8px; animation: fadeUp 0.2s ease; }
  @keyframes fadeUp { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
  .msg.user { flex-direction: row-reverse; align-self: flex-end; max-width: 88%; }
  .msg.assistant { align-self: flex-start; max-width: 88%; }

  .msg-avatar {
    width: 24px; height: 24px;
    border-radius: 6px;
    display: flex; align-items: center; justify-content: center;
    font-size: 11px;
    flex-shrink: 0;
    margin-top: 2px;
  }
  .msg.user .msg-avatar { background: #1e1e30; }
  .msg.assistant .msg-avatar {
    background: linear-gradient(135deg, #1d4ed8, #1e40af);
    box-shadow: 0 0 8px #3b82f655;
  }

  .bubble {
    padding: 9px 12px;
    border-radius: 10px;
    font-size: 13px;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .msg.user .bubble {
    background: linear-gradient(135deg, #7c3aed, #6d28d9);
    color: #fff;
    border-bottom-right-radius: 3px;
    box-shadow: 0 2px 12px #7c3aed33;
  }
  .msg.assistant .bubble {
    background: #12121e;
    color: #d0d0e8;
    border: 1px solid #1e1e30;
    border-bottom-left-radius: 3px;
  }

  .thinking-dots {
    display: flex; gap: 4px; align-items: center;
    padding: 10px 14px;
    background: #12121e;
    border: 1px solid #1e1e30;
    border-radius: 10px;
    border-bottom-left-radius: 3px;
  }
  .dot { width: 5px; height: 5px; background: #a78bfa; border-radius: 50%; animation: bounce 1.2s infinite; }
  .dot:nth-child(2) { animation-delay: 0.2s; }
  .dot:nth-child(3) { animation-delay: 0.4s; }
  @keyframes bounce { 0%,60%,100%{transform:translateY(0)} 30%{transform:translateY(-5px)} }

  /* 입력 */
  .input-wrap {
    padding: 10px 12px;
    border-top: 1px solid #1a1a2e;
    flex-shrink: 0;
  }
  .input-row { display: flex; gap: 7px; align-items: flex-end; }
  .input-box {
    flex: 1;
    background: #12121e;
    border: 1px solid #1e1e30;
    border-radius: 10px;
    padding: 9px 12px;
    color: #e0e0e0;
    font-size: 13px;
    resize: none;
    outline: none;
    min-height: 38px;
    max-height: 100px;
    font-family: inherit;
    line-height: 1.5;
    transition: border-color 0.15s;
  }
  .input-box:focus { border-color: #7c3aed55; }
  .input-box::placeholder { color: #3a3a5a; }
  .send-btn {
    background: linear-gradient(135deg, #7c3aed, #6d28d9);
    border: none;
    color: #fff;
    width: 38px; height: 38px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 14px;
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0;
    transition: opacity 0.15s;
    box-shadow: 0 2px 10px #7c3aed44;
  }
  .send-btn:hover { opacity: 0.85; }
  .send-btn:disabled { opacity: 0.3; cursor: not-allowed; }

  /* ── 홈 입력창 ── */
  .home-input-row {
    display: flex;
    gap: 7px;
    align-items: center;
    width: 100%;
    max-width: 280px;
  }
  .home-input {
    flex: 1;
    background: #12121e;
    border: 1px solid #1e1e30;
    border-radius: 10px;
    padding: 10px 14px;
    color: #e0e0e0;
    font-size: 13px;
    outline: none;
    font-family: inherit;
    transition: border-color 0.15s;
  }
  .home-input:focus { border-color: #7c3aed55; }
  .home-input::placeholder { color: #3a3a5a; }
  .home-send-btn {
    background: linear-gradient(135deg, #7c3aed, #6d28d9);
    border: none;
    color: #fff;
    width: 38px; height: 38px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 14px;
    display: flex; align-items: center; justify-content: center;
    box-shadow: 0 2px 10px #7c3aed44;
    flex-shrink: 0;
    transition: opacity 0.15s;
  }
  .home-send-btn:hover { opacity: 0.85; }

  /* ── 하단 버튼 바 (홈) ── */
  .home-actions {
    display: flex;
    gap: 8px;
    margin-top: 14px;
  }
  .act-btn {
    flex: 1;
    padding: 9px 8px;
    background: #12121e;
    border: 1px solid #1e1e30;
    border-radius: 9px;
    color: #666;
    font-size: 11px;
    cursor: pointer;
    text-align: center;
    transition: all 0.15s;
    line-height: 1.4;
  }
  .act-btn:hover { border-color: #a78bfa55; color: #a78bfa; background: #a78bfa0a; }
  .act-btn .act-icon { font-size: 16px; display: block; margin-bottom: 3px; }

  /* ── 패널 오버레이 ── */
  .overlay {
    position: fixed; inset: 0;
    background: #00000088;
    z-index: 100;
    display: none;
    align-items: flex-end;
  }
  .overlay.open { display: flex; }
  .sheet {
    width: 100%;
    max-height: 65vh;
    background: #0e0e1a;
    border-radius: 14px 14px 0 0;
    border-top: 1px solid #1e1e30;
    overflow-y: auto;
    animation: slideUp 0.22s ease;
  }
  @keyframes slideUp { from{transform:translateY(100%)} to{transform:translateY(0)} }
  .sheet-header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 14px 18px;
    border-bottom: 1px solid #1a1a2a;
    position: sticky; top: 0;
    background: #0e0e1a;
  }
  .sheet-title { font-size: 13px; font-weight: 600; color: #fff; }
  .sheet-close { background: none; border: none; color: #555; font-size: 16px; cursor: pointer; }
  .sheet-body { padding: 18px; }

  .s-label { font-size: 10px; color: #444; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 7px; }
  .s-group { margin-bottom: 18px; }
  .engine-row { display: flex; gap: 7px; }
  .eng-btn {
    flex: 1; padding: 10px 8px;
    border: 1px solid #1e1e30;
    background: #12121e;
    color: #777;
    border-radius: 8px;
    cursor: pointer;
    font-size: 12px;
    transition: all 0.15s;
    text-align: center;
  }
  .eng-btn.on { border-color: #7c3aed; color: #a78bfa; background: #7c3aed11; }
  .model-sel {
    width: 100%;
    background: #12121e;
    border: 1px solid #1e1e30;
    color: #e0e0e0;
    padding: 9px 11px;
    border-radius: 8px;
    font-size: 13px;
    outline: none;
  }
  .ctx-row { display: flex; align-items: center; gap: 10px; }
  .ctx-slider { flex: 1; accent-color: #7c3aed; }
  .ctx-val { font-size: 11px; color: #a78bfa; min-width: 40px; text-align: right; }
  .full-btn {
    width: 100%;
    padding: 11px;
    background: linear-gradient(135deg, #7c3aed, #6d28d9);
    border: none;
    color: #fff;
    border-radius: 9px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    box-shadow: 0 2px 12px #7c3aed33;
    transition: opacity 0.15s;
  }
  .full-btn:hover { opacity: 0.88; }

  /* 브레인 시트 */
  .stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; margin-bottom: 16px; }
  .stat-card {
    background: #12121e;
    border: 1px solid #1e1e30;
    border-radius: 9px;
    padding: 12px;
  }
  .stat-lbl { font-size: 10px; color: #444; margin-bottom: 4px; }
  .stat-val { font-size: 20px; font-weight: 700; color: #a78bfa; }
  .toggle-row {
    display: flex; align-items: center; justify-content: space-between;
    padding: 11px 0; border-bottom: 1px solid #1a1a2a;
    margin-bottom: 10px;
  }
  .toggle-lbl { font-size: 13px; color: #ccc; }
  .tog {
    width: 40px; height: 22px;
    background: #1e1e30; border-radius: 11px;
    border: none; cursor: pointer; position: relative;
    transition: background 0.2s;
  }
  .tog::after {
    content: '';
    position: absolute;
    width: 16px; height: 16px;
    background: #fff; border-radius: 50%;
    top: 3px; left: 3px;
    transition: transform 0.2s;
  }
  .tog.on { background: #7c3aed; }
  .tog.on::after { transform: translateX(18px); }
  .out-btn {
    width: 100%;
    padding: 10px;
    border: 1px solid #1e1e30;
    background: #12121e;
    color: #888;
    border-radius: 8px;
    cursor: pointer;
    font-size: 12px;
    margin-top: 8px;
    transition: all 0.15s;
    text-align: left;
  }
  .out-btn:hover { border-color: #a78bfa55; color: #a78bfa; background: #a78bfa0a; }

  /* GitHub 섹션 */
  .gh-section {
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid #1a1a2a;
  }
  .gh-title { font-size: 11px; color: #444; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 10px; }
  .gh-input {
    width: 100%;
    background: #12121e;
    border: 1px solid #1e1e30;
    color: #e0e0e0;
    padding: 8px 11px;
    border-radius: 8px;
    font-size: 12px;
    outline: none;
    margin-bottom: 7px;
    font-family: inherit;
  }
  .gh-input:focus { border-color: #3b82f655; }
  .gh-input::placeholder { color: #3a3a5a; }
  .gh-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: #4ade80;
    background: #4ade8011;
    border: 1px solid #4ade8033;
    padding: 3px 9px;
    border-radius: 8px;
    margin-bottom: 8px;
  }
  .gh-row { display: flex; gap: 7px; }
  .brain-status-row { display: flex; align-items: center; justify-content: space-between; padding: 4px 0 14px; border-bottom: 1px solid #1a1a2a; margin-bottom: 16px; }
  .brain-stats-inline { display: flex; align-items: center; gap: 6px; }
  .bstat { font-size: 13px; color: #a78bfa; font-weight: 600; }
  .bstat-sep { color: #333; font-size: 12px; }
  .tog-wrap { display: flex; align-items: center; gap: 8px; }
  .src-label { font-size: 10px; color: #444; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; }
  .src-tabs { display: flex; gap: 6px; margin-bottom: 14px; }
  .src-tab { flex: 1; padding: 8px 4px; background: #12121e; border: 1px solid #1e1e30; color: #555; border-radius: 8px; cursor: pointer; font-size: 11px; transition: all 0.15s; }
  .src-tab.on { background: #a78bfa18; border-color: #a78bfa55; color: #a78bfa; }
  .src-panel { min-height: 100px; }
  .action-row { display: flex; gap: 7px; margin-top: 18px; padding-top: 14px; border-top: 1px solid #1a1a2a; }
  .action-btn { flex: 1; padding: 8px; background: none; border: 1px solid #1e1e30; color: #444; border-radius: 8px; cursor: pointer; font-size: 11px; transition: all 0.15s; }
  .action-btn:hover { border-color: #ff6b6b44; color: #ff6b6b88; }
  .install-note {
    font-size: 11px;
    color: #555;
    margin-top: 10px;
    line-height: 1.7;
  }
  .install-note a { color: #a78bfa; text-decoration: none; }
  .install-note a:hover { text-decoration: underline; }
  .install-note code { background: #1a1a2e; padding: 1px 5px; border-radius: 4px; color: #7dd3fc; font-size: 10px; }
  .gh-btn {
    flex: 1;
    padding: 9px 8px;
    border: 1px solid #1e1e30;
    background: #12121e;
    color: #666;
    border-radius: 8px;
    cursor: pointer;
    font-size: 11px;
    transition: all 0.15s;
    text-align: center;
  }
  .gh-btn:hover { border-color: #3b82f655; color: #60a5fa; background: #3b82f60a; }
</style>
</head>
<body>

<!-- 홈 화면 -->
<div id="homeScreen">
  <div class="home-top-btns">
    <button class="hbtn" onclick="openSheet('settingsSheet')" title="엔진 설정">⚙️</button>
    <button class="hbtn" id="brainHomBtn" onclick="openSheet('brainSheet')" title="세컨드 브레인">🧠</button>
  </div>
  <div class="glow-orb" onclick="focusHomeInput()">
    <svg viewBox="0 0 80 56" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="cg1" x1="0" y1="0" x2="80" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#60a5fa"/>
          <stop offset="100%" stop-color="#1d4ed8"/>
        </linearGradient>
        <linearGradient id="cg2" x1="0" y1="0" x2="80" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#93c5fd"/>
          <stop offset="100%" stop-color="#3b82f6"/>
        </linearGradient>
      </defs>
      <path d="M4 44 L16 14 L28 44 Z" fill="url(#cg1)"/>
      <path d="M22 44 L40 2 L58 44 Z" fill="url(#cg2)"/>
      <path d="M40 2 L35 12 L40 7 L45 12 Z" fill="#bfdbfe"/>
      <path d="M52 44 L64 14 L76 44 Z" fill="url(#cg1)"/>
      <rect x="4" y="42" width="72" height="10" rx="4" fill="url(#cg1)"/>
      <circle cx="24" cy="47" r="3.5" fill="#bfdbfe"/>
      <circle cx="40" cy="47" r="4" fill="#e0f2fe"/>
      <circle cx="56" cy="47" r="3.5" fill="#bfdbfe"/>
    </svg>
  </div>
  <div class="home-title">킹클 <span>AI</span></div>
  <div class="home-desc">당신만의 AI 에이전트를 만드세요</div>
  <div class="home-prompt">세컨드 브레인을 주입하거나 대화를 시작하세요</div>
  <div class="home-input-row">
    <input class="home-input" id="homeInput" placeholder="메시지 입력..." onkeydown="homeEnter(event)">
    <button class="home-send-btn" onclick="homeSubmit()">↑</button>
  </div>
  <div class="status-bar" id="statusBar">세컨드 브레인을 주입해 나만의 에이전트를 완성하세요</div>
</div>

<!-- 채팅 화면 -->
<div id="chatScreen">
  <div class="chat-header">
    <div class="chat-header-left">
      <div class="mini-orb">🧠</div>
      <span class="chat-title">킹클 AI</span>
      <span class="model-badge" id="modelBadge">미선택</span>
    </div>
    <div class="header-btns">
      <button class="hbtn" id="brainHbtn" onclick="openSheet('brainSheet')" title="세컨드 브레인">🧠</button>
      <button class="hbtn" onclick="openSheet('settingsSheet')" title="설정">⚙️</button>
      <button class="hbtn" onclick="goHome()" title="홈">🏠</button>
    </div>
  </div>
  <div class="messages" id="messages"></div>
  <div class="status-bar" id="chatStatusBar"></div>
  <div class="input-wrap">
    <div class="input-row">
      <textarea class="input-box" id="inputBox" placeholder="메시지 입력... (Enter 전송)" rows="1"></textarea>
      <button class="send-btn" id="sendBtn" onclick="sendMsg()">↑</button>
    </div>
  </div>
</div>

<!-- 설정 시트 -->
<div class="overlay" id="settingsSheet">
  <div class="sheet">
    <div class="sheet-header">
      <span class="sheet-title">⚙️ 엔진 & 모델 설정</span>
      <button class="sheet-close" onclick="closeSheet('settingsSheet')">✕</button>
    </div>
    <div class="sheet-body">
      <div class="s-group">
        <div class="s-label">엔진 선택</div>
        <div class="engine-row">
          <button class="eng-btn on" id="ollamaBtn" onclick="setEngine('ollama')">🦙 Ollama</button>
          <button class="eng-btn" id="lmstudioBtn" onclick="setEngine('lmstudio')">🎬 LM Studio</button>
        </div>
      </div>
      <div class="s-group">
        <div class="s-label">모델</div>
        <select class="model-sel" id="modelSel" onchange="setModel(this.value)">
          <option value="">-- 연결 후 자동 로드 --</option>
        </select>
      </div>
      <div class="s-group">
        <div class="s-label">컨텍스트 길이</div>
        <div class="ctx-row">
          <input type="range" class="ctx-slider" id="ctxSlider" min="512" max="8192" step="512" value="2048" oninput="setCtx(this.value)">
          <span class="ctx-val" id="ctxVal">2048</span>
        </div>
      </div>
      <button class="full-btn" onclick="testConn()">🔗 연결 확인 & 모델 로드</button>
      <p class="install-note">💡 Ollama 설치: <a href="https://ollama.com" target="_blank">ollama.com</a> (무료) &nbsp;·&nbsp; 설치 후 터미널에서 <code>ollama pull gemma2:2b</code> 실행</p>
      <div id="noModelHelp" style="display:none" class="install-note">⚠️ 모델이 없어요. 터미널에서 <code>ollama pull gemma2:2b</code> 를 실행한 뒤 다시 로드해보세요.</div>
    </div>
  </div>
</div>

<!-- 브레인 시트 -->
<div class="overlay" id="brainSheet">
  <div class="sheet">
    <div class="sheet-header">
      <span class="sheet-title">🧠 세컨드 브레인</span>
      <button class="sheet-close" onclick="closeSheet('brainSheet')">✕</button>
    </div>
    <div class="sheet-body">

      <!-- 활성화 + 상태 -->
      <div class="brain-status-row">
        <div class="brain-stats-inline">
          <span class="bstat"><span id="bFiles">0</span> 파일</span>
          <span class="bstat-sep">·</span>
          <span class="bstat"><span id="bSize">0</span>KB</span>
        </div>
        <div class="tog-wrap">
          <span class="toggle-lbl">활성화</span>
          <button class="tog" id="brainTog" onclick="toggleBrain()"></button>
        </div>
      </div>

      <!-- 소스 탭 -->
      <div class="src-label">지식 불러오기</div>
      <div class="src-tabs">
        <button class="src-tab on" id="tab-local" onclick="switchTab('local')">📂 로컬</button>
        <button class="src-tab" id="tab-obsidian" onclick="switchTab('obsidian')">💜 옵시디언</button>
        <button class="src-tab" id="tab-github" onclick="switchTab('github')">🔗 GitHub</button>
      </div>

      <!-- 로컬 패널 -->
      <div class="src-panel" id="panel-local">
        <p class="install-note" style="margin-bottom:12px">마크다운(.md) 파일을 선택하면 AI가 그 내용을 내면화해요.</p>
        <button class="full-btn" onclick="loadBrain()">📂 파일 선택하기</button>
      </div>

      <!-- 옵시디언 패널 -->
      <div class="src-panel" id="panel-obsidian" style="display:none">
        <div id="vaultBadge" style="display:none;margin-bottom:10px">
          <div class="gh-badge" style="border-color:#7c3aed33;color:#a78bfa;background:#a78bfa11">✅ 볼트 연결됨</div>
        </div>
        <input class="gh-input" id="vaultPath" placeholder="볼트 경로 (예: C:/kingclecoach/kingclcoach)">
        <button class="full-btn" style="margin-bottom:10px;background:linear-gradient(135deg,#6d28d9,#5b21b6)" onclick="saveVault()">볼트 연결</button>
        <div class="gh-row">
          <button class="gh-btn" onclick="loadFromVault()">📚 볼트에서 선택</button>
          <button class="gh-btn" onclick="loadByTag()">🏷️ 태그로 불러오기</button>
        </div>
        <p class="install-note" style="margin-top:8px">노트에 <code>#kingcle-ai</code> 태그를 달면 자동 수집돼요</p>
      </div>

      <!-- GitHub 패널 -->
      <div class="src-panel" id="panel-github" style="display:none">
        <!-- 연결됨 상태 -->
        <div id="ghConnected" style="display:none">
          <div class="gh-badge" style="margin-bottom:12px">✅ <span id="ghUser"></span> 연결됨</div>
          <div class="gh-row" style="margin-bottom:8px">
            <button class="gh-btn" onclick="uploadBrain()">📤 업로드</button>
            <button class="gh-btn" onclick="downloadBrain()">📥 다운로드</button>
          </div>
          <button class="action-btn" style="width:100%" onclick="resetGH()">재설정</button>
        </div>
        <!-- 미연결 상태 -->
        <div id="ghForm">
          <input class="gh-input" id="ghToken" type="password" placeholder="Personal Access Token (ghp_...)">
          <input class="gh-input" id="ghOwner" placeholder="GitHub 사용자명">
          <input class="gh-input" id="ghRepo" placeholder="레포 이름 (예: kingcle-brain)">
          <button class="full-btn" style="margin-bottom:10px" onclick="saveGHConfig()">🔗 연결 확인</button>
        </div>
      </div>

      <!-- 하단 액션 -->
      <div class="action-row">
        <button class="action-btn" onclick="clearHist()">🗑️ 대화 초기화</button>
        <button class="action-btn" onclick="clearBrain()">🧹 브레인 초기화</button>
      </div>

    </div>
  </div>
</div>

<script>
  const vscode = acquireVsCodeApi();
  let engine = 'ollama';
  let brainOn = false;
  let thinking = false;
  let inChat = false;

  window.addEventListener('message', e => {
    const m = e.data;
    if (m.command === 'status') setStatus(m.message);
    else if (m.command === 'modelList') fillModels(m.models);
    else if (m.command === 'reply') addMsg('assistant', m.text);
    else if (m.command === 'thinking') setThinking(m.enabled);
    else if (m.command === 'error') addMsg('assistant', '⚠️ ' + m.message);
    else if (m.command === 'connectionResult') {
      if (m.ok) closeSheet('settingsSheet');
    }
    else if (m.command === 'brainPackLoaded') {
      document.getElementById('bFiles').textContent = m.fileCount;
      document.getElementById('bSize').textContent = m.size + 'KB';
      if (!brainOn) {
        brainOn = true;
        document.getElementById('brainTog').className = 'tog on';
        document.getElementById('brainHbtn').className = 'hbtn on';
        vscode.postMessage({ command: 'toggleSecondBrain', enabled: true });
      }
    }
    else if (m.command === 'brainCleared') {
      document.getElementById('bFiles').textContent = '0';
      document.getElementById('bSize').textContent = '0KB';
      brainOn = false;
      document.getElementById('brainTog').className = 'tog';
      document.getElementById('brainHbtn').className = 'hbtn';
    }
    else if (m.command === 'githubConnected') {
      document.getElementById('ghUser').textContent = m.username;
      setGHConnected(true);
    }
    else if (m.command === 'githubConfig') {
      if (m.owner) document.getElementById('ghOwner').value = m.owner;
      if (m.repo) document.getElementById('ghRepo').value = m.repo;
      setGHConnected(m.connected);
    }
    else if (m.command === 'vaultSaved') {
      document.getElementById('vaultBadge').style.display = 'block';
    }
    else if (m.command === 'vaultConfig') {
      if (m.path) { document.getElementById('vaultPath').value = m.path; document.getElementById('vaultBadge').style.display = 'block'; }
    }
  });

  function setStatus(msg) {
    ['statusBar','chatStatusBar'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.textContent = msg; el.className = 'status-bar on'; }
    });
    setTimeout(() => {
      ['statusBar','chatStatusBar'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.className = 'status-bar';
      });
    }, 3000);
  }

  function setEngine(e) {
    engine = e;
    document.getElementById('ollamaBtn').className = 'eng-btn' + (e==='ollama'?' on':'');
    document.getElementById('lmstudioBtn').className = 'eng-btn' + (e==='lmstudio'?' on':'');
    vscode.postMessage({ command: 'setEngine', engine: e });
  }

  function fillModels(models) {
    const sel = document.getElementById('modelSel');
    const help = document.getElementById('noModelHelp');
    if (help) help.style.display = models.length === 0 ? 'block' : 'none';
    sel.innerHTML = models.length === 0
      ? '<option value="">모델 없음</option>'
      : '<option value="">모델 선택</option>' + models.map(m=>\`<option value="\${m.name}">\${m.name}\${m.size?' ('+m.size+')':''}</option>\`).join('');
  }

  function setModel(m) {
    if (!m) return;
    vscode.postMessage({ command: 'setModel', model: m });
    document.getElementById('modelBadge').textContent = m.split(':')[0];
  }

  function setCtx(v) {
    document.getElementById('ctxVal').textContent = v;
    vscode.postMessage({ command: 'setContextLength', length: parseInt(v) });
  }

  function testConn() {
    vscode.postMessage({ command: 'getModels', engine });
    vscode.postMessage({ command: 'testConnection' });
  }

  function toggleBrain() {
    brainOn = !brainOn;
    document.getElementById('brainTog').className = 'tog' + (brainOn?' on':'');
    document.getElementById('brainHbtn').className = 'hbtn' + (brainOn?' on':'');
    vscode.postMessage({ command: 'toggleSecondBrain', enabled: brainOn });
  }

  function loadBrain() { vscode.postMessage({ command: 'loadBrainPack' }); }

  function clearHist() {
    vscode.postMessage({ command: 'clearHistory' });
    document.getElementById('messages').innerHTML = '';
    closeSheet('brainSheet');
  }

  function clearBrain() {
    vscode.postMessage({ command: 'clearBrain' });
  }

  function homeEnter(e) { if (e.key==='Enter') homeSubmit(); }

  function homeSubmit() {
    const v = document.getElementById('homeInput').value.trim();
    if (!v) return;
    toChatScreen();
    addMsg('user', v);
    vscode.postMessage({ command: 'sendMessage', text: v });
    document.getElementById('homeInput').value = '';
  }

  function focusHomeInput() { document.getElementById('homeInput').focus(); }

  function toChatScreen() {
    if (inChat) return;
    inChat = true;
    document.getElementById('homeScreen').style.display = 'none';
    document.getElementById('chatScreen').style.display = 'flex';
  }

  function goHome() {
    inChat = false;
    document.getElementById('chatScreen').style.display = 'none';
    document.getElementById('homeScreen').style.display = 'flex';
  }

  function sendMsg() {
    const inp = document.getElementById('inputBox');
    const v = inp.value.trim();
    if (!v || thinking) return;
    addMsg('user', v);
    inp.value = ''; inp.style.height = 'auto';
    vscode.postMessage({ command: 'sendMessage', text: v });
  }

  function addMsg(role, text) {
    toChatScreen();
    const wrap = document.getElementById('messages');
    const div = document.createElement('div');
    div.className = \`msg \${role}\`;
    div.innerHTML = \`<div class="msg-avatar">\${role==='user'?'👤':'👑'}</div><div class="bubble">\${esc(text)}</div>\`;
    wrap.appendChild(div);
    wrap.scrollTop = wrap.scrollHeight;
  }

  function setThinking(on) {
    thinking = on;
    document.getElementById('sendBtn').disabled = on;
    const existing = document.getElementById('thinkEl');
    if (on && !existing) {
      const wrap = document.getElementById('messages');
      const div = document.createElement('div');
      div.id = 'thinkEl'; div.className = 'msg assistant';
      div.innerHTML = \`<div class="msg-avatar">👑</div><div class="thinking-dots"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>\`;
      wrap.appendChild(div);
      wrap.scrollTop = wrap.scrollHeight;
    } else if (!on && existing) { existing.remove(); }
  }

  function esc(s) {
    return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  function switchTab(name) {
    ['local','obsidian','github'].forEach(t => {
      document.getElementById('tab-'+t).className = 'src-tab' + (t===name?' on':'');
      document.getElementById('panel-'+t).style.display = t===name?'block':'none';
    });
  }

  function saveVault() {
    const p = document.getElementById('vaultPath').value.trim();
    if (!p) return;
    vscode.postMessage({ command: 'saveVaultPath', path: p });
  }

  function loadFromVault() { vscode.postMessage({ command: 'loadFromVault' }); }

  function loadByTag() {
    const tag = prompt('불러올 태그를 입력하세요 (예: kingcle-ai)', 'kingcle-ai');
    if (!tag) return;
    vscode.postMessage({ command: 'loadByTag', tag });
  }

  function setGHConnected(on) {
    document.getElementById('ghConnected').style.display = on ? 'block' : 'none';
    document.getElementById('ghForm').style.display = on ? 'none' : 'block';
  }

  function resetGH() {
    setGHConnected(false);
  }

  function saveGHConfig() {
    const token = document.getElementById('ghToken').value.trim();
    const owner = document.getElementById('ghOwner').value.trim();
    const repo = document.getElementById('ghRepo').value.trim();
    vscode.postMessage({ command: 'saveGitHubConfig', token, owner, repo });
  }

  function uploadBrain() { vscode.postMessage({ command: 'uploadBrain' }); }
  function downloadBrain() { vscode.postMessage({ command: 'downloadBrain' }); }

  function openSheet(id) {
    document.getElementById(id).classList.add('open');
    if (id === 'brainSheet') {
      vscode.postMessage({ command: 'loadGitHubConfig' });
      vscode.postMessage({ command: 'loadVaultConfig' });
    }
  }
  function closeSheet(id) { document.getElementById(id).classList.remove('open'); }

  document.querySelectorAll('.overlay').forEach(el => {
    el.addEventListener('click', e => { if (e.target===el) el.classList.remove('open'); });
  });

  const inp = document.getElementById('inputBox');
  inp.addEventListener('keydown', e => { if (e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendMsg();} });
  inp.addEventListener('input', () => { inp.style.height='auto'; inp.style.height=Math.min(inp.scrollHeight,100)+'px'; });
</script>
</body>
</html>`;
    }
}
exports.KingcleViewProvider = KingcleViewProvider;
//# sourceMappingURL=KingcleViewProvider.js.map