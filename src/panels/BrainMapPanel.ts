import * as vscode from 'vscode';

export interface QueryResult { text: string; nodeIndices: number[]; }
export type QueryHandler = (query: string) => Promise<QueryResult>;
export interface Correction { nodeIndex: number; title: string; topic: number; }
export type CorrectHandler = (c: Correction) => void;

/**
 * 제2의 뇌 · 지식 그래프 패널 (별도 탭)
 * 웹 버전(second-brain-graph)과 동일한 렌더 엔진을 익스텐션 안에 탑재.
 * 비밀코드 게이트 없음 — 익스텐션 자체가 이미 접근 잠금.
 * 데이터는 graph(매니저 G 산출물)를 postMessage 로 전달. 없으면 샘플 폴백.
 * onQuery: 패널 검색창 → Manager G 검색·정리 핸들러.
 */
export class BrainMapPanel {
  public static current: BrainMapPanel | undefined;
  private static readonly viewType = 'kingcle-ai.brainMap';

  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private _disposables: vscode.Disposable[] = [];
  private _graph: unknown = null;
  private _onQuery?: QueryHandler;
  private _onCorrect?: CorrectHandler;

  public static show(extensionUri: vscode.Uri, graph: unknown = null, onQuery?: QueryHandler, onCorrect?: CorrectHandler) {
    const column = vscode.ViewColumn.Active;
    if (BrainMapPanel.current) {
      BrainMapPanel.current._graph = graph;
      if (onQuery) BrainMapPanel.current._onQuery = onQuery;
      if (onCorrect) BrainMapPanel.current._onCorrect = onCorrect;
      BrainMapPanel.current._panel.reveal(column);
      BrainMapPanel.current._post();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      BrainMapPanel.viewType,
      '제2의 뇌',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
      }
    );
    BrainMapPanel.current = new BrainMapPanel(panel, extensionUri, graph, onQuery, onCorrect);
  }

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, graph: unknown, onQuery?: QueryHandler, onCorrect?: CorrectHandler) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._graph = graph;
    this._onQuery = onQuery;
    this._onCorrect = onCorrect;

    this._panel.webview.html = this._getHtml(this._panel.webview);
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
    this._panel.webview.onDidReceiveMessage(
      (msg) => this._handle(msg),
      null,
      this._disposables
    );
  }

  private async _handle(msg: any) {
    if (!msg) return;
    if (msg.type === 'ready') { this._post(); return; }
    if (msg.type === 'correct') {
      if (this._onCorrect && Number.isInteger(msg.nodeIndex) && Number.isInteger(msg.topic)) {
        this._onCorrect({ nodeIndex: msg.nodeIndex, title: String(msg.title || ''), topic: msg.topic });
      }
      return;
    }
    if (msg.type === 'query') {
      const q = String(msg.q || '').trim();
      if (!q) return;
      if (!this._onQuery) {
        this._panel.webview.postMessage({ type: 'answer', q, text: '검색은 시각화 실행 후 사용할 수 있어요.', nodeIndices: [] });
        return;
      }
      try {
        const r = await this._onQuery(q);
        this._panel.webview.postMessage({ type: 'answer', q, text: r.text, nodeIndices: r.nodeIndices });
      } catch (e) {
        this._panel.webview.postMessage({ type: 'answer', q, text: `오류: ${(e as Error).message}`, nodeIndices: [] });
      }
    }
  }

  private _post() {
    this._panel.webview.postMessage({ type: 'load', graph: this._graph });
  }

  private _getHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'media', 'brainmap.css'));
    const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'media', 'brainmap.js'));
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource} 'unsafe-inline' https://fonts.googleapis.com`,
      `font-src https://fonts.gstatic.com`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>제2의 뇌</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Noto+Sans+KR:wght@400;500;700&display=swap" rel="stylesheet" />
<link href="${cssUri}" rel="stylesheet" />
</head>
<body>
  <canvas id="scene"></canvas>

  <div id="ask">
    <input id="askInput" type="text" placeholder="내 지식에게 물어보기 — 예: 글쓰기에 대해 정리해줘" autocomplete="off" />
    <button id="askBtn">정리</button>
  </div>

  <div id="answer">
    <div class="a-head"><span class="a-q"></span><button class="a-x" title="닫기">×</button></div>
    <div class="a-body"></div>
  </div>

  <div id="title" class="ui">
    <h1>제2의 뇌</h1>
    <p>흩어진 지식이 선으로 이어져 하나의 사고(思考)가 됩니다.</p>
    <div class="src">SOURCE · <b id="srcLabel">불러오는 중</b> · <span id="srcCount">—</span></div>
  </div>

  <div id="legend" class="ui">
    <div class="col" id="legendL"><h3>좌반구 · 인문</h3></div>
    <div class="col" id="legendR"><h3>우반구 · 이공</h3></div>
  </div>

  <div id="hint" class="ui"><b>드래그</b> 이동 · <b>휠</b> 확대/축소 · <b>호버</b> 노드 정보</div>

  <button id="replay" title="다시 재생">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>리플레이
  </button>

  <div id="tip">
    <div class="t-topic"><span class="dot"></span><span class="t-topic-name"></span></div>
    <div class="t-title"></div>
    <div class="t-deg">연결 <b class="t-deg-n">0</b>개</div>
  </div>

  <div id="empty">
    <div class="e-tag">아직 연동된 지식이 없습니다 · 샘플 미리보기</div>
    <p>브레인팩 · 옵시디언 볼트 · 로컬 폴더를 연동하면<br><b>매니저 G</b>가 당신의 실제 지식을 이렇게 두뇌로 그려줍니다.</p>
  </div>

  <div id="boot">지식을 불러오는 중…</div>

  <div id="topicMenu"></div>

  <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
  }

  public dispose() {
    BrainMapPanel.current = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const d = this._disposables.pop();
      if (d) d.dispose();
    }
  }
}

function getNonce(): string {
  let text = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) text += chars.charAt(Math.floor(Math.random() * chars.length));
  return text;
}
