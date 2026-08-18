// 《织梦者》Storyweaver — M1 服务器入口
import express from 'express';
import { writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { config, applyCustomConfig } from './src/config.js';
import * as Game from './src/game.js';
import { loadGame, deleteGame, deleteWorld, listWorlds, loadMeta, saveMeta, listGames } from './src/storage.js';

const app = express();
app.use(express.json({ limit: '256kb' }));
app.use(express.static('public'));

// 本地音乐：music/ 文件夹（把 MP3 丢进去即可）
if (!existsSync('music')) mkdirSync('music');
app.use('/music', express.static('music'));
app.get('/api/music', (req, res) => {
  const files = existsSync('music') ? readdirSync('music').filter((f) => /\.(mp3|wav|ogg|m4a|flac)$/i.test(f)) : [];
  res.json(files.map((f) => ({ name: f, url: `/music/${encodeURIComponent(f)}` })));
});

// CORS：允许外部程序/页面通过 API 驱动游戏（本地单机，放开跨域）
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', (req, res) => res.json({ ok: true, ts: Date.now() }));

// 题材列表
app.get('/api/genres', (req, res) => {
  res.json(Game.availableGenres().map((g) => ({ id: g.id, name: g.name, character_options: g.character_options, content_rating: g.content_rating })));
});

// 开局：生成世界（大纲）。body: { genre?, tutorial? }
app.post('/api/new_world', async (req, res) => {
  try {
    const { genre = 'fantasy', tutorial = false } = req.body || {};
    const world = await Game.newWorld(genre, !!tutorial);
    res.json(world);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// 建角色：body: { world, origin, childhood, youth }
app.post('/api/new_game', async (req, res) => {
  try {
    const { world, origin, childhood, youth } = req.body || {};
    if (!world) return res.status(400).json({ error: '缺少 world' });
    const result = await Game.newGame(world, { origin, childhood, youth });
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// 游玩：body: { game_id, option_index? | free_text? }
app.post('/api/choose', async (req, res) => {
  try {
    const { game_id, option_index, free_text, realtime_deviation, time_pressure } = req.body || {};
    const game = loadGame(game_id);
    if (!game) return res.status(404).json({ error: '存档不存在' });
    const result = await Game.choose(game, { option_index, free_text, realtime_deviation, time_pressure });
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// 世界延续：扮演旧世界 NPC 开启续集（设计 4.12）
app.post('/api/continue_world', async (req, res) => {
  try {
    const { world_id, npc_name } = req.body || {};
    if (!world_id) return res.status(400).json({ error: '缺少参数' });
    const world = await Game.continueWorld(world_id, npc_name || '');
    res.json(world);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// 世界列表 / 进行中的冒险 / 读档 / 删档
app.get('/api/worlds', (req, res) => res.json(listWorlds()));
app.get('/api/games', (req, res) => res.json(listGames()));
app.get('/api/game/:id', (req, res) => {
  const g = loadGame(req.params.id);
  g ? res.json(g) : res.status(404).json({ error: 'not found' });
});
app.delete('/api/game/:id', (req, res) => {
  deleteGame(req.params.id);
  res.json({ ok: true });
});

// 删世界档案（同步清理 meta 索引）
app.delete('/api/world/:id', (req, res) => {
  deleteWorld(req.params.id);
  const meta = loadMeta();
  meta.worlds = (meta.worlds || []).filter((w) => w !== req.params.id);
  saveMeta(meta);
  res.json({ ok: true });
});

// 预算统计（API 调用次数 / token 消耗）
app.get('/api/stats', (req, res) => res.json(loadMeta()));

// 成就列表
app.get('/api/achievements', (req, res) => {
  const meta = loadMeta();
  res.json({ unlocked: meta.achievements || [], definitions: Game.achievementDefinitions() });
});

// 自定义 AI 接口：读取当前配置（不含密钥明文）
app.get('/api/ai-config', (req, res) => {
  res.json({ base_url: config.baseUrl, models: config.models, api_key_set: !!config.apiKey });
});

// 自定义 AI 接口：保存配置（热更新，立即生效，无需重启）
app.post('/api/ai-config', (req, res) => {
  try {
    const c = req.body || {};
    const file = {
      provider: c.provider || 'custom',
      base_url: c.base_url || config.baseUrl,
      api_key: typeof c.api_key === 'string' ? c.api_key : (config.apiKey || ''),
      models: c.models || {},
    };
    writeFileSync('ai-config.json', JSON.stringify(file, null, 2), 'utf8');
    applyCustomConfig(file);
    res.json({ ok: true, message: '已保存并立即生效' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// 自定义 AI 接口：测试连通性（不发正式请求、不记账）
app.post('/api/ai-test', async (req, res) => {
  try {
    const { base_url, api_key, model } = req.body || {};
    const url = `${(base_url || config.baseUrl).replace(/\/+$/, '')}/chat/completions`;
    const key = typeof api_key === 'string' && api_key ? api_key : config.apiKey;
    const mdl = model || config.models.scene;
    const t0 = Date.now();
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: mdl, messages: [{ role: 'user', content: '只回复两个字：正常' }], max_tokens: 10 }),
    });
    const data = await r.json();
    if (!r.ok) {
      return res.status(502).json({ ok: false, error: `HTTP ${r.status}: ${(data.error?.message || JSON.stringify(data)).slice(0, 200)}` });
    }
    res.json({ ok: true, model: data.model || mdl, latency_ms: Date.now() - t0, reply: data.choices?.[0]?.message?.content?.slice(0, 30) });
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message });
  }
});

app.listen(config.port, () => {
  console.log(`🦋 织梦者 Storyweaver 运行在 http://localhost:${config.port}`);
});
