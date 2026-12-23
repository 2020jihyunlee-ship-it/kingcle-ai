import * as vscode from 'vscode';
import * as fs from 'fs';
import { LLMProvider, ChatMessage, EngineType } from '../providers/LLMProvider';
import { isCliEngine } from '../providers/CliProvider';
import { AgentTemplate, Track, DeptSpec, deptSpec } from '../templates';
import { getDeptTheme, DeptTheme } from '../theme';
import { VoiceInput, VOICE_CSS, micButton, voiceScript } from '../voice/VoiceInput';

// 직원 캐릭터 아바타 파일 매핑 (media/agents/<track>/<file>). agent id 기준.
// 파일이 없으면 웹뷰에서 이모지로 자동 폴백.
const AVATAR_FILES: Partial<Record<Track, Record<number, string>>> = {
  marketing: { 0: 'strategist.png', 1: 'copywriter.png', 2: 'content.png', 3: 'analyst.png', 4: 'publisher.png', 5: 'qc.png', 6: 'crm.png' },
};

// 직원별 추천 엔진 — 매칭 전 고객에게 안내(품질 절대우선: 핵심 창작·실행·검수=클로드, 수치=코덱스, 정형=제미나이)
const ENGINE_RECS: Partial<Record<Track, Record<number, { engine: EngineType; why: string }>>> = {
  marketing: {
    0: { engine: 'claude', why: '부서장 오케스트레이션·기획 추론 — 품질 최우선 자리' },
    1: { engine: 'claude', why: '한국어 카피의 뉘앙스·톤 제어에 가장 강함' },
    2: { engine: 'claude', why: '실물 제작(파일 생성·편집 스크립트 실행) 능력 최강' },
    3: { engine: 'codex', why: '수치·데이터 분석과 코드 기반 리포트에 강점' },
    4: { engine: 'gemini', why: '체크리스트 정형 업무라 품질 차이가 거의 없음 — 가벼운 엔진으로 충분' },
    5: { engine: 'claude', why: '검수 판정 품질이 부서 전체 품질을 결정' },
    6: { engine: 'claude', why: 'Apps Script·랜딩페이지 코드 생성 정확도' },
  },
  coaching: {
    0: { engine: 'claude', why: '코칭 사이클 오케스트레이션·맥락 유지 — 품질 최우선 자리' },
    1: { engine: 'claude', why: '모호한 바람을 검증 가능한 목표로 캐묻는 대화 능력' },
    2: { engine: 'claude', why: '제약 속에서 레버리지를 찾는 전략 추론' },
    3: { engine: 'gemini', why: '시간 배분·루틴 배치는 정형 작업이라 가벼운 엔진으로 충분' },
    4: { engine: 'claude', why: '실행을 지속시키는 코칭 화법의 뉘앙스' },
    5: { engine: 'claude', why: '반려 판정 품질이 코칭 전체의 실효성을 결정' },
  },
};

// ─────────────────────────────────────────────────────────────
// 카멜레온 업무 워크스페이스 (전체 에디터 탭)
// 비밀코드 검증 성공 시 KingclePanel이 이 패널을 열어 부서로 "변신"시킨다.
// systemPrompt(판매 상품 본문)는 익스텐션 호스트에만 두고, 웹뷰엔 껍데기(name·role·icon)만 전달.
// ─────────────────────────────────────────────────────────────

type WsAgent = AgentTemplate; // { id, name, role, icon, systemPrompt }

export class WorkspacePanel {
  public static current: WorkspacePanel | undefined;

  private readonly _panel: vscode.WebviewPanel;
  private _voice = new VoiceInput(m => this._panel.webview.postMessage(m));
  private readonly _context: vscode.ExtensionContext;
  private _llm: LLMProvider;
  private _engine: EngineType;
  private _track: Track;
  private _theme: DeptTheme;
  private _spec: DeptSpec | undefined;   // 부서형 트랙일 때만 존재(릴레이·부서장·검수 게이트 배선)
  private _agents: WsAgent[];
  private _histories: ChatMessage[][];
  private _disposables: vscode.Disposable[] = [];
  private _projectRunning = false;
  // 직원별 엔진/모델 오버라이드 — 없으면 부서 기본(this._engine/this._llm) 사용
  private _agentEngines: Record<number, { engine: EngineType; model: string }> = {};
  private _llmCache = new Map<string, LLMProvider>();

  public static createOrShow(context: vscode.ExtensionContext, track: Track, agents: WsAgent[]) {
    const column = vscode.ViewColumn.Active;
    if (WorkspacePanel.current) {
      WorkspacePanel.current._reload(track, agents);
      WorkspacePanel.current._panel.reveal(column);
      return;
    }
    const theme = getDeptTheme(track);
    const panel = vscode.window.createWebviewPanel(
      'kingcle-ai.workspace',
      theme.label,
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
      },
    );
    WorkspacePanel.current = new WorkspacePanel(panel, context, track, agents);
  }

  private constructor(panel: vscode.WebviewPanel, context: vscode.ExtensionContext, track: Track, agents: WsAgent[]) {
    this._panel = panel;
    this._context = context;
    this._track = track;
    this._theme = getDeptTheme(track);
    this._spec = deptSpec(track);
    this._agents = agents;
    this._histories = agents.map(() => []);

    const savedEngine = (context.globalState.get('kingcle_engine') as EngineType) || 'claude';
    const savedModel = (context.globalState.get('kingcle_model') as string) || '';
    const savedCtx = (context.globalState.get('kingcle_contextLength') as number) || 4096;
    this._engine = savedEngine;
    this._llm = new LLMProvider(savedEngine, savedModel, savedCtx);
    this._llm.setAgentMode(
      !!context.globalState.get('kingcle_agent_mode'),
      (context.globalState.get('kingcle_workdir') as string) || '',
    );
    this._agentEngines = (context.globalState.get('kingcle_agent_engines') as Record<number, { engine: EngineType; model: string }>) || {};

    this._panel.title = this._deptLabel();
    this._panel.webview.html = this._getHtml();
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
    this._panel.webview.onDidReceiveMessage(msg => this._handleMessage(msg), null, this._disposables);

    setTimeout(() => this._boot(), 250);
  }

  private _reload(track: Track, agents: WsAgent[]) {
    this._track = track;
    this._theme = getDeptTheme(track);
    this._spec = deptSpec(track);
    this._agents = agents;
    this._histories = agents.map(() => []);
    this._panel.title = this._deptLabel();
    this._panel.webview.html = this._getHtml();
    setTimeout(() => this._boot(), 250);
  }

  private _boot() {
    const hasManager = this._agents.some(a => /manager/i.test(a.name) || a.role.includes('부서장') || a.role.includes('총괄'));
    const avaMap = AVATAR_FILES[this._track] || {};
    const agents = this._agents.map(a => {
      let avatar: string | null = null;
      const fname = avaMap[a.id];
      if (fname) {
        const uri = vscode.Uri.joinPath(this._context.extensionUri, 'media', 'agents', this._track, fname);
        if (fs.existsSync(uri.fsPath)) avatar = this._panel.webview.asWebviewUri(uri).toString();
      }
      return { id: a.id, name: a.name, role: a.role, icon: a.icon, avatar };
    });
    this._panel.webview.postMessage({
      command: 'boot',
      agents,
      hasManager,
      engine: this._engine,
      model: this._llm.getModel(),
      onboarding: !!((this._context.globalState.get('kingcle_onboarding') as string) || '').trim(),
      agentMode: this._llm.isAgentModeActive(),
      workdir: (this._context.globalState.get('kingcle_workdir') as string) || '',
      // 부서장은 별도 직원이 아니라 겸직 (DEPT §2: 루프 오케스트레이터). 부서별 담당은 DEPT_SPECS.
      managerIdx: this._spec ? this._agents.findIndex(a => a.name.includes(this._spec!.managerName)) : -1,
      // 직원별 엔진 (오버라이드 없으면 부서 기본) + 추천 엔진
      engines: this._agents.map((_, i) => this._agentEngines[i]?.engine || this._engine),
      recs: this._agents.map((_, i) => ENGINE_RECS[this._track]?.[i] || null),
    });
    this._refreshModels();
  }

  private async _handleMessage(msg: { command: string; [key: string]: unknown }) {
    switch (msg.command) {
      case 'voiceToggle': void this._voice.toggle(); break;
      case 'chat':
        if (msg.relay === true) await this._runDeptProject(msg.index as number, msg.text as string);
        else await this._handleChat(msg.index as number, msg.text as string);
        break;
      case 'setEngine': {
        // 직원별 엔진 매칭 — index가 있으면 그 직원에게만 적용, "모든 직원 적용" 선택 시 부서 기본 변경
        const idx = typeof msg.index === 'number' ? msg.index : -1;
        const engine = msg.engine as EngineType;
        if (idx >= 0) {
          this._agentEngines[idx] = { engine, model: '' };
          await this._context.globalState.update('kingcle_agent_engines', this._agentEngines);
          const name = this._agents[idx]?.name || '직원';
          vscode.window.showInformationMessage(`${name}에게 이 엔진을 매칭했습니다.`, '모든 직원에게 적용').then(async sel => {
            if (sel) {
              this._engine = engine;
              this._llm.setEngine(engine);
              this._agentEngines = {};
              await this._context.globalState.update('kingcle_engine', engine);
              await this._context.globalState.update('kingcle_agent_engines', {});
              this._boot();
            }
          });
        } else {
          this._engine = engine;
          this._llm.setEngine(engine);
          this._context.globalState.update('kingcle_engine', engine);
        }
        await this._refreshModels(idx);
        break;
      }
      case 'setModel': {
        const idx = typeof msg.index === 'number' ? msg.index : -1;
        const model = msg.model as string;
        if (idx >= 0) {
          if (!this._agentEngines[idx]) this._agentEngines[idx] = { engine: this._engine, model };
          else this._agentEngines[idx].model = model;
          await this._context.globalState.update('kingcle_agent_engines', this._agentEngines);
          this._llmFor(idx).setModel(model);
        } else {
          this._llm.setModel(model);
          this._context.globalState.update('kingcle_model', model);
        }
        break;
      }
      case 'getModels': await this._refreshModels(typeof msg.index === 'number' ? msg.index : -1); break;
      case 'setOnboarding': await this._handleSetOnboarding(); break;
      case 'setAgentMode': await this._handleToggleAgentMode(); break;
      case 'renameDept': await this._handleRenameDept(); break;
      case 'testConnection': {
        const idx = typeof msg.index === 'number' ? msg.index : -1;
        const ok = await (idx >= 0 ? this._llmFor(idx) : this._llm).testConnection();
        this._panel.webview.postMessage({ command: 'status', message: ok ? '✅ 엔진 연결 정상' : '⚠️ 엔진에 연결할 수 없습니다', ok });
        break;
      }
      case 'clearHistory':
        this._histories[msg.index as number] = [];
        this._panel.webview.postMessage({ command: 'historyCleared', index: msg.index });
        break;
    }
  }

  // 온보딩 브리핑 등록·해제 — .md 파일 1개를 회사 확정값으로 전 직원에게 자동 주입
  private async _handleSetOnboarding() {
    const current = (this._context.globalState.get('kingcle_onboarding') as string) || '';
    if (current.trim()) {
      const pick = await vscode.window.showQuickPick(
        ['📂 다른 파일로 교체', '🗑️ 온보딩 해제'],
        { title: '온보딩 브리핑 (현재 적용 중)' },
      );
      if (!pick) return;
      if (pick.startsWith('🗑️')) {
        await this._context.globalState.update('kingcle_onboarding', '');
        this._panel.webview.postMessage({ command: 'onboardingState', on: false });
        vscode.window.showInformationMessage('온보딩 브리핑이 해제되었습니다.');
        return;
      }
    }
    const files = await vscode.window.showOpenDialog({
      canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
      filters: { 'Markdown/텍스트': ['md', 'txt'] },
      title: '온보딩 브리핑 파일 선택 (예: 내회사_온보딩.md)',
    });
    if (!files || files.length === 0) return;
    try {
      const content = fs.readFileSync(files[0].fsPath, 'utf8');
      if (!content.trim()) { vscode.window.showWarningMessage('파일이 비어 있습니다.'); return; }
      await this._context.globalState.update('kingcle_onboarding', content);
      this._panel.webview.postMessage({ command: 'onboardingState', on: true });
      vscode.window.showInformationMessage('✅ 온보딩 브리핑 등록 완료 — 이제 모든 직원에게 자동 적용됩니다.');
      // 브리핑의 브랜드명으로 부서 간판 제안 (선택은 고객)
      const brand = this._parseBrand(content);
      const currentCompany = ((this._context.globalState.get('kingcle_company') as string) || '').trim();
      if (brand && brand !== currentCompany) {
        vscode.window.showInformationMessage(`부서 간판을 '${brand} 마케팅부'로 바꿀까요?`, '적용').then(sel => {
          if (sel) this._applyCompany(brand);
        });
      }
    } catch {
      vscode.window.showErrorMessage('파일을 읽지 못했습니다.');
    }
  }

  // 실물 제작 모드 토글 — 작업 폴더(cwd) + CLI 자율 실행 플래그. AGENT_MODE_DESIGN.md 참고.
  private async _handleToggleAgentMode() {
    const inUse = [this._engine, ...Object.values(this._agentEngines).map(o => o.engine)];
    if (!inUse.some(e => isCliEngine(e))) {
      vscode.window.showWarningMessage('실물 제작 모드는 CLI 엔진(클로드·코덱스·제미나이)에서만 사용할 수 있습니다.');
      return;
    }
    const on = !!this._context.globalState.get('kingcle_agent_mode');
    if (on) {
      const pick = await vscode.window.showQuickPick(
        ['📂 작업 폴더 변경', '🛑 실물 제작 모드 끄기'],
        { title: '실물 제작 모드 (현재 켜짐)' },
      );
      if (!pick) return;
      if (pick.startsWith('🛑')) {
        await this._context.globalState.update('kingcle_agent_mode', false);
        this._setAgentModeAll(false, (this._context.globalState.get('kingcle_workdir') as string) || '');
        this._panel.webview.postMessage({ command: 'agentModeState', on: false, dir: '' });
        vscode.window.showInformationMessage('실물 제작 모드를 껐습니다.');
        return;
      }
    }
    const folders = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
      title: '작업 폴더 선택 — 직원이 이 폴더 안에서 파일을 만들고 편집합니다',
    });
    if (!folders || folders.length === 0) return;
    const dir = folders[0].fsPath;
    await this._context.globalState.update('kingcle_agent_mode', true);
    await this._context.globalState.update('kingcle_workdir', dir);
    this._setAgentModeAll(true, dir);
    this._panel.webview.postMessage({ command: 'agentModeState', on: true, dir });
    vscode.window.showInformationMessage(`🛠️ 실물 제작 모드 ON — 작업 폴더: ${dir}`);
  }

  // ── 부서 프로젝트 오케스트레이션 (부서장 = 전략기획 겸직, DEPT §2 루프) ──
  // 계획(JSON) → 순차 실행(산출물 릴레이) → QC 반려 시 재작업 루프(자기개선, 최대 2회) → 부서장 종합 보고.
  // 정직 원칙: 실측·확정 없는 값은 [추정] 표기 강제. 계획 파싱 실패 시 기본 루프 폴백.
  private static readonly PRINCIPLES = '작업 원칙: ① 품질 절대우선 — 콘텐츠 품질이 가장 중요하다. 네가 낼 수 있는 최고 품질로 만들어라. 속도·분량 채우기·편의를 위해 품질을 깎지 않으며, 미달이면 다시 만든다. ② 정직 원칙 — 실측·확정 정보가 없으면 지어내지 말고 [추정]으로 표기하라.';

  private _deptHeadPrompt(): string {
    const roster = this._agents.map(a => `${a.name}(${a.role})`).join(', ');
    return [
      '<dept_head>',
      this._spec?.head || '',
      `부서원: ${roster}`,
      this._track === 'coaching'
        ? '원칙: ① 품질 절대우선 — 사용자가 실제로 실행해 목표에 도달하는 것이 기준이다. 듣기 좋은 계획보다 지킬 수 있는 계획을 만든다 ② 필요한 직원만 투입 ③ 실행 계획이 나오면 회고 피드백을 마지막에 두어 검증한다 ④ 사용자의 현재 상황·가용 시간을 모르면 지어내지 말고 물어본다 ⑤ 정직 원칙 — 실측 없는 값은 [추정] 표기, 근거 없는 낙관·과장은 금지한다 ⑥ 사용자 확인 지점(목표 합의·주간 분량 승인)은 최종 보고에 명시한다.'
        : '원칙: ① 품질 절대우선 — 결과물의 품질이 가장 중요하다. 속도·토큰·편의는 품질을 깎는 이유가 될 수 없고, 품질 미달이면 QC 재작업을 주저하지 않는다 ② 필요한 직원만 투입 ③ 발행물이 있으면 QC 게이트를 발행 관리자보다 먼저 ④ 실측 수치 분석은 분석가에게 ⑤ 정직 원칙 — 실측 없는 값은 [추정] 표기, 지어내지 않는다 ⑥ 사용자 확인 지점(캘린더 승인·발행 최종 검수)은 최종 보고에 명시한다.',
      '</dept_head>',
    ].join('\n');
  }

  private _findAgentIdx(name: string): number {
    return this._agents.findIndex(a => a.name.includes(name) || name.includes(a.name));
  }

  // 부서장이 지시를 읽고 작업 계획(JSON)을 세운다. 실패 시 null → 기본 루프 폴백.
  private async _planDeptProject(managerIdx: number, mgr: WsAgent, goal: string): Promise<{ agent: string; task: string }[] | null> {
    const llm = this._llmFor(managerIdx);
    const sys = [...this._systemFor(mgr, llm), this._deptHeadPrompt()];
    const names = this._agents.map(a => a.name).join('", "');
    const ask = `[부서 프로젝트 지시]\n${goal}\n\n위 지시를 수행할 작업 계획을 아래 JSON 형식으로만 출력하라(설명·코드펜스 금지):\n{"steps":[{"agent":"직원 이름","task":"그 직원에게 내릴 구체적 임무"}]}\n규칙: steps는 2~6개, agent는 "${names}" 중 하나, 배열 순서대로 실행된다. ${this._spec?.planHint || ''}`;
    try {
      const raw = await llm.chat([
        { role: 'system', content: sys.join('\n\n') },
        { role: 'user', content: ask },
      ]);
      const m = raw.match(/\{[\s\S]*\}/);
      if (!m) return null;
      const parsed = JSON.parse(m[0]) as { steps?: Array<{ agent?: string; task?: string }> };
      if (!Array.isArray(parsed.steps)) return null;
      const steps = parsed.steps
        .filter((s): s is { agent: string; task: string } => !!s && typeof s.agent === 'string' && typeof s.task === 'string')
        .filter(s => this._findAgentIdx(s.agent) >= 0)
        .slice(0, 6);
      return steps.length >= 2 ? steps : null;
    } catch {
      return null;
    }
  }

  // 한 직원의 단계 실행 — 그 직원의 엔진으로 실행, 산출물은 부서장 채팅창에 직원 이름표를 달고 스트리밍.
  private async _runStage(managerIdx: number, agent: WsAgent, userContent: string, llm: LLMProvider): Promise<string> {
    this._panel.webview.postMessage({ command: 'thinking', index: managerIdx, enabled: true });
    const sys = this._systemFor(agent, llm);
    const messages: ChatMessage[] = [];
    if (sys.length) messages.push({ role: 'system', content: sys.join('\n\n') });
    messages.push({ role: 'user', content: userContent });
    let full = '';
    let started = false;
    const header = `### ${agent.icon} ${agent.name}\n\n`;
    await llm.chatStream(messages, (chunk) => {
      if (!started) {
        started = true;
        this._panel.webview.postMessage({ command: 'thinking', index: managerIdx, enabled: false });
        this._panel.webview.postMessage({ command: 'streamStart', index: managerIdx, icon: agent.icon });
        this._panel.webview.postMessage({ command: 'streamChunk', index: managerIdx, text: header });
      }
      full += chunk;
      this._panel.webview.postMessage({ command: 'streamChunk', index: managerIdx, text: chunk });
    });
    this._panel.webview.postMessage({ command: 'streamEnd', index: managerIdx });
    this._histories[managerIdx].push({ role: 'assistant', content: header + full });
    return full;
  }

  private async _runDeptProject(managerIdx: number, goal: string) {
    const mgr = this._agents[managerIdx];
    if (!mgr) return;
    if (this._projectRunning) {
      this._panel.webview.postMessage({ command: 'error', index: managerIdx, message: '⏳ 부서 프로젝트가 이미 진행 중입니다. 완료 후 다시 지시해주세요.' });
      return;
    }
    if (!isCliEngine(this._engineFor(managerIdx)) && !this._llmFor(managerIdx).getModel()) {
      this._panel.webview.postMessage({ command: 'error', index: managerIdx, message: '⚙️ 먼저 상단에서 AI 엔진(또는 모델)을 연결해주세요.' });
      return;
    }
    this._projectRunning = true;
    this._panel.webview.postMessage({ command: 'projectState', on: true });
    this._histories[managerIdx].push({ role: 'user', content: `[부서 프로젝트] ${goal}` });
    try {
      // 1) 부서장 작업 계획
      this._panel.webview.postMessage({ command: 'status', message: '🧠 부서장이 작업 계획을 세우는 중…', ok: true });
      const plan = (await this._planDeptProject(managerIdx, mgr, goal))
        || (this._spec?.stages || []).filter(s => this._findAgentIdx(s.agent) >= 0);
      const planText = '### 🎯 부서장 작업 계획\n\n' + plan.map((s, i) => `${i + 1}. **${s.agent}** — ${s.task}`).join('\n');
      this._panel.webview.postMessage({ command: 'notice', index: managerIdx, text: planText });
      this._histories[managerIdx].push({ role: 'assistant', content: planText });

      // 2) 순차 실행 + 자기개선 루프
      const outputs: { name: string; text: string }[] = [];
      let revisions = 0;
      for (let i = 0; i < plan.length; i++) {
        const idx = this._findAgentIdx(plan[i].agent);
        if (idx < 0) continue;
        const agent = this._agents[idx];
        const prevBlock = outputs.map(o => `[${o.name} 산출물]\n${o.text}`).join('\n\n');
        const content = `[부서 프로젝트 지시]\n${goal}\n\n${prevBlock ? prevBlock + '\n\n' : ''}[너의 임무]\n${plan[i].task}\n\n${WorkspacePanel.PRINCIPLES}`;
        const out = await this._runStage(managerIdx, agent, content, this._llmFor(idx));
        outputs.push({ name: agent.name, text: out });

        // 자기개선 루프: 검수 게이트 반려 → 직전 담당 재작업 → 재검수 (최대 2회)
        const isGate = !!this._spec && agent.name.includes(this._spec.gateAgent);
        if (isGate && /판정\s*[:：]\s*반려/.test(out) && revisions < 2 && outputs.length >= 2) {
          revisions++;
          const prev = outputs[outputs.length - 2];
          const prodIdx = this._findAgentIdx(prev.name);
          if (prodIdx >= 0) {
            const prod = this._agents[prodIdx];
            const fix = `[부서 프로젝트 지시]\n${goal}\n\n[${agent.name} 반려 — 수정 지시]\n${out}\n\n[너의 직전 산출물]\n${prev.text}\n\n[너의 임무]\n반려 사유와 수정 지시를 모두 반영해 산출물을 다시 제출하라.\n\n${WorkspacePanel.PRINCIPLES}`;
            const fixed = await this._runStage(managerIdx, prod, fix, this._llmFor(prodIdx));
            outputs.push({ name: prod.name, text: fixed });
            plan.splice(i + 1, 0, { agent: agent.name, task: '재제출된 산출물을 재검수하라. 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 쓰라.' });
          }
        }
      }

      // 3) 부서장 종합 보고 (+ 원장 갱신 = 부서의 자기개선 순환)
      const allOut = outputs.map(o => `[${o.name} 산출물]\n${o.text}`).join('\n\n');
      const finalAsk = `[부서 프로젝트 지시]\n${goal}\n\n${allOut}\n\n[너의 임무]\n부서장으로서 최종 결과 보고서를 작성하라: ① 핵심 산출물 요약 ② 사용자 확인 필요 지점 ③ 다음 단계 제안 ④ 원장에 기록할 것이 있으면 [원장 갱신] 블록(히트/실측/실수)으로 정리.\n\n${WorkspacePanel.PRINCIPLES}`;
      const finalAgent: WsAgent = {
        ...mgr,
        name: '부서장 보고',
        systemPrompt: `${(mgr.systemPrompt || '').trim()}\n\n${this._deptHeadPrompt()}`.trim(),
      };
      await this._runStage(managerIdx, finalAgent, finalAsk, this._llmFor(managerIdx));
      this._panel.webview.postMessage({ command: 'status', message: '✅ 부서 프로젝트 완료', ok: true });
    } catch (e) {
      this._panel.webview.postMessage({ command: 'streamEnd', index: managerIdx });
      this._panel.webview.postMessage({ command: 'error', index: managerIdx, message: this._interpretError(e as Error) });
    } finally {
      this._projectRunning = false;
      this._panel.webview.postMessage({ command: 'projectState', on: false });
    }
  }

  private async _refreshModels(index = -1) {
    const o = index >= 0 ? this._agentEngines[index] : undefined;
    const engine = o?.engine || this._engine;
    const llm = o ? this._llmFor(index) : this._llm;
    try {
      const models = await llm.getModels();
      // CLI 엔진은 모델 선택 불필요 — getModels가 라벨 하나를 반환
      if (models.length && !llm.getModel() && !isCliEngine(engine)) {
        llm.setModel(models[0].name);
        if (o) {
          o.model = models[0].name;
          await this._context.globalState.update('kingcle_agent_engines', this._agentEngines);
        } else {
          this._context.globalState.update('kingcle_model', models[0].name);
        }
      }
      this._panel.webview.postMessage({
        command: 'models', engine, isCli: isCliEngine(engine),
        models, current: llm.getModel(), index,
      });
    } catch {
      this._panel.webview.postMessage({ command: 'models', engine, isCli: isCliEngine(engine), models: [], current: '', index });
    }
  }

  private _trimHistory(history: ChatMessage[], budgetChars: number): ChatMessage[] {
    const out: ChatMessage[] = [];
    let total = 0;
    for (let i = history.length - 1; i >= 0; i--) {
      const len = history[i].content.length;
      if (total + len > budgetChars && out.length > 0) break;
      out.unshift(history[i]);
      total += len;
    }
    return out;
  }

  // ── 부서 간판: 고객 회사명 붙이기 (예: "킹클코치 마케팅부") ──
  private _deptLabel(): string {
    const c = ((this._context.globalState.get('kingcle_company') as string) || '').trim();
    if (c && this._spec) return `${c} ${this._spec.labelSuffix}`;
    return this._theme.label;
  }

  private async _applyCompany(name: string) {
    await this._context.globalState.update('kingcle_company', name);
    const label = this._deptLabel();
    this._panel.title = label;
    this._panel.webview.postMessage({ command: 'deptLabel', label });
  }

  // 온보딩 브리핑에서 "이름/브랜드:" 값 추출 — (예:…) 같은 미기입 값은 무시
  private _parseBrand(onboarding: string): string {
    const m = onboarding.match(/이름\/브랜드\s*[:：]\s*(.+)/);
    if (!m) return '';
    const v = m[1].trim();
    if (!v || v.startsWith('(')) return '';
    return v.replace(/\(.*?\)/g, '').trim().slice(0, 20);
  }

  private async _handleRenameDept() {
    const current = ((this._context.globalState.get('kingcle_company') as string) || '').trim();
    const input = await vscode.window.showInputBox({
      title: '부서 간판 — 회사/브랜드 이름',
      prompt: '비우고 확인하면 기본(AI 마케팅부)으로 돌아갑니다',
      value: current,
      placeHolder: '예: 킹클코치',
    });
    if (input === undefined) return;
    await this._applyCompany(input.trim());
  }

  // ── 직원별 LLM 프로바이더 ──
  private _engineFor(index: number): EngineType {
    return this._agentEngines[index]?.engine || this._engine;
  }

  private _llmFor(index: number): LLMProvider {
    const o = this._agentEngines[index];
    if (!o) return this._llm;
    const key = `${o.engine}::${o.model}`;
    let p = this._llmCache.get(key);
    if (!p) {
      p = new LLMProvider(o.engine, o.model, this._llm.getContextLength());
      p.setAgentMode(
        !!this._context.globalState.get('kingcle_agent_mode'),
        (this._context.globalState.get('kingcle_workdir') as string) || '',
      );
      this._llmCache.set(key, p);
    }
    return p;
  }

  private _setAgentModeAll(on: boolean, dir: string) {
    this._llm.setAgentMode(on, dir);
    for (const p of this._llmCache.values()) p.setAgentMode(on, dir);
  }

  // 직원 시스템 프롬프트 조립: 두뇌(브레인팩) + 온보딩 브리핑 + 실물 제작 모드 계약
  private _systemFor(agent: WsAgent, llm: LLMProvider): string[] {
    const sysParts: string[] = [];
    if (agent.systemPrompt && agent.systemPrompt.trim()) sysParts.push(agent.systemPrompt);
    // 온보딩 브리핑(회사 확정값) — 등록되어 있으면 전 직원 공통 주입
    const onboarding = (this._context.globalState.get('kingcle_onboarding') as string) || '';
    if (onboarding.trim()) {
      sysParts.push(`<onboarding_brief>\n아래는 사용자가 등록한 온보딩 브리핑이다. 이 내용을 "온보딩 확정값"으로 사용한다.\n\n${onboarding}\n</onboarding_brief>`);
    }
    // 실물 제작 모드 — 작업 폴더 계약 주입 (AGENT_MODE_DESIGN.md §5)
    if (llm.isAgentModeActive()) {
      const dir = (this._context.globalState.get('kingcle_workdir') as string) || '';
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

  private async _handleChat(index: number, text: string) {
    const agent = this._agents[index];
    if (!agent) return;

    const llm = this._llmFor(index);
    if (!isCliEngine(this._engineFor(index)) && !llm.getModel()) {
      this._panel.webview.postMessage({ command: 'error', index, message: '⚙️ 먼저 상단에서 AI 엔진(또는 모델)을 연결해주세요.' });
      return;
    }

    const sysParts = this._systemFor(agent, llm);
    const messages: ChatMessage[] = [];
    if (sysParts.length) {
      messages.push({ role: 'system', content: sysParts.join('\n\n') });
    }
    this._histories[index].push({ role: 'user', content: text });
    const budget = llm.getContextLength() * 2;
    messages.push(...this._trimHistory(this._histories[index], budget));

    this._panel.webview.postMessage({ command: 'thinking', index, enabled: true });

    let full = '';
    let started = false;
    try {
      await llm.chatStream(messages, (chunk) => {
        if (!started) {
          started = true;
          this._panel.webview.postMessage({ command: 'thinking', index, enabled: false });
          this._panel.webview.postMessage({ command: 'streamStart', index, icon: agent.icon });
        }
        full += chunk;
        this._panel.webview.postMessage({ command: 'streamChunk', index, text: chunk });
      });
      this._histories[index].push({ role: 'assistant', content: full });
      this._panel.webview.postMessage({ command: 'streamEnd', index });
    } catch (e) {
      this._panel.webview.postMessage({ command: 'thinking', index, enabled: false });
      this._panel.webview.postMessage({ command: 'streamEnd', index });
      this._panel.webview.postMessage({ command: 'error', index, message: this._interpretError(e as Error) });
    }
  }

  private _interpretError(e: Error): string {
    const m = e.message.toLowerCase();
    if (m.includes('econnrefused') || m.includes('fetch failed') || m.includes('failed to fetch') || m.includes('network')) {
      return '⚠️ AI 엔진에 연결할 수 없습니다. 상단 [연결 확인]을 눌러보세요.\n• BYO-CLI(클로드/코덱스/제미나이): 해당 CLI 설치·로그인 확인\n• Ollama: ollama serve 실행 / LM Studio: 서버 시작';
    }
    if (m.includes('abort') || m.includes('timeout') || m.includes('timed out')) {
      return '⚠️ 응답이 중단됐습니다. 잠시 후 다시 시도하거나 대화를 초기화해주세요.';
    }
    return `⚠️ 오류: ${e.message}`;
  }

  public dispose() {
    WorkspacePanel.current = undefined;
    this._panel.dispose();
    while (this._disposables.length) { this._disposables.pop()?.dispose(); }
  }

  // ───────────────────────────────────────────────────────────
  private _getHtml(): string {
    const t = this._theme;
    const boot = { deptTag: t.deptTag, label: this._deptLabel(), icon: t.icon, tagline: t.tagline };
    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
:root{
  --accent:${t.accent}; --accent2:${t.accent2}; --glow:${t.glow};
  --bg:#eef1f8; --panel:#ffffff; --line:rgba(28,32,64,.09);
  --txt:#181a2e; --muted:#6a6d85; --muted2:#a2a4b8;
  --card-sh:0 6px 24px rgba(28,32,64,.07); --card-sh-hi:0 24px 50px -20px var(--glow);
}
*{box-sizing:border-box; margin:0; padding:0}
html,body{height:100%}
body{
  font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',system-ui,-apple-system,sans-serif;
  color:var(--txt); overflow:hidden;
  background:
    radial-gradient(1200px 700px at 8% -12%, ${t.glow}, transparent 56%),
    radial-gradient(1000px 640px at 112% 2%, rgba(96,132,255,.12), transparent 55%),
    linear-gradient(180deg,#ffffff 0%,#eef1f8 100%);
}
.view{position:absolute; inset:0; display:flex; flex-direction:column; opacity:0; pointer-events:none; transition:opacity .45s ease}
.view.active{opacity:1; pointer-events:auto}
.hidden{display:none}

/* ── 스크롤 ── */
::-webkit-scrollbar{width:10px; height:10px}
::-webkit-scrollbar-thumb{background:rgba(28,32,64,.16); border-radius:20px; border:2px solid transparent; background-clip:content-box}
::-webkit-scrollbar-thumb:hover{background:rgba(28,32,64,.28); background-clip:content-box}

/* ══════════ 대시보드 ══════════ */
#dashboard{overflow-y:auto; align-items:center}
.dept-hero{
  width:100%; max-width:1180px; padding:56px 44px 26px; text-align:center;
  display:flex; flex-direction:column; align-items:center; animation:heroIn .8s cubic-bezier(.2,.8,.2,1) both;
}
.dept-tag{font-size:11.5px; letter-spacing:5px; font-weight:800; color:var(--accent); margin-bottom:20px; opacity:0; animation:fadeUp .7s .1s both}
.orb-wrap{position:relative; margin-bottom:22px; opacity:0; animation:fadeUp .8s .15s both}
.orb{
  width:92px; height:92px; border-radius:26px; display:grid; place-items:center; font-size:44px; position:relative;
  background:linear-gradient(160deg,#ffffff,#eef2fb);
  box-shadow:0 18px 44px -14px var(--glow), 0 3px 10px rgba(28,32,64,.08), inset 0 1px 0 #fff;
}
.orb::after{content:''; position:absolute; inset:-2px; border-radius:28px; padding:2px;
  background:linear-gradient(140deg, var(--accent), var(--accent2) 60%, transparent);
  -webkit-mask:linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite:xor; mask-composite:exclude; opacity:.85}
.orb-glow{position:absolute; inset:-26px; border-radius:50%; background:radial-gradient(circle, var(--glow), transparent 66%); filter:blur(10px); z-index:-1; animation:pulse 3.6s ease-in-out infinite}
.dept-name{font-size:34px; font-weight:800; letter-spacing:-.6px; margin-bottom:10px; opacity:0; animation:fadeUp .8s .2s both;
  background:linear-gradient(115deg,#20223a 15%, var(--accent)); -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent}
.dept-line{font-size:14.5px; color:var(--muted); margin-bottom:22px; opacity:0; animation:fadeUp .8s .25s both}
.hero-chips{display:flex; gap:10px; flex-wrap:wrap; justify-content:center; opacity:0; animation:fadeUp .8s .3s both}
.chip{
  display:inline-flex; align-items:center; gap:8px; padding:8px 15px; border-radius:100px; font-size:12.5px; font-weight:600;
  background:var(--panel); border:1px solid var(--line); color:var(--muted); box-shadow:var(--card-sh);
}
.chip.live{color:var(--txt)} .chip .dot{width:7px; height:7px; border-radius:50%; background:var(--accent); box-shadow:0 0 10px var(--accent); animation:pulse 2s infinite}
.chip.engine{cursor:pointer; transition:.2s} .chip.engine:hover{border-color:var(--accent); color:var(--txt)}
.chip.ob{cursor:pointer; transition:.2s} .chip.ob:hover{border-color:var(--accent); color:var(--txt)}
.chip.ob.on{border-color:var(--accent); color:var(--accent)}
.icon-btn.on{color:var(--accent); border-color:var(--accent)}

.team-wrap{width:100%; max-width:1180px; padding:14px 44px 60px}
.section-label{font-size:12px; letter-spacing:2px; color:var(--muted2); font-weight:800; margin:22px 4px 14px; text-transform:uppercase}
.manager-card{
  display:flex; align-items:center; gap:18px; padding:18px 22px; margin-bottom:10px; border-radius:22px; cursor:pointer; position:relative; overflow:hidden;
  background:var(--panel); border:1px solid var(--line); box-shadow:var(--card-sh); transition:.28s cubic-bezier(.2,.8,.2,1); animation:fadeUp .6s both;
}
.manager-card::before{content:''; position:absolute; inset:0; background:var(--accent); opacity:.05; pointer-events:none}
.manager-card:hover{transform:translateY(-3px); border-color:var(--accent); box-shadow:var(--card-sh-hi)}
.manager-card .m-orb{width:60px; height:60px; border-radius:50%; display:grid; place-items:center; font-size:30px; flex-shrink:0; position:relative; overflow:hidden;
  background:linear-gradient(150deg, var(--accent), var(--accent2)); box-shadow:0 10px 24px -8px var(--glow), 0 0 0 3px #fff, 0 0 0 4px var(--line)}
.manager-card .m-orb img{width:100%; height:100%; object-fit:cover}
.m-txt{position:relative} .m-txt .m-role{font-size:11px; letter-spacing:2px; color:var(--accent); font-weight:800; margin-bottom:3px}
.m-txt .m-name{font-size:18px; font-weight:800}
.m-cta{margin-left:auto; font-size:13px; color:var(--accent); font-weight:700; position:relative}

.team-grid{display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:16px}
@media (max-width:760px){.team-grid{grid-template-columns:repeat(2, minmax(0,1fr)) !important}}
@media (max-width:460px){.team-grid{grid-template-columns:1fr !important}}
.agent-card{
  position:relative; padding:30px 20px 24px; border-radius:24px; cursor:pointer; text-align:center;
  background:var(--panel); border:1px solid var(--line); box-shadow:var(--card-sh);
  transition:transform .28s cubic-bezier(.2,.8,.2,1), border-color .28s, box-shadow .28s; animation:cardIn .6s both;
}
.agent-card:hover{transform:translateY(-6px); border-color:var(--accent); box-shadow:var(--card-sh-hi)}
.agent-card:hover .a-avatar{transform:scale(1.05)}
.agent-card:hover .a-cta{gap:9px}
.a-avatar{
  width:96px; height:96px; border-radius:50%; margin:0 auto 16px; position:relative; overflow:hidden; transition:.28s;
  background:linear-gradient(165deg,#f4f7fd,#e7ecf8);
  box-shadow:0 14px 30px -12px var(--glow), 0 0 0 4px #fff, 0 0 0 5px var(--line);
}
.a-avatar img{width:100%; height:100%; object-fit:cover; display:block}
.a-emoji{position:absolute; inset:0; display:grid; place-items:center; font-size:46px}
.a-name{font-size:17px; font-weight:800; margin-bottom:5px; letter-spacing:-.2px; color:var(--txt)}
.a-role{font-size:12.5px; color:var(--muted); line-height:1.5; min-height:19px}
.a-cta{display:inline-flex; align-items:center; gap:6px; margin-top:16px; font-size:12.5px; font-weight:800; color:var(--accent); transition:.28s}
.a-eng{display:inline-flex; align-items:center; gap:5px; margin-top:10px; padding:4px 11px; border-radius:100px; font-size:11px; font-weight:700; color:var(--muted); background:var(--bg); border:1px solid var(--line)}
.m-eng{display:inline-flex; align-items:center; gap:5px; margin-top:6px; padding:3px 10px; border-radius:100px; font-size:10.5px; font-weight:700; color:var(--muted); background:var(--bg); border:1px solid var(--line)}

/* ══════════ 작업창 ══════════ */
#workview{overflow:hidden}
.work-head{
  display:flex; align-items:center; gap:14px; padding:14px 22px; border-bottom:1px solid var(--line);
  background:rgba(255,255,255,.82); backdrop-filter:blur(16px); flex-shrink:0;
}
.back-btn{width:38px; height:38px; border-radius:12px; display:grid; place-items:center; cursor:pointer; font-size:17px; color:var(--muted);
  background:var(--panel); border:1px solid var(--line); box-shadow:var(--card-sh); transition:.2s; flex-shrink:0}
.back-btn:hover{color:var(--txt); border-color:var(--accent)}
.wh-orb{width:44px; height:44px; border-radius:50%; display:grid; place-items:center; font-size:22px; flex-shrink:0; overflow:hidden;
  background:linear-gradient(150deg, var(--accent), var(--accent2)); box-shadow:0 8px 20px -8px var(--glow), 0 0 0 2px #fff, 0 0 0 3px var(--line)}
.wh-orb img{width:100%; height:100%; object-fit:cover}
.wh-txt .wh-name{font-size:15.5px; font-weight:800; line-height:1.2}
.wh-txt .wh-role{font-size:12px; color:var(--muted)}
.wh-right{margin-left:auto; display:flex; align-items:center; gap:8px}
.eng-pill{padding:7px 12px; border-radius:10px; font-size:12px; font-weight:600; cursor:pointer; color:var(--muted);
  background:var(--panel); border:1px solid var(--line); transition:.18s; white-space:nowrap}
.eng-pill:hover{color:var(--txt); border-color:var(--accent)}
.eng-pill.on{color:#fff; background:linear-gradient(120deg,var(--accent),var(--accent2)); border-color:transparent; box-shadow:0 6px 16px -6px var(--glow)}
.eng-pill.rec{position:relative}
.eng-pill.rec::after{content:'추천'; position:absolute; top:-8px; right:-7px; font-size:9px; font-weight:800; padding:1px 6px; border-radius:8px; color:#fff;
  background:linear-gradient(120deg,var(--accent),var(--accent2)); box-shadow:0 3px 8px -3px var(--glow)}
.model-sel{padding:7px 10px; border-radius:10px; font-size:12px; background:var(--panel); border:1px solid var(--line); color:var(--txt); max-width:160px; cursor:pointer}
.icon-btn{width:36px; height:36px; border-radius:10px; display:grid; place-items:center; cursor:pointer; font-size:15px; color:var(--muted);
  background:var(--panel); border:1px solid var(--line); transition:.2s}
.icon-btn:hover{color:var(--txt); border-color:var(--accent)}

.chat{flex:1; overflow-y:auto; padding:28px 0}
.chat-inner{max-width:840px; margin:0 auto; padding:0 28px; display:flex; flex-direction:column; gap:20px}
.msg{display:flex; gap:13px; animation:msgIn .4s cubic-bezier(.2,.8,.2,1) both}
.msg .m-ic{width:36px; height:36px; border-radius:50%; display:grid; place-items:center; font-size:18px; flex-shrink:0; overflow:hidden}
.msg .m-ic img{width:100%; height:100%; object-fit:cover}
.msg.ai .m-ic{background:linear-gradient(155deg,#ffffff,#eef2fb); border:1px solid var(--line); box-shadow:var(--card-sh)}
.msg .bubble{padding:13px 17px; border-radius:16px; font-size:14.5px; line-height:1.72; max-width:76%; word-break:break-word}
.msg.ai .bubble{background:var(--panel); border:1px solid var(--line); box-shadow:var(--card-sh); border-top-left-radius:5px}
.msg.me{flex-direction:row-reverse}
.msg.me .m-ic{background:linear-gradient(150deg,var(--accent),var(--accent2)); color:#fff; font-weight:800; border:none}
.msg.me .bubble{background:linear-gradient(150deg,var(--accent),var(--accent2)); color:#fff; border:none; border-top-right-radius:5px; box-shadow:0 10px 24px -12px var(--glow)}
.bubble b{font-weight:700} .msg.ai .bubble b{color:#0e0f1c} .bubble .cur{display:inline-block; width:8px; height:16px; background:currentColor; vertical-align:text-bottom; margin-left:2px; border-radius:2px; animation:blink 1s steps(2) infinite; opacity:.6}

/* ── 직원 답변 마크다운 ── */
.msg.ai .bubble p{margin:3px 0}
.msg.ai .bubble h1,.msg.ai .bubble h2,.msg.ai .bubble h3,.msg.ai .bubble h4{margin:13px 0 5px; font-weight:800; line-height:1.4; color:#0e0f1c}
.msg.ai .bubble h1{font-size:17.5px} .msg.ai .bubble h2{font-size:16px} .msg.ai .bubble h3{font-size:15px} .msg.ai .bubble h4{font-size:14.5px}
.msg.ai .bubble h1:first-child,.msg.ai .bubble h2:first-child,.msg.ai .bubble h3:first-child,.msg.ai .bubble h4:first-child{margin-top:2px}
.msg.ai .bubble ul,.msg.ai .bubble ol{margin:5px 0; padding-left:22px}
.msg.ai .bubble li{margin:3px 0}
.msg.ai .bubble code{font-family:Consolas,'D2Coding',monospace; font-size:13px; background:#eef1f8; border:1px solid var(--line); border-radius:5px; padding:1px 5px}
.msg.ai .bubble pre{background:#f4f6fb; border:1px solid var(--line); border-radius:10px; padding:11px 13px; margin:7px 0; overflow-x:auto}
.msg.ai .bubble pre code{background:none; border:none; padding:0; font-size:12.5px; line-height:1.6}
.msg.ai .bubble blockquote{border-left:3px solid var(--accent); margin:6px 0; padding:2px 12px; color:var(--muted)}
.msg.ai .bubble hr{border:none; border-top:1px solid var(--line); margin:11px 0}
.tblw{overflow-x:auto; margin:7px 0}
.tblw table{border-collapse:collapse; font-size:13px}
.tblw th,.tblw td{border:1px solid var(--line); padding:6px 10px; text-align:left; vertical-align:top}
.tblw th{background:rgba(28,32,64,.045); font-weight:700; white-space:nowrap}
.typing{display:flex; gap:5px; padding:5px 2px} .typing span{width:7px; height:7px; border-radius:50%; background:var(--muted2); animation:bounce 1.3s infinite}
.typing span:nth-child(2){animation-delay:.18s} .typing span:nth-child(3){animation-delay:.36s}

.welcome{max-width:840px; margin:0 auto; padding:42px 28px; text-align:center; color:var(--muted)}
.welcome .w-orb{width:84px; height:84px; border-radius:50%; margin:0 auto 18px; display:grid; place-items:center; font-size:40px; overflow:hidden;
  background:linear-gradient(150deg,var(--accent),var(--accent2)); box-shadow:0 18px 44px -14px var(--glow), 0 0 0 4px #fff, 0 0 0 5px var(--line)}
.welcome .w-orb img{width:100%; height:100%; object-fit:cover}
.welcome h3{font-size:20px; color:var(--txt); font-weight:800; margin-bottom:8px}
.welcome p{font-size:14px; line-height:1.7}
.qa{display:flex; gap:9px; flex-wrap:wrap; justify-content:center; margin-top:20px}
.qa button{padding:9px 15px; border-radius:100px; font-size:12.5px; color:var(--muted); background:var(--panel); border:1px solid var(--line); box-shadow:var(--card-sh); cursor:pointer; transition:.2s}
.qa button:hover{color:var(--txt); border-color:var(--accent)}

.composer{flex-shrink:0; padding:16px 28px 22px; border-top:1px solid var(--line); background:rgba(255,255,255,.82); backdrop-filter:blur(16px)}
.composer-inner{max-width:840px; margin:0 auto; display:flex; gap:11px; align-items:flex-end;
  background:var(--panel); border:1px solid var(--line); border-radius:18px; padding:9px 9px 9px 18px; box-shadow:var(--card-sh); transition:border-color .2s, box-shadow .2s}
.composer-inner:focus-within{border-color:var(--accent); box-shadow:0 0 0 3px var(--glow)}
.composer textarea{flex:1; background:none; border:none; outline:none; color:var(--txt); font-family:inherit; font-size:14.5px; line-height:1.6; resize:none; max-height:180px; padding:7px 0}
.composer textarea::placeholder{color:var(--muted2)}
.relay-pill{align-self:center; padding:8px 13px; border-radius:100px; font-size:12px; font-weight:700; cursor:pointer; white-space:nowrap; color:#fff;
  background:linear-gradient(120deg,var(--accent),var(--accent2)); box-shadow:0 6px 16px -6px var(--glow); transition:.2s}
.relay-pill.off{background:var(--panel); color:var(--muted); border:1px solid var(--line); box-shadow:none}
.send-btn{width:42px; height:42px; border-radius:13px; border:none; cursor:pointer; flex-shrink:0; font-size:17px; color:#fff; display:grid; place-items:center;
  background:linear-gradient(150deg,var(--accent),var(--accent2)); box-shadow:0 8px 20px -8px var(--glow); transition:.2s}
.send-btn:hover{transform:translateY(-1px)} .send-btn:disabled{opacity:.4; cursor:default; transform:none}
.hint{max-width:840px; margin:8px auto 0; font-size:11px; color:var(--muted2); text-align:center}

@keyframes heroIn{from{opacity:0} to{opacity:1}}
@keyframes fadeUp{from{opacity:0; transform:translateY(14px)} to{opacity:1; transform:translateY(0)}}
@keyframes cardIn{from{opacity:0; transform:translateY(18px) scale(.98)} to{opacity:1; transform:translateY(0) scale(1)}}
@keyframes msgIn{from{opacity:0; transform:translateY(10px)} to{opacity:1; transform:translateY(0)}}
@keyframes pulse{0%,100%{opacity:.55; transform:scale(1)} 50%{opacity:1; transform:scale(1.08)}}
@keyframes blink{0%{opacity:1} 50%{opacity:0}}
@keyframes bounce{0%,60%,100%{transform:translateY(0); opacity:.5} 30%{transform:translateY(-6px); opacity:1}}
${VOICE_CSS}
.composer .mic-btn{width:42px; height:42px; border-radius:13px; background:var(--panel); border:1px solid var(--line); color:var(--muted)}
.composer .mic-btn:hover{color:var(--txt); border-color:var(--accent)}
.composer .mic-btn.recording{background:#e5484d; border-color:#e5484d; color:#fff}
.composer .mic-note{max-width:840px; margin:6px auto 0; color:var(--muted)}
</style>
</head>
<body>

<!-- ══════════ 대시보드 ══════════ -->
<div class="view" id="dashboard">
  <div class="dept-hero">
    <div class="dept-tag" id="deptTag"></div>
    <div class="orb-wrap"><div class="orb-glow"></div><div class="orb" id="deptOrb"></div></div>
    <div class="dept-name" id="deptName" style="cursor:pointer" title="클릭해서 회사 이름 붙이기 (예: 킹클코치 마케팅부)" onclick="renameDept()"></div>
    <div class="dept-line" id="deptLine"></div>
    <div class="hero-chips">
      <div class="chip live"><span class="dot"></span><span id="staffCount">직원 출근</span></div>
      <div class="chip engine" id="engineChip" onclick="focusFirstAgent()">⚙️ <span id="engineLabel">엔진 연결</span></div>
      <div class="chip ob" id="obChip" onclick="setOb()">📋 <span id="obLabel">온보딩 등록</span></div>
    </div>
  </div>
  <div class="team-wrap">
    <div id="managerSlot"></div>
    <div class="section-label" id="teamLabel">TEAM</div>
    <div class="team-grid" id="teamGrid"></div>
  </div>
</div>

<!-- ══════════ 작업창 ══════════ -->
<div class="view" id="workview">
  <div class="work-head">
    <div class="back-btn" id="backBtn" onclick="goDashboard()">←</div>
    <div class="wh-orb" id="whOrb"></div>
    <div class="wh-txt"><div class="wh-name" id="whName"></div><div class="wh-role" id="whRole"></div></div>
    <div class="wh-right">
      <div class="eng-pills" id="engPills" style="display:flex; gap:6px"></div>
      <select class="model-sel" id="modelSel" style="display:none" onchange="pickModel(this.value)"></select>
      <div class="icon-btn" id="agentBtn" title="실물 제작 모드 — 직원이 작업 폴더에서 실제 파일을 만듭니다" onclick="setAgent()">🛠️</div>
      <div class="icon-btn" id="obBtn" title="온보딩 브리핑 등록·관리" onclick="setOb()">📋</div>
      <div class="icon-btn" title="연결 확인" onclick="testConn()">🔗</div>
      <div class="icon-btn" title="대화 초기화" onclick="clearChat()">🗑️</div>
    </div>
  </div>
  <div class="chat" id="chat"><div class="chat-inner" id="chatInner"></div></div>
  <div class="composer">
    <div class="composer-inner">
      <div class="relay-pill" id="relayPill" style="display:none" onclick="toggleRelay()">🏢 부서 릴레이 ON</div>
      <textarea id="input" rows="1" placeholder="직원에게 업무를 지시하세요…  (Enter 전송 · Shift+Enter 줄바꿈)"></textarea>
      ${micButton()}
      <button class="send-btn" id="sendBtn" onclick="send()">↑</button>
    </div>
    <div class="hint" id="hint"></div>
  </div>
</div>

<script>
const vscode = acquireVsCodeApi();
${voiceScript('input')}
const BOOT = ${JSON.stringify(boot)};
let AGENTS = [];
let hasManager = false;
let active = -1;
let engine = 'claude';
let isCli = true;
let streaming = false;
let projectOn = false;
let relayOn = true;
let curBubble = null, curRaw = '';

const ENG = [
  {id:'claude', label:'클로드'}, {id:'codex', label:'코덱스'}, {id:'gemini', label:'제미나이'},
  {id:'ollama', label:'Ollama'}, {id:'lmstudio', label:'LM Studio'},
];
function engLabel(id){ const e = ENG.find(x=>x.id===id); return e?e.label:id; }

function esc(s){ return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function fmt(s){ return esc(s).replace(/\\*\\*(.+?)\\*\\*/g,'<b>$1</b>').replace(/\\n/g,'<br>'); }
// ── 마크다운 렌더러(직원 답변용) — 헤딩·표·리스트·코드블록·인용·구분선 ──
function mdInline(s){
  return esc(s)
    .replace(/\`([^\`]+)\`/g,'<code>$1</code>')
    .replace(/\\*\\*(.+?)\\*\\*/g,'<b>$1</b>')
    .replace(/(^|[^*])\\*([^*]+)\\*/g,'$1<i>$2</i>');
}
function md(src){
  const lines = src.replace(/\\r/g,'').split('\\n');
  const out = [];
  let i = 0, list = null;
  const closeList = ()=>{ if(list){ out.push('</'+list+'>'); list=null; } };
  const openList = t=>{ if(list!==t){ closeList(); out.push('<'+t+'>'); list=t; } };
  const rowCells = r=>r.replace(/^\\s*\\|/,'').replace(/\\|\\s*$/,'').split('|').map(c=>mdInline(c.trim()));
  while(i < lines.length){
    const L = lines[i];
    if(/^\\s*\`\`\`/.test(L)){
      closeList();
      const buf = []; i++;
      while(i < lines.length && !/^\\s*\`\`\`/.test(lines[i])){ buf.push(lines[i]); i++; }
      i++;
      out.push('<pre><code>'+esc(buf.join('\\n'))+'</code></pre>');
      continue;
    }
    if(/^\\s*\\|/.test(L) && i+1 < lines.length && /^\\s*\\|?[\\s:|-]+\\|[\\s:|-]*$/.test(lines[i+1])){
      closeList();
      const head = rowCells(L); i += 2;
      let t = '<div class="tblw"><table><thead><tr>'+head.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>';
      while(i < lines.length && /^\\s*\\|/.test(lines[i])){
        t += '<tr>'+rowCells(lines[i]).map(c=>'<td>'+c+'</td>').join('')+'</tr>'; i++;
      }
      out.push(t+'</tbody></table></div>');
      continue;
    }
    let m;
    if((m = L.match(/^\\s*(#{1,4})\\s+(.*)/))){ closeList(); const h=m[1].length; out.push('<h'+h+'>'+mdInline(m[2])+'</h'+h+'>'); }
    else if(/^\\s*([-*_])\\1{2,}\\s*$/.test(L)){ closeList(); out.push('<hr>'); }
    else if((m = L.match(/^\\s*>\\s?(.*)/))){ closeList(); out.push('<blockquote>'+mdInline(m[1])+'</blockquote>'); }
    else if((m = L.match(/^\\s*[-*•]\\s+(.*)/))){ openList('ul'); out.push('<li>'+mdInline(m[1])+'</li>'); }
    else if((m = L.match(/^\\s*\\d+[.)]\\s+(.*)/))){ openList('ol'); out.push('<li>'+mdInline(m[1])+'</li>'); }
    else if(!L.trim()){ closeList(); }
    else { closeList(); out.push('<p>'+mdInline(L)+'</p>'); }
    i++;
  }
  closeList();
  return out.join('');
}
// 직원 얼굴: 캐릭터 이미지(avatar)가 있으면 사진, 없으면 이모지 폴백
function faceHtml(a){ return a && a.avatar ? '<img src="'+a.avatar+'" alt="">' : (a ? a.icon : '🤖'); }

// ── 대시보드 렌더 ──
function renderDashboard(){
  document.getElementById('deptTag').textContent = BOOT.deptTag;
  document.getElementById('deptOrb').textContent = BOOT.icon;
  document.getElementById('deptName').textContent = BOOT.label;
  document.getElementById('deptLine').textContent = BOOT.tagline;

  const workers = AGENTS.filter(a=>!a.isManager);
  document.getElementById('staffCount').textContent = AGENTS.length + '인 출근';

  const mSlot = document.getElementById('managerSlot');
  mSlot.innerHTML = '';
  const mgr = AGENTS.find(a=>a.isManager);
  if(mgr){
    const d = document.createElement('div');
    d.className = 'manager-card';
    d.onclick = ()=>openAgent(mgr._idx);
    d.innerHTML = '<div class="m-orb">'+faceHtml(mgr)+'</div><div class="m-txt"><div class="m-role">부서장 · '+esc(mgr.role)+'</div><div class="m-name">'+esc(mgr.name)+'</div><div class="m-eng">⚙️ '+engLabel(mgr.engine||engine)+'</div></div><div class="m-cta">팀 조율 지시 →</div>';
    mSlot.appendChild(d);
    document.getElementById('teamLabel').style.display = '';
  } else {
    document.getElementById('teamLabel').style.display = workers.length>1 ? '' : 'none';
  }

  const grid = document.getElementById('teamGrid');
  grid.innerHTML = '';
  // 직원 수에 맞춰 균형 배치: 6→3열(3+3), 4→2열(2+2), 5→3열(3+2), 2·3→그대로
  const nw = workers.length;
  const nCols = nw <= 3 ? Math.max(nw,1) : (nw === 4 ? 2 : 3);
  grid.style.gridTemplateColumns = 'repeat('+nCols+', minmax(0,1fr))';
  workers.forEach((a,i)=>{
    const c = document.createElement('div');
    c.className = 'agent-card';
    c.style.animationDelay = (0.05*i + 0.35)+'s';
    c.onclick = ()=>openAgent(a._idx);
    var av = a.avatar ? '<img src="'+a.avatar+'" alt="">' : '<span class="a-emoji">'+a.icon+'</span>';
    c.innerHTML = '<div class="a-avatar">'+av+'</div><div class="a-name">'+esc(a.name)+'</div><div class="a-role">'+esc(a.role)+'</div><div><span class="a-eng">⚙️ '+engLabel(a.engine||engine)+'</span></div><div class="a-cta">지시하기 →</div>';
    grid.appendChild(c);
  });
}

// ── 뷰 전환 ──
function show(id){
  ['dashboard','workview'].forEach(v=>document.getElementById(v).classList.toggle('active', v===id));
}
function goDashboard(){ if(AGENTS.length<=1) return; active=-1; show('dashboard'); }
function focusFirstAgent(){ if(AGENTS[0]) openAgent(AGENTS[0]._idx); }

function openAgent(idx){
  active = idx;
  const a = AGENTS.find(x=>x._idx===idx);
  document.getElementById('whOrb').innerHTML = faceHtml(a);
  document.getElementById('whName').textContent = a.name;
  document.getElementById('whRole').textContent = a.role;
  document.getElementById('backBtn').style.display = AGENTS.length<=1 ? 'none' : 'grid';
  renderEngPills();
  updateRelayPill();
  renderChat(idx);
  show('workview');
  // 매칭 전 추천 안내 — 선택은 고객, 추천만 표시
  const hint = document.getElementById('hint');
  if(a.rec && a.rec.engine!==agentEngine(idx)){
    hint.textContent = '💡 '+a.name+' 직원은 '+engLabel(a.rec.engine)+' 매칭을 추천합니다 — '+a.rec.why;
  } else { hint.textContent = ''; }
  vscode.postMessage({command:'getModels', index:idx});
  setTimeout(()=>document.getElementById('input').focus(), 300);
}

// ── 엔진 pill — 지금 보고 있는 직원에게 엔진 매칭 (직원별 LLM) ──
function agentEngine(idx){ const a=AGENTS.find(x=>x._idx===idx); return (a&&a.engine)||engine; }
function renderEngPills(){
  const wrap = document.getElementById('engPills');
  wrap.innerHTML = '';
  const cur = agentEngine(active);
  const rec = (AGENTS.find(x=>x._idx===active)||{}).rec;
  ENG.forEach(e=>{
    const b = document.createElement('div');
    const isRec = !!(rec && rec.engine===e.id);
    b.className = 'eng-pill'+(e.id===cur?' on':'')+(isRec?' rec':'');
    b.textContent = e.label;
    b.title = isRec ? ('💡 추천: '+rec.why) : ('이 직원에게 '+e.label+' 엔진 매칭');
    b.onclick = ()=>{
      const a=AGENTS.find(x=>x._idx===active); if(a) a.engine=e.id;
      renderEngPills(); renderDashboard();
      vscode.postMessage({command:'setEngine', engine:e.id, index:active});
    };
    wrap.appendChild(b);
  });
}

// ── 채팅 ──
const CHATS = {};
function renderChat(idx){
  const inner = document.getElementById('chatInner');
  const a = AGENTS.find(x=>x._idx===idx);
  const msgs = CHATS[idx] || [];
  if(msgs.length===0){
    inner.innerHTML = '<div class="welcome"><div class="w-orb">'+faceHtml(a)+'</div><h3>'+esc(a.name)+' 직원이 대기 중입니다</h3><p>'+esc(a.role)+' 담당입니다. 아래에 업무를 지시하면 바로 시작합니다.</p></div>';
    return;
  }
  inner.innerHTML = '';
  msgs.forEach(m=>inner.appendChild(makeMsg(m.role, m.content, faceHtml(a))));
  scrollDown();
}
function makeMsg(role, content, face){
  const d = document.createElement('div');
  d.className = 'msg '+(role==='me'?'me':'ai');
  d.innerHTML = '<div class="m-ic">'+(role==='me'?'나':face)+'</div><div class="bubble">'+(role==='me'?fmt(content):md(content))+'</div>';
  return d;
}
function scrollDown(){ const c=document.getElementById('chat'); c.scrollTop=c.scrollHeight; }

function send(){
  const el = document.getElementById('input');
  const text = el.value.trim();
  if(!text || streaming || projectOn || active<0) return;
  el.value=''; autoGrow(el);
  (CHATS[active]=CHATS[active]||[]).push({role:'me', content:text});
  const a = AGENTS.find(x=>x._idx===active);
  const inner = document.getElementById('chatInner');
  const w = inner.querySelector('.welcome'); if(w) inner.innerHTML='';
  inner.appendChild(makeMsg('me', text, faceHtml(a)));
  scrollDown();
  streaming = true; document.getElementById('sendBtn').disabled = true;
  vscode.postMessage({command:'chat', index:active, text, relay: !!(a&&a.isManager&&relayOn)});
}
// 부서 릴레이(부서장 전용): ON=부서 프로젝트 오케스트레이션, OFF=전략기획 단독 대화
function toggleRelay(){ relayOn=!relayOn; updateRelayPill(); }
function updateRelayPill(){
  const p=document.getElementById('relayPill'); if(!p) return;
  const a=AGENTS.find(x=>x._idx===active);
  p.style.display = (a&&a.isManager) ? '' : 'none';
  p.classList.toggle('off', !relayOn);
  p.textContent = relayOn ? '🏢 부서 릴레이 ON' : '👤 단독 대화';
}
function pickModel(m){ vscode.postMessage({command:'setModel', model:m, index:active}); }
function testConn(){ vscode.postMessage({command:'testConnection', index:active}); }
function setOb(){ vscode.postMessage({command:'setOnboarding'}); }
function setAgent(){ vscode.postMessage({command:'setAgentMode'}); }
function renameDept(){ vscode.postMessage({command:'renameDept'}); }
function updateAgent(on, dir){
  const b=document.getElementById('agentBtn');
  if(b){ b.classList.toggle('on', !!on); b.title = on ? ('🛠️ 실물 제작 모드 ON — 작업 폴더: '+dir) : '실물 제작 모드 — 직원이 작업 폴더에서 실제 파일을 만듭니다'; }
}
function updateOb(on){
  const chip=document.getElementById('obChip'), btn=document.getElementById('obBtn'), label=document.getElementById('obLabel');
  if(label) label.textContent = on ? '온보딩 적용 중' : '온보딩 등록';
  if(chip) chip.classList.toggle('on', !!on);
  if(btn){ btn.classList.toggle('on', !!on); btn.title = on ? '온보딩 브리핑 적용 중 — 클릭해서 관리' : '온보딩 브리핑 등록·관리'; }
}
function clearChat(){ if(active<0) return; CHATS[active]=[]; vscode.postMessage({command:'clearHistory', index:active}); renderChat(active); }

// ── textarea 자동 높이 ──
function autoGrow(el){ el.style.height='auto'; el.style.height=Math.min(el.scrollHeight,180)+'px'; }
document.getElementById('input').addEventListener('input', e=>autoGrow(e.target));
document.getElementById('input').addEventListener('keydown', e=>{
  if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); send(); }
});

// ── 익스텐션 → 웹뷰 ──
window.addEventListener('message', e=>{
  const m = e.data;
  switch(m.command){
    case 'boot':{
      engine = m.engine;
      AGENTS = m.agents.map((a,i)=>({...a, _idx:i, engine:(m.engines&&m.engines[i])||m.engine, rec:(m.recs&&m.recs[i])||null, isManager:false}));
      if(m.hasManager){ AGENTS.forEach(a=>{ if(/manager/i.test(a.name)||a.role.includes('총괄')||a.role.includes('부서장')) a.isManager=true; }); }
      hasManager = m.hasManager;
      if(typeof m.managerIdx==='number' && m.managerIdx>=0 && AGENTS[m.managerIdx]){ AGENTS[m.managerIdx].isManager=true; hasManager=true; }
      updateEngineChip();
      updateOb(!!m.onboarding);
      updateAgent(!!m.agentMode, m.workdir||'');
      renderDashboard();
      // 자동 스케일: 직원 1명이면 대시보드 건너뛰고 바로 작업창
      if(AGENTS.length===1){ openAgent(AGENTS[0]._idx); }
      else { show('dashboard'); }
      break;
    }
    case 'models':{
      if(typeof m.index==='number' && m.index>=0){
        const a=AGENTS.find(x=>x._idx===m.index);
        if(a && a.engine!==m.engine){ a.engine=m.engine; renderDashboard(); }
        if(m.index!==active){ break; }
      } else { engine = m.engine; isCli = m.isCli; }
      renderEngPills();
      const sel = document.getElementById('modelSel');
      if(m.isCli || !m.models.length){ sel.style.display='none'; }
      else{
        sel.style.display=''; sel.innerHTML='';
        m.models.forEach(md=>{ const o=document.createElement('option'); o.value=md.name; o.textContent=md.name; if(md.name===m.current)o.selected=true; sel.appendChild(o); });
      }
      updateEngineChip();
      break;
    }
    case 'thinking':{
      if(m.enabled){
        const inner=document.getElementById('chatInner');
        const a=AGENTS.find(x=>x._idx===m.index);
        const d=document.createElement('div'); d.className='msg ai'; d.id='thinkingRow';
        d.innerHTML='<div class="m-ic">'+faceHtml(a)+'</div><div class="bubble"><div class="typing"><span></span><span></span><span></span></div></div>';
        inner.appendChild(d); scrollDown();
      }
      break;
    }
    case 'streamStart':{
      const row=document.getElementById('thinkingRow');
      if(row){ curBubble=row.querySelector('.bubble'); curBubble.innerHTML='<span class="cur"></span>'; row.removeAttribute('id'); }
      curRaw='';
      break;
    }
    case 'streamChunk':{
      curRaw += m.text;
      if(curBubble){ curBubble.innerHTML = md(curRaw)+'<span class="cur"></span>'; scrollDown(); }
      break;
    }
    case 'streamEnd':{
      if(curBubble){ curBubble.innerHTML = md(curRaw); }
      if(curRaw){ (CHATS[m.index]=CHATS[m.index]||[]).push({role:'ai', content:curRaw}); }
      curBubble=null; curRaw=''; streaming=false; document.getElementById('sendBtn').disabled=projectOn;
      break;
    }
    case 'projectState': projectOn=!!m.on; document.getElementById('sendBtn').disabled=projectOn; break;
    case 'notice':{
      const inner=document.getElementById('chatInner');
      const w=inner.querySelector('.welcome'); if(w) inner.innerHTML='';
      const a=AGENTS.find(x=>x._idx===(m.index??active));
      inner.appendChild(makeMsg('ai', m.text, a?faceHtml(a):'🎯'));
      (CHATS[m.index]=CHATS[m.index]||[]).push({role:'ai', content:m.text});
      scrollDown();
      break;
    }
    case 'error':{
      const row=document.getElementById('thinkingRow'); if(row) row.remove();
      const inner=document.getElementById('chatInner');
      const a=AGENTS.find(x=>x._idx===(m.index??active));
      inner.appendChild(makeMsg('ai', m.message, a?faceHtml(a):'⚠️'));
      scrollDown(); streaming=false; document.getElementById('sendBtn').disabled=false;
      break;
    }
    case 'status':{
      document.getElementById('hint').textContent = m.message;
      setTimeout(()=>{ const h=document.getElementById('hint'); if(h.textContent===m.message) h.textContent=''; }, 3500);
      break;
    }
    case 'onboardingState': updateOb(!!m.on); break;
    case 'agentModeState': updateAgent(!!m.on, m.dir||''); break;
    case 'deptLabel':{ BOOT.label=m.label; const dn=document.getElementById('deptName'); if(dn) dn.textContent=m.label; break; }
    case 'historyCleared': break;
  }
});

function updateEngineChip(){
  document.getElementById('engineLabel').textContent = '기본 엔진 · '+engLabel(engine);
}

vscode.postMessage({command:'getModels'});
</script>
</body>
</html>`;
  }
}
