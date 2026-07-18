import * as vscode from 'vscode';
import * as fs from 'fs';
import { LLMProvider, EngineType } from '../providers/LLMProvider';
import { IndexEntry, search, synthesize } from './retrieve';
import { KnowledgeGraph } from './ManagerG';
import { resolveProfile, nsKey } from './profiles';

export interface QueryResult { text: string; nodeIndices: number[]; }

/**
 * 두뇌 패널의 검색·정리 핸들러.
 * 활성 프로필 네임스페이스의 인덱스에서만 검색 → 원문 읽어 LLM 종합.
 * 코드/track 별로 격리되어 다른 프로필 지식과 절대 섞이지 않는다.
 */
export function makeQueryHandler(context: vscode.ExtensionContext) {
  return async (query: string): Promise<QueryResult> => {
    const profile = resolveProfile(context);
    const index = (context.globalState.get(nsKey('managerG_lastIndex', profile)) as IndexEntry[]) || [];
    if (!index.length) {
      return { text: '아직 시각화된 지식이 없어요. "내 지식 폴더 시각화"를 먼저 실행하면 여기서 검색·정리할 수 있어요.', nodeIndices: [] };
    }
    const graph = context.globalState.get(nsKey('managerG_lastGraph', profile)) as KnowledgeGraph | undefined;
    const topicName = (i: number) => graph?.topics?.[i]?.name || '';

    const hits = search(query, index, 8);
    const llm = buildLLM(context);
    const text = await synthesize(query, hits, llm, (p) => fs.readFileSync(p, 'utf-8'), topicName, profile.persona);
    return { text, nodeIndices: hits.map(h => h.entry.nodeIndex) };
  };
}

function buildLLM(context: vscode.ExtensionContext): LLMProvider {
  const engine = (context.globalState.get('kingcle_engine') as EngineType) || 'ollama';
  const model = (context.globalState.get('kingcle_model') as string) || '';
  const ctxLen = (context.globalState.get('kingcle_contextLength') as number) || 2048;
  return new LLMProvider(engine, model, ctxLen);
}
