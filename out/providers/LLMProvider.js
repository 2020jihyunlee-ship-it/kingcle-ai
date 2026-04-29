"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LLMProvider = void 0;
class LLMProvider {
    constructor(engine = 'ollama', model = '', contextLength = 2048) {
        this.engine = engine;
        this.model = model;
        this.contextLength = contextLength;
        this.baseUrl = engine === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234';
    }
    setEngine(engine) {
        this.engine = engine;
        this.baseUrl = engine === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234';
    }
    setModel(model) {
        this.model = model;
    }
    setContextLength(length) {
        this.contextLength = length;
    }
    async getModels() {
        try {
            if (this.engine === 'ollama') {
                const res = await fetch(`${this.baseUrl}/api/tags`);
                if (!res.ok)
                    throw new Error('Ollama 연결 실패');
                const data = await res.json();
                return data.models.map((m) => ({
                    name: m.name,
                    size: m.size ? `${(m.size / 1e9).toFixed(1)}GB` : undefined
                }));
            }
            else {
                const res = await fetch(`${this.baseUrl}/v1/models`);
                if (!res.ok)
                    throw new Error('LM Studio 연결 실패');
                const data = await res.json();
                return data.data.map((m) => ({ name: m.id }));
            }
        }
        catch (e) {
            throw new Error(`모델 목록 로딩 실패: ${e.message}`);
        }
    }
    async chat(messages) {
        if (!this.model)
            throw new Error('모델을 먼저 선택해주세요');
        try {
            if (this.engine === 'ollama') {
                return await this.ollamaChat(messages);
            }
            else {
                return await this.lmstudioChat(messages);
            }
        }
        catch (e) {
            const msg = e.message;
            if (msg.includes('context') || msg.includes('length')) {
                throw new Error(`컨텍스트 용량 초과 — 설정에서 컨텍스트 길이를 줄여보세요 (현재: ${this.contextLength})`);
            }
            throw e;
        }
    }
    async ollamaChat(messages) {
        const res = await fetch(`${this.baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: this.model,
                messages,
                options: { num_ctx: this.contextLength },
                stream: false
            })
        });
        if (!res.ok)
            throw new Error(`Ollama 오류: ${res.status}`);
        const data = await res.json();
        return data.message.content;
    }
    async lmstudioChat(messages) {
        const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: this.model,
                messages,
                max_tokens: this.contextLength,
                stream: false
            })
        });
        if (!res.ok)
            throw new Error(`LM Studio 오류: ${res.status}`);
        const data = await res.json();
        return data.choices[0].message.content;
    }
    async testConnection() {
        try {
            await this.getModels();
            return true;
        }
        catch {
            return false;
        }
    }
}
exports.LLMProvider = LLMProvider;
//# sourceMappingURL=LLMProvider.js.map