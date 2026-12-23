/* =====================================================================
   Manager G · 검색·정리 (RAG)
   ---------------------------------------------------------------------
   "내 지식 중 X 찾아서 정리해줘" 역할.
   - 인덱스(노드와 1:1, 컴팩트)에서 질의어로 관련 노트 검색 (키워드/Jaccard)
   - 상위 노트 원문을 읽어 로컬 LLM 으로 종합·정리
   임베딩 의존 없음 — 분류 휴리스틱과 동일한 토크나이저 사용.
   ===================================================================== */
import { ChatLike } from './ManagerG';

/** 노드와 1:1. 원문은 path 로 필요할 때만 읽음(globalState 비대화 방지) */
export interface IndexEntry {
  nodeIndex: number;
  title: string;
  snippet: string;
  path: string;
  topic: number;
  tokens: string[];
}

const STOP = new Set([
  '그리고', '그러나', '하지만', '그래서', '또한', '대한', '있는', '없는', '하는', '이다', '것은', '수', '등',
  'the', 'and', 'for', 'with', 'that', 'this', 'are', 'was', 'from', 'into', 'a', 'an', 'of', 'to', 'is', 'in', 'on',
]);

function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9]+|[가-힣]+/g) || [])
    .filter(t => t.length >= 2 && !STOP.has(t));
}

export function buildIndex(
  notes: { title: string; text: string; path: string }[],
  topicOf: number[]
): IndexEntry[] {
  return notes.map((n, i) => ({
    nodeIndex: i,
    title: n.title,
    snippet: n.text.replace(/\s+/g, ' ').slice(0, 280),
    path: n.path,
    topic: topicOf[i] ?? 0,
    tokens: Array.from(new Set(tokenize(n.title + ' ' + n.title + ' ' + n.text.slice(0, 800)))).slice(0, 40),
  }));
}

export interface Hit { entry: IndexEntry; score: number; }

/** 질의어로 인덱스 검색 → 점수순 상위 k */
export function search(query: string, index: IndexEntry[], k = 8): Hit[] {
  const q = new Set(tokenize(query));
  if (!q.size) return [];
  const qTitle = query.toLowerCase();
  const hits: Hit[] = [];
  for (const e of index) {
    let inter = 0;
    for (const t of e.tokens) if (q.has(t)) inter++;
    if (inter === 0 && !e.title.toLowerCase().includes(qTitle)) continue;
    const union = e.tokens.length + q.size - inter || 1;
    let score = inter / union;                       // Jaccard
    if (e.title.toLowerCase().includes(qTitle)) score += 0.5; // 제목 직접 일치 가중
    hits.push({ entry: e, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, k);
}

/** 검색된 노트 원문(readFull 로 path→텍스트)을 LLM 으로 종합 정리 */
export async function synthesize(
  query: string,
  hits: Hit[],
  llm: ChatLike,
  readFull: (path: string) => string,
  topicName: (i: number) => string,
  persona = '사용자의 지식을 균형 있게 정리하는 Manager G.',
): Promise<string> {
  if (!hits.length) return `"${query}" 와(과) 관련된 노트를 찾지 못했어요.`;

  const ctx = hits.map((h, i) => {
    let body = '';
    try { body = readFull(h.entry.path); } catch { body = h.entry.snippet; }
    return `[${i + 1}] (${topicName(h.entry.topic)}) ${h.entry.title}\n${body.replace(/\s+/g, ' ').slice(0, 900)}`;
  }).join('\n\n');

  if (!llm.getModel()) {
    // 모델 없으면 정리 없이 관련 노트 목록만 반환
    return `"${query}" 관련 노트 ${hits.length}개:\n\n` +
      hits.map((h, i) => `${i + 1}. ${h.entry.title} — ${h.entry.snippet.slice(0, 80)}…`).join('\n');
  }

  const prompt =
    `당신은 사용자의 '제2의 뇌'를 정리하는 Manager G입니다. ${persona}\n` +
    `아래는 사용자 지식 노트 중 질문과 관련된 것들입니다.\n\n질문: "${query}"\n\n` +
    `관련 노트:\n${ctx}\n\n` +
    `위 노트들만 근거로, 질문에 답하며 핵심을 구조적으로 정리하세요. ` +
    `노트에 없는 내용은 지어내지 말고, 인용할 땐 [번호]로 출처를 표기하세요. 한국어로, 간결하게.`;

  return llm.chat([{ role: 'user', content: prompt }]);
}
