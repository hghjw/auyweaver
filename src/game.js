// 游戏服务：开局 → 游玩 → 结局 全流程（M1 核心循环）
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { loadJSON } from './storage.js';
import { defaultState, applyStateChanges, isDead } from './state.js';
import { rollCheck } from './dice.js';
import { callAI, fallbackScene } from './ai.js';
import * as P from './prompts.js';
import { saveGame, loadGame, saveWorld, loadWorld, listWorlds, loadMeta, saveMeta } from './storage.js';

// ---------- 成就系统（M3，本地记账，零 API 成本） ----------
const ACHIEVEMENTS = {
  first_world: { icon: '🌍', name: '织梦初成', desc: '完成第一个世界' },
  first_victory: { icon: '🏆', name: '英雄之路', desc: '第一次获得胜利结局' },
  first_death: { icon: '💀', name: '第一次倒下', desc: '在冒险中阵亡一次' },
  worlds_3: { icon: '🧭', name: '旅行者', desc: '完成 3 个世界' },
  all_genres: { icon: '📚', name: '博学者', desc: '体验全部 5 个题材' },
  replan: { icon: '🌀', name: '离经叛道', desc: '触发一次「你的选择改变了你的路途」' },
};

export function achievementDefinitions() {
  return ACHIEVEMENTS;
}

function unlockAchievement(id) {
  const meta = loadMeta();
  meta.achievements = meta.achievements || [];
  if (meta.achievements.includes(id)) return null;
  meta.achievements.push(id);
  saveMeta(meta);
  return ACHIEVEMENTS[id] || null;
}

// 结局去重：汇总所有世界档案已达成的结局类型
function allAchievedEndings() {
  const set = new Set();
  for (const w of listWorlds()) for (const e of w.endings || []) set.add(e);
  return [...set];
}

// ---------- 题材包 ----------
export function loadGenre(id) {
  const g = loadJSON(`genres/${id}.json`, null);
  if (!g) throw new Error(`题材包不存在: ${id}`);
  return g;
}
export function availableGenres() {
  return ['fantasy', 'scifi', 'mystery', 'heal', 'xianxia'].map(loadGenre);
}

// ---------- 骑砍式三阶段 → 属性加成（设计文档 4.9，数值照抄） ----------
const ORIGIN_BONUS = {
  '铁匠之家': { attributes: { 力量: 1, 体质: 1 } },
  '农户之家': { attributes: { 体质: 2 } },
  '商贩之家': { attributes: { 智力: 1 }, gold: 50 },
  '书香门第': { attributes: { 智力: 2 } },
  '孤儿': { attributes: { 敏捷: 2 } },
};
const CHILDHOOD_BONUS = {
  '常打架': { attributes: { 力量: 2 } },
  '森林奔跑': { attributes: { 敏捷: 2 } },
  '读书听故事': { attributes: { 智力: 2 } },
  '张罗生意': { attributes: { 魅力: 2 } },
  '干重活': { attributes: { 体质: 2 } },
};
const YOUTH_BONUS = {
  '救落水小孩': { attributes: { 魅力: 1 }, flags: { '救过落水小孩': true } },
  '跟商队跑商': { gold: 50, items: ['旧地图'] },
  '被骗过钱': { attributes: { 智力: 1 }, items: ['皱巴巴的账本'] },
};

// ---------- 内置教程大纲（不花 token，设计文档 2.4） ----------
const TUTORIAL_OUTLINE = {
  title: '新手村传家宝',
  goal: '在新手村找回被偷走的传家宝',
  acts: [
    { act: 1, name: '开端：村口集市', objective: '打听到传家宝失窃的线索' },
    { act: 2, name: '探索：村外树林', objective: '追踪小偷留下的踪迹' },
    { act: 3, name: '结局：山贼窝点', objective: '夺回传家宝' },
  ],
  endings: ['胜利：夺回传家宝', '悲剧：传家宝被毁'],
  plot_twists: [],
};

function tutorialTipFor(game) {
  if (!game.tutorial) return '';
  if (game.act_index === 1) return '提示：点击选项推进剧情，也可以在输入框自由行动（例如："我向摊主打听消息"）。';
  if (game.act_index === 2) return '提示：自由行动有时需要掷骰判定，结果会显示在屏幕上。';
  return '提示：留意 HP，归零会倒下；大胆尝试吧！';
}

// ---------- 开局：生成世界（大纲） ----------
export async function newWorld(genreId = 'fantasy', tutorial = false) {
  const genre = loadGenre(genreId);
  let outline;
  if (tutorial) {
    outline = structuredClone(TUTORIAL_OUTLINE);
  } else {
    outline = await callAI(
      [
        { role: 'system', content: P.SYSTEM_PROMPT },
        { role: 'user', content: P.outlinePrompt(genre, allAchievedEndings()) },
      ],
      { model: config.models.outline, temperature: 0.8 },
    );
    if (!outline || !Array.isArray(outline.acts) || outline.acts.length < 3) {
      throw new Error('大纲生成失败，请重试');
    }
    outline.acts = outline.acts.slice(0, 6);
  }
  return {
    world_id: randomUUID(),
    genre_id: genreId,
    genre,
    outline,
    tutorial: !!tutorial,
    created_at: new Date().toISOString(),
  };
}

// ---------- 建角色：一次调用产出 角色名+背景+开场 ----------
export async function newGame(world, { origin, childhood, youth }) {
  // 防御：world 里缺 genre（如外部调用方裁剪了字段）时回退到题材包文件
  const genre = world.genre && world.genre.character_options ? world.genre : loadGenre(world.genre_id);
  const opts = genre.character_options || {};
  if (!opts.出身 || !opts.童年 || !opts.青年 ||
      !opts.出身.includes(origin) || !opts.童年.includes(childhood) || !opts.青年.includes(youth)) {
    throw new Error('无效的人生经历选择');
  }

  const player = defaultState();
  let goldBonus = 0;
  const itemsBonus = [];
  const flagsBonus = {};
  const bonuses = [ORIGIN_BONUS[origin], CHILDHOOD_BONUS[childhood], YOUTH_BONUS[youth]];
  for (const bonus of bonuses) {
    if (bonus?.attributes) {
      for (const [k, v] of Object.entries(bonus.attributes)) {
        player.attributes[k] = Math.min(10, player.attributes[k] + v);
      }
    }
    goldBonus += bonus?.gold || 0;
    itemsBonus.push(...(bonus?.items || []));
    Object.assign(flagsBonus, bonus?.flags || {});
  }
  player.gold = goldBonus;
  player.items = itemsBonus;
  Object.assign(player.soft_state.flags, flagsBonus);

  // 一次调用：背景故事 + 第 1 阶段主线（阶段性叙事 v0.4）
  let res;
  try {
    res = await callAI(
      [
        { role: 'system', content: P.SYSTEM_PROMPT },
        { role: 'user', content: P.openingStagePrompt(genre, world.outline, { origin, childhood, youth }, player, world.tutorial, world.continuation) },
      ],
      { model: config.models.scene, temperature: 0.9, maxTokens: 2500 },
    );
  } catch {
    res = {};
  }
  const stage = normalizeStage(res?.stage);
  const mode = stage ? 'stage' : 'classic';
  if (!stage) res = fallbackScene();

  const { state } = applyStateChanges(player, res.state_changes || {});
  state.name = typeof res.player_name === 'string' && res.player_name.trim() ? res.player_name.slice(0, 12) : '旅人';

  const game = {
    game_id: randomUUID(),
    world_id: world.world_id,
    genre_id: world.genre_id,
    created_at: new Date().toISOString(),
    outline: world.outline,
    mode,
    act_index: 1,
    act_rounds: 1,   // 当前章已进行轮数（程序侧推进保障）
    tutorial: !!world.tutorial,
    player: state,
    background: typeof res.background === 'string' ? res.background.slice(0, 400) : '',
    history: [],
    summary: '',
    summary_at: 0,
    round: 1,
    ended: false,
    ending: null,
    recap: '',
    stage: stage || null,
    stage_seq: 1,
    used_twists: [],
    npc_cards: [],           // NPC 人设卡（v0.3 设计 4.13）
    key_facts: [],           // 分层摘要 L3：关键事实 + 承诺（4.15）
    time_pressure: true,     // 时间压力系统（M3，可开关）
    realtime_deviation: true, // 玩家可开关「实时偏航」
  };

  const firstNode = stage ? stage.nodes[0] : null;
  const scene = firstNode ? firstNode.scene : res.scene;
  const options = firstNode ? firstNode.choices.map((c) => ({ text: c.text, hint: '' })) : res.options;
  game.history.push({ scene, options: firstNode ? firstNode.choices : [], choice: '（开场）', changes: {}, roll: null, node_index: 0, kind: mode });

  // 世界记忆强化：延续世界时，旧世界 NPC 人设卡直接继承（他们是记得你的老熟人）
  if (world.continuation?.npcs?.length) {
    game.npc_cards = world.continuation.npcs.slice(0, 8).map((n) => ({
      name: n.name,
      traits: Array.isArray(n.traits) ? n.traits : [],
      attitude: n.attitude || '旧识',
      lines: Array.isArray(n.lines) ? n.lines : [],
      secret: n.secret || '',
      attrs: n.attrs || {},
    }));
  }
  saveGame(game);

  // 成就：题材收集（博学者）
  const meta = loadMeta();
  meta.genres_played = meta.genres_played || [];
  if (!meta.genres_played.includes(game.genre_id)) meta.genres_played.push(game.genre_id);
  if (meta.genres_played.length >= 5) unlockAchievement('all_genres');
  saveMeta(meta);

  return { game_id: game.game_id, player: state, background: game.background, scene, options, round: game.round, mode, stage_seq: 1, act_index: 1, node_index: 0 };
}

// ---------- 游玩：提交选择 → 下一幕 ----------
export async function choose(game, { option_index, free_text, realtime_deviation, time_pressure }) {
  if (game.ended) throw new Error('本局已结束');
  if (typeof realtime_deviation === 'boolean') game.realtime_deviation = realtime_deviation;
  if (typeof time_pressure === 'boolean') game.time_pressure = time_pressure;
  if (game.mode === 'stage') return chooseStage(game, { option_index, free_text });
  const genre = loadGenre(game.genre_id);
  const last = game.history[game.history.length - 1];

  let choiceText;
  if (typeof free_text === 'string' && free_text.trim()) {
    choiceText = free_text.trim().slice(0, 200);
  } else if (option_index !== undefined && option_index !== null) {
    const opts = last.options || [];
    if (option_index < 0 || option_index >= opts.length) throw new Error('无效选项');
    choiceText = opts[option_index].text;
  } else {
    throw new Error('缺少选择');
  }

  const baseMsgs = [
    { role: 'system', content: P.SYSTEM_PROMPT },
    {
      role: 'user',
      content: P.scenePrompt({
        genre,
        outline: game.outline,
        actIndex: game.act_index,
        player: game.player,
        summary: game.summary,
        history: game.history.map((h) => h.scene),
        isTutorial: game.tutorial,
        tutorialTip: tutorialTipFor(game),
      }),
    },
    { role: 'user', content: `玩家的行动：${choiceText}` },
  ];

  let res;
  try {
    res = await callAI(baseMsgs, { model: config.models.scene, temperature: 0.9 });
  } catch {
    res = fallbackScene();
  }
  res = normalizeScene(res);

  // 自由输入且 AI 要求判定 → 程序掷骰定档 → 再让 AI 按档位收尾
  let roll = null;
  if (res.check && typeof res.check === 'object' && res.check.attr) {
    const attrName = res.check.attr;
    const attrVal = game.player.attributes[attrName];
    if (typeof attrVal === 'number') {
      roll = rollCheck(attrVal);
      const dc = Number(res.check.dc || 10);
      const success = roll.total >= dc;
      try {
        res = await callAI(
          [
            ...baseMsgs,
            { role: 'assistant', content: JSON.stringify(res) },
            { role: 'user', content: P.judgePrompt(attrName, attrVal, roll, dc, success) },
          ],
          { model: config.models.scene, temperature: 0.9 },
        );
      } catch {
        /* 判定叙述失败则保留第一次结果 */
      }
      res = normalizeScene(res);
    }
  }

  // —— 程序侧推进保障（设计文档 4.8：杜绝「没有结局」）——
  const acts = game.outline.acts || [];
  const isFinalAct = game.act_index >= acts.length;
  const cap = isFinalAct ? config.limits.maxRoundsFinalAct : config.limits.maxRoundsPerAct;
  // 硬保底：强制指令也失效时，程序直接代发结局/推进（绝不卡死）
  if (isFinalAct && game.act_rounds >= cap + 3 && !res.ending) {
    res.ending = { type: 'ending', summary: '故事在此告一段落，你的旅途留下了自己的印记。' };
  } else if (!isFinalAct && game.act_rounds >= cap + 3 && res.progress === 'continue') {
    res.progress = 'act_complete';
  }
  if (!res.ending && game.act_rounds >= cap) {
    const directive = isFinalAct
      ? '剧情已推进到最终章且足够久，现在必须结束冒险：结合当前局面给出结局（ending 必须为非空对象，type 取 victory/ending/death 之一，summary 写结局文本）。'
      : '本章剧情已推进足够久，现在必须收束本章：让本章目标达成或告一段落，progress 必须返回 act_complete（不要返回 continue）。';
    try {
      const forced = await callAI(
        [...baseMsgs, { role: 'assistant', content: JSON.stringify(res) }, { role: 'user', content: directive }],
        { model: config.models.scene, temperature: 0.7 },
      );
      res = normalizeScene(forced);
    } catch {
      /* 保留原结果，下一轮再试 */
    }
  }

  // 程序校验状态变更（铁律：AI 只建议）
  const { state, errors } = applyStateChanges(game.player, res.state_changes);
  game.player = state;

  // 死亡判定：程序说了算
  if (isDead(game.player)) {
    game.ended = true;
    game.ending = { type: 'death', summary: '你在冒险中倒下了……' };
    await finishGame(game);
    return { game_id: game.game_id, player: state, scene: res.scene, options: [], roll, death: true, ending: game.ending };
  }

  // AI 判定结局
  if (res.ending && typeof res.ending === 'object') {
    game.ended = true;
    game.ending = res.ending;
    await finishGame(game);
    return { game_id: game.game_id, player: state, scene: res.scene, options: [], roll, ending: res.ending };
  }

  // 章节推进 + 当前章轮数统计
  if (res.progress === 'act_complete' || res.progress === 'next_act') {
    game.act_index = Math.min(game.act_index + 1, (game.outline.acts || []).length);
    game.act_rounds = 1;
  } else {
    game.act_rounds += 1;
  }

  game.round += 1;
  game.history.push({ scene: res.scene, options: res.options, choice: choiceText, changes: res.state_changes || {}, roll });

  // 冒险摘要：每 N 轮刷新一次（4.4）
  if (game.round % config.limits.summaryEvery === 0) {
    try {
      const s = await callAI(
        [
          { role: 'system', content: P.SYSTEM_PROMPT },
          { role: 'user', content: P.summaryPrompt(game.history.slice(-12).map((h) => h.scene)) },
        ],
        { model: config.models.summary, temperature: 0.4 },
      );
      if (s && s.summary) game.summary = s.summary;
    } catch {
      /* 摘要失败不阻塞游戏 */
    }
  }

  saveGame(game);
  return { game_id: game.game_id, player: state, scene: res.scene, options: res.options, roll, act_index: game.act_index };
}

// ---------- 阶段性叙事（v0.4）：阶段模式 ----------

async function chooseStage(game, { option_index, free_text }) {
  const st = game.stage;
  if (!st || !Array.isArray(st.nodes) || st.nodes.length === 0) throw new Error('阶段数据异常，无法继续');
  const node = st.nodes[st.node_index] || st.nodes[0];

  // 高潮节点：实时 AI 收束（每阶段 ≥1 次真·AI 时刻）
  if (st.node_index === st.climax_index) return climaxStage(game, node);

  // 解析本次选择
  let choice = null;
  let choiceText = '';
  if (typeof free_text === 'string' && free_text.trim()) {
    choiceText = free_text.trim().slice(0, 200);
    // 简单匹配：与任意选项文本互相包含即视为选择了它
    choice = node.choices.find((c) => choiceText.includes(c.text) || c.text.includes(choiceText)) || null;
    if (!choice) return handleDeviation(game, node, null, choiceText, 2); // 自由输入=明显偏离
  } else if (option_index !== undefined && option_index !== null) {
    if (option_index < 0 || option_index >= node.choices.length) throw new Error('无效选项');
    choice = node.choices[option_index];
    choiceText = choice.text;
  } else {
    throw new Error('缺少选择');
  }

  if (choice.kind === 'dev') return handleDeviation(game, node, choice, choiceText, choice.deviation || 1);
  return advanceMainline(game, node, choice, choiceText);
}

// 主线推进：本地跳转，零 API 调用 ⚡
function advanceMainline(game, node, choice, choiceText) {
  const st = game.stage;
  const { state } = applyStateChanges(game.player, choice.effects || {});
  game.player = state;
  if (isDead(game.player)) return endStageWithDeath(game, node.scene, choiceText);

  st.node_index = Math.min(st.node_index + 1, st.climax_index);
  return respondNode(game, st.nodes[st.node_index], choiceText, { api_calls: 0 });
}

// 偏航：累计偏离度 → 超阈值触发实时重规划（「你的选择改变了你的路途」）
async function handleDeviation(game, node, choice, choiceText, dev) {
  const st = game.stage;
  const realtime = game.realtime_deviation !== false;
  const { state } = applyStateChanges(game.player, choice?.effects || {});
  game.player = state;
  if (isDead(game.player)) return endStageWithDeath(game, node.scene, choiceText);

  // 偏离度 = 基础值 + 属性骰子修正（设计 v0.4：偏离度由属性+骰子决定）
  const attrName = choice?.attr || '智力';
  const attrVal = game.player.attributes[attrName];
  let roll = null;
  let effDev = dev;
  if (typeof attrVal === 'number') {
    roll = rollCheck(attrVal);
    effDev = roll.total >= 12 ? Math.max(1, Math.ceil(dev / 2)) : dev; // 顺利偏离：偏离度减半
  }
  st.deviation += effDev;

  if (realtime && st.deviation >= config.stage.deviationThreshold) {
    st.deviation = 0;
    const stageHistory = game.history.slice(-6).map((h) => h.scene);
    let newStage = null;
    // 重规划失败自动重试 1 次
    for (let attempt = 0; attempt < 2 && !newStage; attempt++) {
      try {
        const res = await callAI(
          [
            { role: 'system', content: P.SYSTEM_PROMPT },
            { role: 'user', content: P.replanPrompt({ outline: game.outline, actIndex: game.act_index, player: game.player, choiceText, deviationTotal: effDev, stageHistory: compactHistory(stageHistory, 200, 6), npcCards: game.npc_cards, keyFacts: game.key_facts }) },
          ],
          { model: config.models.scene, temperature: 0.85, maxTokens: 2500 },
        );
        newStage = normalizeStage(res?.stage);
      } catch {
        /* 重试 */
      }
    }
    if (newStage) {
      st.nodes = newStage.nodes;
      st.climax_index = newStage.climax_index;
      st.node_index = 0;
      unlockAchievement('replan');
      const firstNode = st.nodes[0];
      return respondNode(game, firstNode, choiceText, { roll, api_calls: 1, replan: true });
    }
    // 重规划失败：降级为小幅偏离继续
  }

  // 小幅偏离：静默走预写结果，主线继续
  const resultText = choice?.result || `你尝试了「${choiceText}」，但没有更多发现，于是回到原来的路上。`;
  st.node_index = Math.min(st.node_index + 1, st.climax_index);
  return respondNode(game, st.nodes[st.node_index], choiceText, { prefixScene: resultText, roll, api_calls: 0 });
}

// 高潮节点：实时 AI 收束本章 + 生成下一阶段
async function climaxStage(game, node) {
  const acts = game.outline.acts || [];
  const isFinal = game.act_index >= acts.length;
  const stageHistory = compactHistory(game.history.slice(-8).map((h) => h.scene), 250, 8);
  const st = game.stage || {};
  const climaxMsgs = [
    { role: 'system', content: P.SYSTEM_PROMPT },
    { role: 'user', content: P.climaxPrompt({ outline: game.outline, actIndex: game.act_index, player: game.player, stageHistory, stageSeq: game.stage_seq, isFinal, isTutorial: game.tutorial, npcCards: game.npc_cards, keyFacts: game.key_facts, timePressure: game.time_pressure, deadline: st.deadline, roundsUsed: st.rounds_used || 0, passed: !!st.deadline_passed }) },
  ];
  let res;
  try {
    res = await callAI(climaxMsgs, { model: config.models.scene, temperature: 0.9 });
  } catch {
    res = fallbackScene();
  }
  res = normalizeScene(res);

  const { state } = applyStateChanges(game.player, res.state_changes);
  game.player = state;
  if (isDead(game.player)) return endStageWithDeath(game, res.scene, '（高潮）');

  if (res.stage_summary && typeof res.stage_summary === 'string') game.summary = res.stage_summary;
  if (res.npcs) mergeNpcCards(game, res.npcs); // 新 NPC 建档 / 已有 NPC 更新态度
  if (res.key_facts) mergeKeyFacts(game, res.key_facts); // L3 关键事实/承诺入库

  // 对抗判定（设计 4.11）：高潮涉及与 NPC 的说服/谈判/魅惑 → 程序掷骰对比双方属性
  let contest = null;
  if (res.contest && typeof res.contest === 'object' && res.contest.npc && res.contest.attr) {
    const npc = (game.npc_cards || []).find((c) => c.name === res.contest.npc);
    const npcAttr = typeof npc?.attrs?.[res.contest.attr] === 'number' ? npc.attrs[res.contest.attr] : null;
    const attrVal = game.player.attributes[res.contest.attr];
    if (typeof attrVal === 'number') {
      const roll = rollCheck(attrVal);
      const dc = 10 + (typeof npcAttr === 'number' ? npcAttr - 5 : 0);
      const success = roll.total >= dc;
      contest = { npc: res.contest.npc, attr: res.contest.attr, npc_attr: npcAttr, dc, success, roll };
      try {
        const res2 = await callAI(
          [...climaxMsgs, { role: 'assistant', content: JSON.stringify(res) }, { role: 'user', content: P.contestPrompt(res.contest.npc, npcAttr, res.contest.attr, attrVal, roll, dc, success) }],
          { model: config.models.scene, temperature: 0.9 },
        );
        res = normalizeScene(res2);
      } catch {
        /* 对抗叙述失败则保留原结果 */
      }
    }
  }

  // 结局：AI 给了结局，或最终章强制结局
  if (res.ending && typeof res.ending === 'object') {
    game.ended = true;
    game.ending = res.ending;
    await finishGame(game);
    return { game_id: game.game_id, player: state, scene: res.scene, options: [], roll: null, ending: res.ending, contest };
  }
  if (isFinal) {
    game.ended = true;
    game.ending = { type: 'ending', summary: '故事在此告一段落。' };
    await finishGame(game);
    return { game_id: game.game_id, player: state, scene: res.scene, options: [], roll: null, ending: game.ending, contest };
  }

  // 推进章节 + 生成下一阶段
  game.act_index = Math.min(game.act_index + 1, acts.length);
  game.stage_seq += 1;
  game.stage.deviation = 0;
  const nextStage = await generateStage(game);
  if (!nextStage) {
    game.ended = true;
    game.ending = { type: 'ending', summary: res.next_hook || '旅途暂告一段落。' };
    await finishGame(game);
    return { game_id: game.game_id, player: state, scene: res.scene, options: [], roll: null, ending: game.ending };
  }
  game.stage.nodes = nextStage.nodes;
  game.stage.climax_index = nextStage.climax_index;
  game.stage.node_index = 0;
  const firstNode = nextStage.nodes[0];
  const combined = `${res.scene}\n\n—— 第 ${game.act_index} 章 ——\n${firstNode.scene}`;
  return respondNode(game, firstNode, '（阶段推进）', { sceneOverride: combined, api_calls: 2, stageTransition: true, contest });
}

// NPC 人设卡合并：新 NPC 建档，已有 NPC 更新（设计 4.13）
function mergeNpcCards(game, npcs) {
  if (!Array.isArray(npcs)) return;
  game.npc_cards = game.npc_cards || [];
  for (const n of npcs) {
    if (!n || typeof n.name !== 'string' || !n.name.trim()) continue;
    const name = n.name.trim().slice(0, 12);
    const existing = game.npc_cards.find((c) => c.name === name);
    const card = {
      name,
      traits: Array.isArray(n.traits) ? n.traits.map(String).slice(0, 4) : [],
      attitude: typeof n.attitude_to_player === 'string' ? n.attitude_to_player.slice(0, 40) : '',
      lines: Array.isArray(n.lines) ? n.lines.map(String).slice(0, 3) : [],
      secret: typeof n.secret === 'string' ? n.secret.slice(0, 60) : '',
      attrs: n.attrs && typeof n.attrs === 'object'
        ? Object.fromEntries(Object.entries(n.attrs).filter(([k, v]) => ['力量', '敏捷', '智力', '魅力', '体质'].includes(k) && typeof v === 'number').map(([k, v]) => [k, Math.min(10, Math.max(1, Math.round(v)))]))
        : {},
    };
    if (existing) Object.assign(existing, card);
    else game.npc_cards.push(card);
    if (card.attitude) game.player.soft_state.npc_relations[name] = card.attitude;
  }
  game.npc_cards = game.npc_cards.slice(-8); // 最多保留 8 个关键 NPC
}

// 关键事实合并（L3）：去重、上限 20 条
function mergeKeyFacts(game, facts) {
  if (!Array.isArray(facts)) return;
  game.key_facts = game.key_facts || [];
  for (const f of facts) {
    const s = typeof f === 'string' ? f.trim().slice(0, 80) : '';
    if (s && !game.key_facts.includes(s)) game.key_facts.push(s);
  }
  game.key_facts = game.key_facts.slice(-20);
}

// 最近剧情压缩：每段截断，控制输入 token（生成提速）
function compactHistory(scenes, maxPer = 150, count = 5) {
  return (scenes || []).slice(-count).map((s) => (typeof s === 'string' && s.length > maxPer ? `${s.slice(0, maxPer)}…` : s));
}

// 世界延续：扮演旧世界 NPC 开启续集（设计 4.12）
export async function continueWorld(worldId, npcName) {
  const world = loadWorld(worldId);
  if (!world) throw new Error('世界档案不存在');
  const genre = loadGenre(world.genre_id);
  const npc = (world.npcs || []).find((n) => n.name === npcName) || { name: npcName || '旧世界的同行者', traits: [] };
  let outline;
  try {
    outline = await callAI(
      [
        { role: 'system', content: P.SYSTEM_PROMPT },
        { role: 'user', content: P.continuationPrompt(genre, world, npc.name) },
      ],
      { model: config.models.outline, temperature: 0.8, maxTokens: 1500 },
    );
    if (!outline || !Array.isArray(outline.acts) || outline.acts.length < 3) throw new Error('bad outline');
  } catch {
    throw new Error('续集大纲生成失败，请重试');
  }
  outline.acts = outline.acts.slice(0, 6);
  return {
    world_id: randomUUID(),
    parent_world_id: worldId,
    genre_id: world.genre_id,
    genre,
    outline,
    tutorial: false,
    continued: true,
    continuation: {
      npc_name: npc.name,
      npc_traits: npc.traits || [],
      hero: world.hero || {},
      ending: world.ending || {},
      prev_title: world.outline?.title || '',
      npcs: world.npcs || [], // 世界记忆强化：旧世界 NPC 人设卡随续集继承
    },
    created_at: new Date().toISOString(),
  };
}

// 生成下一阶段主线（1 次 API 调用）
async function generateStage(game) {
  const genre = loadGenre(game.genre_id);
  const usedTwists = game.used_twists || [];
  const st = game.stage || {};
  // 失败自动重试 1 次
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await callAI(
        [
          { role: 'system', content: P.SYSTEM_PROMPT },
          { role: 'user', content: P.stagePrompt({ genre, outline: game.outline, actIndex: game.act_index, player: game.player, summary: game.summary, stageSeq: game.stage_seq, isTutorial: game.tutorial, tutorialTip: tutorialTipFor(game), usedTwists, history: compactHistory(game.history.map((h) => h.scene), 150, 5), npcCards: game.npc_cards, keyFacts: game.key_facts, timePressure: game.time_pressure, deadline: st.deadline, deadlineRounds: st.deadline_rounds, roundsUsed: st.rounds_used || 0, passed: !!st.deadline_passed }) },
        ],
        { model: config.models.scene, temperature: 0.85, maxTokens: 2500 },
      );
      const stg = normalizeStage(res?.stage);
      if (stg) return stg;
    } catch {
      /* 重试 */
    }
  }
  return null;
}

// 阶段内死亡（同步保存 + 异步收尾）
function endStageWithDeath(game, scene, choiceText) {
  game.ended = true;
  game.ending = { type: 'death', summary: '你在冒险中倒下了……' };
  game.history.push({ scene, options: [], choice: choiceText || '（倒下）', changes: {}, roll: null, kind: 'stage' });
  saveGame(game);
  finishGame(game).catch(() => {});
  return { game_id: game.game_id, player: game.player, scene, options: [], roll: null, death: true, ending: game.ending };
}

// 阶段节点响应（本地跳转/偏航/高潮共用）
function respondNode(game, node, choiceText, opts = {}) {
  const scene = opts.sceneOverride || (opts.prefixScene ? `${opts.prefixScene}\n\n${node.scene}` : node.scene);
  const options = node.choices.map((c) => ({ text: c.text, hint: '' }));
  game.round += 1;
  // 时间压力：每走一个节点 = 时间流逝 1 轮
  const st = game.stage;
  if (st) {
    st.rounds_used = (st.rounds_used || 0) + 1;
    if (st.deadline_rounds && st.rounds_used > st.deadline_rounds) st.deadline_passed = true;
  }
  game.history.push({ scene, options: node.choices, choice: choiceText || '（推进）', changes: {}, roll: null, node_index: st?.node_index, kind: 'stage' });
  saveGame(game);
  return {
    game_id: game.game_id,
    player: game.player,
    scene,
    options,
    roll: opts.roll || null,
    act_index: game.act_index,
    stage_seq: game.stage_seq,
    node_index: st?.node_index,
    deviation: st?.deviation ?? 0,
    replan: !!opts.replan,
    stage_transition: !!opts.stageTransition,
    api_calls: opts.api_calls || 0,
    deadline_info: st?.deadline ? { text: st.deadline, rounds: st.deadline_rounds, used: st.rounds_used, passed: st.deadline_passed } : null,
    contest: opts.contest || null,
  };
}

// 阶段结构归一化（防 AI 乱来）：高潮固定为最后一个节点；缺场景=坏阶段，整体拒绝
function normalizeStage(stage) {
  if (!stage || !Array.isArray(stage.nodes) || stage.nodes.length < 3) return null;
  const nodes = [];
  for (const n of stage.nodes.slice(0, config.stage.nodeMax)) {
    const scene = typeof n?.scene === 'string' ? n.scene.trim() : '';
    if (!scene) return null; // 任何节点缺场景 → 整个阶段判废
    const choices = (Array.isArray(n?.choices) ? n.choices : [])
      .filter((c) => c && typeof c.text === 'string' && c.text.trim())
      .map((c, idx) => {
        let isMain = c.kind === 'main' || c.main === true;
        if (c.kind === 'dev' || c.main === false) isMain = false;
        // 兜底推断：无任何标记时第一个选项视为主线
        if (c.kind === undefined && c.main === undefined) isMain = idx === 0;
        return {
          text: c.text.trim().slice(0, 60),
          kind: isMain ? 'main' : 'dev',
          result: isMain ? '' : (typeof c.result === 'string' ? c.result.slice(0, 200) : '你顺着这个念头试了试，没有更多发现，于是继续前行。'),
          deviation: isMain ? 0 : Math.min(Math.max(Number(c.deviation) || 1, 1), 3),
          attr: isMain ? '' : (typeof c.attr === 'string' && ['力量', '敏捷', '智力', '魅力', '体质'].includes(c.attr) ? c.attr : ''),
          effects: sanitizeEffects(c.effects),
        };
      });
    if (!choices.some((c) => c.kind === 'main')) choices.unshift({ text: '继续前进', kind: 'main', result: '', deviation: 0, effects: {} });
    while (choices.length < 2) choices.push({ text: '继续前进', kind: 'main', result: '', deviation: 0, effects: {} });
    nodes.push({ scene: scene.slice(0, 800), choices });
  }
  return {
    nodes,
    climax_index: nodes.length - 1, // 最后一个节点即高潮节点
    exit_hook: typeof stage.exit_hook === 'string' ? stage.exit_hook.slice(0, 200) : '',
    node_index: 0,   // 当前所在节点（初始为 0）
    deviation: 0,    // 偏离度计量表
    deadline: typeof stage.deadline === 'string' ? stage.deadline.slice(0, 30) : '', // 时间压力（可选）
    deadline_rounds: Number.isInteger(Number(stage.deadline_rounds)) ? Math.min(Math.max(Number(stage.deadline_rounds), 3), 10) : 0,
    rounds_used: 0,  // 本阶段已用轮数（= 时间流逝）
    deadline_passed: false,
  };
}

function sanitizeEffects(effects) {
  if (!effects || typeof effects !== 'object') return {};
  const out = {};
  if (typeof effects.hp === 'number') out.hp = Math.round(Math.max(-30, Math.min(30, effects.hp)));
  if (typeof effects.gold === 'number') out.gold = Math.round(Math.max(-100, Math.min(100, effects.gold)));
  if (Array.isArray(effects.items)) out.items = effects.items.map(String);
  if (Array.isArray(effects.remove_items)) out.remove_items = effects.remove_items.map(String);
  if (effects.flags && typeof effects.flags === 'object') out.flags = effects.flags;
  return out;
}

// ---------- 结局收尾：复盘 + 世界档案（多周目基础） ----------
async function finishGame(game) {
  try {
    const r = await callAI(
      [
        { role: 'system', content: P.SYSTEM_PROMPT },
        { role: 'user', content: P.recapPrompt(game.outline, game.player, game.ending, game.history) },
      ],
      { model: config.models.scene, temperature: 0.7 },
    );
    game.recap = r.recap || '';
  } catch {
    game.recap = '';
  }

  const world = loadWorld(game.world_id) || { world_id: game.world_id, genre_id: game.genre_id, hero: {}, npcs: [], endings: [] };
  world.hero = { name: game.player.name, summary: game.ending?.summary || '' };
  world.outline = game.outline; // 存档大纲，续集生成需要承接标题/目标
  world.ending = game.ending;
  if (game.npc_cards?.length) world.npcs = game.npc_cards; // 人设卡随世界档案保存（多周目延续）
  if (!world.endings) world.endings = [];
  if (game.ending?.type && !world.endings.includes(game.ending.type)) world.endings.push(game.ending.type);
  saveWorld(world);
  saveGame(game);

  // 成就：首次完成世界 / 首次胜利 / 首次倒下 / 完成 3 个世界
  unlockAchievement('first_world');
  if (game.ending?.type === 'victory') unlockAchievement('first_victory');
  if (game.ending?.type === 'death') unlockAchievement('first_death');
  if (listWorlds().length >= 3) unlockAchievement('worlds_3');

  const meta = loadMeta();
  if (!meta.worlds.includes(game.world_id)) meta.worlds.push(game.world_id);
  saveMeta(meta);
}

// ---------- 结构归一化（防 AI 乱来，4.3） ----------
function normalizeOptions(opts) {
  if (!Array.isArray(opts)) return [{ text: '继续前进', hint: '' }];
  const clean = opts
    .filter((o) => o && typeof o.text === 'string' && o.text.trim())
    .map((o) => ({ text: o.text.trim().slice(0, 60), hint: o.hint ? String(o.hint).slice(0, 40) : '' }));
  while (clean.length < config.limits.optionsMin) clean.push({ text: '继续前进', hint: '' });
  return clean.slice(0, config.limits.optionsMax);
}

function normalizeScene(res) {
  if (!res || typeof res !== 'object') return fallbackScene();
  return {
    scene: typeof res.scene === 'string' && res.scene.trim() ? res.scene.slice(0, config.limits.sceneMaxChars) : fallbackScene().scene,
    options: normalizeOptions(res.options),
    state_changes: res.state_changes || {},
    progress: ['continue', 'act_complete', 'next_act', 'ending'].includes(res.progress) ? res.progress : 'continue',
    check: res.check || null,
    ending: res.ending || null,
    stage_summary: typeof res.stage_summary === 'string' ? res.stage_summary.slice(0, 200) : '',
    next_hook: typeof res.next_hook === 'string' ? res.next_hook.slice(0, 200) : '',
    npcs: Array.isArray(res.npcs) ? res.npcs : null,
    key_facts: Array.isArray(res.key_facts) ? res.key_facts : null,
  };
}
