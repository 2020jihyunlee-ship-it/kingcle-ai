# 킹클 AI — BM 전환 개발 플랜 / 복구 SOT

담당: dept-6 개발연구부 부장 (단독) · 보고선: 부장→카이 · 최종갱신 기준일 2026-07-16

## 확정된 게이트 결정 (카이 승인)
1. **무료 4자리 코드(`FREE_CODE='1111'`, 로컬 처리) 유지.** 유료 access_codes 코드만 고엔트로피 키로 전면교체(구코드 이중지원 없음, 구 4자리 유료코드 무효화).
2. **백엔드 배포범위 = 로컬(next dev)까지만.** prod 배포·마켓 재게시는 회장님 승인 게이트(이번 범위 밖).
3. **전체 플랜(Stage 0~4) 착수 승인됨.**

## 대상 gap (SOT: project_kingcle_ai_business_model.md)
1. 4자리 → 고엔트로피 라이선스 키
2. 사용 시점 서버 검증 엔드포인트 (b2b_invite_codes식: 만료+max_uses+유저바인딩)
3. 검증 후 브레인팩 서버 발급 (팩을 오픈소스 코드에 넣지 않음)

## 코드 실측 근거
- 익스텐션 유료검증: `kingcle-ai/src/panels/KingclePanel.ts:298-354` (anon 직조회, 클라 자체 만료판정). URL/anon키 하드코딩 `:7-8`. 무료분기 `:302`.
- 코드생성: `ai-growth-map/src/app/api/admin/kingcle-codes/route.ts:16-19` `randomCode()`=4자리.
- 서버검증 선례: `ai-growth-map/src/app/api/join/route.ts` (service_role+만료+max_uses+바인딩+used_count).
- 브레인팩 원본: `kingcle-ai/src/templates.ts` — systemPrompt 30개(5트랙×6에이전트)=판매상품, 나머지(id·name·role·icon·greeting)=UI 껍데기.
- 스키마 선례: `ai-growth-map/docs/supabase-b2b-migration.sql` (RLS=service_role only, anon 차단).

## 설계 (AGM 자산 최대 재활용)
- **access_codes 재활용**: 고엔트로피 키를 기존 `code`(TEXT) 컬럼에 저장(스키마 무변경). 신규 컬럼만 추가: `max_uses`, `used_count`, `bound_machine_id`. revoke=기존 `is_active`.
- **kingcle_brainpacks 신규**: track·version·agents(JSONB=systemPrompt 본문). RLS service_role only.
- **검증흐름**: 익스텐션 anon 직조회 폐기 → `/api/kingcle/verify` 단일 호출. 무료분기는 로컬 유지(서버 무관).
- **오프라인 일부허용**: 검증성공 시 HMAC 서명토큰({track,exp}) → globalState 캐시.

## Stage 체크리스트
- [x] Stage 0 — 스키마/마이그레이션 SQL 초안 (`ai-growth-map/docs/supabase-kingcle-license-migration.sql`)
- [x] Stage 1 — AGM 백엔드: 고엔트로피 생성 + `api/kingcle/verify` + `api/kingcle/brainpack` + `lib/kingcle-token` + `lib/kingcle-license` (tsc 에러 0)
- [x] Stage 2 — 브레인팩 서버 이주 (`scripts/seed-kingcle-brainpacks.mjs`, 30개 프롬프트 verbatim 일치 검증)
- [x] Stage 3 — 익스텐션 개조 (유료검증→서버, 팩 fetch+오프라인 폴백, templates.ts systemPrompt 제거, `kingcle.apiBase` 설정) (compile OK)
- [x] Stage 4 — 유닛테스트(토큰 7/7·키 4/4) + **DB 연동 E2E 10케이스 전수 통과(11/11 assert, 0 fail)**. 회장님이 가산 DDL 적용 → next dev E2E 완료 → next dev 종료 + 테스트키·활성화 정리 완료. 스키마+브레인팩 시드는 prod 잔류(inert, 실키 없음).

## 생성/수정 파일 (로컬 완료)
- AGM 신규: `src/lib/kingcle-token.ts`, `src/lib/kingcle-license.ts`, `src/app/api/kingcle/verify/route.ts`, `src/app/api/kingcle/brainpack/route.ts`, `docs/supabase-kingcle-license-migration.sql`, `scripts/seed-kingcle-brainpacks.mjs`
- AGM 수정: `src/app/api/admin/kingcle-codes/route.ts` (고엔트로피 생성 + max_uses)
- 익스텐션 수정: `src/templates.ts`(systemPrompt 제거), `src/panels/KingclePanel.ts`(검증→서버·팩 fetch·토큰 캐시), `package.json`(설정 추가)

## DB 연동 E2E 실행 옵션 (카이 결정 대기)
- (A) 실제 Supabase에 **가산 스키마+시드+테스트키만** 적용(파괴적 4자리 무효화는 제외) → next dev 로컬로 verify→brainpack E2E. 새 테이블 DROP으로 원복 가능.
- (B) 로컬 Supabase(docker) 기동 — CSO 리스크지침상 로컬 서버 최소화 원칙과 상충.
- 부장 권고: (A), 단 prod DB 쓰기이므로 명시 승인 필요.

## 사명 적용 — '주는 것 / 지키는 것' 공개 범위 설계 (회장님 사명 2026-07-18)
> 부서 사명(윈윈=주는 것 + 실력우위=지키는 것)을 이 BM에 적용한 필수 산출물. 근거: 이미 구현된 구조.

### 주는 것 (공개·오픈소스 — 신뢰·유입, 윈윈의 '주는')
- 익스텐션 코드 전체(VS Code 마켓 게시) = 무료 빈 엔진
- 무료 체험 `FREE_CODE='1111'` 로컬 동작 → 진입장벽 0
- 에이전트 껍데기(id·name·role·icon·greeting) = 구조는 투명 공개
- BYO-CLI 연동(Ollama/LM Studio·향후 클로드/코덱스/제미나이) — 두뇌·키는 사용자 것(저장 안 함)
- 사용법·교육 콘텐츠 = 진짜 상품으로 이어지는 다리

### 지키는 것 (서버·비공개 — 해자, 실력우위의 '지키는')
- 브레인팩 본문(systemPrompt) = **서버 발급, 오픈소스 코드에 부재** → 코드 뜯어도 추출 불가 [해자①도메인 데이터]
- 라이선스 검증 로직 + service_role 접근제어 + RLS [해자④법적 보호]
- HMAC 서명 시크릿(`KINGCLE_LICENSE_SECRET`) = 지킴의 핵심
- 고엔트로피 키 생성·seat 바인딩·만료/해지 집행 [해자④]
- `kingcle_brainpacks.version` 지속 갱신(모델·CLI 변화 대응) [해자②갱신 속도]
- done-with-you 세팅·컨설팅·코칭 [해자③서비스 층]

### 3기준 자기검증
- **①윈윈 ✅**: 도구를 무료로 줘 고객이 실제 자기 에이전트를 만들게(고객 성장) + 맞춤 팩 구독으로 우리 지속가능성. "파일이 아니라 성과를 판다."
- **②해자 4겹 ✅ 전부 매핑**: ①도메인 데이터=서버 브레인팩 ②갱신 속도=version 구독 정당화 ③서비스 층=done-with-you ④법적 보호=서버검증+RLS+§7 IP경계.
- **③법·행정 ✅(전제 준수)**: 브레인팩은 회장님 자체 IP(§7-1 ①)만, 저서 원문 verbatim 이식 금지(재창작), API키·개인정보 미저장. ⚠️상업 배포 시 §7-7 외부 변호사 검토 필요(정직 표시).

### ⚠️ 정직한 한계 (garbage-in 차단·과장 금지)
현재 서버 브레인팩 30개는 **범용 G-STAR 코칭 프롬프트(뼈대)**로, 아직 회장님 24년 방법론의 깊이를 담은 **독점 도메인 데이터 수준은 아님**. 해자①(도메인 데이터)은 팩을 회장님 방법론으로 **심화**해야 실효. → 후속 연구과제로 승격 대상(아바타 연구원·AI코치 자산과 연동).

## 타 부서 전파 가치 (허브 역할 — 회장님 2026-07-18)
- **[보안 교훈·高]** 클라이언트에서 Supabase **anon 키로 DB 직조회 + 클라 자체 판정 = 우회/노출 위험**. 게이팅은 **서버 service_role 엔드포인트 + 서명토큰**으로 이관해야 안전. → **AGM·갓생북·KFS·디아그로우 모두 anon 키를 클라이언트에서 사용** → 동일 점검 대상(특히 유료/권한 게이트 로직).
- **[재사용 자산·中]** HMAC 서명토큰 유틸 + service_role 검증 + seat 바인딩 = **유료 게이팅 표준 패턴**. 디아그로우(구독결제)·갓생북(유료플랜)·homeschooling-os(토스) 재사용 가능.
- **[의사결정 템플릿·中]** '주는 것/지키는 것' 공개 범위 프레임 = **마케팅부 상품 등재(PRODUCT_BACKLOG) 표준 결정 틀**로 이식 가능.

## 열린 게이트 (회장님 승인 필요, 이번 범위 밖)
- prod(Vercel) 배포 / DB 마이그레이션 실제 적용 / access_codes RLS 하드닝(구 익스텐션·second-brain-graph anon 의존 정리 후) / 마켓 재게시 / 기존 구코드 보유자 신규키 재발급.
