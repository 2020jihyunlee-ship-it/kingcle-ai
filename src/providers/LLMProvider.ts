import { isCliEngine, parseCli, runCli, detectCli, CLI_DEFAULTS, CLI_LABEL, AGENT_FLAGS, type CliEngine } from './CliProvider';

export type EngineType = 'ollama' | 'lmstudio' | CliEngine;

export interface LLMModel {
  name: string;
  size?: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export class LLMProvider {
  private engine: EngineType;
  private baseUrl: string;
  private model: string;
  private contextLength: number;
  // 실물 제작 모드(에이전트 모드) — CLI 엔진 전용. AGENT_MODE_DESIGN.md 참고.
  private agentMode = false;
  private workdir = '';

  constructor(engine: EngineType = 'ollama', model: string = '', contextLength: number = 2048) {
    this.engine = engine;
    this.model = model;
    this.contextLength = contextLength;
    this.baseUrl = engine === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234';
  }

  setEngine(engine: EngineType) {
    this.engine = engine;
    this.baseUrl = engine === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234';
  }

  setModel(model: string) {
    this.model = model;
  }

  getModel(): string {
    return this.model;
  }

  getContextLength(): number {
    return this.contextLength;
  }

  setContextLength(length: number) {
    this.contextLength = length;
  }

  setAgentMode(enabled: boolean, workdir: string) {
    this.agentMode = enabled;
    this.workdir = workdir;
  }

  /** 실물 제작 모드가 실제로 발동 가능한 상태인가 (CLI 엔진 + 작업 폴더). */
  isAgentModeActive(): boolean {
    return this.agentMode && !!this.workdir && isCliEngine(this.engine);
  }

  // CLI 실행 스펙 — 에이전트 모드면 자율 실행 플래그·작업 폴더·연장 타임아웃 적용
  private cliRunSetup(engine: CliEngine) {
    const spec = parseCli(this.cliCmdline(engine));
    if (this.isAgentModeActive()) {
      spec.args.push(...AGENT_FLAGS[engine]);
      return { spec, cwd: this.workdir, timeoutMs: 600000 };
    }
    return { spec, cwd: undefined, timeoutMs: undefined };
  }

  // BYO-CLI 명령(설정 override, 없으면 기본값). 설정은 machine 스코프 권장.
  private cliCmdline(engine: CliEngine): string {
    try {
      // extension host에서만 vscode 사용 가능(부재 시 기본값)
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const vscode = require('vscode');
      const v = vscode.workspace.getConfiguration('kingcle.cli').get(`${engine}Command`);
      if (typeof v === 'string' && v.trim()) return v;
    } catch {
      /* vscode 없음/미설정 → 기본값 */
    }
    return CLI_DEFAULTS[engine];
  }

  // 메시지 배열 → CLI 단일 프롬프트(시스템=직원 스킬 + 대화)
  private messagesToPrompt(messages: ChatMessage[]): string {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const convo = messages
      .filter((m) => m.role !== 'system')
      .map((m) => `${m.role === 'user' ? '사용자' : 'assistant'}: ${m.content}`)
      .join('\n\n');
    return sys ? `${sys}\n\n---\n\n${convo}` : convo;
  }

  async getModels(): Promise<LLMModel[]> {
    try {
      if (isCliEngine(this.engine)) {
        const spec = parseCli(this.cliCmdline(this.engine));
        const d = await detectCli(spec);
        if (!d.installed) throw new Error(`${CLI_LABEL[this.engine]} CLI 설치/PATH 확인이 필요해요`);
        return [{ name: `${CLI_LABEL[this.engine]} (내 CLI)`, size: d.version }];
      }
      if (this.engine === 'ollama') {
        const res = await fetch(`${this.baseUrl}/api/tags`);
        if (!res.ok) throw new Error('Ollama 연결 실패');
        const data = await res.json() as { models: Array<{ name: string; size: number }> };
        return data.models.map((m) => ({
          name: m.name,
          size: m.size ? `${(m.size / 1e9).toFixed(1)}GB` : undefined
        }));
      } else {
        const res = await fetch(`${this.baseUrl}/v1/models`);
        if (!res.ok) throw new Error('LM Studio 연결 실패');
        const data = await res.json() as { data: Array<{ id: string }> };
        return data.data.map((m) => ({ name: m.id }));
      }
    } catch (e) {
      throw new Error(`모델 목록 로딩 실패: ${(e as Error).message}`);
    }
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    if (isCliEngine(this.engine)) {
      const { spec, cwd, timeoutMs } = this.cliRunSetup(this.engine);
      return runCli(spec, this.messagesToPrompt(messages), { cwd, timeoutMs });
    }
    if (!this.model) throw new Error('모델을 먼저 선택해주세요');

    try {
      if (this.engine === 'ollama') {
        return await this.ollamaChat(messages);
      } else {
        return await this.lmstudioChat(messages);
      }
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes('context') || msg.includes('length')) {
        throw new Error(`컨텍스트 용량 초과 — 설정에서 컨텍스트 길이를 줄여보세요 (현재: ${this.contextLength})`);
      }
      throw e;
    }
  }

  private makeAbortSignal(ms = 120000) {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), ms);
    return ctrl.signal;
  }

  private async ollamaChat(messages: ChatMessage[]): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages,
        options: { num_ctx: this.contextLength },
        stream: false
      }),
      signal: this.makeAbortSignal(),
    });
    if (!res.ok) throw new Error(`Ollama 오류: ${res.status}`);
    const data = await res.json() as { message: { content: string } };
    return data.message.content;
  }

  private async lmstudioChat(messages: ChatMessage[]): Promise<string> {
    const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages,
        max_tokens: this.contextLength,
        stream: false
      }),
      signal: this.makeAbortSignal(),
    });
    if (!res.ok) throw new Error(`LM Studio 오류: ${res.status}`);
    const data = await res.json() as { choices: Array<{ message: { content: string } }> };
    return data.choices[0].message.content;
  }

  async chatStream(messages: ChatMessage[], onChunk: (text: string) => void): Promise<void> {
    if (isCliEngine(this.engine)) {
      const { spec, cwd, timeoutMs } = this.cliRunSetup(this.engine);
      await runCli(spec, this.messagesToPrompt(messages), { onChunk, cwd, timeoutMs });
      return;
    }
    if (!this.model) throw new Error('모델을 먼저 선택해주세요');
    if (this.engine === 'ollama') {
      return this.ollamaChatStream(messages, onChunk);
    }
    return this.lmstudioChatStream(messages, onChunk);
  }

  private async ollamaChatStream(messages: ChatMessage[], onChunk: (text: string) => void): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, messages, options: { num_ctx: this.contextLength }, stream: true }),
      signal: this.makeAbortSignal(),
    });
    if (!res.ok) throw new Error(`Ollama 오류: ${res.status}`);
    const reader = res.body!.getReader();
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
          const data = JSON.parse(line) as { message?: { content: string }; done: boolean };
          if (data.message?.content) onChunk(data.message.content);
          if (data.done) return;
        } catch { /* skip malformed line */ }
      }
    }
  }

  private async lmstudioChatStream(messages: ChatMessage[], onChunk: (text: string) => void): Promise<void> {
    const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, messages, max_tokens: this.contextLength, stream: true }),
      signal: this.makeAbortSignal(),
    });
    if (!res.ok) throw new Error(`LM Studio 오류: ${res.status}`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') return;
        try {
          const json = JSON.parse(data) as { choices: Array<{ delta: { content?: string } }> };
          const content = json.choices[0]?.delta?.content;
          if (content) onChunk(content);
        } catch { /* skip */ }
      }
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.getModels();
      return true;
    } catch {
      return false;
    }
  }
}
