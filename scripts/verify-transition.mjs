// 验证：章节过渡后，新章节开头是否承接上章剧情（不再"回到第一章开始"）
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3000';
const savePath = (id) => `data/games/${id}.json`;

async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(data)}`);
  return data;
}

const world = await post('/api/new_world', { genre: 'fantasy', tutorial: true });
const g = await post('/api/new_game', { world, origin: '农户之家', childhood: '森林奔跑', youth: '被骗过钱' });
let gameId = g.game_id;
console.log('开局:', g.scene.slice(0, 40), '...');

// 走主线直到高潮（零成本）
let atClimax = false;
for (let i = 0; i < 10; i++) {
  const save = JSON.parse(readFileSync(savePath(gameId), 'utf8'));
  if (save.stage.node_index === save.stage.climax_index) { atClimax = true; break; }
  const node = save.stage.nodes[save.stage.node_index];
  const main = node.choices.findIndex((c) => c.kind === 'main');
  const r = await post('/api/choose', { game_id: gameId, option_index: main >= 0 ? main : 0 });
  gameId = r.game_id;
  console.log(`主线 -> node=${r.node_index} api_calls=${r.api_calls}`);
}
console.log('到达高潮节点:', atClimax);

// 高潮 → 章节过渡
const r = await post('/api/choose', { game_id: gameId, option_index: 0 });
console.log('--- 过渡响应 ---');
console.log(`act=${r.act_index} stage_seq=${r.stage_seq} transition=${r.stage_transition} api_calls=${r.api_calls}`);
console.log('--- 过渡场景全文 ---');
console.log(r.scene);
console.log('--- 新章节首节点选项 ---');
r.options.forEach((o, i) => console.log(`[${i}] ${o.text}`));
