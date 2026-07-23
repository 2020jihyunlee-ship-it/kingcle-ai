# 킹클 AI — 카멜레온 업무 워크스페이스 설계 SOT (v1)

기준일 2026-07-22 · 근거: 주인님 설계 대화 확정 + `BUSINESS_DESIGN.md`(3티어 사다리) + `PRD.md`
상태: **설계 확정 · 구현 착수 전(주인님 휴식으로 일시정지)**. 재개 시 이 문서가 시작점.

---

## 0. 한 줄
비밀코드 입력 순간, 익스텐션이 **범용 무료 도구 → 그 부서 전용 업무 워크스페이스로 "카멜레온 변신"**한다. 파견된 직원 수만큼 화면이 자동 스케일된다.

## 1. 확정된 결정 (주인님 승인)
| 항목 | 결정 |
|---|---|
| 변신 무대 | 코드 입력(사이드바) → **전체 에디터 탭**이 열려 부서가 펼쳐짐. 사이드바는 "출근" 런처 |
| 레이아웃 | **직원 카드 대시보드 → 클릭하면 그 직원 작업창** |
| 카멜레온 | 부서별 색·아이콘·라벨 = **config 기반**(DEPT_THEME 맵). 상담AI 등 다음 부서 자동 변신 |
| 제품 구조 | **1명 구독형 vs 부서 구독형** — 코드마다 **`agent_ids`(파견 직원 목록)** 지정으로 갈림 |
| 자동 스케일 | 1명 → 대시보드 생략, 바로 작업창 · 2~3명 → 대시보드 · 6인+Manager G → 부서(부서장 상단) |

## 2. 구조 원리 (1명 ↔ 부서, 한 뼈대)
```
[비밀코드] ─verify→ [서명 토큰: track + agent_ids(파견 직원 목록)]
                          │
              ─brainpack→ 서버가 agent_ids 만큼만 systemPrompt 발급(서버 필터)
                          │
              [워크스페이스가 받은 직원 수만큼 변신]
```
- 제품 차이 = "코드가 몇 명을 파견하느냐" **하나로만** 갈림. 익스텐션·백엔드·브레인팩 카탈로그는 그대로 → 과설계 없음.
- 서버가 산 만큼만 프롬프트 발급 → 코드 뜯어도 안 산 직원 못 씀(보안 유지).
- `agent_ids` 방식이라 "콘텐츠 제작 직원 구독" "카피 직원 구독"처럼 **아무 1명이나 상품화** 가능.

## 3. 현재 코드 실태 (구현 전 · 솔직 기록)
- `src/panels/KingclePanel.ts`, `KingcleViewProvider.ts` **둘 다 사이드바(WebviewView)**. **전체 에디터 탭 패널 없음**(`createWebviewPanel` 미존재) → 새로 만들어야 함.
- `KingclePanel`이 실제 등록된 사이드바 provider(extension.ts). `kingcle-ai.open` 명령은 사이드바 focus 수준(별도 패널 아님).
- 브레인팩은 track당 6인 전부 발급 → **티어 구분 장치 없음**(agent_ids 미구현).
- 코드 입력 성공 시 지금은 "무료 화면에 에이전트만 얹힘" → **변신 안 함**(그래서 데모가 그대로 보였음).

## 4. 구현 계획 (재개 시 순서)
### A. 백엔드 구조 슬라이스 (agent_ids) — 로컬 코드, 가역
1. `ai-growth-map/src/lib/kingcle-token.ts` — 서명 엔타이틀먼트에 `agentIds?: number[]` 추가(sign/verify).
2. `ai-growth-map/src/app/api/kingcle/verify/route.ts` — access_code의 agent_ids 읽어 토큰에 서명.
3. `ai-growth-map/src/app/api/kingcle/brainpack/route.ts` — 반환 전 `pack.agents`를 `ent.agentIds`로 **서버 필터**(null=전원).

### B. DB DDL — ⚠️ prod 스키마 = **회장님 승인 게이트**(migration 문서 규칙)
4. `access_codes`에 `agent_ids INTEGER[]` 컬럼 추가(nullable, null=전원).
5. `kingcle_brainpacks.track` CHECK에 `'marketing'` 추가 — **현재 시드 실패 원인**(제약 위반, 코드 23514).
   - 파일: `ai-growth-map/docs/` 에 DDL 추가 SQL 작성 예정.

### C. 익스텐션 — 카멜레온 워크스페이스 (로컬, 가역)
6. `DEPT_THEME` config 맵(track→{label, icon, accent, accent2}). marketing=코럴/오렌지.
7. **새 WebviewPanel**(전체 에디터 탭) = 부서 워크스페이스: 헤더(부서 정체성) + 대시보드(받은 agents 수만큼 카드) → 클릭 → 작업창(기존 chat/BYO-CLI 재사용).
8. 사이드바 코드검증 성공 → 이 워크스페이스 패널 open(track+agents+token 전달).
9. 자동 스케일: 1명→바로 작업창 / ≥2→대시보드 / Manager G 포함 시 부서장 슬롯.
10. 변신 연출: 색·레이아웃 모프 + "N인 출근" 인트로. 코드 해제 시 무료 도구로 복귀.

## 5. 데모(Path A) 현황 — 백엔드/입력 준비 완료 (2026-07-23)
- ✅ 마케팅 팩 시드 완료(kingcle_brainpacks 6종). prod DDL로 제약 3개 해소:
  - `kingcle_brainpacks_track_check` + `access_codes_track_check` → marketing 추가(회장님 승인, `docs/supabase-kingcle-marketing-track.sql`).
  - `access_codes_type_check` → type='brain' 사용(기존 허용값 student/test/brain).
- ✅ **익스텐션 코드입력 = 4자리 박스 → 고엔트로피 복사붙여넣기 입력창으로 교체 완료**(KingclePanel.ts, 컴파일 통과). 공백/줄바꿈 정리+대문자화+Enter 제출.
- ✅ **고엔트로피 마케팅 테스트 코드 발급: `KMKT-1B65-639F-E400`** (type=brain, track=marketing, max_uses=3, prod DB, 활성).
- env 키: `NEXT_PUBLIC_SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY` 존재. 코드는 prod DB에 있어 익스텐션 기본 apiBase(prod)로도 검증됨. 단 brainpack 라우트가 prod 배포됐는지는 미확인 → 확실히 하려면 AGM 로컬 dev + apiBase=localhost:3000.
- ⚠️ **아직 안 됨**: 코드 검증 성공해도 카멜레온 워크스페이스(§4-C)가 없어서 **옛 사이드바 화면에 직원만 얹힘**. 다음 = 워크스페이스 구현.
- 검증됨: BYO-CLI 엔진 5종 + 클로드 연결 정상(주인님 확인).
- `KingcleViewProvider.ts`는 **미사용(죽은 코드)** — 실사용 provider는 KingclePanel.

## 5.5 워크스페이스 구현·디자인 반복 (2026-07-23)
- ✅ **구현 완료**: `theme.ts`(DEPT_THEME), `panels/WorkspacePanel.ts`(전체탭 워크스페이스), KingclePanel 배선(코드검증→자동 open), extension.ts `kingcle-ai.workspace` 명령. 컴파일 통과. 로컬 백엔드 verify/brainpack 동작 확인(localhost:3000, 코드 `KMKT-1B65-639F-E400`).
- ✅ **디자인 방향 확정(주인님)**: 다크 럭셔리 → **밝은 미래형 회사 부서 톤**(교육회사 대상). 화이트+소프트 그라디언트+부서 액센트. 카드 **중앙정렬 직원 로스터**. 스타일 블록 전면 재작성 완료.
- ✅ **직원 아바타 = 실제 사람 3D 캐릭터**(친근한 Pixar풍) 확정. `faceHtml()` 헬퍼로 avatar 이미지 슬롯 배선(카드·작업창·채팅·부서장 전부). avatar 없으면 이모지 폴백.
- ✅ **캐릭터 6인 전원 완성**(친근한 3D 픽사풍, 코럴 배경, 여3:남3). `media/agents/marketing/`에 배치:
  - strategist.png(전략기획·여, Higgsfield nano_banana_pro 2크레딧) + copywriter/content/analyst/publisher/qc.png(나머지 5=주인님이 **구글 AI Studio에서 유료구독으로 직접 생성**, Gemini Nano Banana — Higgsfield 크레딧 소진 회피).
  - 다운로드 순서가 섞여 있어 master가 각 이미지를 **눈으로 확인해 역할 매핑 검증** 후 배치.
- **익스텐션 배선 완료**: `AVATAR_FILES`(track→id→파일) + `localResourceRoots` + `_boot`에서 `asWebviewUri`+`fs.existsSync`(없으면 이모지 폴백). 컴파일 통과.
- 힉스필드 잔액 1.5(장당 2)라 5명은 힉스필드로 불가 → **제미나이 경로로 해결**. 제미나이 CLI는 이미지 파일 저장 불가+당시 503, API는 주인님이 제외 → **AI Studio 수동 생성**이 정답이었음.
- 프리뷰: 실제 코드에서 HTML 추출(`scratchpad/gen-preview.js`) → 정적 서버(:7788) → 브라우저. file: 스킴 차단이라 http 서빙 필요.

## 5.6 실사용 검증 + 활용 가이드 (2026-07-23 밤)
- ✅ E2E 실사용 성공: 코드 입력 → 카멜레온 변신 → 워크스페이스 → 전략기획에게 지시 → 클로드 CLI로 브레인팩 응답 수신(주인님 스크린샷 확인). 아바타·엔진바·작업창 전부 정상.
- 발견: 온보딩 브리핑 없이 지시하면 직원이 정직 원칙대로 전부 [추정] 처리 → "텍스트 꾸러미" 느낌. 두뇌 문제 아님 — DEPT 스펙 §4 "온보딩 표준 질문지 = 품질 일관성" 그대로.
- ✅ 대응: `GUIDE_마케팅부_활용법.md` 작성(온보딩 브리핑 템플릿 + 직원별 지시 예시 + 릴레이 루프). README에도 BYO-CLI 엔진별 사전 조건 설치 가이드 추가.
- 다음 개선 후보(미착수): ③ 워크스페이스 대화 기록 영속화 ④ [원장 갱신] 블록 자동 append(v2). 랜딩페이지(kingcl-ai-landing-page.vercel.app, 로컬 `C:\dev\킹클AI 랜딩페이지`)에 엔진 사전조건 추가는 배포 대기(승인 게이트).
- ✅ **① 워크스페이스 채팅 마크다운 렌더링 완료(2026-07-24)**: 웹뷰 인라인 `md()` 렌더러(헤딩·표·리스트·코드블록·인용·구분선·인라인 코드/기울임) — 직원 답변 버블+스트리밍에 적용, 사용자 말풍선은 기존 `fmt()` 유지. 외부 라이브러리 없음(CSP 안전), esc() 선행으로 XSS 차단. 검증: tsc 통과 + 스크립트 추출 구문검사 + md() 기능 테스트 11항목 통과(scratchpad/verify-md.js).
- ✅ **② 온보딩 자동 주입 구현 완료(2026-07-23 밤)**: 워크스페이스 📋 버튼(대시보드 칩+작업창)→.md 등록→globalState `kingcle_onboarding`→전 직원 시스템 프롬프트 `<onboarding_brief>` 자동 주입(사이드바 채팅도 동일). 가이드에 원장 3종(히트/실측/실수) 템플릿 + [원장 갱신] 운영 규칙 = "쓸수록 최적화" 순환. 컴파일 통과.
- ✅ **온보딩 주입 E2E 검증 완료(2026-07-23)**: 테스트 브리핑(가상 교육 브랜드 킹클코치) 작성→📋 등록→마케팅부 실지시로 확정값 반영 확인(주인님 "제대로 작동하네"). 해당 파일은 `코칭자료/04_온보딩_작성예시_킹클코치.md`로 이동.

## 5.7 유료 고객 UX 확정: 맞춤 보드 + 교재 분리 (2026-07-24)
- **제품 원칙(주인님 확정)**: 사이드바 킹클 AI는 "통로", 무대는 워크스페이스. **제품 UI에 사용법·온보딩 안내를 넣지 않는다** — 사용법·템플릿은 코칭/강의 시간에 교재로 전달.
- ✅ 마케팅 트랙 코드 검증 시 기존 DIY 4단계 투어(Ollama/LM Studio·브레인팩 문구 — 낡고 트랙 불일치) 대신 `showDeptWelcome()` 표시: "마케팅부 활성화 + 워크스페이스 열기" 단일 카드(클릭→openWorkspace). 다른 트랙 투어는 유지.
- ✅ **교재 폴더 `코칭자료/` 신설**: README(강사용 커리큘럼 4차시) + 01 퀵스타트(엔진 준비→코드 입장) + 02 활용법(구 GUIDE_마케팅부_활용법.md 이동) + 03 온보딩 빈 템플릿(배포용) + 04 작성예시 킹클코치(구 테스트 파일 이동).

## 5.8 실물 제작 모드(에이전트 모드) v2.0 (2026-07-24)
- **별도 설계 SOT: `AGENT_MODE_DESIGN.md`** — 비전(촬영본만 넣으면 편집까지, 카드뉴스 기본), 엔진별 플래그, 보안 경계, 로드맵 v2.0~v2.2.
- ✅ **v2.0 구현 완료**: 작업창 🛠️ 토글 + 작업 폴더 선택(globalState `kingcle_agent_mode`/`kingcle_workdir`) → CLI 엔진에 자율 실행 플래그(claude `--dangerously-skip-permissions` / codex `--full-auto` / gemini `--yolo`) + `cwd=작업 폴더` + 타임아웃 600초 + 시스템 프롬프트 `<agent_mode>` 계약(파일 저장·경로 보고·원본 보존·폴더 밖 금지·ffmpeg) 주입. CLI 엔진 전용(Ollama/LM Studio는 안내 후 거절). tsc+웹뷰 구문 검증 통과. E2E(카드뉴스 파일 생성) 미실시 — 주인님 실사용 확인 대기.
- ✅ **AGM 관리자 코드 생성 수정(로컬)**: track에 marketing 옵션 추가, type=brain일 때 track 강제 삭제 버그 수정(brain+marketing 발급 가능), custom_code 4자리 제한→40자(고엔트로피 키 허용). admin/page.tsx — prod 반영은 배포 게이트와 함께.
- 랜딩페이지 로컬 수정: "비밀코드 사용 기간: ~5/31까지" 문구 삭제(재배포 대기).

## 5.9 부서장 오케스트레이션(자비스형) v1 (2026-07-24)
- **확정(주인님)**: 전략기획 = 마케팅부서장 **겸직**(별도 7번 직원 없음, DEPT §2 그대로). 자기개선 루프 필수. 정직 원칙 필수.
- ✅ **구현**: 대시보드에서 전략기획이 부서장 카드로 상단 배치(`managerIdx` 배선). 부서장 작업창에 **🏢 부서 릴레이** 토글(기본 ON, OFF=단독 대화).
- **오케스트레이션 구조(하이브리드)**: ① 부서장이 `<dept_head>` 프롬프트(익스텐션 주입 — 유료 브레인팩 비침습)로 작업 계획 JSON 생성 → ② 익스텐션이 계획대로 직원 순차 실행(산출물 릴레이, 부서장 채팅창에 직원별 이름표 스트리밍) → ③ **자기개선 루프**: QC "판정: 반려" 감지 시 직전 담당 재작업→QC 재검수(최대 2회) → ④ 부서장 종합 보고(요약·사용자 확인 지점·다음 단계·[원장 갱신] 블록). 계획 파싱 실패 시 기본 5단계 루프 폴백. 전 단계에 정직 원칙([추정] 표기) 주입. 진행 중 이중 실행 가드(`projectState`).
- E2E 미실시 — 주인님 실사용 확인 대기.

## 5.10 직원별 LLM 매칭 (2026-07-24)
- **확정(주인님)**: 엔진을 하나로 통일하지 않고 **고객이 직원마다 LLM을 직접 매칭**할 수 있어야 함.
- ✅ **구현**: `kingcle_agent_engines`(직원번호→엔진·모델, 영속) + 직원별 프로바이더 캐시(`_llmFor`). 매칭 없는 직원은 부서 기본 엔진(`kingcle_engine`) 사용.
- **UX**: 작업창 엔진 알약 = **그 직원에게만** 매칭(클릭 즉시 반영, "모든 직원에게 적용" 버튼으로 부서 기본 일괄 변경). Ollama/LM Studio는 모델 드롭다운도 직원별. **대시보드 직원 카드·부서장 카드에 엔진 뱃지**(⚙️ 클로드 등) — 부서 전체 매칭 현황이 한눈에.
- 부서 릴레이·QC 재작업·계획·종합보고 전 단계가 각 직원의 엔진으로 실행(원가 최적화: 예 QC=무료 Ollama). 실물 제작 모드는 전 프로바이더 동기화, CLI 엔진인 직원에게만 발동.
- E2E 미실시 — 주인님 실사용 확인 대기.

## 5.11 7번째 직원 "고객관리" 증원 (2026-07-24)
- **확정(주인님)**: 캠페인 세트(랜딩+폼+이메일)·CRM(고객 시트)·접객(응대 템플릿)을 묶은 7번째 직원 **고객관리**(id 6, 🤝) 추가 = 7인 부서. 8번째는 실사용 공백이 데이터로 확인될 때만(광고 운영 후보). 상담사 AI는 별도 상품으로 분리.
- 브레인팩 안전: 서버 팩에 id 6이 없어도 `prompts[s.id] ?? ''`로 빈 두뇌 처리 — 발급 흐름 안 깨짐. **서버 시딩(`ai-growth-map/scripts/seed-kingcle-brainpacks.mjs`)에 고객관리 두뇌 추가 = 백로그.** 아바타 `crm.png` 미제작(이모지 폴백 중).
- 교재 02에 고객관리 활용법 추가. 인사말 7인으로 갱신.

## 6. 승인 게이트(재개 시 주인님께 확인할 것)
- prod DDL(§4-4,5): access_codes.agent_ids 컬럼 + marketing CHECK 추가 → **prod 스키마 변경이라 승인 필요**.
- 그 외 백엔드 코드·익스텐션 UI는 로컬·가역 → 자율 진행 가능.
