import * as vscode from 'vscode';
import { GraphTopic, DEFAULT_TOPICS } from './ManagerG';

/* =====================================================================
   Manager G · 프로필 (코드별 변신 + 상태 격리)
   ---------------------------------------------------------------------
   철칙: 활성 코드/track 이 유일한 진실. 모든 저장 상태는 profileKey 로
   네임스페이스 분리되어 절대 뒤엉키지 않는다.
   - 프로필은 정적 레지스트리(동적 생성 X). 코드는 미리 정의된 프로필을 가리킬 뿐.
   - 미지/누락 → 안전한 base 프로필 폴백.
   ===================================================================== */

export interface Profile {
  key: string;            // 네임스페이스 키 (저장/집계 분리 단위)
  label: string;          // 표시명
  persona: string;        // Manager G 종합·정리 톤
  topics?: GraphTopic[];  // 분류 토픽 오버라이드 (없으면 기본 14)
}

export const PROFILES: Record<string, Profile> = {
  base: {
    key: 'base',
    label: '기본 두뇌',
    persona: '사용자의 지식을 균형 있게 정리하는 Manager G.',
  },
  'track:expert': {
    key: 'track:expert',
    label: '전문가 두뇌',
    persona: '깊이와 정확성을 중시하는 전문가형 Manager G. 개념의 구조와 근거를 명확히 정리한다.',
  },
  'track:builder': {
    key: 'track:builder',
    label: '창업가 두뇌',
    persona: '실행과 기회를 중시하는 창업가형 Manager G. 지식을 행동·제품 관점으로 연결한다.',
  },
  'track:parent': {
    key: 'track:parent',
    label: '부모 두뇌',
    persona: '자녀 교육·실천 관점으로 지식을 쉽게 정리하는 Manager G.',
  },
};

/**
 * 활성 프로필 해석 (순수 함수, 우선순위):
 *   ① 명시적 brain 프로필(managerG_profileKey)
 *   ② track 기반(kingcle_track)
 *   ③ base
 * 한 입력 → 정확히 한 프로필. 코드가 동적으로 페르소나를 만들지 않는다.
 */
export function resolveProfile(context: vscode.ExtensionContext): Profile {
  const explicit = context.globalState.get('managerG_profileKey') as string | undefined;
  if (explicit && PROFILES[explicit]) return PROFILES[explicit];

  const track = context.globalState.get('kingcle_track') as string | undefined;
  if (track && PROFILES[`track:${track}`]) return PROFILES[`track:${track}`];

  return PROFILES.base;
}

export function topicsFor(profile: Profile): GraphTopic[] {
  return (profile.topics || DEFAULT_TOPICS).map(t => ({ ...t }));
}

/** profileKey 로 격리된 저장 키. 절대 키를 공유하지 말 것. */
export function nsKey(base: string, profile: Profile): string {
  return `${base}::${profile.key}`;
}
