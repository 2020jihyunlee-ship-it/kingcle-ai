import { Track } from './templates';

// 카멜레온 변신용 부서 테마 config.
// 비밀코드 track에 따라 워크스페이스 전체 정체성(색·아이콘·문구)이 바뀐다.
// 새 부서 추가 = 여기 한 줄만 늘리면 익스텐션 코드 수정 없이 자동 변신.
export interface DeptTheme {
  icon: string;      // 부서 대표 이모지
  label: string;     // 예: "AI 마케팅부"
  deptTag: string;   // 영문 태그(상단 소문구) 예: "MARKETING DEPARTMENT"
  tagline: string;   // 부서 한 줄 소개
  accent: string;    // 주 액센트(HEX)
  accent2: string;   // 보조 액센트(그라디언트용)
  glow: string;      // 글로우 컬러(rgba)
}

export const DEPT_THEME: Record<Track, DeptTheme> = {
  marketing: {
    icon: '📣', label: 'AI 마케팅부', deptTag: 'MARKETING DEPARTMENT',
    tagline: '브랜드를 세상에 알리는 정예 마케팅 직원',
    accent: '#ff7a59', accent2: '#ffb27a', glow: 'rgba(255,122,89,0.45)',
  },
  coaching: {
    icon: '🧭', label: 'AI 코칭부', deptTag: 'COACHING DEPARTMENT',
    tagline: '목표 설정부터 회고 피드백까지, 끝까지 끌고 가는 코치 팀',
    accent: '#0ea5e9', accent2: '#7dd3fc', glow: 'rgba(14,165,233,0.45)',
  },
  standard: {
    icon: '🎯', label: '킹클 업무 지원부', deptTag: 'PRODUCTIVITY DEPARTMENT',
    tagline: '목표부터 회고까지, 일을 끝내는 G-STAR 팀',
    accent: '#7c6af7', accent2: '#a78bfa', glow: 'rgba(124,106,247,0.45)',
  },
  entrepreneur: {
    icon: '🚀', label: '킹클 창업 지원부', deptTag: 'VENTURE DEPARTMENT',
    tagline: '아이디어를 사업으로, 창업 여정을 함께하는 팀',
    accent: '#22c55e', accent2: '#86efac', glow: 'rgba(34,197,94,0.42)',
  },
  parent: {
    icon: '🌱', label: '킹클 자녀성장부', deptTag: 'PARENTING DEPARTMENT',
    tagline: '아이의 성장을 함께 설계하는 부모 코치 팀',
    accent: '#f59e0b', accent2: '#fcd34d', glow: 'rgba(245,158,11,0.42)',
  },
  expert: {
    icon: '💎', label: '킹클 전문가 지원부', deptTag: 'EXPERT DEPARTMENT',
    tagline: '지식을 서비스로, 나만의 상품을 만드는 팀',
    accent: '#06b6d4', accent2: '#67e8f9', glow: 'rgba(6,182,212,0.42)',
  },
  builder: {
    icon: '🛠️', label: '킹클 제품 개발부', deptTag: 'BUILDER DEPARTMENT',
    tagline: '기획부터 구현계획까지, 앱을 짓는 빌더 팀',
    accent: '#6366f1', accent2: '#a5b4fc', glow: 'rgba(99,102,241,0.42)',
  },
};

export function getDeptTheme(track: Track | null): DeptTheme {
  return (track && DEPT_THEME[track]) || DEPT_THEME.marketing;
}
