export interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
}

export interface BrainFile {
  name: string;
  content: string;
  path: string;
}

export class GitHubProvider {
  private config: GitHubConfig | null = null;
  private baseUrl = 'https://api.github.com';

  setConfig(config: GitHubConfig) {
    this.config = config;
  }

  getConfig(): GitHubConfig | null {
    return this.config;
  }

  private get headers() {
    return {
      'Authorization': `token ${this.config!.token}`,
      'Accept': 'application/vnd.github.v3+json',
      'Content-Type': 'application/json'
    };
  }

  async testConnection(): Promise<{ ok: boolean; username?: string; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/user`, { headers: this.headers });
      if (!res.ok) throw new Error('인증 실패 — 토큰을 확인해주세요');
      const data = await res.json() as { login: string };
      return { ok: true, username: data.login };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async uploadBrainFiles(files: BrainFile[]): Promise<{ success: number; failed: number }> {
    if (!this.config) throw new Error('GitHub 설정이 없습니다');
    let success = 0;
    let failed = 0;

    for (const file of files) {
      try {
        const filePath = `brain/${file.name}`;
        const sha = await this._getFileSha(filePath);
        const body: Record<string, string> = {
          message: `킹클 AI: ${file.name} 업데이트`,
          content: Buffer.from(file.content, 'utf-8').toString('base64')
        };
        if (sha) body.sha = sha;

        const res = await fetch(
          `${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/contents/${filePath}`,
          { method: 'PUT', headers: this.headers, body: JSON.stringify(body) }
        );
        if (!res.ok) throw new Error(`${res.status}`);
        success++;
      } catch {
        failed++;
      }
    }
    return { success, failed };
  }

  async downloadBrainFiles(): Promise<BrainFile[]> {
    if (!this.config) throw new Error('GitHub 설정이 없습니다');
    try {
      const res = await fetch(
        `${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/contents/brain`,
        { headers: this.headers }
      );
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`레포 접근 실패: ${res.status}`);

      const files = await res.json() as Array<{ name: string; download_url: string; path: string }>;
      const mdFiles = files.filter(f => f.name.endsWith('.md') || f.name.endsWith('.txt'));

      const results: BrainFile[] = [];
      for (const file of mdFiles) {
        const r = await fetch(file.download_url, { headers: this.headers });
        if (r.ok) {
          results.push({ name: file.name, content: await r.text(), path: file.path });
        }
      }
      return results;
    } catch (e) {
      throw new Error(`다운로드 실패: ${(e as Error).message}`);
    }
  }

  private async _getFileSha(filePath: string): Promise<string | null> {
    try {
      const res = await fetch(
        `${this.baseUrl}/repos/${this.config!.owner}/${this.config!.repo}/contents/${filePath}`,
        { headers: this.headers }
      );
      if (!res.ok) return null;
      const data = await res.json() as { sha: string };
      return data.sha;
    } catch {
      return null;
    }
  }
}
