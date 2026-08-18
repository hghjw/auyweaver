// AI 客户端：调用 DeepSeek（OpenAI 兼容），带重试、JSON 容错与兜底（设计文档 4.3）
import { config } from './config.js';
import { recordApiCall } from './storage.js';

export class AIError extends Error {}

export async function callAI(messages, { model = config.models.scene, temperature = 0.9, json = true, maxTokens = 1200 } = {}) {
  const url = `${config.baseUrl}/chat/completions`;
  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (json) body.response_format = { type: 'json_object' };

  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new AIError(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      const data = await res.json();
      recordApiCall(data.usage?.prompt_tokens || 0, data.usage?.completion_tokens || 0);
      const content = data.choices?.[0]?.message?.content || '';
      if (json) {
        const parsed = parseJSON(content);
        if (parsed) return parsed;
        lastErr = new AIError('JSON 解析失败');
      } else {
        return content;
      }
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr || new AIError('AI 调用失败');
}

// 容错解析：直接 JSON / 代码块 / 截取花括号
export function parseJSON(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch { /* continue */ }
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (m) { try { return JSON.parse(m[1]); } catch { /* continue */ } }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(text.slice(start, end + 1)); } catch { /* continue */ }
  }
  return null;
}

// 兜底内容：AI 彻底失败时保证流程不断（设计文档 4.3）
export function fallbackScene() {
  return {
    scene: '你稍作休整，整理思绪，继续前行。（AI 暂时走神了，剧情从这里继续。）',
    options: [
      { text: '继续前进', hint: '' },
      { text: '仔细观察周围', hint: '' },
      { text: '原地休息片刻', hint: '' },
    ],
    state_changes: {},
    progress: 'continue',
    check: null,
    ending: null,
  };
}
