// 配置：从 .env / 环境变量 / ai-config.json（自定义 AI 接口）读取
import { existsSync, readFileSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

// 自定义 AI 接口配置（ai-config.json，可运行时热更新，无需重启）
let customConfig = {};
try {
  if (existsSync('ai-config.json')) customConfig = JSON.parse(readFileSync('ai-config.json', 'utf8'));
} catch {
  /* 配置损坏则用默认 */
}

function pickModel(key) {
  return customConfig.models?.[key] || customConfig.models?.default || process.env[`MODEL_${key.toUpperCase()}`] || 'deepseek-chat';
}

export const config = {
  port: Number(process.env.STORYWEAVER_PORT || 3000),
  apiKey: customConfig.api_key ?? process.env.DEEPSEEK_API_KEY ?? '',
  baseUrl: customConfig.base_url ?? process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com',
  models: {
    outline: pickModel('outline'),
    scene: pickModel('scene'),
    summary: pickModel('summary'),
  },
  limits: {
    hpMax: 100,
    hpPerChange: 30,
    goldMax: 99999,
    goldPerChange: 100,
    optionsMin: 2,
    optionsMax: 4,
    sceneMaxChars: 1200,
    historyWindow: 8,   // 滑动窗口：最近 N 轮全量注入
    summaryEvery: 8,    // 每 N 轮刷新一次冒险摘要
    maxRoundsPerAct: 6,   // 非最终章：超过则强制收束本章（防无限续写）
    maxRoundsFinalAct: 5, // 最终章：超过则强制给出结局
  },
  stage: {
    nodeMin: 5,          // 阶段主线最少节点
    nodeMax: 8,          // 阶段主线最多节点
    deviationThreshold: 3, // 累计偏离度 ≥ 该值 → 实时重规划
    replanNodeCount: 4,  // 重规划生成节点数（不含高潮）
  },
  dataDir: process.env.STORYWEAVER_DATA || 'data',
};

// 运行时热更新（POST /api/ai-config 调用，立即生效）
export function applyCustomConfig(c) {
  if (typeof c.api_key === 'string') config.apiKey = c.api_key;
  if (typeof c.base_url === 'string' && c.base_url.trim()) config.baseUrl = c.base_url.trim().replace(/\/+$/, '');
  if (c.models && typeof c.models === 'object') {
    for (const k of ['outline', 'scene', 'summary']) {
      if (typeof c.models[k] === 'string' && c.models[k].trim()) config.models[k] = c.models[k].trim();
      else if (typeof c.models.default === 'string' && c.models.default.trim()) config.models[k] = c.models.default.trim();
    }
  }
}
