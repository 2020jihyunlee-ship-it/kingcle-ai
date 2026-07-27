export type Track = 'standard' | 'entrepreneur' | 'parent' | 'expert' | 'builder' | 'marketing' | 'coaching';

export interface AgentTemplate {
  id: number;
  name: string;
  role: string;
  icon: string;
  systemPrompt: string;
}

// ⚠️ BM 전환(gap#3): 에이전트의 systemPrompt(판매 상품 = 브레인팩 본문)는
// 이 오픈소스 코드에 넣지 않는다. 아래는 UI 껍데기(id·name·role·icon)만 보유하며,
// systemPrompt는 라이선스 검증 후 서버(/api/kingcle/brainpack)에서 발급받아 채운다.
// (무료 체험은 브레인팩 없이 껍데기만으로 동작)

export const STANDARD_TEMPLATES: AgentTemplate[] = [
  { id: 0, name: 'Manager G', role: '총괄 조율',  icon: '🎯', systemPrompt: '' },
  { id: 1, name: 'G · 목표',   role: 'Goal 설계',   icon: '🚀', systemPrompt: '' },
  { id: 2, name: 'S · 전략',   role: 'Strategy 수립', icon: '♟️', systemPrompt: '' },
  { id: 3, name: 'T · 시간',   role: 'Time 설계',   icon: '⏱️', systemPrompt: '' },
  { id: 4, name: 'A · 실행',   role: 'Action 코치',  icon: '⚡', systemPrompt: '' },
  { id: 5, name: 'R · 회고',   role: 'Review 분석',  icon: '🔍', systemPrompt: '' },
];

export const ENTREPRENEUR_TEMPLATES: AgentTemplate[] = [
  { id: 0, name: 'Manager G', role: '총괄 조율',  icon: '🎯', systemPrompt: '' },
  { id: 1, name: 'G · 목표',   role: 'Goal 설계',   icon: '🚀', systemPrompt: '' },
  { id: 2, name: 'S · 전략',   role: 'Strategy 수립', icon: '♟️', systemPrompt: '' },
  { id: 3, name: 'T · 시간',   role: 'Time 설계',   icon: '⏱️', systemPrompt: '' },
  { id: 4, name: 'A · 실행',   role: 'Action 코치',  icon: '⚡', systemPrompt: '' },
  { id: 5, name: 'R · 회고',   role: 'Review 분석',  icon: '🔍', systemPrompt: '' },
];

export const PARENT_TEMPLATES: AgentTemplate[] = [
  { id: 0, name: 'Manager G', role: '총괄 조율',   icon: '🎯', systemPrompt: '' },
  { id: 1, name: 'G · 목표',    role: 'Goal 설계',    icon: '🚀', systemPrompt: '' },
  { id: 2, name: 'S · 전략',    role: 'Strategy 수립', icon: '♟️', systemPrompt: '' },
  { id: 3, name: 'T · 루틴',    role: 'Time 설계',    icon: '⏱️', systemPrompt: '' },
  { id: 4, name: 'A · 실행',    role: 'Action 코치',   icon: '⚡', systemPrompt: '' },
  { id: 5, name: 'R · 성장회고', role: 'Review 분석',   icon: '🔍', systemPrompt: '' },
];

export const EXPERT_TEMPLATES: AgentTemplate[] = [
  { id: 0, name: 'Manager G', role: '총괄 조율',    icon: '🎯', systemPrompt: '' },
  { id: 1, name: 'G · 목표',    role: '지식 자산 발굴', icon: '🚀', systemPrompt: '' },
  { id: 2, name: 'S · 전략',    role: '서비스 전략',   icon: '♟️', systemPrompt: '' },
  { id: 3, name: 'T · 시간',    role: '콘텐츠 일정',   icon: '⏱️', systemPrompt: '' },
  { id: 4, name: 'A · 실행',    role: '첫 상품 실행',   icon: '⚡', systemPrompt: '' },
  { id: 5, name: 'R · 회고',    role: '상품 개선',     icon: '🔍', systemPrompt: '' },
];

export const BUILDER_TEMPLATES: AgentTemplate[] = [
  { id: 0, name: 'Manager G', role: '기획 총괄',       icon: '🎯', systemPrompt: '' },
  { id: 1, name: 'G · 목표',    role: 'PRD 작성',       icon: '🚀', systemPrompt: '' },
  { id: 2, name: 'S · 전략',    role: '기술스택 설계',   icon: '♟️', systemPrompt: '' },
  { id: 3, name: 'T · 시간',    role: '유저플로우 설계', icon: '⏱️', systemPrompt: '' },
  { id: 4, name: 'A · 실행',    role: '스키마·구현계획', icon: '⚡', systemPrompt: '' },
  { id: 5, name: 'R · 회고',    role: '문서 검증·완성',  icon: '🔍', systemPrompt: '' },
];

// 마케팅부 6인(직원). systemPrompt는 라이선스 검증 후 서버 발급.
export const MARKETING_TEMPLATES: AgentTemplate[] = [
  { id: 0, name: '전략기획',   role: '캘린더·소재 기획', icon: '🎯', systemPrompt: '' },
  { id: 1, name: '카피라이터', role: '채널별 문안',      icon: '✍️', systemPrompt: '' },
  { id: 2, name: '콘텐츠 제작', role: '숏폼·카드 재가공', icon: '🎬', systemPrompt: '' },
  { id: 3, name: '분석가',     role: '지표·대시보드',    icon: '📊', systemPrompt: '' },
  { id: 4, name: '발행 관리자', role: '예약·확인·후속',   icon: '📮', systemPrompt: '' },
  { id: 5, name: 'QC 게이트',  role: '발행 전 검수',     icon: '🛡️', systemPrompt: '' },
  { id: 6, name: '고객관리',   role: '캠페인·CRM·접객',  icon: '🤝', systemPrompt: '' },
];

// 코칭부 6인(직원). G-STAR 방법론을 부서 형태로 — 목표설정부터 피드백까지 한 사이클.
// systemPrompt는 라이선스 검증 후 서버 발급.
export const COACHING_TEMPLATES: AgentTemplate[] = [
  { id: 0, name: '코치 총괄',  role: '코칭 사이클 지휘', icon: '🎯', systemPrompt: '' },
  { id: 1, name: '목표 설계',  role: 'Goal 구체화',     icon: '🚀', systemPrompt: '' },
  { id: 2, name: '전략 설계',  role: 'Strategy 수립',   icon: '♟️', systemPrompt: '' },
  { id: 3, name: '시간 설계',  role: 'Time 배분·루틴',  icon: '⏱️', systemPrompt: '' },
  { id: 4, name: '실행 코치',  role: 'Action 훈련',     icon: '⚡', systemPrompt: '' },
  { id: 5, name: '회고 피드백', role: 'Review 진단·교정', icon: '🔍', systemPrompt: '' },
];

// ── 부서형 트랙 정의 (SOT) ──
// "부서"는 비밀코드로 워크스페이스가 통째로 변신하는 상품이다(개인 코치 트랙과 구분).
// 새 부서 추가 = 여기 한 항목만 늘리면 릴레이·부서장·검수 게이트가 자동 배선된다.
export interface DeptSpec {
  managerName: string;   // 부서장을 겸직하는 직원 이름
  labelSuffix: string;   // 고객 회사명 뒤에 붙는 부서 이름 (예: "킹클코치 마케팅부")
  gateAgent: string;     // 검수·반려 권한을 가진 직원 이름 (판정: 통과/반려)
  head: string;          // 부서장 정체성·지휘 원칙
  planHint: string;      // 부서장이 계획(JSON)을 세울 때 덧붙는 부서별 규칙
  stages: { agent: string; task: string }[];  // 계획 파싱 실패 시 기본 릴레이
}

export const DEPT_SPECS: Partial<Record<Track, DeptSpec>> = {
  marketing: {
    managerName: '전략기획',
    labelSuffix: '마케팅부',
    gateAgent: 'QC 게이트',
    head: '너는 AI 마케팅부의 부서장(전략기획 겸직)이다. 사용자의 지시를 부서 프로젝트로 지휘한다.',
    planHint: '검수가 필요한 산출물이 있으면 QC 게이트 단계를 포함하라.',
    stages: [
      { agent: '전략기획', task: '이 프로젝트의 실행 기획서를 작성하라: 채널·소재·후크·필요 산출물 목록·작업 순서.' },
      { agent: '카피라이터', task: '기획서에 맞춰 필요한 문안(제목·캡션·본문·해시태그·CTA)을 작성하라.' },
      { agent: '콘텐츠 제작', task: '기획서와 문안으로 콘텐츠를 제작하라. 실물 제작 모드가 켜져 있으면 작업 폴더에 파일로 저장하고 경로를 보고하라.' },
      { agent: 'QC 게이트', task: '위 산출물 전체를 검수하라. 기준은 "이대로 발행해도 부끄럽지 않은 콘텐츠 품질"이다 — 어중간하면 반려하라. 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 쓰고, 반려면 구체적 수정 지시를 제시하라.' },
      { agent: '발행 관리자', task: 'QC 결과를 반영해 발행 체크리스트·고정댓글·후속 계획을 준비하라.' },
    ],
  },
  coaching: {
    managerName: '코치 총괄',
    labelSuffix: '코칭부',
    gateAgent: '회고 피드백',
    head: '너는 AI 코칭부의 부서장(코치 총괄 겸직)이다. 사용자의 목표를 G-STAR 코칭 사이클(목표→전략→시간→실행→회고)로 지휘한다.',
    planHint: '코칭 사이클은 목표 설계에서 시작해 회고 피드백으로 닫는다. 실행 계획이 나온 뒤에는 반드시 회고 피드백 단계를 포함하라.',
    stages: [
      { agent: '목표 설계', task: '사용자의 바람을 검증 가능한 목표로 바꿔라: 현재 위치(실측), 도달 상태, 성공 판단 기준, 기한. 사용자가 준 정보가 부족하면 무엇을 더 알아야 하는지 명시하라.' },
      { agent: '전략 설계', task: '목표까지 가는 경로를 설계하라: 핵심 레버리지 1~3개, 버릴 것, 제약과 리스크, 우선순위.' },
      { agent: '시간 설계', task: '전략을 주간 루틴과 시간 블록으로 배치하라. 사용자의 가용 시간을 확인하고, 지킬 수 있는 최소 단위로 설계하라.' },
      { agent: '실행 코치', task: '첫 주 실행 계획을 만들어라: 무엇을 언제 어떻게, 막힐 지점과 대비책, 실행을 유지시키는 훈련 방법.' },
      { agent: '회고 피드백', task: '위 코칭 설계 전체를 진단하라. 기준은 "이 계획을 사용자가 실제로 지켜서 목표에 도달할 수 있는가"다 — 목표와 계획이 어긋나거나 지킬 수 없는 분량이면 반려하라. 반드시 첫 줄에 "판정: 통과" 또는 "판정: 반려"를 쓰고, 반려면 어느 단계를 어떻게 고쳐야 하는지 구체적으로 지시하라.' },
    ],
  },
};

export function deptSpec(track: Track | null): DeptSpec | undefined {
  return track ? DEPT_SPECS[track] : undefined;
}

export const GSTAR_GREETINGS: Record<Track, string> = {
  standard: `안녕하세요! 👋 G-STAR 업무형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 목표 · 전략 · 시간 · 실행 · 회고)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n지금 어떤 업무에서 가장 막히고 계신가요? 거기서부터 시작해볼게요.`,
  entrepreneur: `안녕하세요! 👋 G-STAR 창업형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 목표 · 전략 · 시간 · 실행 · 회고)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n현재 사업의 어느 단계에 계신가요? 오늘 가장 급한 과제 하나를 알려주세요.`,
  parent: `안녕하세요! 👋 G-STAR 부모용 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 목표 · 전략 · 루틴 · 실행 · 성장회고)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n아이에 대해 오늘 가장 걱정되는 것이 무엇인가요? 거기서부터 함께 시작해봐요.`,
  expert: `안녕하세요! 👋 G-STAR 전문가형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 지식발굴 · 서비스전략 · 콘텐츠일정 · 첫상품실행 · 상품개선)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n어떤 분야의 경험과 지식을 갖고 계신가요? 거기서부터 나만의 서비스를 만들어봐요.`,
  builder: `안녕하세요! 👋 G-STAR 빌더형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · PRD · 기술스펙 · 유저플로우 · 스키마·구현계획 · 문서검증)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 순서대로 전환하며 사용하세요.\n\n어떤 앱을 만들고 싶으신가요? 해결하려는 문제부터 이야기해주세요.`,
  coaching: `안녕하세요! 👋 AI 코칭부입니다.\n\n6인 직원(코치 총괄 · 목표 설계 · 전략 설계 · 시간 설계 · 실행 코치 · 회고 피드백)이 출근했습니다.\n위 🤖 버튼으로 직원을 전환하며 코칭을 받으세요.\n\n지금 이루고 싶은 것이 무엇인가요? 목표를 잡는 것부터 함께 시작하겠습니다.`,
  marketing: `안녕하세요! 👋 AI 마케팅부입니다.\n\n7인 직원(전략기획 · 카피라이터 · 콘텐츠 제작 · 분석가 · 발행 관리자 · QC 게이트 · 고객관리)이 출근했습니다.\n위 🤖 버튼으로 직원을 전환하며 일을 시키세요.\n\n먼저 어떤 채널을 운영하시나요? 온보딩부터 시작해볼게요.`,
};

export const FREE_GREETING = `안녕하세요! 👋 킹클 AI 무료 체험을 시작합니다.\n\n먼저 ⚙️ 설정에서 AI 엔진(Ollama 또는 LM Studio)을 연결해주세요.\n연결 후 🤖 에이전트를 선택하고, 🧠 브레인팩을 주입하면 나만의 AI 에이전트가 됩니다.`;
