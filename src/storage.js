// 存储层：本地 JSON + 原子写入 + .bak 双保险（设计文档 5.4）
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { config } from './config.js';

function ensureDir(p) {
  mkdirSync(p, { recursive: true });
  return p;
}

// 原子写入：先写临时文件再 rename；覆盖前保留上一次成功版本为 .bak
function atomicWrite(file, obj) {
  ensureDir(dirname(file));
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  if (existsSync(file)) renameSync(file, file + '.bak');
  renameSync(tmp, file);
}

export function loadJSON(file, fallback = null) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // 主文件损坏 → 尝试 .bak 回滚
    if (existsSync(file + '.bak')) {
      try { return JSON.parse(readFileSync(file + '.bak', 'utf8')); } catch { /* ignore */ }
    }
    return fallback;
  }
}

export function saveGame(game) {
  atomicWrite(join(config.dataDir, 'games', `${game.game_id}.json`), game);
}
export function loadGame(id) {
  return loadJSON(join(config.dataDir, 'games', `${id}.json`), null);
}
export function deleteGame(id) {
  const f = join(config.dataDir, 'games', `${id}.json`);
  if (existsSync(f)) renameSync(f, f + '.deleted');
}

export function deleteWorld(id) {
  const f = join(config.dataDir, 'worlds', `${id}.json`);
  if (existsSync(f)) renameSync(f, f + '.deleted');
}

export function saveWorld(world) {
  atomicWrite(join(config.dataDir, 'worlds', `${world.world_id}.json`), world);
}
export function loadWorld(id) {
  return loadJSON(join(config.dataDir, 'worlds', `${id}.json`), null);
}
export function listWorlds() {
  const dir = ensureDir(join(config.dataDir, 'worlds'));
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => loadJSON(join(dir, f)))
    .filter(Boolean);
}

// 进行中的冒险（继续存档用）：只返回未结束的局，按创建时间倒序
export function listGames() {
  const dir = ensureDir(join(config.dataDir, 'games'));
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => loadJSON(join(dir, f)))
    .filter((g) => g && !g.ended)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .map((g) => ({
      game_id: g.game_id,
      name: g.player?.name || '旅人',
      title: g.outline?.title || '',
      act_index: g.act_index || 1,
      stage_seq: g.stage_seq || 1,
      mode: g.mode || 'classic',
      round: g.round || 0,
      created_at: g.created_at,
    }));
}

export function loadMeta() {
  return loadJSON(join(config.dataDir, 'meta.json'), { worlds: [], api_calls: 0, tokens: 0, created_at: new Date().toISOString() });
}
export function saveMeta(meta) {
  atomicWrite(join(config.dataDir, 'meta.json'), meta);
}
// 记账：每次 API 调用后记录 token 消耗（预算管控）
export function recordApiCall(promptTokens, completionTokens) {
  const meta = loadMeta();
  meta.api_calls = (meta.api_calls || 0) + 1;
  meta.tokens = (meta.tokens || 0) + (promptTokens || 0) + (completionTokens || 0);
  saveMeta(meta);
  return meta;
}
