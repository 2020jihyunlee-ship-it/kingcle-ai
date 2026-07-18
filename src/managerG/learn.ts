import * as vscode from 'vscode';
import { Corrections, KnowledgeGraph } from './ManagerG';
import { IndexEntry } from './retrieve';
import { resolveProfile, nsKey } from './profiles';

export interface Correction { nodeIndex: number; title: string; topic: number; }

/**
 * 개인 교정 학습 (로컬, 프라이버시 안전).
 * 유저가 노드 토픽을 고치면 활성 프로필 네임스페이스에 저장 →
 * 다음 시각화 때 분류 override + few-shot 으로 반영 = "쓸수록 똑똑".
 * 저장된 그래프/인덱스의 해당 노드도 즉시 갱신해 재열기에도 반영.
 */
export function makeCorrectHandler(context: vscode.ExtensionContext) {
  return (c: Correction) => {
    const title = (c.title || '').toLowerCase().trim();
    if (!title || !Number.isInteger(c.topic)) return;
    const profile = resolveProfile(context);

    const corrKey = nsKey('managerG_corrections', profile);
    const corr = (context.globalState.get(corrKey) as Corrections) || {};
    corr[title] = c.topic;
    context.globalState.update(corrKey, corr);

    // 저장본 즉시 반영 (재열기 일관성)
    const gKey = nsKey('managerG_lastGraph', profile);
    const graph = context.globalState.get(gKey) as KnowledgeGraph | undefined;
    if (graph?.nodes?.[c.nodeIndex]) { graph.nodes[c.nodeIndex].topic = c.topic; context.globalState.update(gKey, graph); }

    const iKey = nsKey('managerG_lastIndex', profile);
    const index = context.globalState.get(iKey) as IndexEntry[] | undefined;
    if (index?.[c.nodeIndex]) { index[c.nodeIndex].topic = c.topic; context.globalState.update(iKey, index); }
  };
}
