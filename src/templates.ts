export type Track = 'standard' | 'entrepreneur' | 'parent' | 'expert' | 'builder' | 'marketing';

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

export const GSTAR_GREETINGS: Record<Track, string> = {
  standard: `안녕하세요! 👋 G-STAR 업무형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 목표 · 전략 · 시간 · 실행 · 회고)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n지금 어떤 업무에서 가장 막히고 계신가요? 거기서부터 시작해볼게요.`,
  entrepreneur: `안녕하세요! 👋 G-STAR 창업형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 목표 · 전략 · 시간 · 실행 · 회고)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n현재 사업의 어느 단계에 계신가요? 오늘 가장 급한 과제 하나를 알려주세요.`,
  parent: `안녕하세요! 👋 G-STAR 부모용 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 목표 · 전략 · 루틴 · 실행 · 성장회고)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n아이에 대해 오늘 가장 걱정되는 것이 무엇인가요? 거기서부터 함께 시작해봐요.`,
  expert: `안녕하세요! 👋 G-STAR 전문가형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · 지식발굴 · 서비스전략 · 콘텐츠일정 · 첫상품실행 · 상품개선)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 전환하며 사용하세요.\n\n어떤 분야의 경험과 지식을 갖고 계신가요? 거기서부터 나만의 서비스를 만들어봐요.`,
  builder: `안녕하세요! 👋 G-STAR 빌더형 하네스 총괄 Manager G입니다.\n\n6개 전문 에이전트(Manager G · PRD · 기술스펙 · 유저플로우 · 스키마·구현계획 · 문서검증)가 활성화됐습니다.\n위 🤖 버튼을 눌러 에이전트를 순서대로 전환하며 사용하세요.\n\n어떤 앱을 만들고 싶으신가요? 해결하려는 문제부터 이야기해주세요.`,
  marketing: `안녕하세요! 👋 AI 마케팅부입니다.\n\n7인 직원(전략기획 · 카피라이터 · 콘텐츠 제작 · 분석가 · 발행 관리자 · QC 게이트 · 고객관리)이 출근했습니다.\n위 🤖 버튼으로 직원을 전환하며 일을 시키세요.\n\n먼저 어떤 채널을 운영하시나요? 온보딩부터 시작해볼게요.`,
};

export const FREE_GREETING = `안녕하세요! 👋 킹클 AI 무료 체험을 시작합니다.\n\n먼저 ⚙️ 설정에서 AI 엔진(Ollama 또는 LM Studio)을 연결해주세요.\n연결 후 🤖 에이전트를 선택하고, 🧠 브레인팩을 주입하면 나만의 AI 에이전트가 됩니다.`;
