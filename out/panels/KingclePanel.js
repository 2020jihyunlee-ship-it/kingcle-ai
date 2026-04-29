"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.KingclePanel = void 0;
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const LLMProvider_1 = require("../providers/LLMProvider");
class KingclePanel {
    constructor(panel, context) {
        this._secondBrainOn = false;
        this._secondBrainContent = '';
        this._chatHistory = [];
        this._panel = panel;
        this._context = context;
        this._llm = new LLMProvider_1.LLMProvider('ollama', '', 2048);
        this._panel.webview.html = this._getHtml();
        this._panel.onDidDispose(() => this.dispose());
        this._panel.webview.onDidReceiveMessage(msg => this._handleMessage(msg));
    }
    static createOrShow(context) {
        const column = vscode.window.activeTextEditor
            ? vscode.window.activeTextEditor.viewColumn
            : undefined;
        if (KingclePanel.currentPanel) {
            KingclePanel.currentPanel._panel.reveal(column);
            return;
        }
        const panel = vscode.window.createWebviewPanel('kingcleAI', '킹클 AI', column || vscode.ViewColumn.One, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.file(path.join(context.extensionPath, 'media'))]
        });
        KingclePanel.currentPanel = new KingclePanel(panel, context);
    }
    async _handleMessage(msg) {
        switch (msg.command) {
            case 'getModels':
                await this._handleGetModels(msg.engine);
                break;
            case 'setEngine':
                this._llm.setEngine(msg.engine);
                this._postStatus(`엔진 변경: ${msg.engine}`);
                break;
            case 'setModel':
                this._llm.setModel(msg.model);
                this._postStatus(`모델 선택: ${msg.model}`);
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
                this._postStatus(this._secondBrainOn ? '세컨드 브레인 활성화' : '세컨드 브레인 비활성화');
                break;
            case 'loadBrainPack':
                await this._handleLoadBrainPack();
                break;
            case 'clearHistory':
                this._chatHistory = [];
                this._postStatus('대화 기록 초기화');
                break;
        }
    }
    async _handleGetModels(engine) {
        try {
            this._llm.setEngine(engine);
            this._postStatus('모델 목록 로딩 중...');
            const models = await this._llm.getModels();
            this._panel.webview.postMessage({ command: 'modelList', models });
            this._postStatus(`모델 ${models.length}개 로드 완료`);
        }
        catch (e) {
            this._panel.webview.postMessage({ command: 'error', message: e.message });
        }
    }
    async _handleTestConnection() {
        this._postStatus('연결 확인 중...');
        const ok = await this._llm.testConnection();
        if (ok) {
            this._postStatus('✅ 연결 확인');
        }
        else {
            this._postStatus('❌ 연결 실패 — Ollama 또는 LM Studio가 실행 중인지 확인하세요');
        }
    }
    async _handleChat(text) {
        const messages = [];
        if (this._secondBrainOn && this._secondBrainContent) {
            messages.push({
                role: 'system',
                content: `당신은 킹클코치 AI입니다. 아래는 킹클의 지식과 철학입니다. 이를 바탕으로 답변하세요.\n\n${this._secondBrainContent}`
            });
        }
        this._chatHistory.push({ role: 'user', content: text });
        messages.push(...this._chatHistory);
        this._panel.webview.postMessage({ command: 'thinking', enabled: true });
        try {
            const reply = await this._llm.chat(messages);
            this._chatHistory.push({ role: 'assistant', content: reply });
            this._panel.webview.postMessage({ command: 'reply', text: reply });
        }
        catch (e) {
            this._panel.webview.postMessage({ command: 'error', message: e.message });
        }
        finally {
            this._panel.webview.postMessage({ command: 'thinking', enabled: false });
        }
    }
    async _handleLoadBrainPack() {
        const files = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectMany: true,
            filters: { 'Markdown': ['md', 'txt'] },
            title: '브레인팩 파일 선택 (마크다운)'
        });
        if (!files || files.length === 0)
            return;
        let combined = '';
        for (const file of files) {
            const content = fs.readFileSync(file.fsPath, 'utf-8');
            const name = path.basename(file.fsPath);
            combined += `\n\n## ${name}\n${content}`;
        }
        this._secondBrainContent = combined;
        this._postStatus(`✅ 지식 주입 완료 — ${files.length}개 파일 (${Math.round(combined.length / 1000)}KB)`);
        this._panel.webview.postMessage({
            command: 'brainPackLoaded',
            fileCount: files.length,
            size: Math.round(combined.length / 1000)
        });
    }
    _postStatus(message) {
        this._panel.webview.postMessage({ command: 'status', message });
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
    background: #0d0d0d;
    color: #e8e8e8;
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  /* 헤더 */
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    background: #111;
    border-bottom: 1px solid #222;
    flex-shrink: 0;
  }
  .header-left { display: flex; align-items: center; gap: 10px; }
  .logo { font-size: 16px; font-weight: 700; color: #fff; letter-spacing: -0.3px; }
  .logo span { color: #7c6af7; }
  .model-badge {
    font-size: 11px;
    background: #1e1e2e;
    color: #7c6af7;
    padding: 2px 8px;
    border-radius: 10px;
    border: 1px solid #7c6af733;
  }
  .header-right { display: flex; gap: 8px; }
  .icon-btn {
    background: none;
    border: 1px solid #333;
    color: #aaa;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 15px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s;
  }
  .icon-btn:hover { background: #1e1e1e; color: #fff; border-color: #555; }
  .icon-btn.active { background: #7c6af722; color: #7c6af7; border-color: #7c6af7; }

  /* 상태바 */
  .status-bar {
    padding: 5px 16px;
    font-size: 11px;
    color: #666;
    background: #0a0a0a;
    border-bottom: 1px solid #1a1a1a;
    flex-shrink: 0;
    min-height: 24px;
  }
  .status-bar.active { color: #7c6af7; }

  /* 채팅 영역 */
  .chat-area {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .chat-area::-webkit-scrollbar { width: 4px; }
  .chat-area::-webkit-scrollbar-track { background: transparent; }
  .chat-area::-webkit-scrollbar-thumb { background: #333; border-radius: 2px; }

  .message {
    display: flex;
    gap: 10px;
    max-width: 85%;
    animation: fadeIn 0.2s ease;
  }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }

  .message.user { align-self: flex-end; flex-direction: row-reverse; }
  .message.assistant { align-self: flex-start; }

  .avatar {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    flex-shrink: 0;
    margin-top: 2px;
  }
  .message.user .avatar { background: #7c6af722; }
  .message.assistant .avatar { background: #1e1e2e; }

  .bubble {
    padding: 10px 14px;
    border-radius: 12px;
    font-size: 13.5px;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .message.user .bubble {
    background: #7c6af7;
    color: #fff;
    border-bottom-right-radius: 4px;
  }
  .message.assistant .bubble {
    background: #1a1a1a;
    color: #e0e0e0;
    border: 1px solid #2a2a2a;
    border-bottom-left-radius: 4px;
  }

  .thinking {
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 10px 14px;
    background: #1a1a1a;
    border: 1px solid #2a2a2a;
    border-radius: 12px;
    border-bottom-left-radius: 4px;
  }
  .dot {
    width: 6px; height: 6px;
    background: #7c6af7;
    border-radius: 50%;
    animation: bounce 1.2s infinite;
  }
  .dot:nth-child(2) { animation-delay: 0.2s; }
  .dot:nth-child(3) { animation-delay: 0.4s; }
  @keyframes bounce {
    0%, 60%, 100% { transform: translateY(0); }
    30% { transform: translateY(-6px); }
  }

  /* 빈 상태 */
  .empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: #444;
    text-align: center;
    padding: 40px;
  }
  .empty-state .big-icon { font-size: 40px; margin-bottom: 8px; }
  .empty-state .title { font-size: 16px; color: #666; font-weight: 600; }
  .empty-state .subtitle { font-size: 12px; color: #444; line-height: 1.6; }

  /* 입력 영역 */
  .input-area {
    padding: 12px 16px;
    background: #111;
    border-top: 1px solid #222;
    flex-shrink: 0;
  }
  .input-row {
    display: flex;
    gap: 8px;
    align-items: flex-end;
  }
  .input-box {
    flex: 1;
    background: #1a1a1a;
    border: 1px solid #2a2a2a;
    border-radius: 10px;
    padding: 10px 14px;
    color: #e8e8e8;
    font-size: 13.5px;
    resize: none;
    outline: none;
    min-height: 42px;
    max-height: 120px;
    font-family: inherit;
    line-height: 1.5;
    transition: border-color 0.15s;
  }
  .input-box:focus { border-color: #7c6af744; }
  .input-box::placeholder { color: #444; }
  .send-btn {
    background: #7c6af7;
    border: none;
    color: #fff;
    width: 42px;
    height: 42px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s;
    flex-shrink: 0;
  }
  .send-btn:hover { background: #6a5ae0; }
  .send-btn:disabled { background: #333; cursor: not-allowed; }

  /* 패널들 */
  .panel-overlay {
    position: fixed;
    inset: 0;
    background: #00000080;
    z-index: 100;
    display: none;
    align-items: flex-end;
  }
  .panel-overlay.open { display: flex; }
  .panel {
    width: 100%;
    max-height: 70vh;
    background: #111;
    border-radius: 16px 16px 0 0;
    border-top: 1px solid #222;
    overflow-y: auto;
    animation: slideUp 0.25s ease;
  }
  @keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
  .panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px;
    border-bottom: 1px solid #1e1e1e;
    position: sticky;
    top: 0;
    background: #111;
  }
  .panel-title { font-size: 14px; font-weight: 600; color: #fff; }
  .close-btn {
    background: none;
    border: none;
    color: #666;
    font-size: 18px;
    cursor: pointer;
    padding: 4px;
  }
  .panel-body { padding: 20px; }

  /* 설정 패널 */
  .setting-group { margin-bottom: 20px; }
  .setting-label { font-size: 11px; color: #666; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; }
  .engine-btns { display: flex; gap: 8px; }
  .engine-btn {
    flex: 1;
    padding: 10px;
    border: 1px solid #2a2a2a;
    background: #1a1a1a;
    color: #aaa;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    transition: all 0.15s;
  }
  .engine-btn.active { border-color: #7c6af7; color: #7c6af7; background: #7c6af711; }
  .model-select {
    width: 100%;
    background: #1a1a1a;
    border: 1px solid #2a2a2a;
    color: #e8e8e8;
    padding: 10px 12px;
    border-radius: 8px;
    font-size: 13px;
    outline: none;
  }
  .context-row { display: flex; align-items: center; gap: 12px; }
  .context-slider { flex: 1; accent-color: #7c6af7; }
  .context-value {
    font-size: 12px;
    color: #7c6af7;
    min-width: 50px;
    text-align: right;
  }
  .connect-btn {
    width: 100%;
    padding: 12px;
    background: #7c6af7;
    border: none;
    color: #fff;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    transition: background 0.15s;
  }
  .connect-btn:hover { background: #6a5ae0; }

  /* 브레인 패널 */
  .brain-stats {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-bottom: 20px;
  }
  .stat-card {
    background: #1a1a1a;
    border: 1px solid #2a2a2a;
    border-radius: 10px;
    padding: 14px;
  }
  .stat-card .stat-label { font-size: 11px; color: #555; margin-bottom: 4px; }
  .stat-card .stat-value { font-size: 20px; font-weight: 700; color: #7c6af7; }

  .toggle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 0;
    border-bottom: 1px solid #1a1a1a;
  }
  .toggle-row .toggle-label { font-size: 13px; color: #ccc; }
  .toggle {
    width: 44px; height: 24px;
    background: #333;
    border-radius: 12px;
    border: none;
    cursor: pointer;
    position: relative;
    transition: background 0.2s;
  }
  .toggle::after {
    content: '';
    position: absolute;
    width: 18px; height: 18px;
    background: #fff;
    border-radius: 50%;
    top: 3px; left: 3px;
    transition: transform 0.2s;
  }
  .toggle.on { background: #7c6af7; }
  .toggle.on::after { transform: translateX(20px); }

  .brain-btn {
    width: 100%;
    padding: 12px;
    border: 1px solid #2a2a2a;
    background: #1a1a1a;
    color: #ccc;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    margin-top: 10px;
    transition: all 0.15s;
  }
  .brain-btn:hover { border-color: #7c6af7; color: #7c6af7; background: #7c6af711; }

  .error-msg {
    background: #2a1111;
    border: 1px solid #aa333344;
    color: #ff6b6b;
    padding: 10px 14px;
    border-radius: 8px;
    font-size: 12px;
    margin-top: 8px;
  }
</style>
</head>
<body>

<!-- 헤더 -->
<div class="header">
  <div class="header-left">
    <div class="logo">킹클<span> AI</span></div>
    <div class="model-badge" id="modelBadge">모델 미선택</div>
  </div>
  <div class="header-right">
    <button class="icon-btn" id="brainBtn" title="세컨드 브레인">🧠</button>
    <button class="icon-btn" id="settingsBtn" title="설정">⚙️</button>
  </div>
</div>

<!-- 상태바 -->
<div class="status-bar" id="statusBar">엔진을 선택하고 연결해주세요</div>

<!-- 채팅 영역 -->
<div class="chat-area" id="chatArea">
  <div class="empty-state" id="emptyState">
    <div class="big-icon">🧠</div>
    <div class="title">킹클 AI</div>
    <div class="subtitle">설정에서 엔진과 모델을 선택한 뒤<br>대화를 시작하세요</div>
  </div>
</div>

<!-- 입력 영역 -->
<div class="input-area">
  <div class="input-row">
    <textarea class="input-box" id="inputBox" placeholder="메시지를 입력하세요... (Shift+Enter로 줄바꿈)" rows="1"></textarea>
    <button class="send-btn" id="sendBtn">↑</button>
  </div>
</div>

<!-- 설정 패널 -->
<div class="panel-overlay" id="settingsOverlay">
  <div class="panel">
    <div class="panel-header">
      <span class="panel-title">⚙️ 설정</span>
      <button class="close-btn" onclick="closePanel('settingsOverlay')">✕</button>
    </div>
    <div class="panel-body">
      <div class="setting-group">
        <div class="setting-label">엔진 선택</div>
        <div class="engine-btns">
          <button class="engine-btn active" id="ollamaBtn" onclick="selectEngine('ollama')">🦙 Ollama</button>
          <button class="engine-btn" id="lmstudioBtn" onclick="selectEngine('lmstudio')">🎬 LM Studio</button>
        </div>
      </div>
      <div class="setting-group">
        <div class="setting-label">모델 선택</div>
        <select class="model-select" id="modelSelect" onchange="selectModel(this.value)">
          <option value="">-- 모델 로드 후 선택 --</option>
        </select>
      </div>
      <div class="setting-group">
        <div class="setting-label">컨텍스트 길이</div>
        <div class="context-row">
          <input type="range" class="context-slider" id="contextSlider"
            min="512" max="8192" step="512" value="2048"
            oninput="updateContext(this.value)">
          <span class="context-value" id="contextValue">2048</span>
        </div>
      </div>
      <button class="connect-btn" onclick="testConnection()">🔗 연결 확인</button>
      <div id="settingsError"></div>
    </div>
  </div>
</div>

<!-- 브레인 패널 -->
<div class="panel-overlay" id="brainOverlay">
  <div class="panel">
    <div class="panel-header">
      <span class="panel-title">🧠 세컨드 브레인</span>
      <button class="close-btn" onclick="closePanel('brainOverlay')">✕</button>
    </div>
    <div class="panel-body">
      <div class="brain-stats">
        <div class="stat-card">
          <div class="stat-label">주입된 파일</div>
          <div class="stat-value" id="brainFiles">0</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">지식 용량</div>
          <div class="stat-value" id="brainSize">0KB</div>
        </div>
      </div>
      <div class="toggle-row">
        <span class="toggle-label">세컨드 브레인 사용</span>
        <button class="toggle" id="brainToggle" onclick="toggleBrain()"></button>
      </div>
      <button class="brain-btn" onclick="loadBrainPack()">📂 브레인팩 불러오기 (.md)</button>
      <button class="brain-btn" onclick="clearHistory()">🗑️ 대화 기록 초기화</button>
    </div>
  </div>
</div>

<script>
  const vscode = acquireVsCodeApi();
  let currentEngine = 'ollama';
  let secondBrainOn = false;
  let brainFiles = 0;
  let brainSize = 0;
  let isThinking = false;

  // 메시지 수신
  window.addEventListener('message', e => {
    const msg = e.data;
    switch (msg.command) {
      case 'status':
        setStatus(msg.message);
        break;
      case 'modelList':
        populateModels(msg.models);
        break;
      case 'reply':
        addMessage('assistant', msg.text);
        break;
      case 'thinking':
        setThinking(msg.enabled);
        break;
      case 'error':
        showError(msg.message);
        break;
      case 'brainPackLoaded':
        brainFiles = msg.fileCount;
        brainSize = msg.size;
        document.getElementById('brainFiles').textContent = brainFiles;
        document.getElementById('brainSize').textContent = brainSize + 'KB';
        break;
    }
  });

  function setStatus(msg) {
    const bar = document.getElementById('statusBar');
    bar.textContent = msg;
    bar.className = 'status-bar active';
    setTimeout(() => bar.className = 'status-bar', 3000);
  }

  function selectEngine(engine) {
    currentEngine = engine;
    document.getElementById('ollamaBtn').className = 'engine-btn' + (engine === 'ollama' ? ' active' : '');
    document.getElementById('lmstudioBtn').className = 'engine-btn' + (engine === 'lmstudio' ? ' active' : '');
    vscode.postMessage({ command: 'setEngine', engine });
    loadModels();
  }

  function loadModels() {
    const select = document.getElementById('modelSelect');
    select.innerHTML = '<option value="">로딩 중...</option>';
    vscode.postMessage({ command: 'getModels', engine: currentEngine });
  }

  function populateModels(models) {
    const select = document.getElementById('modelSelect');
    if (models.length === 0) {
      select.innerHTML = '<option value="">사용 가능한 모델 없음</option>';
      return;
    }
    select.innerHTML = '<option value="">-- 모델 선택 --</option>' +
      models.map(m => \`<option value="\${m.name}">\${m.name}\${m.size ? ' (' + m.size + ')' : ''}</option>\`).join('');
  }

  function selectModel(model) {
    if (!model) return;
    vscode.postMessage({ command: 'setModel', model });
    document.getElementById('modelBadge').textContent = model.split(':')[0];
  }

  function updateContext(val) {
    document.getElementById('contextValue').textContent = val;
    vscode.postMessage({ command: 'setContextLength', length: parseInt(val) });
  }

  function testConnection() {
    vscode.postMessage({ command: 'testConnection' });
  }

  function toggleBrain() {
    secondBrainOn = !secondBrainOn;
    const btn = document.getElementById('brainToggle');
    btn.className = 'toggle' + (secondBrainOn ? ' on' : '');
    const brainBtn = document.getElementById('brainBtn');
    brainBtn.className = 'icon-btn' + (secondBrainOn ? ' active' : '');
    vscode.postMessage({ command: 'toggleSecondBrain', enabled: secondBrainOn });
  }

  function loadBrainPack() {
    vscode.postMessage({ command: 'loadBrainPack' });
  }

  function clearHistory() {
    vscode.postMessage({ command: 'clearHistory' });
    document.getElementById('chatArea').innerHTML = \`
      <div class="empty-state" id="emptyState">
        <div class="big-icon">🧠</div>
        <div class="title">킹클 AI</div>
        <div class="subtitle">대화 기록이 초기화되었습니다</div>
      </div>\`;
    closePanel('brainOverlay');
  }

  function showError(msg) {
    addMessage('assistant', '⚠️ ' + msg);
  }

  function setThinking(on) {
    isThinking = on;
    const sendBtn = document.getElementById('sendBtn');
    sendBtn.disabled = on;

    const existing = document.getElementById('thinkingIndicator');
    if (on && !existing) {
      const chat = document.getElementById('chatArea');
      const div = document.createElement('div');
      div.id = 'thinkingIndicator';
      div.className = 'message assistant';
      div.innerHTML = \`<div class="avatar">🧠</div><div class="thinking"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>\`;
      chat.appendChild(div);
      chat.scrollTop = chat.scrollHeight;
    } else if (!on && existing) {
      existing.remove();
    }
  }

  function addMessage(role, text) {
    const empty = document.getElementById('emptyState');
    if (empty) empty.remove();

    const chat = document.getElementById('chatArea');
    const div = document.createElement('div');
    div.className = \`message \${role}\`;
    div.innerHTML = \`<div class="avatar">\${role === 'user' ? '👤' : '🧠'}</div><div class="bubble">\${escapeHtml(text)}</div>\`;
    chat.appendChild(div);
    chat.scrollTop = chat.scrollHeight;
  }

  function escapeHtml(str) {
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function sendMessage() {
    const input = document.getElementById('inputBox');
    const text = input.value.trim();
    if (!text || isThinking) return;
    addMessage('user', text);
    input.value = '';
    input.style.height = 'auto';
    vscode.postMessage({ command: 'sendMessage', text });
  }

  function openPanel(id) {
    document.getElementById(id).classList.add('open');
  }

  function closePanel(id) {
    document.getElementById(id).classList.remove('open');
  }

  // 이벤트
  document.getElementById('sendBtn').addEventListener('click', sendMessage);
  document.getElementById('settingsBtn').addEventListener('click', () => {
    openPanel('settingsOverlay');
    loadModels();
  });
  document.getElementById('brainBtn').addEventListener('click', () => openPanel('brainOverlay'));

  const input = document.getElementById('inputBox');
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  });

  // 오버레이 클릭시 닫기
  document.querySelectorAll('.panel-overlay').forEach(el => {
    el.addEventListener('click', e => {
      if (e.target === el) el.classList.remove('open');
    });
  });
</script>
</body>
</html>`;
    }
    dispose() {
        KingclePanel.currentPanel = undefined;
        this._panel.dispose();
    }
}
exports.KingclePanel = KingclePanel;
//# sourceMappingURL=KingclePanel.js.map