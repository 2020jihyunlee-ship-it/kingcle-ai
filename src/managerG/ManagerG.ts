/* =====================================================================
   Manager G · 지식 추출/분류/연결 코어
   ---------------------------------------------------------------------
   역할:
   - 브레인팩/옵시디언/로컬폴더에서 모은 노트(RawNote[]) → graph.json
   - 분류: 로컬 LLM (없으면 키워드 휴리스틱 폴백)
   - 연결: 옵시디언 [[위키링크]] 우선, 없으면 키워드 공기(共起)
   - 성장: 개인 교정 메모리(corrections)를 분류에 반영
   순수 로직 모듈 — vscode/DOM 의존 없음. 렌더 레이어(brainmap.js)와 동일 스키마.
   ===================================================================== */

export interface RawNote {
  path: string;
  title: string;
  text: string;
}

export interface GraphTopic { name: string; side: 'L' | 'R'; hue: number; }
export interface GraphNode { title: string; topic: number; path?: string; }
export interface GraphEdge { a: number; b: number; bridge?: boolean; }

export interface KnowledgeGraph {
  source: string;
  topics: GraphTopic[];
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** 노드 토픽 교정: 노트 제목 → 토픽 인덱스 (로컬 학습 메모리) */
export type Corrections = Record<string, number>;

/** 분류용 LLM 어댑터 (LLMProvider.chat 시그니처와 호환) */
export interface ChatLike {
  getModel(): string;
  chat(messages: { role: 'user' | 'assistant' | 'system'; content: string }[]): Promise<string>;
}

export const DEFAULT_TOPICS: GraphTopic[] = [
  { name: '글쓰기', side: 'L', hue: 190 },
  { name: '철학',   side: 'L', hue: 202 },
  { name: '언어',   side: 'L', hue: 214 },
  { name: '심리학', side: 'L', hue: 226 },
  { name: '역사',   side: 'L', hue: 240 },
  { name: '음악',   side: 'L', hue: 254 },
  { name: '명상',   side: 'L', hue: 268 },
  { name: '코드',   side: 'R', hue: 184 },
  { name: '과학',   side: 'R', hue: 198 },
  { name: '수학',   side: 'R', hue: 210 },
  { name: '디자인', side: 'R', hue: 230 },
  { name: '예술',   side: 'R', hue: 250 },
  { name: '경제',   side: 'R', hue: 266 },
  { name: '생산성', side: 'R', hue: 284 },
];

/** 토픽별 시드 키워드 — 휴리스틱 분류 + 익명 집단신호 누적의 출발점 */
const TOPIC_SEEDS: Record<string, string[]> = {
  글쓰기: ['글쓰기', '에세이', '문장', '카피', '스토리', '초고', '퇴고', 'writing', 'essay', 'draft'],
  철학:   ['철학', '존재', '윤리', '형이상학', '인식론', '스토아', '니체', 'philosophy', 'ethics'],
  언어:   ['언어', '영어', '단어', '문법', '번역', '회화', 'language', 'grammar', 'vocabulary'],
  심리학: ['심리', '감정', '동기', '인지', '습관', '불안', 'psychology', 'emotion', 'habit'],
  역사:   ['역사', '시대', '왕조', '전쟁', '문명', '근대', 'history', 'war', 'civilization'],
  음악:   ['음악', '코드진행', '화성', '작곡', '멜로디', '리듬', 'music', 'chord', 'melody'],
  명상:   ['명상', '마음챙김', '호흡', '알아차림', '고요', 'meditation', 'mindfulness', 'breath'],
  코드:   ['코드', '함수', '버그', '리팩토링', 'api', 'react', 'python', 'typescript', 'git', 'function', 'class'],
  과학:   ['과학', '물리', '화학', '생물', '실험', '가설', 'science', 'physics', 'biology', 'chemistry'],
  수학:   ['수학', '미적분', '확률', '통계', '선형대수', '증명', 'math', 'algebra', 'probability', 'matrix'],
  디자인: ['디자인', 'ui', 'ux', '타이포', '레이아웃', '색상', 'figma', 'design', 'layout', 'color'],
  예술:   ['예술', '그림', '회화', '사진', '영화', '미학', 'art', 'painting', 'film', 'photography'],
  경제:   ['경제', '투자', '시장', '금리', '주식', '자산', 'economy', 'invest', 'market', 'finance'],
  생산성: ['생산성', '루틴', '시간관리', 'gtd', '워크플로우', '집중', 'productivity', 'routine', 'focus', 'workflow'],
};

const STOP = new Set([
  '그리고', '그러나', '하지만', '그래서', '또한', '대한', '있는', '없는', '하는', '이다', '것은', '수', '등',
  'the', 'and', 'for', 'with', 'that', 'this', 'are', 'was', 'from', 'into', 'a', 'an', 'of', 'to', 'is', 'in', 'on',
]);

function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9]+|[가-힣]+/g) || [])
    .filter(t => t.length >= 2 && !STOP.has(t));
}

/** [[위키링크]] 추출 (별칭 [[제목|표시]] 의 제목부만) */
export function extractWikilinks(text: string): string[] {
  const out: string[] = [];
  const re = /\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push(m[1].trim());
  return out;
}

const norm = (s: string) => s.toLowerCase().trim();

// ---------- 분류: 휴리스틱 ----------
function scoreTopics(note: RawNote, topics: GraphTopic[]): number[] {
  const toks = tokenize(note.title + ' ' + note.title + ' ' + note.text.slice(0, 1200)); // 제목 가중
  const freq = new Map<string, number>();
  for (const t of toks) freq.set(t, (freq.get(t) || 0) + 1);
  return topics.map(tp => {
    const seeds = TOPIC_SEEDS[tp.name] || [];
    let sc = 0;
    for (const sd of seeds) {
      const k = norm(sd);
      if (k.includes(' ')) { if ((note.title + note.text).toLowerCase().includes(k)) sc += 2; }
      else sc += (freq.get(k) || 0);
    }
    return sc;
  });
}

export function classifyHeuristic(notes: RawNote[], topics: GraphTopic[]): number[] {
  return notes.map(n => {
    const sc = scoreTopics(n, topics);
    let best = 0, bv = -1;
    for (let i = 0; i < sc.length; i++) if (sc[i] > bv) { bv = sc[i]; best = i; }
    // 점수 0이면 해시로 고르게 분산(빈 상태 방지)
    if (bv <= 0) { let h = 0; for (const c of n.title) h = (h * 31 + c.charCodeAt(0)) | 0; best = Math.abs(h) % topics.length; }
    return best;
  });
}

// ---------- 분류: LLM (배치, 폴백 안전) ----------
async function classifyLLM(notes: RawNote[], topics: GraphTopic[], llm: ChatLike): Promise<number[]> {
  const fallback = classifyHeuristic(notes, topics);
  if (!llm.getModel()) return fallback;
  const list = topics.map((t, i) => `${i}:${t.name}`).join(', ');
  const BATCH = 20;
  const result = fallback.slice();
  for (let s = 0; s < notes.length; s += BATCH) {
    const chunk = notes.slice(s, s + BATCH);
    const lines = chunk.map((n, i) => `${i}. ${n.title} — ${n.text.replace(/\s+/g, ' ').slice(0, 120)}`).join('\n');
    const prompt =
      `다음 노트들을 아래 토픽 중 하나로 분류하세요.\n토픽: ${list}\n\n` +
      `노트:\n${lines}\n\n` +
      `규칙: JSON 배열만 출력. 각 원소는 노트 번호 순서의 토픽 인덱스(정수). 예: [7,0,12,...]. 설명 금지.`;
    try {
      const raw = await llm.chat([{ role: 'user', content: prompt }]);
      const m = raw.match(/\[[\s\S]*?\]/);
      if (m) {
        const arr = JSON.parse(m[0]);
        if (Array.isArray(arr)) {
          for (let i = 0; i < chunk.length; i++) {
            const v = Number(arr[i]);
            if (Number.isInteger(v) && v >= 0 && v < topics.length) result[s + i] = v;
          }
        }
      }
    } catch { /* 이 배치는 휴리스틱 유지 */ }
  }
  return result;
}

// ---------- 연결(edges) ----------
function buildEdges(notes: RawNote[], topicOf: number[]): GraphEdge[] {
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const add = (a: number, b: number) => {
    if (a === b) return;
    const k = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (seen.has(k)) return; seen.add(k);
    edges.push({ a, b });
  };
  // 1) 옵시디언 위키링크 = 진짜 edge
  const byTitle = new Map<string, number>();
  notes.forEach((n, i) => byTitle.set(norm(n.title), i));
  let wikiCount = 0;
  notes.forEach((n, i) => {
    for (const link of extractWikilinks(n.text)) {
      const j = byTitle.get(norm(link));
      if (j !== undefined) { add(i, j); wikiCount++; }
    }
  });
  // 2) 위키링크가 빈약하면 키워드 공기(共起)로 보강
  if (wikiCount < notes.length * 0.5) {
    const kw = notes.map(n => new Set(tokenize(n.title + ' ' + n.text.slice(0, 600)).slice(0, 24)));
    const deg = new Array(notes.length).fill(0);
    notes.forEach((_, i) => {
      const cand: [number, number][] = [];
      for (let j = 0; j < notes.length; j++) {
        if (j === i) continue;
        let inter = 0;
        for (const t of kw[i]) if (kw[j].has(t)) inter++;
        if (inter === 0) continue;
        const sim = inter / (kw[i].size + kw[j].size - inter); // Jaccard
        cand.push([sim, j]);
      }
      cand.sort((p, q) => q[0] - p[0]);
      const K = topicOf ? 3 : 3;
      for (let c = 0; c < Math.min(K, cand.length); c++) {
        if (cand[c][0] < 0.08) break;
        add(i, cand[c][1]); deg[i]++;
      }
    });
  }
  return edges;
}

// ---------- 메인 ----------
export interface BuildOptions {
  llm?: ChatLike | null;
  source?: string;
  topics?: GraphTopic[];
  corrections?: Corrections;
}

export async function buildGraph(notes: RawNote[], opts: BuildOptions = {}): Promise<KnowledgeGraph> {
  const topics = opts.topics || DEFAULT_TOPICS.map(t => ({ ...t }));
  const clean = notes.filter(n => n && (n.title || n.text));
  if (!clean.length) return { source: opts.source || '연동 지식', topics, nodes: [], edges: [] };

  let topicOf = opts.llm
    ? await classifyLLM(clean, topics, opts.llm)
    : classifyHeuristic(clean, topics);

  // 개인 교정 메모리 우선 적용 (제목 기준 override)
  const corr = opts.corrections || {};
  clean.forEach((n, i) => {
    const c = corr[norm(n.title)];
    if (Number.isInteger(c) && c >= 0 && c < topics.length) topicOf[i] = c;
  });

  const edges = buildEdges(clean, topicOf);
  const nodes: GraphNode[] = clean.map((n, i) => ({ title: n.title, topic: topicOf[i], path: n.path }));
  return { source: opts.source || '연동 지식', topics, nodes, edges };
}
