// 阶段性叙事 e2e 冒烟测试（真实 API，小额花费）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:3000';
const savePath = (id) => join('data', 'games', `${id}.json`);

async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(data)}`);
  return data;
}
const get = async (path) => (await fetch(BASE + path)).json();

console.log('== 1. 教程世界 ==');
const world = await post('/api/new_world', { genre: 'fantasy', tutorial: true });
console.log('outline:', world.outline.title, '|', world.outline.acts.length, 'acts');

console.log('== 2. 建角色（阶段模式） ==');
const g = await post('/api/new_game', { world, origin: '农户之家', childhood: '森林奔跑', youth: '被骗过钱' });
console.log('mode:', g.mode, '| stage_seq:', g.stage_seq, '| node_index:', g.node_index, '| options:', g.options.length);
let gameId = g.game_id;

let save = JSON.parse(readFileSync(savePath(gameId), 'utf8'));
console.log('stage nodes:', save.stage.nodes.length, '| climax_index:', save.stage.climax_index);
console.log('node0:', save.stage.nodes[0].choices.map((c) => `${c.kind}:${c.text}`).join(' | '));

console.log('== 3. 主线本地推进（零成本） ==');
let cost0 = 0;
for (let i = 0; i < 6; i++) {
  save = JSON.parse(readFileSync(savePath(gameId), 'utf8'));
  if (save.stage.node_index === save.stage.climax_index) { console.log('(已到高潮节点)'); break; }
  const node = save.stage.nodes[save.stage.node_index];
  const main = node.choices.findIndex((c) => c.kind === 'main');
  const r = await post('/api/choose', { game_id: gameId, option_index: main >= 0 ? main : 0 });
  if (r.api_calls === 0) cost0++;
  console.log(`选主线 -> node=${r.node_index} api_calls=${r.api_calls} deviation=${r.deviation}`);
}
console.log('零成本推进次数:', cost0);

console.log('== 4. 偏航（自由输入不匹配 + dev 选项） → 重规划 ==');
let replanSeen = false;
const rFree = await post('/api/choose', { game_id: gameId, free_text: '我朝着反方向狂奔而去' });
console.log('自由输入偏离 -> deviation=', rFree.deviation, 'replan=', rFree.replan, 'api_calls=', rFree.api_calls);
for (let i = 0; i < 6; i++) {
  save = JSON.parse(readFileSync(savePath(gameId), 'utf8'));
  if (save.stage.node_index === save.stage.climax_index) { console.log('(偏航中到达高潮)'); break; }
  const node = save.stage.nodes[save.stage.node_index];
  const devIdx = node.choices.findIndex((c) => c.kind === 'dev');
  const r = await post('/api/choose', { game_id: gameId, option_index: devIdx >= 0 ? devIdx : 0 });
  console.log(`选偏航 -> node=${r.node_index} deviation=${r.deviation} replan=${r.replan} api_calls=${r.api_calls}`);
  if (r.replan) { replanSeen = true; break; }
}
console.log('重规划触发:', replanSeen);

console.log('== 5. 冲向高潮 / 结局 ==');
let ended = false;
for (let i = 0; i < 12; i++) {
  save = JSON.parse(readFileSync(savePath(gameId), 'utf8'));
  if (save.ended) { ended = true; break; }
  const node = save.stage.nodes[save.stage.node_index];
  const main = node.choices.findIndex((c) => c.kind === 'main');
  const r = await post('/api/choose', { game_id: gameId, option_index: main >= 0 ? main : 0 });
  console.log(`node=${r.node_index} act=${r.act_index} stage_seq=${r.stage_seq} transition=${r.stage_transition} ending=${!!r.ending} api_calls=${r.api_calls}`);
  if (r.ending) { ended = true; console.log('结局:', JSON.stringify(r.ending)); break; }
}
console.log('本局已结束:', ended);

const stats = await get('/api/stats');
console.log('== 总账 ==', JSON.stringify(stats));
