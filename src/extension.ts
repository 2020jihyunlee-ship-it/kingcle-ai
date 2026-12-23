import * as vscode from 'vscode';
import { KingclePanel } from './panels/KingclePanel';
import { BrainMapPanel } from './panels/BrainMapPanel';
import { runVisualize } from './managerG/runVisualize';
import { exportBrain } from './managerG/exportBrain';
import { KnowledgeGraph } from './managerG/ManagerG';
import { makeQueryHandler } from './managerG/queryHandler';
import { makeCorrectHandler } from './managerG/learn';
import { resolveProfile, nsKey } from './managerG/profiles';

export function activate(context: vscode.ExtensionContext) {
  const provider = new KingclePanel(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('kingcle-ai.chatView', provider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('kingcle-ai.open', () => {
      vscode.commands.executeCommand('kingcle-ai.chatView.focus');
    })
  );
  // 유료 부서 워크스페이스(전체 탭) 열기
  context.subscriptions.push(
    vscode.commands.registerCommand('kingcle-ai.workspace', () => provider.openWorkspace())
  );
  // 제2의 뇌: 마지막 그래프가 있으면 그대로, 없으면 샘플
  context.subscriptions.push(
    vscode.commands.registerCommand('kingcle-ai.brainMap', () => {
      const profile = resolveProfile(context);
      const last = context.globalState.get(nsKey('managerG_lastGraph', profile)) as KnowledgeGraph | undefined;
      BrainMapPanel.show(context.extensionUri, last || null, makeQueryHandler(context), makeCorrectHandler(context));
    })
  );
  // 제2의 뇌: 내 지식 폴더를 새로 시각화
  context.subscriptions.push(
    vscode.commands.registerCommand('kingcle-ai.visualizeKnowledge', () => runVisualize(context))
  );
  // 제2의 뇌: 내 두뇌 내보내기 (나만 쓰는 웹 노출 전용)
  context.subscriptions.push(
    vscode.commands.registerCommand('kingcle-ai.exportBrain', () => exportBrain(context))
  );
}

export function deactivate() {}
