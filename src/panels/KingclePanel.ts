import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { LLMProvider, ChatMessage, EngineType } from '../providers/LLMProvider';
import { Track, AgentTemplate, STANDARD_TEMPLATES, ENTREPRENEUR_TEMPLATES, PARENT_TEMPLATES, EXPERT_TEMPLATES, BUILDER_TEMPLATES, MARKETING_TEMPLATES, COACHING_TEMPLATES, GSTAR_GREETINGS, FREE_GREETING } from '../templates';
import { WorkspacePanel } from './WorkspacePanel';
import { VoiceInput, VOICE_CSS, micButton, voiceScript } from '../voice/VoiceInput';

const FREE_CODE = '1111';

// BM 전환: 유료 라이선스는 anon 직조회를 폐기하고 킹클 서버 엔드포인트로만 검증한다.
// 로컬 테스트(next dev) 시 설정 `kingcle.apiBase`로 http://localhost:3000 등을 지정.
const DEFAULT_API_BASE = 'https://www.ai-growth-map.xyz';
function getApiBase(): string {
  const cfg = vscode.workspace.getConfiguration('kingcle').get<string>('apiBase');
  return (cfg && cfg.trim().replace(/\/$/, '')) || DEFAULT_API_BASE;
}

type AccessLevel = 'none' | 'test' | 'student';

interface Agent extends AgentTemplate {
  brainContent: string;
  brainOn: boolean;
}

export class KingclePanel implements vscode.WebviewViewProvider {
  private _view?: vscode.WebviewView;
  private _voice = new VoiceInput(m => this._view?.webview.postMessage(m));
  private readonly _context: vscode.ExtensionContext;
  private _llm: LLMProvider;
  private _accessLevel: AccessLevel = 'none';
  private _track: Track | null = null;
  private _agents: Agent[] = [];
  private _activeAgentIndex: number = 0;
  private _chatHistories: ChatMessage[][] = Array.from({ length: 6 }, () => []);
  private _relayMode: boolean = false;
  private _lastAgentReply: string = '';

  constructor(context: vscode.ExtensionContext) {
    this._context = context;
    this._llm = new LLMProvider('ollama', '', 2048);

    this._accessLevel = (context.globalState.get('kingcle_accessLevel') as AccessLevel) || 'none';
    this._track = (context.globalState.get('kingcle_track') as Track) || null;

    const expiresAt = context.globalState.get('kingcle_expiresAt') as string | null;
    if (expiresAt && new Date(expiresAt) < new Date()) {
      this._accessLevel = 'none';
      this._track = null;
      context.globalState.update('kingcle_accessLevel', 'none');
      context.globalState.update('kingcle_track', null);
      context.globalState.update('kingcle_expiresAt', null);
    }

    this._agents = this._loadAgents();
  }

  resolveWebviewView(webviewView: vscode.WebviewView) {
    this._view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this._getHtml();
    webviewView.onDidDispose(() => this.dispose());
    webviewView.webview.onDidReceiveMessage(msg => this._handleMessage(msg));

    setTimeout(() => {
      webviewView.webview.postMessage({
        command: 'init',
        accessLevel: this._accessLevel,
        track: this._track,
        agents: this._agents,
        activeAgentIndex: this._activeAgentIndex,
        vaultPath: this._context.globalState.get('kingcle_vaultPath') || '',
        vaultTag: this._context.globalState.get('kingcle_vaultTag') || '#kingcle-ai',
      });
    }, 300);
  }

  private _loadAgents(): Agent[] {
    const saved = this._context.globalState.get('kingcle_agents') as Agent[] | undefined;
    if (saved && saved.length >= 5) return saved;
    return Array.from({ length: 5 }, (_, i) => ({
      id: i, name: `에이전트 ${i + 1}`, role: '', icon: '🤖',
      systemPrompt: '', brainContent: '', brainOn: false,
    }));
  }

  private _saveAgents() {
    this._context.globalState.update('kingcle_agents', this._agents);
  }

  // 유료 부서 워크스페이스(전체 탭)를 연다. 코드 검증 후 또는 명령/버튼으로 호출.
  public openWorkspace() {
    if (!this._track) {
      vscode.window.showInformationMessage('먼저 비밀코드로 부서를 활성화해주세요.');
      return;
    }
    WorkspacePanel.createOrShow(this._context, this._track, this._agents);
  }


  private async _handleMessage(msg: { command: string; [key: string]: unknown }) {
    switch (msg.command) {
      case 'getModels': await this._handleGetModels(msg.engine as EngineType); break;
      case 'setEngine': this._llm.setEngine(msg.engine as EngineType); this._context.globalState.update('kingcle_engine', msg.engine); break;
      case 'setModel': this._llm.setModel(msg.model as string); this._context.globalState.update('kingcle_model', msg.model); break;
      case 'setContextLength': this._llm.setContextLength(msg.length as number); this._context.globalState.update('kingcle_contextLength', msg.length); break;
      case 'testConnection': await this._handleTestConnection(); break;
      case 'sendMessage': await this._handleChat(msg.text as string); break;
      case 'voiceToggle': void this._voice.toggle(); break;
      case 'selectAgent': this._activeAgentIndex = msg.index as number; break;
      case 'updateAgent':
        this._agents[msg.index as number] = { ...this._agents[msg.index as number], ...(msg.data as Partial<Agent>) };
        this._saveAgents();
        break;
      case 'applyTemplate': await this._handleApplyTemplate(msg.track as Track); break;
      case 'loadBrainPack': await this._handleLoadBrainPack(msg.agentIndex as number); break;
      case 'toggleBrain':
        this._agents[msg.agentIndex as number].brainOn = msg.enabled as boolean;
        this._saveAgents();
        break;
      case 'clearBrain':
        this._agents[msg.agentIndex as number].brainContent = '';
        this._agents[msg.agentIndex as number].brainOn = false;
        this._saveAgents();
        this._postStatus('브레인 초기화 완료');
        break;
      case 'clearHistory':
        this._chatHistories[this._activeAgentIndex] = [];
        this._postStatus('대화 기록 초기화');
        break;
      case 'verifyCode': await this._handleVerifyCode(msg.code as string); break;
      case 'openWorkspace': this.openWorkspace(); break;
      case 'logout':
        this._accessLevel = 'none';
        this._track = null;
        this._context.globalState.update('kingcle_accessLevel', 'none');
        this._context.globalState.update('kingcle_track', null);
        this._context.globalState.update('kingcle_expiresAt', null);
        this._view?.webview.postMessage({ command: 'accessChanged', level: 'none', track: null });
        break;
      case 'browseVaultPath': await this._handleBrowseVaultPath(); break;
      case 'setVaultTag': this._context.globalState.update('kingcle_vaultTag', msg.tag as string); break;
      case 'loadFromObsidianTag': await this._handleLoadFromObsidianTag(msg.agentIndex as number); break;
      case 'browseObsidianVault': await this._handleBrowseObsidianVault(msg.agentIndex as number); break;
      case 'webSearch': await this._handleWebSearch(msg.query as string); break;
      case 'toggleRelayMode':
        this._relayMode = msg.enabled as boolean;
        this._postStatus(this._relayMode ? '🔗 릴레이 모드 ON' : '릴레이 모드 OFF');
        break;
    }
  }

  private async _handleGetModels(engine: EngineType) {
    try {
      this._llm.setEngine(engine);
      this._postStatus('모델 목록 로딩 중...');
      const models = await this._llm.getModels();
      this._view?.webview.postMessage({ command: 'modelList', models });
      this._postStatus(`모델 ${models.length}개 로드 완료`);
    } catch {
      this._postStatus('Ollama / LM Studio 미연결 — ⚙️ 설정에서 엔진을 연결하세요');
    }
  }

  private async _handleTestConnection() {
    this._postStatus('연결 확인 중...');
    const ok = await this._llm.testConnection();
    this._postStatus(ok ? '✅ 연결 확인' : '❌ 연결 실패 — Ollama 또는 LM Studio 실행 중인지 확인하세요');
  }

  private _trimHistory(history: ChatMessage[], budgetChars: number): ChatMessage[] {
    let total = history.reduce((sum, m) => sum + m.content.length, 0);
    if (total <= budgetChars) return history;
    let start = 0;
    while (start < history.length - 1 && total > budgetChars) {
      total -= history[start].content.length;
      start++;
    }
    return history.slice(start);
  }

  private _needsSearch(text: string): { needed: boolean; query: string } {
    const forcePrefix = /^(검색|search)\s*:\s*/i;
    if (forcePrefix.test(text)) {
      return { needed: true, query: text.replace(forcePrefix, '').trim() };
    }
    const keywords = ['검색해', '찾아봐', '찾아줘', '알아봐', '최신', '요즘', '뉴스', '트렌드', '지금', '현재'];
    if (keywords.some(k => text.includes(k))) {
      return { needed: true, query: text };
    }
    return { needed: false, query: '' };
  }

  private async _handleChat(text: string) {
    const agent = this._agents[this._activeAgentIndex];
    const messages: ChatMessage[] = [];

    let systemContent = agent.systemPrompt || '';
    if (agent.brainOn && agent.brainContent) {
      systemContent += `\n\n<knowledge_base>\n아래 지식을 완전히 내면화하여 답변하세요. 지식에 없는 내용은 일반 지식으로 자연스럽게 보완하세요.\n\n${agent.brainContent}\n</knowledge_base>`;
    }

    // 온보딩 브리핑(회사 확정값) — 등록 시 전 직원 공통 주입 (워크스페이스 📋에서 관리)
    const onboarding = (this._context.globalState.get('kingcle_onboarding') as string) || '';
    if (onboarding.trim()) {
      systemContent += `\n\n<onboarding_brief>\n아래는 사용자가 등록한 온보딩 브리핑이다. 이 내용을 "온보딩 확정값"으로 사용한다.\n\n${onboarding}\n</onboarding_brief>`;
    }

    // 빌더 트랙: Manager G 브레인 공유
    if (this._track === 'builder' && this._activeAgentIndex !== 0) {
      const managerG = this._agents[0];
      if (managerG.brainOn && managerG.brainContent) {
        systemContent += `\n\n<shared_context>\n아래는 Manager G의 공유 컨텍스트입니다. 이 내용을 바탕으로 역할에 맞게 답변하세요.\n\n${managerG.brainContent}\n</shared_context>`;
      }
    }

    // 빌더 트랙: 릴레이 모드 — 이전 에이전트 마지막 응답 주입
    if (this._track === 'builder' && this._relayMode && this._lastAgentReply && this._activeAgentIndex !== 0) {
      systemContent += `\n\n<previous_agent_output>\n이전 에이전트가 작성한 내용입니다. 이를 바탕으로 이어서 작업하세요.\n\n${this._lastAgentReply}\n</previous_agent_output>`;
    }

    const { needed, query } = this._needsSearch(text);
    if (needed) {
      this._postStatus('🔍 검색 중...');
      const searchResult = await this._fetchSearch(query);
      if (searchResult) {
        systemContent += `\n\n아래는 웹 검색 결과입니다 (참고하여 답변하세요):\n${searchResult}`;
      }
    }

    if (systemContent.trim()) {
      messages.push({ role: 'system', content: systemContent });
    }

    if (!this._llm.getModel()) {
      this._view?.webview.postMessage({ command: 'error', message: '⚙️ 설정에서 AI 엔진과 모델을 먼저 선택해주세요' });
      return;
    }

    this._chatHistories[this._activeAgentIndex].push({ role: 'user', content: text });
    const historyBudget = this._llm.getContextLength() * 2;
    const trimmedHistory = this._trimHistory(this._chatHistories[this._activeAgentIndex], historyBudget);
    messages.push(...trimmedHistory);

    this._view?.webview.postMessage({ command: 'thinking', enabled: true });

    let fullReply = '';
    let streamStarted = false;
    const agentIcon = this._agents[this._activeAgentIndex].icon || '🤖';

    try {
      await this._llm.chatStream(messages, (chunk) => {
        if (!streamStarted) {
          streamStarted = true;
          this._view?.webview.postMessage({ command: 'thinking', enabled: false });
          this._view?.webview.postMessage({ command: 'streamStart', icon: agentIcon });
        }
        fullReply += chunk;
        this._view?.webview.postMessage({ command: 'streamChunk', text: chunk });
      });
      this._chatHistories[this._activeAgentIndex].push({ role: 'assistant', content: fullReply });
      if (this._track === 'builder') { this._lastAgentReply = fullReply; }
      this._view?.webview.postMessage({ command: 'streamEnd' });
    } catch (e) {
      this._view?.webview.postMessage({ command: 'thinking', enabled: false });
      this._view?.webview.postMessage({ command: 'streamEnd' });
      this._view?.webview.postMessage({ command: 'error', message: this._interpretError(e as Error) });
    }
  }

  private _interpretError(e: Error): string {
    const m = e.message.toLowerCase();
    if (m.includes('econnrefused') || m.includes('fetch failed') || m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network')) {
      return '⚠️ AI 엔진에 연결할 수 없습니다\n• Ollama: 터미널에서 ollama serve 확인\n• LM Studio: 앱 실행 후 ▶ 서버 시작 확인\n• ⚙️ 설정 → [연결 확인]';
    }
    if (m.includes('aborted') || m.includes('abort') || m.includes('timeout') || m.includes('timed out')) {
      return '⚠️ 응답 중단 (컨텍스트 과부하 또는 모델 불안정)\n• 🗑️ 대화 기록 초기화 후 재시도\n• ⚙️ 컨텍스트 길이를 512~1024로 줄이기\n• 더 안정적인 모델: llama3.2, mistral';
    }
    if (m.includes('context') || m.includes('token')) {
      return '⚠️ 컨텍스트 초과\n• 🗑️ 대화 기록 초기화\n• ⚙️ 컨텍스트 길이를 1024 이하로';
    }
    if (m.includes('404')) {
      return '⚠️ 모델을 찾을 수 없음\n• 터미널: ollama pull llama3.2';
    }
    return `⚠️ 오류: ${e.message}\n⚙️ 설정에서 엔진 연결을 다시 확인해주세요.`;
  }

  private async _handleLoadBrainPack(agentIndex: number) {
    const files = await vscode.window.showOpenDialog({
      canSelectFiles: true, canSelectMany: true,
      filters: { 'Markdown': ['md', 'txt'] }, title: '브레인팩 파일 선택'
    });
    if (!files || files.length === 0) return;

    let combined = '';
    for (const file of files) {
      const content = fs.readFileSync(file.fsPath, 'utf-8');
      combined += `\n\n## ${path.basename(file.fsPath)}\n${content}`;
    }
    this._agents[agentIndex].brainContent = combined;
    this._saveAgents();
    this._view?.webview.postMessage({
      command: 'brainLoaded', agentIndex,
      fileCount: files.length, size: Math.round(combined.length / 1000),
      content: combined,
    });
    this._postStatus(`✅ 브레인팩 ${files.length}개 파일 주입 완료`);
  }

  private async _handleApplyTemplate(track: Track) {
    // 껍데기(id·name·role·icon)는 로컬 보유, 브레인팩 본문(systemPrompt)은 서버 발급
    const shells = track === 'standard'     ? STANDARD_TEMPLATES
                 : track === 'parent'       ? PARENT_TEMPLATES
                 : track === 'expert'       ? EXPERT_TEMPLATES
                 : track === 'builder'      ? BUILDER_TEMPLATES
                 : track === 'marketing'    ? MARKETING_TEMPLATES
                 : track === 'coaching'     ? COACHING_TEMPLATES
                 : ENTREPRENEUR_TEMPLATES;
    const label = track === 'standard' ? '업무형' : track === 'parent' ? '부모용'
                : track === 'expert' ? '전문가형' : track === 'builder' ? '빌더형'
                : track === 'marketing' ? '마케팅부' : track === 'coaching' ? '코칭부' : '창업형';

    // 서버에서 브레인팩(systemPrompt) 발급받아 껍데기에 병합
    const prompts = await this._fetchBrainPack(track);
    if (prompts) {
      this._agents = shells.map(s => ({ ...s, systemPrompt: prompts[s.id] ?? '', brainContent: '', brainOn: false }));
      this._saveAgents();
      this._view?.webview.postMessage({ command: 'agentsUpdated', agents: this._agents });
      this._postStatus(`✅ ${label} 브레인팩 적용 완료`);
      return;
    }

    // 오프라인/발급 실패 — 이미 systemPrompt가 채워진 캐시가 있으면 유지, 없으면 안내
    const cachedReady = this._agents.length === shells.length && this._agents.some(a => a.systemPrompt);
    if (cachedReady) {
      this._postStatus(`⚠️ 서버 연결 실패 — 캐시된 ${label} 브레인팩으로 동작합니다.`);
    } else {
      this._agents = shells.map(s => ({ ...s, brainContent: '', brainOn: false }));
      this._saveAgents();
      this._view?.webview.postMessage({ command: 'agentsUpdated', agents: this._agents });
      this._postStatus(`⚠️ 브레인팩을 받지 못했습니다. 인터넷 연결 후 다시 인증해주세요.`);
    }
  }

  // 서버에서 트랙 브레인팩을 받아 { agentId: systemPrompt } 맵으로 반환. 실패 시 null.
  private async _fetchBrainPack(track: Track): Promise<Record<number, string> | null> {
    const token = this._context.globalState.get('kingcle_token') as string | null;
    if (!token) return null;
    try {
      const res = await fetch(`${getApiBase()}/api/kingcle/brainpack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      if (!res.ok) return null;
      const data = await res.json() as { success?: boolean; track?: string; agents?: Array<{ id: number; systemPrompt: string }> };
      if (!data.success || data.track !== track || !Array.isArray(data.agents)) return null;
      const map: Record<number, string> = {};
      for (const a of data.agents) map[a.id] = a.systemPrompt;
      return map;
    } catch {
      return null;
    }
  }

  private async _handleVerifyCode(code: string) {
    const normalized = code.trim().toUpperCase();

    // 무료 체험 코드 — 로컬 처리 (Supabase 불필요)
    if (normalized === FREE_CODE) {
      this._accessLevel = 'test';
      this._track = null;
      this._context.globalState.update('kingcle_accessLevel', 'test');
      this._context.globalState.update('kingcle_track', null);
      this._context.globalState.update('kingcle_expiresAt', null);
      this._view?.webview.postMessage({ command: 'codeResult', success: true, level: 'test', track: null });
      return;
    }

    // 유료 라이선스 키 — 킹클 서버 검증 (만료+seat 한도+머신 바인딩, service_role 처리)
    this._view?.webview.postMessage({ command: 'verifying', enabled: true });
    try {
      const res = await fetch(`${getApiBase()}/api/kingcle/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: normalized, machineId: vscode.env.machineId }),
      });
      const data = await res.json() as {
        success?: boolean; message?: string; error?: string;
        level?: string; track?: string | null; expiresAt?: string | null;
        token?: string; tokenExp?: number;
      };

      if (!res.ok || !data.success) {
        this._view?.webview.postMessage({ command: 'codeResult', success: false, message: data.error || '유효하지 않은 코드입니다' });
        return;
      }

      this._accessLevel = (data.level as AccessLevel) || 'student';
      this._track = (data.track as Track | null) ?? null;
      this._context.globalState.update('kingcle_accessLevel', this._accessLevel);
      this._context.globalState.update('kingcle_track', this._track);
      this._context.globalState.update('kingcle_expiresAt', data.expiresAt || null);
      // 서명 엔타이틀먼트 토큰 캐시 (브레인팩 발급 증표 + 오프라인 일부 허용)
      this._context.globalState.update('kingcle_token', data.token || null);
      this._context.globalState.update('kingcle_tokenExp', data.tokenExp || null);

      if (this._track) {
        await this._handleApplyTemplate(this._track);
        // 카멜레온 변신 — 전체 에디터 탭 워크스페이스로 부서 열기
        WorkspacePanel.createOrShow(this._context, this._track, this._agents);
      }

      this._view?.webview.postMessage({
        command: 'codeResult', success: true,
        level: this._accessLevel, track: this._track,
      });

      if (this._track) {
        const greetingText = GSTAR_GREETINGS[this._track];
        setTimeout(() => this._view?.webview.postMessage({ command: 'autoGreeting', text: greetingText }), 800);
      }
    } catch {
      this._view?.webview.postMessage({ command: 'codeResult', success: false, message: '연결 오류. 인터넷 연결을 확인하세요.' });
    } finally {
      this._view?.webview.postMessage({ command: 'verifying', enabled: false });
    }
  }

  private async _handleBrowseVaultPath() {
    const folders = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true,
      title: '옵시디언 볼트 폴더 선택',
    });
    if (!folders || folders.length === 0) return;
    const vPath = folders[0].fsPath;
    this._context.globalState.update('kingcle_vaultPath', vPath);
    this._view?.webview.postMessage({ command: 'vaultPathSet', path: vPath });
    this._postStatus(`✅ 볼트 경로 설정 완료`);
  }

  private async _handleLoadFromObsidianTag(agentIndex: number) {
    const vaultPath = this._context.globalState.get('kingcle_vaultPath') as string;
    const vaultTag  = (this._context.globalState.get('kingcle_vaultTag') as string) || '#kingcle-ai';
    if (!vaultPath || !fs.existsSync(vaultPath)) {
      this._view?.webview.postMessage({ command: 'error', message: '볼트 경로가 없습니다. ⚙️ 설정에서 먼저 지정해주세요.' });
      return;
    }
    const tagged: string[] = [];
    const scan = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          scan(path.join(dir, entry.name));
        } else if (entry.name.endsWith('.md') || entry.name.endsWith('.txt')) {
          const fp = path.join(dir, entry.name);
          try {
            if (fs.readFileSync(fp, 'utf-8').includes(vaultTag)) tagged.push(fp);
          } catch { /* skip unreadable files */ }
        }
      }
    };
    scan(vaultPath);
    if (tagged.length === 0) {
      this._postStatus(`⚠️ ${vaultTag} 태그가 달린 노트 없음`);
      return;
    }
    let combined = '';
    for (const fp of tagged) {
      combined += `\n\n## ${path.basename(fp)}\n${fs.readFileSync(fp, 'utf-8')}`;
    }
    this._agents[agentIndex].brainContent = combined;
    this._agents[agentIndex].brainOn = true;
    this._saveAgents();
    this._view?.webview.postMessage({
      command: 'brainLoaded', agentIndex,
      fileCount: tagged.length, size: Math.round(combined.length / 1000), content: combined,
    });
    this._postStatus(`✅ ${vaultTag} 태그 노트 ${tagged.length}개 주입 완료`);
  }

  private async _handleBrowseObsidianVault(agentIndex: number) {
    const vaultPath = this._context.globalState.get('kingcle_vaultPath') as string;
    const files = await vscode.window.showOpenDialog({
      canSelectFiles: true, canSelectMany: true,
      filters: { 'Markdown': ['md', 'txt'] }, title: '옵시디언 노트 선택',
      defaultUri: vaultPath ? vscode.Uri.file(vaultPath) : undefined,
    });
    if (!files || files.length === 0) return;
    let combined = '';
    for (const file of files) {
      combined += `\n\n## ${path.basename(file.fsPath)}\n${fs.readFileSync(file.fsPath, 'utf-8')}`;
    }
    this._agents[agentIndex].brainContent = combined;
    this._agents[agentIndex].brainOn = true;
    this._saveAgents();
    this._view?.webview.postMessage({
      command: 'brainLoaded', agentIndex,
      fileCount: files.length, size: Math.round(combined.length / 1000), content: combined,
    });
    this._postStatus(`✅ 옵시디언 노트 ${files.length}개 주입 완료`);
  }

  private async _fetchSearch(query: string): Promise<string> {
    try {
      const res = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&skip_disambig=1`);
      const data = await res.json() as { AbstractText: string; AbstractURL: string; RelatedTopics: Array<{ Text: string }> };
      if (data.AbstractText) {
        return `${data.AbstractText}${data.AbstractURL ? `\n출처: ${data.AbstractURL}` : ''}`;
      }
      if (data.RelatedTopics?.length) {
        return data.RelatedTopics.slice(0, 5).filter(t => t.Text).map(t => t.Text).join('\n');
      }
      return '';
    } catch {
      return '';
    }
  }

  private async _handleWebSearch(query: string) {
    const result = await this._fetchSearch(query);
    this._view?.webview.postMessage({
      command: 'searchResult',
      result: result || '검색 결과를 찾을 수 없습니다.',
    });
  }

  private _postStatus(message: string) {
    this._view?.webview.postMessage({ command: 'status', message });
  }

  private _getHtml(): string {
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
  background: #0a0a0f; color: #e8e8e8;
  height: 100vh; display: flex; flex-direction: column; overflow: hidden;
}

/* ─── 헤더 ─── */
.header {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 12px; background: #0f0f17; border-bottom: 1px solid #1a1a2a;
  flex-shrink: 0; position: relative; z-index: 10;
}
.logo { font-size: 14px; font-weight: 800; color: #fff; white-space: nowrap; letter-spacing: -0.3px; }
.logo span { color: #a78bfa; text-shadow: 0 0 14px #7c6af799; }

.model-selector { position: relative; }
.model-btn {
  display: flex; align-items: center; gap: 5px;
  background: #161625; border: 1px solid #2a2a3e; border-radius: 7px;
  padding: 5px 10px; color: #ccc; font-size: 12px; cursor: pointer;
  transition: all 0.15s; white-space: nowrap; max-width: 130px;
}
.model-btn:hover { border-color: #7c6af755; color: #fff; }
.model-btn-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.model-chevron { font-size: 8px; color: #555; flex-shrink: 0; }
.model-dropdown {
  position: absolute; top: calc(100% + 4px); left: 0; min-width: 170px;
  background: #13131f; border: 1px solid #2a2a3e; border-radius: 10px;
  overflow: hidden; display: none; z-index: 200;
  box-shadow: 0 10px 30px rgba(0,0,0,0.6);
}
.model-dropdown.open { display: block; }
.model-opt {
  padding: 9px 14px; font-size: 12px; color: #bbb; cursor: pointer; transition: all 0.1s;
  display: flex; align-items: center; justify-content: space-between;
}
.model-opt:hover { background: #7c6af718; color: #fff; }
.model-opt.active { color: #7c6af7; }
.model-opt-size { font-size: 10px; color: #444; }
.model-empty { padding: 12px 14px; font-size: 12px; color: #444; text-align: center; }

/* ─── 헤더 툴 버튼 ─── */
.header-tools { display: flex; align-items: center; gap: 4px; margin-left: auto; }
.tool-btn {
  width: 30px; height: 30px; border-radius: 7px; border: 1px solid #2a2a3e;
  background: #161625; color: #666; font-size: 14px; cursor: pointer;
  display: flex; align-items: center; justify-content: center; transition: all 0.15s;
}
.tool-btn:hover { border-color: #7c6af755; color: #ccc; background: #7c6af710; }
.tool-btn.active { border-color: #7c6af7; color: #a78bfa; background: #7c6af720; box-shadow: 0 0 12px #7c6af740; }
.lock-btn {
  display: flex; align-items: center; gap: 5px;
  padding: 4px 10px; border-radius: 20px; border: 1px solid #2a2a3e;
  background: #161625; color: #555; font-size: 11px; font-weight: 600;
  cursor: pointer; transition: all 0.15s; white-space: nowrap;
}
.lock-btn:hover { border-color: #7c6af755; color: #aaa; }
.lock-btn.unlocked { border-color: #7c6af766; background: #7c6af718; color: #a78bfa; box-shadow: 0 0 10px #7c6af730; text-shadow: 0 0 8px #7c6af799; }

/* ─── 팝업 메뉴 ─── */
.popup-wrap {
  position: fixed; inset: 0; z-index: 50; pointer-events: none;
}
.popup-wrap.open { pointer-events: auto; }
.popup-bg { position: absolute; inset: 0; }
.popup-menu {
  position: absolute; top: 46px; right: 12px; width: 270px;
  background: #13131f; border: 1px solid #2a2a3e; border-radius: 12px;
  overflow: hidden; box-shadow: 0 14px 40px rgba(0,0,0,0.7);
  animation: popIn 0.15s ease; display: none;
}
.popup-wrap.open .popup-menu { display: block; }
@keyframes popIn {
  from { opacity: 0; transform: translateY(-6px) scale(0.97); }
  to   { opacity: 1; transform: translateY(0)  scale(1); }
}
.popup-head {
  padding: 11px 15px; font-size: 11px; font-weight: 600; color: #666;
  border-bottom: 1px solid #1e1e2a; letter-spacing: 0.5px; text-transform: uppercase;
}
.popup-item {
  display: flex; align-items: flex-start; gap: 11px;
  padding: 10px 15px; cursor: pointer; transition: background 0.1s;
  border-bottom: 1px solid #18182a;
}
.popup-item:last-child { border-bottom: none; }
.popup-item:hover { background: #7c6af710; }
.pi-icon { font-size: 15px; margin-top: 1px; flex-shrink: 0; }
.pi-title { font-size: 13px; color: #e8e8e8; font-weight: 500; line-height: 1.3; }
.pi-sub { font-size: 11px; color: #666; margin-top: 2px; line-height: 1.4; }
.pi-badge {
  margin-left: auto; font-size: 10px; padding: 2px 7px; border-radius: 10px;
  background: #7c6af720; color: #7c6af7; border: 1px solid #7c6af730; flex-shrink: 0;
}

/* 에이전트 그리드 */
.agent-grid {
  display: grid; grid-template-columns: 1fr 1fr; gap: 7px; padding: 12px;
}
.agent-card-mini {
  background: #1a1a2a; border: 1px solid #2a2a3e; border-radius: 9px;
  padding: 10px 8px; cursor: pointer; transition: all 0.15s; text-align: center;
}
.agent-card-mini:hover { border-color: #7c6af755; background: #7c6af710; }
.agent-card-mini.active { border-color: #a78bfa; background: #7c6af718; box-shadow: 0 0 12px #7c6af730; }
.acm-icon { font-size: 20px; display: block; margin-bottom: 4px; }
.acm-name { font-size: 10px; color: #999; line-height: 1.3; }
.agent-card-mini.active .acm-name { color: #a78bfa; text-shadow: 0 0 6px #7c6af799; }
.agent-locked-msg {
  padding: 14px; text-align: center;
}
.agent-locked-inner {
  background: #0f0f1a; border: 1px dashed #2a2a3e; border-radius: 9px; padding: 16px;
}
.agent-locked-inner p { font-size: 12px; color: #444; margin-bottom: 10px; line-height: 1.6; }
.agent-unlock-btn {
  background: #7c6af7; border: none; color: #fff; padding: 7px 18px;
  border-radius: 7px; cursor: pointer; font-size: 12px; font-weight: 600;
}

/* ─── 채팅 영역 ─── */
.chat-area {
  flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px;
}
.chat-area::-webkit-scrollbar { width: 3px; }
.chat-area::-webkit-scrollbar-thumb { background: #2a2a3e; border-radius: 2px; }

/* 웰컴 카드 */
.welcome-card {
  background: #111120; border: 1px solid #2a2a3e; border-radius: 14px;
  padding: 22px 20px; position: relative; margin-bottom: 4px;
}
.welcome-dismiss {
  position: absolute; top: 12px; right: 14px;
  background: none; border: none; color: #333; cursor: pointer; font-size: 18px; line-height: 1;
}
.welcome-dismiss:hover { color: #666; }
.welcome-badge {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 10px; color: #a78bfa; border: 1px solid #7c6af755;
  background: #7c6af718; padding: 3px 10px; border-radius: 20px;
  margin-bottom: 12px; letter-spacing: 0.8px; font-weight: 700;
  box-shadow: 0 0 12px #7c6af725; text-shadow: 0 0 8px #7c6af799;
}
.welcome-title {
  font-size: 20px; font-weight: 800; color: #fff; margin-bottom: 7px; line-height: 1.2;
}
.welcome-title span { color: #a78bfa; text-shadow: 0 0 18px #7c6af777; }
.welcome-sub { font-size: 12px; color: #777; line-height: 1.75; margin-bottom: 16px; }
.setup-steps { display: flex; flex-direction: column; gap: 7px; }
.setup-step {
  background: #0d0d1a; border: 1px solid #1e1e2a; border-radius: 9px;
  padding: 10px 13px; display: flex; align-items: center; gap: 10px;
  cursor: pointer; transition: all 0.15s;
}
.setup-step:hover { border-color: #7c6af744; background: #7c6af708; }
.step-icon { font-size: 17px; flex-shrink: 0; }
.step-title { font-size: 12px; color: #ddd; font-weight: 500; }
.step-sub { font-size: 11px; color: #666; margin-top: 2px; }
.step-arrow { margin-left: auto; color: #7c6af755; font-size: 14px; }

/* 메시지 */
.message { display: flex; gap: 8px; max-width: 88%; animation: fadeIn 0.2s ease; }
@keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.message.user { align-self: flex-end; flex-direction: row-reverse; }
.message.assistant { align-self: flex-start; }
.avatar {
  width: 26px; height: 26px; border-radius: 7px; flex-shrink: 0; margin-top: 2px;
  display: flex; align-items: center; justify-content: center; font-size: 13px;
}
.message.user .avatar { background: #7c6af720; }
.message.assistant .avatar { background: #1e1e2e; }
.bubble {
  padding: 9px 13px; border-radius: 11px; font-size: 13px; line-height: 1.65;
  white-space: pre-wrap; word-break: break-word;
}
.message.user .bubble { background: #7c6af7; color: #fff; border-bottom-right-radius: 3px; }
.message.assistant .bubble {
  background: #1a1a2a; color: #e0e0e0; border: 1px solid #2a2a3e; border-bottom-left-radius: 3px;
}
.thinking {
  display: flex; gap: 4px; align-items: center; padding: 9px 13px;
  background: #1a1a2a; border: 1px solid #2a2a3e; border-radius: 11px; border-bottom-left-radius: 3px;
}
.dot { width: 5px; height: 5px; background: #7c6af7; border-radius: 50%; animation: bounce 1.2s infinite; }
.dot:nth-child(2) { animation-delay: 0.2s; }
.dot:nth-child(3) { animation-delay: 0.4s; }
@keyframes bounce { 0%,60%,100% { transform: translateY(0); } 30% { transform: translateY(-5px); } }

/* ─── 입력 영역 ─── */
.input-area { padding: 9px 12px 10px; background: #0f0f17; border-top: 1px solid #1a1a2a; flex-shrink: 0; position: relative; z-index: 60; }
.agent-bar {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 7px;
}
.agent-label { font-size: 11px; color: #555; display: flex; align-items: center; gap: 5px; }
.agent-name-badge { color: #a78bfa; font-weight: 600; text-shadow: 0 0 8px #7c6af766; }
.brain-on-tag {
  font-size: 10px; color: #a78bfa; background: #7c6af720; border: 1px solid #7c6af744;
  padding: 1px 7px; border-radius: 10px; box-shadow: 0 0 8px #7c6af730;
  text-shadow: 0 0 6px #7c6af799;
}
.clear-chat-btn {
  background: none; border: none; color: #2a2a4a; cursor: pointer; font-size: 11px;
  padding: 2px 6px; border-radius: 4px; transition: all 0.15s;
}
.clear-chat-btn:hover { color: #666; background: #1a1a2a; }
.input-row { display: flex; gap: 7px; align-items: flex-end; }
.input-box {
  flex: 1; background: #1a1a2a; border: 1px solid #2a2a3e; border-radius: 9px;
  padding: 9px 12px; color: #e8e8e8; font-size: 13px; resize: none; outline: none;
  min-height: 40px; max-height: 110px; font-family: inherit; line-height: 1.5;
  transition: border-color 0.15s;
}
.input-box:focus { border-color: #7c6af744; }
.input-box::placeholder { color: #4a4a6a; }
.send-btn {
  background: #7c6af7; border: none; color: #fff; width: 40px; height: 40px;
  border-radius: 9px; cursor: pointer; font-size: 16px; display: flex;
  align-items: center; justify-content: center; transition: background 0.15s; flex-shrink: 0;
}
.send-btn:hover { background: #6a5ae0; box-shadow: 0 0 20px #7c6af755; }
.send-btn:disabled { background: #2a2a3e; cursor: not-allowed; }

/* ─── 상태바 ─── */
.status-bar {
  padding: 3px 12px; font-size: 10px; color: #444; background: #0a0a0f;
  border-top: 1px solid #0f0f1a; flex-shrink: 0; min-height: 20px;
  transition: color 0.3s; letter-spacing: 0.2px;
}
.status-bar.active { color: #a78bfa; text-shadow: 0 0 8px #7c6af766; }

/* ─── 잠금 화면 (드라마틱) ─── */
.lock-overlay {
  position: fixed; inset: 0; z-index: 300; display: none;
  align-items: center; justify-content: center;
  background: rgba(4,4,10,0.96);
}
.lock-overlay.open { display: flex; }
.lock-frame {
  width: 92%; max-width: 320px; position: relative;
  animation: lockIn 0.28s cubic-bezier(0.34,1.56,0.64,1);
}
@keyframes lockIn { from { opacity: 0; transform: scale(0.88); } to { opacity: 1; transform: scale(1); } }

/* 겹겹이 네온 테두리 */
.lock-frame::before {
  content: ''; position: absolute; inset: -3px; border-radius: 22px;
  border: 1px solid #7c6af730; pointer-events: none;
}
.lock-frame::after {
  content: ''; position: absolute; inset: -7px; border-radius: 26px;
  border: 1px solid #7c6af715; pointer-events: none;
}
.lock-inner {
  background: #0c0c18; border: 1px solid #7c6af766; border-radius: 18px;
  padding: 28px 24px; text-align: center; position: relative;
  box-shadow: 0 0 60px #7c6af728, 0 0 120px #7c6af710, inset 0 0 40px #7c6af708;
}
.lock-os {
  font-size: 10px; letter-spacing: 2.5px; color: #7c6af799;
  font-family: monospace; margin-bottom: 20px; text-transform: uppercase;
  text-shadow: 0 0 10px #7c6af766;
}
.lock-icon-box {
  width: 54px; height: 54px; border-radius: 14px;
  background: #7c6af722; border: 1px solid #7c6af755;
  display: flex; align-items: center; justify-content: center;
  font-size: 24px; margin: 0 auto 18px;
  box-shadow: 0 0 30px #7c6af740, 0 0 60px #7c6af720;
}
.lock-badge {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 10px; color: #a78bfa; border: 1px solid #7c6af755;
  background: #7c6af718; padding: 3px 12px; border-radius: 20px;
  margin-bottom: 14px; letter-spacing: 1.5px; font-family: monospace;
  box-shadow: 0 0 14px #7c6af730; text-shadow: 0 0 10px #7c6af7aa;
}
.lock-title {
  font-size: 18px; font-weight: 800; color: #fff; margin-bottom: 7px;
  letter-spacing: -0.2px; text-shadow: 0 0 20px #7c6af744;
}
.lock-sub { font-size: 12px; color: #888; margin-bottom: 22px; line-height: 1.65; }

/* 4자리 개별 입력 박스 */
.code-boxes {
  display: flex; gap: 8px; justify-content: center; margin-bottom: 8px;
}
.code-box {
  width: 52px; height: 56px; text-align: center;
  background: #13131f; border: 1px solid #2a2a3e; border-radius: 10px;
  color: #fff; font-size: 22px; font-weight: 700; font-family: monospace;
  outline: none; transition: all 0.2s; caret-color: #7c6af7;
}
.code-box:focus {
  border-color: #a78bfa; background: #0f0f1e;
  box-shadow: 0 0 0 2px #7c6af730, 0 0 20px #7c6af740;
}
.code-box.filled {
  border-color: #a78bfa; color: #a78bfa;
  text-shadow: 0 0 12px #7c6af7cc;
  box-shadow: 0 0 16px #7c6af744;
}

.lock-status {
  font-size: 10px; letter-spacing: 2px; color: #7c6af7aa;
  font-family: monospace; margin-bottom: 4px; min-height: 16px; transition: color 0.3s;
  text-shadow: 0 0 8px #7c6af766;
}
.lock-error { font-size: 12px; color: #ff6b6b; min-height: 18px; margin-bottom: 14px; }
.lock-btns { display: flex; gap: 8px; margin-bottom: 16px; }
.lock-cancel {
  flex: 1; padding: 11px; background: #161625; border: 1px solid #2a2a3e; color: #555;
  border-radius: 9px; cursor: pointer; font-size: 11px; font-family: monospace;
  letter-spacing: 0.5px; transition: all 0.15s;
}
.lock-cancel:hover { border-color: #555; color: #aaa; }
.lock-unlock {
  flex: 2; padding: 11px; background: #7c6af7; border: none; color: #fff;
  border-radius: 9px; cursor: pointer; font-size: 13px; font-weight: 700;
  letter-spacing: 1px; font-family: monospace; transition: all 0.2s;
  box-shadow: 0 0 20px #7c6af740;
  text-shadow: 0 0 10px rgba(255,255,255,0.5);
}
.lock-unlock:hover { background: #6a5ae0; box-shadow: 0 0 40px #7c6af766, 0 0 80px #7c6af720; }
.lock-unlock:disabled { background: #2a2a3e; cursor: not-allowed; box-shadow: none; text-shadow: none; }
.code-pill {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; margin: 0 2px;
  background: #7c6af722; border: 1px solid #7c6af766; border-radius: 6px;
  font-family: monospace; font-size: 14px; font-weight: 900; color: #a78bfa;
  text-shadow: 0 0 8px #7c6af7cc; box-shadow: 0 0 8px #7c6af730;
  vertical-align: middle;
}
.settings-section {
  padding: 12px 15px; border-bottom: 1px solid #18182a;
  display: flex; flex-direction: column; gap: 8px;
}
.settings-label {
  font-size: 11px; color: #666; letter-spacing: 0.4px; margin-bottom: 2px;
}
.engine-pill {
  flex: 1; padding: 8px 6px; background: #1a1a2a; border: 1px solid #2a2a3e;
  border-radius: 8px; color: #888; font-size: 12px; cursor: pointer;
  transition: all 0.15s; text-align: center;
}
.engine-pill:hover { border-color: #7c6af755; color: #ccc; }
.engine-pill.active { border-color: #a78bfa; color: #a78bfa; background: #7c6af718; box-shadow: 0 0 10px #7c6af730; }
.engine-port { font-size: 10px; color: #444; display: block; margin-top: 2px; font-family: monospace; }
.engine-pill.active .engine-port { color: #7c6af799; }
.connect-test-btn {
  width: 100%; padding: 8px; background: none; border: 1px solid #2a2a3e;
  border-radius: 7px; color: #666; font-size: 12px; cursor: pointer; transition: all 0.15s;
}
.connect-test-btn:hover { border-color: #7c6af755; color: #a78bfa; background: #7c6af710; }
.model-select-inner {
  width: 100%; background: #1a1a2a; border: 1px solid #2a2a3e; color: #ddd;
  padding: 8px 10px; border-radius: 8px; font-size: 12px; outline: none; cursor: pointer;
}
.model-select-inner:focus { border-color: #7c6af755; }
/* ─── 가이드 카드 ─── */
.guide-card {
  background: #111120; border: 1px solid #7c6af733; border-radius: 12px;
  padding: 16px 18px; position: relative; animation: fadeIn 0.3s ease; margin: 2px 0;
  box-shadow: 0 0 20px #7c6af710;
}
.guide-close {
  position: absolute; top: 10px; right: 12px;
  background: none; border: none; color: #333; cursor: pointer; font-size: 16px; line-height: 1;
}
.guide-close:hover { color: #777; }
.guide-icon { font-size: 22px; margin-bottom: 8px; }
.guide-title { font-size: 13px; font-weight: 700; color: #fff; margin-bottom: 6px; text-shadow: 0 0 10px #7c6af744; }
.guide-body { font-size: 12px; color: #777; line-height: 1.75; margin-bottom: 14px; }
.guide-body b { color: #ccc; font-weight: 600; }
.guide-btn {
  background: #7c6af7; border: none; color: #fff; padding: 9px 18px;
  border-radius: 8px; cursor: pointer; font-size: 12px; font-weight: 600;
  transition: all 0.2s; box-shadow: 0 0 14px #7c6af740;
}
.guide-btn:hover { background: #6a5ae0; box-shadow: 0 0 24px #7c6af760; }

/* ─── 피처 투어 ─── */
.feature-tour {
  background: #111120; border: 1px solid #7c6af733; border-radius: 12px;
  padding: 16px; animation: fadeIn 0.3s ease; box-shadow: 0 0 20px #7c6af710;
}
.tour-title { font-size: 13px; font-weight: 700; color: #fff; margin-bottom: 12px; text-shadow: 0 0 10px #7c6af744; }
.tour-item {
  background: #0d0d1a; border: 1px solid #1e1e2a; border-radius: 9px;
  padding: 10px 13px; margin-bottom: 7px; cursor: pointer; transition: all 0.15s;
  display: flex; align-items: center; gap: 10px;
}
.tour-item:last-child { margin-bottom: 0; }
.tour-item:hover { border-color: #7c6af755; background: #7c6af70a; box-shadow: 0 0 10px #7c6af718; }
.tour-icon { font-size: 17px; flex-shrink: 0; }
.tour-item-title { font-size: 12px; color: #ddd; font-weight: 600; }
.tour-item-sub { font-size: 11px; color: #555; margin-top: 2px; line-height: 1.4; }
.tour-arrow { margin-left: auto; color: #7c6af755; font-size: 14px; }

.free-trial-btn {
  width: 100%; padding: 10px; background: #7c6af710; border: 1px solid #7c6af755;
  border-radius: 9px; color: #a78bfa; font-size: 12px; cursor: pointer;
  transition: all 0.2s; letter-spacing: 0.3px;
  box-shadow: 0 0 14px #7c6af720; text-shadow: 0 0 8px #7c6af799;
}
.free-trial-btn:hover { background: #7c6af720; border-color: #a78bfa; box-shadow: 0 0 24px #7c6af740; }
${VOICE_CSS}
</style>
</head>
<body>

<!-- 헤더 -->
<div class="header">
  <div class="logo">킹클 <span>AI</span></div>

  <div class="model-selector" id="modelSelector">
    <button class="model-btn" onclick="toggleModelDrop()">
      <span class="model-btn-text" id="modelBtnText">모델 선택</span>
      <span class="model-chevron">▾</span>
    </button>
    <div class="model-dropdown" id="modelDrop"></div>
  </div>

  <div class="header-tools">
    <button class="tool-btn" id="btnBrain"    onclick="togglePopup('brain')"    title="브레인 관리">🧠</button>
    <button class="tool-btn" id="btnAgents"   onclick="togglePopup('agents')"   title="에이전트">🤖</button>
    <button class="tool-btn" id="btnSettings" onclick="togglePopup('settings')" title="설정">⚙️</button>
    <button class="tool-btn" id="btnRelay" onclick="toggleRelay()" title="릴레이 모드" style="display:none">🔗</button>
    <div class="lock-btn" id="lockBadge" onclick="openLock()">🔒 코드 입력</div>
  </div>
</div>

<!-- ─── 팝업: 브레인 ─── -->
<div class="popup-wrap" id="popBrain">
  <div class="popup-bg" onclick="closePopups()"></div>
  <div class="popup-menu">
    <div class="popup-head">🧠 브레인 관리</div>
    <div class="popup-item" onclick="loadBrainPack(); closePopups()">
      <span class="pi-icon">📂</span>
      <div><div class="pi-title">브레인팩 불러오기</div><div class="pi-sub" id="brainSubText">지식 파일 (.md / .txt) 주입</div></div>
    </div>
    <div class="popup-item" id="brainToggleItem" onclick="toggleBrain()">
      <span class="pi-icon">⚡</span>
      <div>
        <div class="pi-title" id="brainToggleTitle">브레인 사용 OFF</div>
        <div class="pi-sub">ON: 대화에 지식 반영 / OFF: 대화만, 파일은 유지</div>
      </div>
    </div>
    <div class="popup-item" onclick="loadFromObsidianTag(); closePopups()">
      <span class="pi-icon">🏷️</span>
      <div>
        <div class="pi-title">태그 자동 수집</div>
        <div class="pi-sub" id="vaultTagSubText">#kingcle-ai 달린 노트 모두 주입</div>
      </div>
    </div>
    <div class="popup-item" onclick="browseObsidianVault(); closePopups()">
      <span class="pi-icon">📔</span>
      <div>
        <div class="pi-title">볼트에서 노트 선택</div>
        <div class="pi-sub">옵시디언 노트 직접 골라서 주입</div>
      </div>
    </div>
    <div class="popup-item" onclick="clearBrain(); closePopups()">
      <span class="pi-icon">🗑️</span>
      <div>
        <div class="pi-title">브레인 초기화</div>
        <div class="pi-sub">주입된 지식 파일 완전 삭제 (OFF와 다름)</div>
      </div>
    </div>
  </div>
</div>

<!-- ─── 팝업: 에이전트 ─── -->
<div class="popup-wrap" id="popAgents">
  <div class="popup-bg" onclick="closePopups()"></div>
  <div class="popup-menu">
    <div class="popup-head">🤖 에이전트 선택</div>
    <div class="agent-grid" id="agentGrid"></div>
    <div class="agent-locked-msg" id="agentLockedMsg" style="display:none">
      <div class="agent-locked-inner">
        <p>코드를 입력하면<br>에이전트를 설정하고<br>나만의 AI 팀을 만들 수 있습니다</p>
        <button class="agent-unlock-btn" onclick="openLock(); closePopups()">코드 입력하기</button>
      </div>
    </div>
  </div>
</div>

<!-- ─── 팝업: 설정 ─── -->
<div class="popup-wrap" id="popSettings">
  <div class="popup-bg" onclick="closePopups()"></div>
  <div class="popup-menu" style="width:300px">
    <div class="popup-head">설정 메뉴</div>

    <!-- 1. 엔진 선택 -->
    <div class="settings-section">
      <div class="settings-label">① AI 엔진 선택</div>
      <div style="display:flex; gap:7px; flex-wrap:wrap;">
        <button id="btnOllama" class="engine-pill active" onclick="selectEngine('ollama')">🦙 Ollama<span class="engine-port">:11434</span></button>
        <button id="btnLM"     class="engine-pill"        onclick="selectEngine('lmstudio')">🎬 LM Studio<span class="engine-port">:1234</span></button>
      </div>
      <div class="settings-label" style="margin-top:8px; font-size:11px; opacity:.7;">내 CLI 연결 (BYO · 무료)</div>
      <div style="display:flex; gap:7px; flex-wrap:wrap;">
        <button id="btnClaude" class="engine-pill" onclick="selectEngine('claude')">🤖 클로드</button>
        <button id="btnCodex"  class="engine-pill" onclick="selectEngine('codex')">⚡ 코덱스</button>
        <button id="btnGemini" class="engine-pill" onclick="selectEngine('gemini')">✨ 제미나이</button>
      </div>
      <button class="connect-test-btn" onclick="testConnection()">🔗 연결 확인</button>
    </div>

    <!-- 2. 모델 선택 -->
    <div class="settings-section">
      <div class="settings-label">② 모델 선택</div>
      <select id="modelSelectInner" class="model-select-inner" onchange="pickModelInner(this.value)">
        <option value="">-- 연결 후 자동 로드 --</option>
      </select>
    </div>

    <!-- 3. 컨텍스트 길이 -->
    <div class="settings-section">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <div class="settings-label" style="margin:0">③ 컨텍스트 길이</div>
        <span style="font-size:13px; color:#a78bfa; font-weight:700; font-family:monospace;" id="contextVal">2048</span>
      </div>
      <input type="range" id="contextSlider" min="512" max="8192" step="512" value="2048"
        style="width:100%; accent-color:#7c6af7; cursor:pointer;"
        oninput="updateContext(this.value)">
      <div style="display:flex; justify-content:space-between; font-size:10px; color:#444; font-family:monospace; margin-top:4px;">
        <span>512</span><span>4096</span><span>8192</span>
      </div>
    </div>

    <!-- 4. 옵시디언 볼트 -->
    <div class="settings-section">
      <div class="settings-label">④ 옵시디언 볼트</div>
      <div style="display:flex; gap:6px; margin-bottom:6px;">
        <input id="vaultPathInput" class="model-select-inner" readonly placeholder="볼트 폴더 선택..."
          style="flex:1; cursor:pointer; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
        <button onclick="browseVaultPath()"
          style="background:#7c6af718; border:1px solid #7c6af755; border-radius:7px; color:#a78bfa; font-size:11px; padding:0 10px; cursor:pointer; white-space:nowrap;">
          찾아보기
        </button>
      </div>
      <div style="display:flex; gap:6px; align-items:center;">
        <span style="font-size:11px; color:#666; white-space:nowrap;">수집 태그</span>
        <input id="vaultTagInput" class="model-select-inner" placeholder="#kingcle-ai"
          style="flex:1;" oninput="saveVaultTag(this.value)">
      </div>
    </div>

    <!-- 초기화 -->
    <div class="popup-item" id="logoutItem" onclick="logout(); closePopups()" style="display:none; border-top:1px solid #18182a;">
      <span class="pi-icon">🚪</span>
      <div><div class="pi-title" style="color:#ff6b6b88">초기화</div><div class="pi-sub">코드 해제 및 기본 상태로</div></div>
    </div>
  </div>
</div>

<!-- ─── 채팅 영역 ─── -->
<div class="chat-area" id="chatArea">
  <div class="welcome-card" id="welcomeCard">
    <button class="welcome-dismiss" onclick="dismissWelcome()">×</button>
    <div class="welcome-badge">✦ KINGCLE AI</div>
    <div class="welcome-title">킹클 <span>AI</span>, 시작하세요</div>
    <div class="welcome-sub">나만의 AI 에이전트 팀과 세컨드 브레인이 한 곳에서.<br>100% 로컬 — 인터넷도 API 비용도 없이 내 PC에서.</div>
    <div class="setup-steps">
      <div class="setup-step" onclick="togglePopup('settings')">
        <span class="step-icon">⚙️</span>
        <div><div class="step-title">1. 엔진과 모델 선택</div><div class="step-sub">Ollama 또는 LM Studio 연결 후 채팅 시작</div></div>
        <span class="step-arrow">›</span>
      </div>
      <div class="setup-step" onclick="fillFreeCode()">
        <span class="step-icon">🔑</span>
        <div>
          <div class="step-title">2. 코드 입력으로 기능 활성화 <span class="code-pill">1</span><span class="code-pill">1</span><span class="code-pill">1</span><span class="code-pill">1</span></div>
          <div class="step-sub">에이전트 5개·브레인팩 기능 바로 잠금 해제 — 누르면 자동 입력</div>
        </div>
        <span class="step-arrow">›</span>
      </div>
      <div class="setup-step" onclick="focusInput()">
        <span class="step-icon">💬</span>
        <div><div class="step-title">코드 없이도 기본 채팅은 바로 가능합니다</div><div class="step-sub">아래 입력창에 메시지를 보내세요</div></div>
        <span class="step-arrow">›</span>
      </div>
    </div>
  </div>
</div>

<!-- 입력 영역 -->
<div class="input-area">
  <div class="agent-bar">
    <div class="agent-label">
      <span id="agentIcon">🤖</span>
      <span class="agent-name-badge" id="agentName">에이전트 1</span>과 대화 중
      <span class="brain-on-tag" id="brainTag" style="display:none">🧠 ON</span>
    </div>
    <button class="clear-chat-btn" onclick="clearHistory()">🗑️</button>
  </div>
  <div class="input-row">
    <textarea class="input-box" id="inputBox" placeholder="무엇을 만들어 드릴까요?" rows="1"></textarea>
    ${micButton()}
    <button class="send-btn" id="sendBtn">↑</button>
  </div>
</div>

<!-- 상태바 -->
<div class="status-bar" id="statusBar">엔진을 선택하고 연결해주세요</div>

<!-- ─── 잠금 화면 ─── -->
<div class="lock-overlay" id="lockOverlay">
  <div class="lock-frame">
    <div class="lock-inner">
      <div class="lock-os">KINGCLE · AI SYSTEM</div>
      <div class="lock-icon-box">🔐</div>
      <div class="lock-badge">✦ ACCESS CODE</div>
      <div class="lock-title">킹클 AI</div>
      <div class="lock-sub">코드를 입력하면<br>AI 에이전트 팀과 브레인 기능이 활성화됩니다</div>
      <div class="code-boxes">
        <input class="code-input" id="codeInput" type="text" autocomplete="off" spellcheck="false"
          placeholder="코드 붙여넣기 (Ctrl+V)"
          oninput="onCodeInput()" onkeydown="onCodeKey(event)"
          style="width:100%;box-sizing:border-box;padding:13px 14px;background:#0d0d1a;border:1px solid #7c6af755;border-radius:9px;color:#e8e6ff;font-family:'Consolas','D2Coding',monospace;font-size:15px;letter-spacing:1px;text-align:center;outline:none;text-transform:uppercase;">
      </div>
      <div class="lock-status" id="lockStatus">· ENTER CODE ·</div>
      <div class="lock-error" id="lockError"></div>
      <div class="lock-btns">
        <button class="lock-cancel" onclick="closeLock()">[ESC] 취소</button>
        <button class="lock-unlock" id="lockBtn" onclick="submitCode()">UNLOCK →</button>
      </div>
      <button class="free-trial-btn" onclick="fillFreeCode()">
        ✦ 1111 코드로 시작 —
        <span class="code-pill" style="margin:0 2px">1</span><span class="code-pill" style="margin:0 2px">1</span><span class="code-pill" style="margin:0 2px">1</span><span class="code-pill" style="margin:0 2px">1</span>
      </button>
    </div>
  </div>
</div>

<script>
const vscode = acquireVsCodeApi();
${voiceScript('inputBox')}

let accessLevel = 'none';
let track = null;
let agents = [];
let activeAgentIndex = 0;
let isThinking = false;
let currentEngine = 'ollama';
let currentContext = 2048;
let vaultPath = '';
let vaultTag = '#kingcle-ai';

// ─── 메시지 수신 ───
window.addEventListener('message', e => {
  const msg = e.data;
  switch (msg.command) {
    case 'init':
      accessLevel = msg.accessLevel;
      track = msg.track;
      agents = msg.agents;
      activeAgentIndex = msg.activeAgentIndex;
      vaultPath = msg.vaultPath || '';
      vaultTag  = msg.vaultTag  || '#kingcle-ai';
      applyAccess();
      renderAgentGrid();
      updateAgentBar();
      syncBrain();
      loadModels();
      if (vaultPath) document.getElementById('vaultPathInput').value = vaultPath;
      if (vaultTag)  { document.getElementById('vaultTagInput').value = vaultTag; syncVaultTagSub(); }
      break;
    case 'vaultPathSet':
      vaultPath = msg.path;
      document.getElementById('vaultPathInput').value = msg.path;
      break;
    case 'status':      setStatus(msg.message); break;
    case 'modelList':   fillModels(msg.models); break;
    case 'reply':         addMsg('assistant', msg.text); break;
    case 'thinking':      setThinking(msg.enabled); break;
    case 'streamStart':   startStream(msg.icon); break;
    case 'streamChunk':   appendStream(msg.text); break;
    case 'streamEnd':     endStream(); break;
    case 'error':         endStream(); setThinking(false); addMsg('assistant', msg.message); break;
    case 'autoGreeting':  addMsg('assistant', msg.text); break;
    case 'brainLoaded':
      agents[msg.agentIndex].brainContent = msg.content || 'loaded';
      agents[msg.agentIndex].brainSize = msg.size;
      syncBrain();
      break;
    case 'agentsUpdated':
      agents = msg.agents;
      renderAgentGrid();
      updateAgentBar();
      break;
    case 'codeResult':
      if (msg.success) {
        accessLevel = msg.level;
        track = msg.track;
        applyAccess();
        renderAgentGrid();
        document.getElementById('lockError').textContent = '';
        closeLock();
        dismissWelcome();
        const trackLabel = msg.track === 'standard' ? '표준+업무형'
                         : msg.track === 'parent'   ? '부모용'
                         : msg.track === 'entrepreneur' ? '창업형' : null;
        if (msg.track === 'marketing' || msg.track === 'coaching') {
          showDeptWelcome();
          setStatus('✅ ' + (msg.track === 'coaching' ? 'AI 코칭부' : 'AI 마케팅부') + ' 활성화 — 전용 워크스페이스 오픈');
        } else {
          showFeatureTour(accessLevel, trackLabel);
          setStatus(accessLevel === 'student' ? '✅ G-STAR 하네스 활성화 — 6 에이전트 세팅 완료' : '✅ 체험 코드 확인 — 기능 활성화');
        }
      } else {
        document.getElementById('lockStatus').textContent = '· ACCESS DENIED ·';
        document.getElementById('lockStatus').style.color = '#ff6b6b88';
        document.getElementById('lockError').textContent = msg.message;
      }
      break;
    case 'verifying':
      document.getElementById('lockBtn').disabled = msg.enabled;
      document.getElementById('lockBtn').textContent = msg.enabled ? '확인 중...' : 'UNLOCK →';
      if (msg.enabled) document.getElementById('lockStatus').textContent = '· VERIFYING ·';
      break;
    case 'accessChanged':
      accessLevel = msg.level; track = msg.track;
      applyAccess(); renderAgentGrid();
      break;
  }
});

// ─── 릴레이 모드 ───
let relayOn = false;
function toggleRelay() {
  relayOn = !relayOn;
  const btn = document.getElementById('btnRelay');
  btn.style.opacity = relayOn ? '1' : '0.4';
  btn.title = relayOn ? '릴레이 ON — 이전 응답 자동 전달 중' : '릴레이 OFF';
  vscode.postMessage({ command: 'toggleRelayMode', enabled: relayOn });
}

// ─── 접근 수준 ───
function applyAccess() {
  const badge = document.getElementById('lockBadge');
  const logout = document.getElementById('logoutItem');
  const relayBtn = document.getElementById('btnRelay');
  if (accessLevel !== 'none') {
    badge.textContent = '✅ 활성화';
    badge.className = 'lock-btn unlocked';
    logout.style.display = 'flex';
  } else {
    badge.textContent = '🔒 코드 입력';
    badge.className = 'lock-btn';
    logout.style.display = 'none';
  }
  relayBtn.style.display = (track === 'builder') ? 'flex' : 'none';
}

// ─── 가이드 카드 ───
const shownGuides = new Set();
function showGuide(id, icon, title, body, btn) {
  if (shownGuides.has(id)) return;
  shownGuides.add(id);
  dismissWelcome();
  const area = document.getElementById('chatArea');
  const div = document.createElement('div');
  div.id = 'guide-' + id;
  div.className = 'guide-card';
  const btnHtml = btn ? \`<button class="guide-btn" id="gb-\${id}">\${btn.label}</button>\` : '';
  div.innerHTML = \`<button class="guide-close" id="gc-\${id}">×</button><div class="guide-icon">\${icon}</div><div class="guide-title">\${title}</div><div class="guide-body">\${body}</div>\${btnHtml}\`;
  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
  document.getElementById('gc-' + id).onclick = () => div.remove();
  if (btn) document.getElementById('gb-' + id).onclick = () => { btn.fn(); div.remove(); };
}

function showFeatureTour(level, trackLabel) {
  dismissWelcome();
  const area = document.getElementById('chatArea');
  const div = document.createElement('div');
  div.className = 'feature-tour';
  const isGstar = level === 'student' && trackLabel;
  const greeting = isGstar
    ? \`✅ G-STAR \${trackLabel} 하네스 활성화! · 6 에이전트 세팅 완료\`
    : level === 'student' ? '✅ 활성화 완료!'
    : '✅ 기능 활성화! 아래 순서대로 시작해보세요.';
  const items = [
    { icon:'⚙️', title:'1단계 · 엔진 연결', sub:'Ollama 또는 LM Studio를 선택하고 연결 확인', popup:'settings' },
    { icon:'🤖', title:'2단계 · 에이전트 전환', sub: isGstar ? 'Manager G · 목표 · 전략 · 시간 · 실행 · 회고 — 6 에이전트 카드 확인' : \`\${agents.length}개 에이전트를 역할별로 전환\`, popup:'agents' },
    { icon:'🧠', title:'3단계 · 브레인팩 주입', sub:'.md 파일을 AI 지식으로 변환 — 나만의 두뇌 만들기', popup:'brain' },
    { icon:'💬', title:'4단계 · 대화 시작', sub: isGstar ? 'Manager G에게 현재 상황을 먼저 이야기해보세요' : '아래 입력창에 메시지를 보내세요', popup:null },
  ];
  div.innerHTML = \`<div class="tour-title">\${greeting}</div>\` +
    items.map((item, i) => \`<div class="tour-item" id="ti-\${i}"><span class="tour-icon">\${item.icon}</span><div><div class="tour-item-title">\${item.title}</div><div class="tour-item-sub">\${item.sub}</div></div><span class="tour-arrow">›</span></div>\`).join('');
  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
  items.forEach((item, i) => {
    document.getElementById('ti-' + i).onclick = () => {
      if (item.popup) togglePopup(item.popup);
      else focusInput();
    };
  });
}

// 유료 부서(마케팅) 전용 웰컴 — 사이드바는 통로, 무대는 워크스페이스.
// 사용법·온보딩 안내는 UI에 넣지 않는다(코칭·강의 시간에 전달, 코칭자료/ 참고).
function showDeptWelcome() {
  dismissWelcome();
  const area = document.getElementById('chatArea');
  const div = document.createElement('div');
  div.className = 'feature-tour';
  div.innerHTML = '<div class="tour-title">✅ AI 마케팅부 활성화 — 6인 전담 팀이 출근했습니다.</div>' +
    '<div class="tour-item" id="dw-open"><span class="tour-icon">🚀</span><div><div class="tour-item-title">마케팅부 워크스페이스 열기</div><div class="tour-item-sub">전략기획 · 카피라이터 · 콘텐츠 제작 · 분석가 · 발행 관리자 · QC</div></div><span class="tour-arrow">›</span></div>';
  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
  document.getElementById('dw-open').onclick = () => vscode.postMessage({ command: 'openWorkspace' });
}

// ─── 팝업 ───
let activePopup = null;
function togglePopup(name) {
  const ids = { brain:'popBrain', agents:'popAgents', settings:'popSettings' };
  const btns = { brain:'btnBrain', agents:'btnAgents', settings:'btnSettings' };
  if (activePopup === name) { closePopups(); return; }
  closePopups();
  document.getElementById(ids[name]).classList.add('open');
  if (btns[name]) document.getElementById(btns[name]).classList.add('active');
  activePopup = name;

  if (name === 'settings') showGuide('settings', '⚙️', 'AI 엔진을 먼저 연결하세요',
    '<b>Ollama</b> 또는 <b>LM Studio</b> 중 하나를 선택하고<br><b>연결 확인</b>을 눌러주세요.<br>연결되면 모델 목록이 자동으로 불러와집니다.', null);
  if (name === 'brain') showGuide('brain', '🧠', '브레인팩이란?',
    'AI가 답변할 때 참고할 <b>나만의 지식 파일</b>입니다.<br>옵시디언 노트, 강의 메모, 정리 문서 등<br><b>.md 또는 .txt 파일</b>을 선택하면 에이전트의 두뇌가 됩니다.',
    { label: '📂 지금 파일 선택하기 →', fn: () => { loadBrainPack(); closePopups(); } });
  if (name === 'agents') showGuide('agents', '🤖', '에이전트란?',
    \`역할이 다른 <b>\${agents.length}개의 AI 에이전트</b>를 전환하며 대화할 수 있습니다.<br>각 에이전트는 독립된 시스템 프롬프트와 브레인팩을 가집니다.<br>카드를 클릭하면 그 에이전트로 채팅이 전환됩니다.\`, null);
}
function closePopups() {
  ['popBrain','popAgents','popSettings'].forEach(id =>
    document.getElementById(id)?.classList.remove('open'));
  ['btnBrain','btnAgents','btnSettings'].forEach(id =>
    document.getElementById(id)?.classList.remove('active'));
  activePopup = null;
}
function showEnginePopup() { closePopups(); togglePopup('engine'); }
function updateContext(val) {
  currentContext = parseInt(val);
  document.getElementById('contextVal').textContent = val;
  vscode.postMessage({ command: 'setContextLength', length: currentContext });
}

// ─── 모델 드롭다운 ───
function toggleModelDrop() {
  document.getElementById('modelDrop').classList.toggle('open');
}
function fillModels(models) {
  const dd = document.getElementById('modelDrop');
  const inner = document.getElementById('modelSelectInner');
  if (!models || !models.length) {
    dd.innerHTML = '<div class="model-empty">설치된 모델 없음<br><span style="color:#2a2a4a;font-size:10px">ollama pull llama3</span></div>';
    inner.innerHTML = '<option value="">설치된 모델 없음</option>';
    return;
  }
  dd.innerHTML = models.map(m =>
    \`<div class="model-opt" onclick="pickModel('\${m.name}')">
      <span>\${m.name}</span>
      \${m.size ? \`<span class="model-opt-size">\${m.size}</span>\` : ''}
    </div>\`
  ).join('');
  inner.innerHTML = '<option value="">-- 모델 선택 --</option>' +
    models.map(m => \`<option value="\${m.name}">\${m.name}\${m.size ? ' ('+m.size+')' : ''}</option>\`).join('');
}
function pickModel(name) {
  document.getElementById('modelBtnText').textContent = name;
  document.getElementById('modelDrop').classList.remove('open');
  document.getElementById('modelSelectInner').value = name;
  vscode.postMessage({ command: 'setModel', model: name });
}
function pickModelInner(name) {
  if (!name) return;
  document.getElementById('modelBtnText').textContent = name;
  vscode.postMessage({ command: 'setModel', model: name });
}
document.addEventListener('click', e => {
  if (!e.target.closest('#modelSelector'))
    document.getElementById('modelDrop').classList.remove('open');
});

// ─── 에이전트 그리드 ───
function renderAgentGrid() {
  const grid = document.getElementById('agentGrid');
  const locked = document.getElementById('agentLockedMsg');
  if (accessLevel === 'none') {
    grid.style.display = 'none'; locked.style.display = 'block'; return;
  }
  locked.style.display = 'none'; grid.style.display = 'grid';
  grid.innerHTML = agents.map((a, i) =>
    \`<div class="agent-card-mini \${i===activeAgentIndex?'active':''}" onclick="selectAgent(\${i})">
      <span class="acm-icon">\${a.icon}</span>
      <div class="acm-name">\${a.name}</div>
    </div>\`
  ).join('');
}
function selectAgent(i) {
  activeAgentIndex = i;
  vscode.postMessage({ command: 'selectAgent', index: i });
  renderAgentGrid();
  updateAgentBar();
  syncBrain();
  closePopups();
}
function updateAgentBar() {
  const a = agents[activeAgentIndex];
  if (!a) return;
  document.getElementById('agentIcon').textContent = a.icon;
  document.getElementById('agentName').textContent = a.name;
}

// ─── 브레인 ───
function syncBrain() {
  const a = agents[activeAgentIndex];
  if (!a) return;
  const has = !!a.brainContent;
  const on = a.brainOn && has;
  document.getElementById('brainToggleTitle').textContent = on ? '브레인 사용 ON ✓' : '브레인 사용 OFF';
  document.getElementById('brainSubText').textContent = has
    ? \`주입됨 · \${Math.round(a.brainContent.length/1000)}KB\`
    : '지식 파일 (.md / .txt) 주입';
  document.getElementById('brainTag').style.display = on ? 'inline' : 'none';
}
function toggleBrain() {
  const a = agents[activeAgentIndex];
  if (!a) return;
  a.brainOn = !a.brainOn;
  syncBrain();
  vscode.postMessage({ command: 'toggleBrain', agentIndex: activeAgentIndex, enabled: a.brainOn });
}
function loadBrainPack() { vscode.postMessage({ command: 'loadBrainPack', agentIndex: activeAgentIndex }); }
function clearBrain() {
  agents[activeAgentIndex].brainContent = '';
  agents[activeAgentIndex].brainOn = false;
  syncBrain();
  vscode.postMessage({ command: 'clearBrain' });
}
function browseVaultPath() { vscode.postMessage({ command: 'browseVaultPath' }); }
function saveVaultTag(val) {
  vaultTag = val || '#kingcle-ai';
  vscode.postMessage({ command: 'setVaultTag', tag: vaultTag });
  syncVaultTagSub();
}
function syncVaultTagSub() {
  const sub = document.getElementById('vaultTagSubText');
  if (sub) sub.textContent = \`\${vaultTag} 달린 노트 모두 주입\`;
}
function loadFromObsidianTag() {
  if (!vaultPath) {
    togglePopup('settings');
    setStatus('⚙️ 설정에서 볼트 경로를 먼저 설정해주세요');
    return;
  }
  vscode.postMessage({ command: 'loadFromObsidianTag', agentIndex: activeAgentIndex });
}
function browseObsidianVault() { vscode.postMessage({ command: 'browseObsidianVault', agentIndex: activeAgentIndex }); }

// ─── 채팅 ───
function sendMessage() {
  const box = document.getElementById('inputBox');
  const text = box.value.trim();
  if (!text || isThinking) return;
  closePopups();
  dismissWelcome();
  addMsg('user', text);
  box.value = ''; box.style.height = 'auto';
  vscode.postMessage({ command: 'sendMessage', text });
}
function addMsg(role, text) {
  const area = document.getElementById('chatArea');
  const div = document.createElement('div');
  div.className = \`message \${role}\`;
  const icon = role === 'user' ? '👤' : (agents[activeAgentIndex]?.icon || '🤖');
  div.innerHTML = \`<div class="avatar">\${icon}</div><div class="bubble">\${esc(text).replace(/\\n/g,'<br>')}</div>\`;
  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
}
function setThinking(on) {
  isThinking = on;
  document.getElementById('sendBtn').disabled = on;
  const ex = document.getElementById('thinkDot');
  if (on && !ex) {
    const area = document.getElementById('chatArea');
    const div = document.createElement('div');
    div.id = 'thinkDot'; div.className = 'message assistant';
    div.innerHTML = \`<div class="avatar">\${agents[activeAgentIndex]?.icon||'🤖'}</div><div class="thinking"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>\`;
    area.appendChild(div); area.scrollTop = area.scrollHeight;
  } else if (!on && ex) { ex.remove(); }
}
let streamContent = '';
function startStream(icon) {
  document.getElementById('thinkDot')?.remove();
  streamContent = '';
  const area = document.getElementById('chatArea');
  const div = document.createElement('div');
  div.id = 'streamMsg'; div.className = 'message assistant';
  div.innerHTML = \`<div class="avatar">\${icon}</div><div class="bubble" id="streamBubble"></div>\`;
  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
}
function appendStream(text) {
  streamContent += text;
  const bubble = document.getElementById('streamBubble');
  if (!bubble) return;
  bubble.innerHTML = esc(streamContent).replace(/\\n/g, '<br>');
  document.getElementById('chatArea').scrollTop = document.getElementById('chatArea').scrollHeight;
}
function endStream() {
  isThinking = false;
  document.getElementById('sendBtn').disabled = false;
  document.getElementById('thinkDot')?.remove();
  document.getElementById('streamMsg')?.removeAttribute('id');
  document.getElementById('streamBubble')?.removeAttribute('id');
}
function clearHistory() {
  document.getElementById('chatArea').innerHTML = '';
  vscode.postMessage({ command: 'clearHistory' });
}
function esc(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function focusInput() { dismissWelcome(); document.getElementById('inputBox').focus(); }
function dismissWelcome() {
  const c = document.getElementById('welcomeCard');
  if (c) c.remove();
}
function closeWelcomeIfDone() {}

// ─── 설정 ───
var ENGINE_BTN_IDS = { ollama:'btnOllama', lmstudio:'btnLM', claude:'btnClaude', codex:'btnCodex', gemini:'btnGemini' };
function selectEngine(e) {
  currentEngine = e;
  Object.keys(ENGINE_BTN_IDS).forEach(function(k){
    var el = document.getElementById(ENGINE_BTN_IDS[k]);
    if (el) el.className = 'engine-pill' + (e===k ? ' active' : '');
  });
  vscode.postMessage({ command: 'setEngine', engine: e });
  loadModels();
}
function showEnginePopup() { /* 더 이상 사용 안 함 */ }
function loadModels() { vscode.postMessage({ command: 'getModels', engine: currentEngine }); }
function testConnection() { vscode.postMessage({ command: 'testConnection' }); }
function logout() { vscode.postMessage({ command: 'logout' }); }

// ─── 잠금 화면 (코드 붙여넣기) ───
function openLock() {
  const el = document.getElementById('codeInput');
  el.value = '';
  document.getElementById('lockError').textContent = '';
  document.getElementById('lockStatus').textContent = '· ENTER CODE ·';
  document.getElementById('lockStatus').style.color = '';
  document.getElementById('lockBtn').disabled = false;
  document.getElementById('lockBtn').textContent = 'UNLOCK →';
  document.getElementById('lockOverlay').classList.add('open');
  setTimeout(() => el.focus(), 120);
}
function closeLock() { document.getElementById('lockOverlay').classList.remove('open'); }

function onCodeInput() {
  const el = document.getElementById('codeInput');
  // 붙여넣기 시 앞뒤 공백·줄바꿈 제거 + 대문자화 (서버 검증도 대문자 정규화)
  el.value = el.value.replace(/\s+/g, '').toUpperCase();
  document.getElementById('lockStatus').textContent = el.value ? '· 코드 준비 완료 ·' : '· ENTER CODE ·';
}
function onCodeKey(e) {
  if (e.key === 'Enter') { e.preventDefault(); submitCode(); }
}
function getCode() { return document.getElementById('codeInput').value.trim(); }
function fillFreeCode() {
  openLock();
  setTimeout(() => {
    const el = document.getElementById('codeInput');
    el.value = '1111';
    document.getElementById('lockStatus').textContent = '· 코드 준비 완료 ·';
    document.getElementById('lockBtn').focus();
  }, 150);
}
function submitCode() {
  const code = getCode();
  if (!code) { document.getElementById('lockError').textContent = '코드를 입력하거나 붙여넣어 주세요'; return; }
  document.getElementById('lockError').textContent = '';
  vscode.postMessage({ command: 'verifyCode', code });
}

// ─── 상태바 ───
function setStatus(msg) {
  const bar = document.getElementById('statusBar');
  bar.textContent = msg; bar.className = 'status-bar active';
  setTimeout(() => bar.className = 'status-bar', 3000);
}

// ─── 이벤트 ───
document.getElementById('sendBtn').addEventListener('click', sendMessage);
document.getElementById('inputBox').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
document.getElementById('inputBox').addEventListener('input', function() {
  this.style.height = 'auto';
  this.style.height = Math.min(this.scrollHeight, 110) + 'px';
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeLock(); closePopups(); }
});
document.getElementById('lockOverlay').addEventListener('click', e => {
  if (e.target === document.getElementById('lockOverlay')) closeLock();
});
</script>
</body>
</html>`;
  }

  dispose() {}
}
