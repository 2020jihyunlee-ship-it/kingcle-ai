"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GitHubProvider = void 0;
class GitHubProvider {
    constructor() {
        this.config = null;
        this.baseUrl = 'https://api.github.com';
    }
    setConfig(config) {
        this.config = config;
    }
    getConfig() {
        return this.config;
    }
    get headers() {
        return {
            'Authorization': `token ${this.config.token}`,
            'Accept': 'application/vnd.github.v3+json',
            'Content-Type': 'application/json'
        };
    }
    async testConnection() {
        try {
            const res = await fetch(`${this.baseUrl}/user`, { headers: this.headers });
            if (!res.ok)
                throw new Error('인증 실패 — 토큰을 확인해주세요');
            const data = await res.json();
            return { ok: true, username: data.login };
        }
        catch (e) {
            return { ok: false, error: e.message };
        }
    }
    async uploadBrainFiles(files) {
        if (!this.config)
            throw new Error('GitHub 설정이 없습니다');
        let success = 0;
        let failed = 0;
        for (const file of files) {
            try {
                const filePath = `brain/${file.name}`;
                const sha = await this._getFileSha(filePath);
                const body = {
                    message: `킹클 AI: ${file.name} 업데이트`,
                    content: Buffer.from(file.content, 'utf-8').toString('base64')
                };
                if (sha)
                    body.sha = sha;
                const res = await fetch(`${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/contents/${filePath}`, { method: 'PUT', headers: this.headers, body: JSON.stringify(body) });
                if (!res.ok)
                    throw new Error(`${res.status}`);
                success++;
            }
            catch {
                failed++;
            }
        }
        return { success, failed };
    }
    async downloadBrainFiles() {
        if (!this.config)
            throw new Error('GitHub 설정이 없습니다');
        try {
            const res = await fetch(`${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/contents/brain`, { headers: this.headers });
            if (res.status === 404)
                return [];
            if (!res.ok)
                throw new Error(`레포 접근 실패: ${res.status}`);
            const files = await res.json();
            const mdFiles = files.filter(f => f.name.endsWith('.md') || f.name.endsWith('.txt'));
            const results = [];
            for (const file of mdFiles) {
                const r = await fetch(file.download_url, { headers: this.headers });
                if (r.ok) {
                    results.push({ name: file.name, content: await r.text(), path: file.path });
                }
            }
            return results;
        }
        catch (e) {
            throw new Error(`다운로드 실패: ${e.message}`);
        }
    }
    async _getFileSha(filePath) {
        try {
            const res = await fetch(`${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/contents/${filePath}`, { headers: this.headers });
            if (!res.ok)
                return null;
            const data = await res.json();
            return data.sha;
        }
        catch {
            return null;
        }
    }
}
exports.GitHubProvider = GitHubProvider;
//# sourceMappingURL=GitHubProvider.js.map