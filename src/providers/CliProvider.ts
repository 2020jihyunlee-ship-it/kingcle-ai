import { spawn } from 'child_process';

// BYO-CLI — 사용자가 이미 쓰는 유료 CLI(클로드 코드/코덱스/제미나이)를 child_process로 감싼다.
// 프롬프트는 stdin으로 전달(한글·개행·특수문자 안전 + 셸 인젝션 방지). 명령은 설정으로 override 가능.
export type CliEngine = 'claude' | 'codex' | 'gemini';

export const CLI_LABEL: Record<CliEngine, string> = {
  claude: '클로드 코드',
  codex: '코덱스',
  gemini: '제미나이',
};

// 기본 비대화형(print/exec) 호출. 버전차로 안 맞으면 설정(kingcle.cli.<engine>Command)에서 바꾼다.
export const CLI_DEFAULTS: Record<CliEngine, string> = {
  claude: 'claude -p',
  codex: 'codex exec',
  gemini: 'gemini -p',
};

// 실물 제작 모드(에이전트 모드) — 도구(파일·명령) 자율 실행 플래그. AGENT_MODE_DESIGN.md §4.
export const AGENT_FLAGS: Record<CliEngine, string[]> = {
  claude: ['--dangerously-skip-permissions'],
  codex: ['--full-auto'],
  gemini: ['--yolo'],
};

export interface CliSpec {
  command: string;
  args: string[];
}

export function isCliEngine(e: string): e is CliEngine {
  return e === 'claude' || e === 'codex' || e === 'gemini';
}

export function parseCli(cmdline: string): CliSpec {
  const parts = cmdline.trim().split(/\s+/).filter(Boolean);
  return { command: parts[0] || '', args: parts.slice(1) };
}

// ── 보안: 셸 인젝션 차단 ──
// spawn은 Windows .cmd 셰임/PATH 해석 때문에 shell:true가 필요하다. 그래서 명령·인자를
// "허용된 CLI(claude/codex/gemini) + 안전 문자"로 엄격 검증해 셸 메타문자를 원천 차단한다.
// (프롬프트는 stdin으로만 전달 → 셸에 닿지 않음. 설정은 machine 스코프 권장: 워크스페이스 오버라이드 방지.)
const CLI_BIN_WHITELIST = ['claude', 'codex', 'gemini'];
const SAFE_TOKEN = /^[A-Za-z0-9_./\\:=-]+$/; // ; | & $ ` < > ( ) 공백 등 메타문자 불허

function cliBaseName(command: string): string {
  const b = command.split(/[\\/]/).pop() || command;
  return b.replace(/\.(cmd|exe|bat|ps1)$/i, '').toLowerCase();
}

/** 스펙 안전성 검증(화이트리스트 + 안전 문자). 위반 시 throw. */
export function assertSafeSpec(spec: CliSpec): void {
  if (!spec.command || !SAFE_TOKEN.test(spec.command)) {
    throw new Error('허용되지 않은 CLI 명령 문자입니다.');
  }
  if (!CLI_BIN_WHITELIST.includes(cliBaseName(spec.command))) {
    throw new Error(`허용된 CLI만 실행합니다(claude·codex·gemini). 입력: ${cliBaseName(spec.command)}`);
  }
  for (const a of spec.args) {
    if (!SAFE_TOKEN.test(a)) throw new Error('CLI 인자에 허용되지 않은 문자가 있습니다.');
  }
}

// 설치·버전 감지 (`<cmd> --version`).
export function detectCli(spec: CliSpec, timeoutMs = 8000): Promise<{ installed: boolean; version?: string }> {
  return new Promise((resolve) => {
    try {
      assertSafeSpec(spec);
    } catch {
      return resolve({ installed: false });
    }
    let out = '';
    let done = false;
    const finish = (r: { installed: boolean; version?: string }) => {
      if (!done) {
        done = true;
        resolve(r);
      }
    };
    let p;
    try {
      p = spawn(spec.command, ['--version'], { shell: true });
    } catch {
      return finish({ installed: false });
    }
    const t = setTimeout(() => {
      try {
        p.kill();
      } catch {
        /* noop */
      }
      finish({ installed: false });
    }, timeoutMs);
    p.stdout?.on('data', (d) => (out += d.toString()));
    p.on('error', () => {
      clearTimeout(t);
      finish({ installed: false });
    });
    p.on('close', (code) => {
      clearTimeout(t);
      const version = out.trim().split('\n')[0]?.trim() || undefined;
      finish({ installed: code === 0 || !!out.trim(), version });
    });
  });
}

// 프롬프트 1회 실행 — stdin으로 전달, stdout 수집(+선택 스트리밍). 실패 시 stderr를 메시지로.
export function runCli(
  spec: CliSpec,
  prompt: string,
  opts?: { onChunk?: (t: string) => void; timeoutMs?: number; cwd?: string },
): Promise<string> {
  const timeoutMs = opts?.timeoutMs ?? 180000;
  return new Promise((resolve, reject) => {
    try {
      assertSafeSpec(spec);
    } catch (e) {
      return reject(e);
    }
    let out = '';
    let err = '';
    let settled = false;
    let p;
    try {
      p = spawn(spec.command, spec.args, { shell: true, cwd: opts?.cwd });
    } catch (e) {
      return reject(new Error(`CLI 실행 실패: ${(e as Error).message} — 설치/PATH를 확인하세요`));
    }
    const t = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          p.kill();
        } catch {
          /* noop */
        }
        reject(new Error('CLI 응답 시간 초과'));
      }
    }, timeoutMs);
    p.stdout?.on('data', (d) => {
      const s = d.toString();
      out += s;
      opts?.onChunk?.(s);
    });
    p.stderr?.on('data', (d) => (err += d.toString()));
    p.on('error', (e) => {
      if (!settled) {
        settled = true;
        clearTimeout(t);
        reject(new Error(`CLI 실행 실패: ${e.message} — 설치/PATH를 확인하세요`));
      }
    });
    p.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      if (code === 0) {
        resolve(out.trim());
      } else {
        reject(new Error(err.trim() || out.trim() || `CLI 종료 코드 ${code} — 로그인 상태를 확인하세요`));
      }
    });
    try {
      p.stdin?.write(prompt);
      p.stdin?.end();
    } catch {
      /* stdin 실패 시 close/error 핸들러가 처리 */
    }
  });
}
