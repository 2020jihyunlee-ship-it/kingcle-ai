import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { KnowledgeGraph } from './ManagerG';
import { resolveProfile, nsKey } from './profiles';

/* =====================================================================
   "내 두뇌 내보내기" — 나(이지현)만 쓰는 기능.
   현재 활성 프로필의 그래프를 second-brain-graph 배포 폴더의
   graph.json 으로 저장한다. 그 다음 vercel deploy 한 번 = 웹에 내 두뇌 반영.
   ---------------------------------------------------------------------
   유저에겐 동기화 불필요(각자 로컬). 이 명령은 내 웹 노출 전용.
   ===================================================================== */

const DEFAULT_TARGET = 'C:\\dev\\second-brain-graph\\graph.json';

export async function exportBrain(context: vscode.ExtensionContext) {
  const profile = resolveProfile(context);
  const graph = context.globalState.get(nsKey('managerG_lastGraph', profile)) as KnowledgeGraph | undefined;

  if (!graph || !graph.nodes || !graph.nodes.length) {
    vscode.window.showWarningMessage(
      '내보낼 두뇌가 없어요. 먼저 "제2의 뇌 · 내 지식 폴더 시각화"로 두뇌를 만들어 주세요.'
    );
    return;
  }

  // 마지막 저장 위치 기억(없으면 second-brain-graph 기본 경로)
  const lastTarget = (context.globalState.get('managerG_exportTarget') as string) || DEFAULT_TARGET;
  const picked = await vscode.window.showSaveDialog({
    title: '내 두뇌 내보내기 (graph.json)',
    saveLabel: 'graph.json 저장',
    defaultUri: vscode.Uri.file(lastTarget),
    filters: { 'Graph JSON': ['json'] },
  });
  if (!picked) return;

  const target = picked.fsPath;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(graph, null, 2), 'utf8');
    context.globalState.update('managerG_exportTarget', target);
  } catch (e: any) {
    vscode.window.showErrorMessage(`내보내기 실패: ${e?.message || e}`);
    return;
  }

  const action = await vscode.window.showInformationMessage(
    `두뇌 내보내기 완료 ✓  (노드 ${graph.nodes.length} · 연결 ${graph.edges.length})\n${target}`,
    '배포 명령 복사'
  );

  if (action === '배포 명령 복사') {
    const dir = path.dirname(target).replace(/\\/g, '/');
    const cmd = `cd "${dir}" && vercel deploy --prod --yes --scope 2020jihyunlee-ship-its-projects`;
    await vscode.env.clipboard.writeText(cmd);
    vscode.window.showInformationMessage('배포 명령을 클립보드에 복사했어요. 터미널에 붙여넣어 실행하세요.');
  }
}
