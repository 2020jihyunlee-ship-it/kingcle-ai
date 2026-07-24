# 킹클 데스크톱 (고객용) — 설계 SOT v1 (2026-07-24)

관련: `WORKSPACE_DESIGN.md`(워크스페이스 UI·기능 정본) · `AGENT_MODE_DESIGN.md` · `BUSINESS_DESIGN.md` §9.5
메모리: kingcle-desktop-app.md

## 0. 한 줄 (주인님 확정)

> CYS처럼 — **로컬 설치 프로그램 + 자체 실행 엔진 내장 + 맞춤 부서 UI.**
> VS Code 없이: 앱 실행 → 비밀코드 → 내 회사 마케팅부.

터미널을 없애는 게 아니라 **앱 안에 품고 부서 UI를 입힌다.** 고객은 아바타·대시보드를 보고,
밑에서는 CYS처럼 진짜 클로드 세션들이 돈다.

## 1. 아키텍처 (CYS 계승)

```
┌─ 킹클 AI.exe (Electron) ──────────────────────────┐
│  renderer: 부서 워크스페이스 UI (기존 HTML/JS 이식)   │
│    - 락 화면(비밀코드) → 카멜레온 변신 → 대시보드/작업창 │
│  preload: contextBridge (renderer ↔ main 메시지)     │
│  main: 실행 엔진                                     │
│    - CliRunner (기존 CliProvider 이식: spawn 기반)     │
│    - 서버 연동 (verify/brainpack — 기존 그대로)        │
│    - store (userData/state.json — globalState 대체)   │
└──────────────────────────────────────────────────┘
      ↓ BYO: 고객 PC의 claude/codex/gemini CLI (추론비 고객 부담 = 원가 0 유지)
```

- **재사용 (~60%)**: 워크스페이스 UI 전체, CliProvider 로직, 오케스트레이션(부서장 계획→릴레이→QC 루프),
  직원별 LLM, 온보딩 주입, 실물 제작 모드, 서버 API. 부서 정의 원형 = `자비스형_마케팅부/`(씨앗).
- **치환표**: `acquireVsCodeApi→preload bridge` · `globalState→store.json` · `showOpenDialog/InputBox/알림→Electron dialog+인앱 모달` · `asWebviewUri→로컬 파일`.

## 2. 화면 흐름

1. **첫 실행 마법사** (비개발자 생명선): 엔진 자동 감지(claude --version 등) → 미설치 시 Node·CLI
   설치 안내(원클릭 링크+복사 버튼) → 로그인 유도 → 연결 확인.
2. **락 화면**: 비밀코드 입력 → 서버 검증(verify) → 브레인팩 수신 → 카멜레온 변신.
3. **부서 워크스페이스**: 기존 익스텐션의 워크스페이스와 동일(부서장 카드·7인·부서 릴레이·실물 제작
   모드·직원별 엔진+추천·회사명 간판·온보딩 📋).
4. (v1.1 선택) **직원 작업 보기**: xterm 내장 pane — 직원이 실제 일하는 모습(신뢰 연출).

## 3. 결정 사항 (주인님 확인 필요 항목 포함)

| 항목 | 결정 | 비고 |
|---|---|---|
| 세션 방식 | v1 = 호출식(현행 `-p` 이식) → v1.1 상주 세션 검토 | 상주는 속도·연속성↑, 복잡도↑ |
| 플랫폼 | v1 = Windows 전용 | Mac은 수요 확인 후(공증 연 $99) |
| 코드서명 | **일반 판매 전 필수**(미서명=SmartScreen 경고) | OV 인증서 비용 — 주인님 투자 결정 |
| 자동 업데이트 | GitHub Releases + electron-updater | v1.0 패키징 단계에서 |
| 위치 | 본 저장소 `desktop/` 하위(코드 공유) | .vscodeignore로 익스텐션 패키지에서 제외 |

## 4. 단계 계획 (약 3~5주)

- **P1 골격(이번)**: Electron 창 + preload 브리지 + store + CliRunner 이식 + 락 화면→verify→brainpack
  → 최소 대시보드/채팅. `npm start`로 구동 확인.
- **P2 UI 완전 이식**: WorkspacePanel HTML 전체(대시보드·작업창·릴레이·실물 제작·추천·간판) 이식.
- **P3 첫 실행 마법사**: 엔진 감지·설치 안내·연결 확인.
- **P4 패키징**: electron-builder(NSIS exe), 아이콘·브랜딩, 자동 업데이트, (서명).
- **P5 QA·베타**: 실기기 테스트 → 코칭 고객 베타.

## 5. 검증 기준

- P1: 앱 실행 → 코드 검증 → 직원과 대화(클로드 CLI 경유) 성공.
- P4: 깨끗한 윈도우 PC에서 설치파일만으로 마법사→부서 출근까지 완주.
- 최종: 비개발자 1명이 문서 없이 설치~첫 지시 완주(관찰 테스트).
