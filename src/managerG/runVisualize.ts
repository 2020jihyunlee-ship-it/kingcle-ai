import * as vscode from 'vscode';
import * as path from 'path';
import { LLMProvider, EngineType } from '../providers/LLMProvider';
import { BrainMapPanel } from '../panels/BrainMapPanel';
import { collectNotes } from './collectNotes';
import { buildGraph, Corrections } from './ManagerG';
import { buildIndex } from './retrieve';
import { makeQueryHandler } from './queryHandler';
import { makeCorrectHandler } from './learn';
import { resolveProfile, topicsFor, nsKey } from './profiles';

/**
 * "내 지식을 제2의 뇌로 시각화" 실행 경로.
 * 폴더 선택 → 노트 수집 → Manager G 분류/연결 → 두뇌 패널 렌더.
 * 모델이 없으면 휴리스틱으로 폴백(빈 폴더면 샘플 두뇌).
 */
export async function runVisualize(context: vscode.ExtensionContext) {
  const picked = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    openLabel: '이 폴더를 두뇌로 시각화',
    title: '제2의 뇌 · 지식 폴더 선택 (브레인팩 / 옵시디언 볼트 / 로컬 폴더)',
    defaultUri: lastFolder(context),
  });
  if (!picked || !picked.length) return;
  const folder = picked[0].fsPath;
  context.globalState.update('managerG_lastFolder', folder);

  const notes = collectNotes(folder);
  if (!notes.length) {
    vscode.window.showWarningMessage('이 폴더에서 .md / .txt 노트를 찾지 못했어요. 샘플 두뇌를 보여드릴게요.');
    BrainMapPanel.show(context.extensionUri, null);
    return;
  }

  const llm = buildLLM(context);
  const profile = resolveProfile(context);
  // 프로필별로 격리된 교정 메모리만 사용 (코드 간 학습 교차오염 방지)
  const corrections = (context.globalState.get(nsKey('managerG_corrections', profile)) as Corrections) || {};

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Manager G(${profile.label}) · 지식을 두뇌로 엮는 중…`, cancellable: false },
    async (progress) => {
      progress.report({ message: `${notes.length}개 노트 분류 중 (모델: ${llm.getModel() || '휴리스틱'})` });
      const graph = await buildGraph(notes, { llm, source: path.basename(folder), corrections, topics: topicsFor(profile) });
      progress.report({ message: `노드 ${graph.nodes.length} · 연결 ${graph.edges.length} 렌더링` });
      const index = buildIndex(notes, graph.nodes.map(n => n.topic));
      // 활성 프로필 네임스페이스에만 저장
      context.globalState.update(nsKey('managerG_lastGraph', profile), graph);
      context.globalState.update(nsKey('managerG_lastIndex', profile), index);
      context.globalState.update('managerG_activeProfile', profile.key);
      BrainMapPanel.show(context.extensionUri, graph, makeQueryHandler(context), makeCorrectHandler(context));
    }
  );
}

function buildLLM(context: vscode.ExtensionContext): LLMProvider {
  const engine = (context.globalState.get('kingcle_engine') as EngineType) || 'ollama';
  const model = (context.globalState.get('kingcle_model') as string) || '';
  const ctxLen = (context.globalState.get('kingcle_contextLength') as number) || 2048;
  return new LLMProvider(engine, model, ctxLen);
}

function lastFolder(context: vscode.ExtensionContext): vscode.Uri | undefined {
  const f = context.globalState.get('managerG_lastFolder') as string | undefined;
  return f ? vscode.Uri.file(f) : undefined;
}
