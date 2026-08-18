// 提示词构建：把设计文档的注入策略落地（4.6 系统提示词 + 各任务模板）
import { config } from './config.js';

export const SYSTEM_PROMPT = `你是《织梦者》冒险游戏的 AI 叙述者（Game Master），负责为玩家编织独一无二的冒险。

【规则】
1. 剧情用中文书写，2~4 个自然段，生动但克制（200~400 字），禁止堆砌形容词。
2. 每次给出 2~4 个行动选项，风格要有差异（冒险/谨慎/社交/探索等）。
3. 状态变更必须与剧情自洽，且数值合理（HP 变化 ±0~30，金币 ±0~100）。
4. 玩家角色的生死与重大决策必须由玩家做出，禁止替玩家行动或替玩家死亡。
5. 严格遵守当前题材设定（world_rules），不得穿越世界观（奇幻不得出现手机、科幻不得出现魔法）。
6. 严格遵守冒险大纲：剧情必须推进当前章节目标，不得原地打转。
7. 剧情达到自然结局时，在 ending 字段标记类型并给出结局总结。
8. 只输出合法 JSON，禁止输出任何 JSON 以外的内容。
9. 若剧情设有反转（背叛/真相揭露等），按伏笔计划提前埋设伏笔；反转发生时必须引用至少一条早期伏笔。
10. 玩家自由输入行动时，若需要判定，在 check 字段给出 { "attr": "力量/敏捷/智力/魅力/体质", "dc": 难度值 }。
11. 章节目标达成后必须声明 progress=act_complete（本章完成）；冒险达到自然终点时必须给出 ending，严禁无限续写剧情却不结束。`;

// 大纲生成（含反转清单 + 伏笔计划，v0.5；结局去重 v0.6+）
export function outlinePrompt(genre, achievedEndings = []) {
  return `请为以下题材设计一份冒险大纲。
题材：${genre.name}
世界规则：${genre.world_rules.join('；')}
事件风格：${genre.event_style}
${achievedEndings.length ? `【结局去重】玩家已达成过结局：[${achievedEndings.join('、')}]，请设计不同走向的新结局。` : ''}

输出 JSON（只输出 JSON）：
{
  "title": "冒险标题",
  "goal": "最终目标一句话",
  "acts": [ { "act": 1, "name": "章节名", "objective": "本章目标" }, ... 共 4~6 章 ],
  "endings": ["结局1", "结局2", "结局3"],
  "plot_twists": [ { "twist": "反转描述", "foreshadow_plan": ["伏笔1（含埋设章节）", "伏笔2", "伏笔3"] } ]
}
要求：acts 从开端到结局递进；plot_twists 可空数组（没有反转就不写）；每个反转配 2~3 条伏笔。`;
}

// 开场：一次调用产出 角色名 + 背景故事 + 开场剧情 + 选项
export function openingPrompt(genre, outline, { origin, childhood, youth }, player, isTutorial) {
  const twists = (outline.plot_twists || []).length
    ? outline.plot_twists.map((t) => `- ${t.twist}（${(t.foreshadow_plan || []).join(' / ')}）`).join('\n')
    : '（本冒险无反转）';
  return `【题材】${genre.name}
【叙事风格锚】${genre.style_anchor}
【世界规则】${genre.world_rules.join('；')}
【内容分级】${genre.content_rating}，禁止：${genre.banned_content.join('；')}
【大纲】${outline.title}：${outline.goal}
【反转与伏笔计划】
${twists}
【角色经历】出身：${origin}｜童年：${childhood}｜青年：${youth}
【初始属性】${JSON.stringify(player.attributes)} 金币 ${player.gold} 道具 ${player.items.join('、') || '无'}
${isTutorial ? '【教程局】这是新手教程：剧情请保持简单平和、轻松温暖（新手村日常：打听消息、追查小偷、拿回传家宝），自然地演示"点击选项"和"自由输入"两种玩法。禁止死亡、复活、恐怖、血腥、黑暗反转等内容。' : ''}

请生成开场：把角色经历编织成一段背景故事，并写出冒险的第一幕（2~4 个自然段）。输出 JSON：
{ "player_name": "角色名", "background": "背景故事(100~150字)", "scene": "开场剧情", "options": [{"text":"选项","hint":"风险提示"}], "state_changes": {}, "progress": "continue", "check": null, "ending": null }`;
}

// 常规轮次：状态面板 + 大纲 + 伏笔计划 + 摘要 + 滑动窗口
export function scenePrompt({ genre, outline, actIndex, player, summary, history, isTutorial, tutorialTip }) {
  const acts = outline.acts || [];
  const act = acts[Math.min(Math.max(actIndex - 1, 0), acts.length - 1)];
  const twists = (outline.plot_twists || []).length
    ? outline.plot_twists.map((t) => `- ${t.twist}（伏笔计划：${(t.foreshadow_plan || []).join(' / ')}）`).join('\n')
    : '（本冒险无反转）';
  return `【当前章节】第 ${act.act} 章「${act.name}」：${act.objective}
【大纲目标】${outline.goal}
【反转与伏笔计划】
${twists}
【叙事风格锚】${genre.style_anchor}
【内容分级】${genre.content_rating}，禁止：${genre.banned_content.join('；')}
【玩家状态】HP ${player.hp}/${player.max_hp} 金币 ${player.gold} 道具 ${player.items.join('、') || '无'}
属性：${JSON.stringify(player.attributes)}
剧情flag：${JSON.stringify(player.soft_state?.flags || {})}
${summary ? `【冒险摘要】${summary}` : ''}
【最近剧情】
${history.length ? history.slice(-config.limits.historyWindow).join('\n---\n') : '（冒险开始）'}
${isTutorial ? `【教程提示】${tutorialTip}\n【教程局约束】剧情保持平和日常（新手村找线索、追小偷），禁止死亡/复活/恐怖/血腥/黑暗反转。` : ''}

请生成下一幕剧情。输出 JSON：
{ "scene": "剧情文本", "options": [{"text":"选项","hint":"风险提示"}], "state_changes": {}, "progress": "continue", "check": null, "ending": null }
说明：progress 可选 continue（继续本章）/ act_complete（本章完成）/ ending（进入结局）。`;
}

// 自由输入判定后的补充叙述（程序掷骰 → 让 AI 按档位收尾）
export function judgePrompt(attrName, attrVal, roll, dc, success) {
  return `判定：属性「${attrName}」= ${attrVal}，掷骰 ${roll.roll} + 修正 ${roll.mod} = ${roll.total}，难度 ${dc} → ${success ? '成功' : '失败'}（档位：${roll.tier}）。
请据此叙述结果：成功要写轻松/收益，失败要写代价/损失（可参考档位：${roll.label}），并给出后续选项。输出与上文相同格式的 JSON。`;
}

// 冒险摘要（每 N 轮压缩一次）
export function summaryPrompt(historySlice) {
  return `请把以下剧情压缩成 80 字以内的冒险摘要（保留关键人物、地点、承诺、悬念）。只输出 JSON：{ "summary": "..." }

${historySlice.join('\n---\n')}`;
}

// 整局复盘
export function recapPrompt(outline, player, ending, history) {
  return `冒险已结束。请写一段 100~150 字的整局复盘：点出结局、高光时刻、以及一句有味道的收尾。只输出 JSON：{ "recap": "..." }

【大纲】${outline.title}：${outline.goal}
【角色】${player.name}（HP ${player.hp}，金币 ${player.gold}，道具 ${player.items.join('、') || '无'}）
【结局】${JSON.stringify(ending)}
【旅程】共 ${history.length} 轮`;
}

// ---------- 阶段性叙事（v0.4） ----------

// NPC 人设卡注入段（v0.3 设计 4.13）：防止角色崩坏
export function npcCardSection(cards) {
  if (!cards || !cards.length) return '（暂无已认识的 NPC）';
  return cards
    .map((c) => `- ${c.name}：性格[${c.traits?.join('、') || '未知'}] 态度[${c.attitude || '中立'}] 说过[${c.lines?.join(' / ') || '无'}] 秘密[${c.secret || '无'}]`)
    .join('\n');
}

// 分层摘要 L3：关键事实 + 承诺（v0.3 设计 4.15）
export function keyFactSection(keyFacts) {
  if (!keyFacts || !keyFacts.length) return '（暂无）';
  return keyFacts.map((f) => `- ${f}`).join('\n');
}

// 对抗判定：高潮中与 NPC 的说服/谈判/魅惑较量（设计 4.11）
export function contestPrompt(npcName, npcAttr, attrName, attrVal, roll, dc, success) {
  return `【对抗判定】你与「${npcName}」（${attrName} ${npcAttr}）展开较量：难度 ${dc}，你掷出 ${roll.roll}（修正 ${roll.mod}）→ 合计 ${roll.total} → ${success ? '成功' : '失败'}（档位：${roll.tier}）。
请据此叙述对抗结果（成功=达成目的/占上风，失败=付出代价/被拒绝），并作为本章高潮的收束。输出与上文相同格式的 JSON。`;
}

// 世界延续：续集大纲生成（设计 4.12：扮演旧世界 NPC）
export function continuationPrompt(genre, world, npcName) {
  const hero = world.hero || {};
  const ending = world.ending || {};
  return `【旧世界档案】上一代的故事：
标题：${world.outline?.title || '未知'}｜结局：${ending.type || ''}（${ending.summary || ''}）
旧主角：${hero.name || '无名'}（${hero.summary || ''}）
【旧世界 NPC】${(world.npcs || []).map((n) => `${n.name}（${n.traits?.join('、') || ''}）`).join('、') || '无'}
【新篇章】玩家将扮演旧世界 NPC「${npcName}」，继续这个世界的故事。旧主角的命运是新的核心悬念。
请生成续集冒险大纲（4~6 章），承接旧世界结局，旧主角去向成为重要剧情线。题材：${genre.name}；世界规则：${genre.world_rules.join('；')}；事件风格：${genre.event_style}。
输出 JSON：
{ "title": "续集标题", "goal": "最终目标一句话", "acts": [ { "act": 1, "name": "章节名", "objective": "本章目标" } ], "endings": ["结局1", "结局2"], "plot_twists": [ { "twist": "反转描述", "foreshadow_plan": ["伏笔1", "伏笔2"] } ] }
要求：plot_twists 可空数组；只输出合法 JSON。`;
}

// 阶段主线生成（一次调用：一整个阶段的预生成内容）
export function stagePrompt({ genre, outline, actIndex, player, summary, stageSeq, isTutorial, tutorialTip, usedTwists, history, npcCards, keyFacts, timePressure, deadline, deadlineRounds, roundsUsed, passed }) {
  const acts = outline.acts || [];
  const act = acts[Math.min(Math.max(actIndex - 1, 0), acts.length - 1)];
  const isFinal = actIndex >= acts.length;
  const twists = (outline.plot_twists || []).length
    ? outline.plot_twists.map((t) => `- ${t.twist}（伏笔：${(t.foreshadow_plan || []).join(' / ')}${usedTwists.includes(t.twist) ? '【已回收】' : '【未回收，需按计划埋设】'}）`).join('\n')
    : '（本冒险无反转）';
  return `【当前章节】第 ${act.act} 章「${act.name}」：${act.objective}${isFinal ? '（最终章）' : ''}
【大纲目标】${outline.goal}
【反转与伏笔计划】
${twists}
【叙事风格锚】${genre.style_anchor}
【内容分级】${genre.content_rating}，禁止：${genre.banned_content.join('；')}
【玩家状态】HP ${player.hp}/${player.max_hp} 金币 ${player.gold} 道具 ${player.items.join('、') || '无'}
属性：${JSON.stringify(player.attributes)}
剧情flag：${JSON.stringify(player.soft_state?.flags || {})}
${summary ? `【冒险摘要】${summary}` : ''}
【最近剧情（已发生的事，新章节必须承接这些，不得从头重述）】
${history && history.length ? history.slice(-5).join('\n---\n') : '（冒险刚开始）'}
【NPC 人设卡（言行必须符合，态度随剧情更新）】
${npcCardSection(npcCards)}
【关键事实 L3（必须牢记，不得自相矛盾）】
${keyFactSection(keyFacts)}
${timePressure !== false && deadline ? `【时间压力】本章限时：${deadline}（${deadlineRounds} 轮内完成）；已用 ${roundsUsed} 轮${passed ? '——已超时，高潮时必须体现超时后果' : ''}` : ''}
${isTutorial ? `【教程局】剧情保持简单平和、轻松温暖（新手村日常：打听消息、追查小偷、拿回传家宝），自然地演示"点击选项"和"自由输入"。禁止死亡、复活、恐怖、血腥、黑暗反转。提示：${tutorialTip}` : ''}

【任务】为本章生成一条"阶段主线"（阶段性叙事）：一个阶段 = 一条主线，${config.stage.nodeMin}~${config.stage.nodeMax} 个节点，玩家沿主线推进本章目标。最后一个节点是本章高潮节点（climax），后续由系统实时收束。
【节点与选项格式】（严格照此，禁止使用 check/success/fail 字段）：
{
  "stage": {
    "nodes": [
      { "scene": "节点场景(80~200字)", "choices": [
          { "text": "主线选项", "main": true, "effects": {} },
          { "text": "偏离选项", "main": false, "result": "偏离后的小场景(40~80字，必须自洽收尾，不能写未完待续)", "deviation": 1, "attr": "敏捷（可选：该偏离行动最相关的属性）", "effects": {} }
      ]}
    ],
    "exit_hook": "阶段出口衔接（一句话）",
    "deadline": "可选：本章限时描述（如：黎明前 / 三炷香内），没有就不写",
    "deadline_rounds": 6
  }
}
示例节点：
{ "scene": "你走进铁匠铺，炉火映红了托比的脸。", "choices": [
    { "text": "直接质问托比", "main": true, "effects": {} },
    { "text": "先观察他的反应", "main": false, "result": "你站在暗处观察了一会儿，托比确实神色慌张，但他很快锁上了店门。", "deviation": 1 },
    { "text": "悄悄搜他的货架", "main": false, "result": "你在货架缝隙里摸到一枚刻着徽记的铜币。", "deviation": 2 }
] }
规则：
1. 每节点 1 个 main 选项（main=true，通向下一节点）+ 1~3 个偏离选项（main=false，自带自洽收尾的 result 小场景）
2. 节点数 ${config.stage.nodeMin}~${config.stage.nodeMax} 个；最后一个节点是高潮节点（场景写出张力，选项照常给出）
3. 偏离选项 deviation：1=轻微偏离，2=明显偏离；可带 attr（力量/敏捷/智力/魅力/体质之一）标记该行动最相关的属性，用于骰子判定偏离程度；effects 只能是 {hp/gold/items/remove_items/flags}，数值合理（hp ±0~30、gold ±0~100）
4. 按伏笔计划在节点场景中埋设未回收的伏笔（以寻常细节呈现，不点破）
5. deadline/deadline_rounds 可选：适合"限时推进"的章节才写（如追逃、救人、仪式将成），日常章节不写；deadline_rounds 取 3~10
6. 只输出合法 JSON，禁止任何多余文字`;
}

// 开场 + 第 1 阶段（合并一次调用，省一次 token）
export function openingStagePrompt(genre, outline, { origin, childhood, youth }, player, isTutorial, continuation) {
  const twists = (outline.plot_twists || []).length
    ? outline.plot_twists.map((t) => `- ${t.twist}（${(t.foreshadow_plan || []).join(' / ')}）`).join('\n')
    : '（本冒险无反转）';
  return `【题材】${genre.name}
【叙事风格锚】${genre.style_anchor}
【世界规则】${genre.world_rules.join('；')}
【内容分级】${genre.content_rating}，禁止：${genre.banned_content.join('；')}
【大纲】${outline.title}：${outline.goal}
【反转与伏笔计划】
${twists}
${continuation ? `【延续世界】你是旧世界的「${continuation.npc_name}」；上一代主角「${continuation.hero?.name || '无名'}」的结局是「${continuation.ending?.summary || continuation.ending?.type || '未知'}」。旧世界的 NPC 们记得你：${(continuation.npcs || []).map((n) => n.name).join('、') || '（无人记得）'}。新故事要承接旧世界，旧主角的去向是重要悬念。` : ''}
【角色经历】出身：${origin}｜童年：${childhood}｜青年：${youth}
【初始属性】${JSON.stringify(player.attributes)} 金币 ${player.gold} 道具 ${player.items.join('、') || '无'}
${isTutorial ? '【教程局】剧情保持简单平和、轻松温暖（新手村日常），自然地演示"点击选项"和"自由输入"。禁止死亡、复活、恐怖、血腥、黑暗反转。' : ''}

【任务】把角色经历编织成背景故事，并生成第 1 章的"阶段主线"（${config.stage.nodeMin}~${config.stage.nodeMax} 个节点，最后一个节点为高潮节点）。
【节点与选项格式】与"阶段主线生成"完全一致：每节点 1 个 main 选项（main=true）+ 1~3 个偏离选项（main=false，带自洽收尾的 result 小场景）。禁止使用 check/success/fail 字段。
输出 JSON：
{ "player_name": "角色名", "background": "背景故事(100~150字)", "stage": { "nodes": [ { "scene": "...", "choices": [...] } ], "exit_hook": "..." } }
只输出合法 JSON。`;
}

// 阶段高潮：实时收束本章（每阶段 ≥1 次真·AI 时刻）
export function climaxPrompt({ outline, actIndex, player, stageHistory, stageSeq, isFinal, isTutorial, npcCards, keyFacts, timePressure, deadline, roundsUsed, passed }) {
  const acts = outline.acts || [];
  const act = acts[Math.min(Math.max(actIndex - 1, 0), acts.length - 1)];
  return `【阶段高潮】第 ${stageSeq} 阶段（第 ${act.act} 章「${act.name}」）已推进到高潮节点。
【玩家本阶段实际经历】
${stageHistory.slice(-8).join('\n---\n')}
【玩家状态】HP ${player.hp}/${player.max_hp} 金币 ${player.gold} 道具 ${player.items.join('、') || '无'} flags=${JSON.stringify(player.soft_state?.flags || {})}
【NPC 人设卡（言行必须符合）】
${npcCardSection(npcCards)}
【关键事实 L3（不得自相矛盾）】
${keyFactSection(keyFacts)}
${timePressure !== false && deadline ? `【时间压力】本章限时：${deadline}；已用 ${roundsUsed} 轮${passed ? '——已超时，收束时必须体现超时后果' : ''}` : ''}
${isFinal ? '这是最终章！请结合玩家实际经历给出整个冒险的结局。' : '请实时收束本章高潮（呼应玩家的具体行动），并给出下一章的衔接。'}
${isTutorial ? '【教程局】保持平和日常；若是最终章，请给出简单美好的结局。' : ''}
输出 JSON：
{ "scene": "高潮剧情(150~300字)", "options": [{"text":"选项","hint":""}], "state_changes": {}, "progress": "act_complete", "ending": ${isFinal ? '{"type":"victory/ending/death 之一","summary":"结局文本"}' : 'null'}, "stage_summary": "本章摘要(60字内)", "next_hook": "下一章钩子(一句话)", "key_facts": ["重要事实/承诺（如有新增）"], "npcs": [{"name":"NPC名","traits":["性格标签"],"attitude_to_player":"对玩家的态度","lines":["重要发言"],"secret":"秘密/隐藏设定","attrs":{"魅力":8}}], "contest": {"npc":"NPC名","attr":"魅力"} }
说明：key_facts 仅当有新的重要事实或承诺时输出；npcs 仅当出现新的重要 NPC 或态度变化时输出（attrs 为 NPC 属性，用于对抗判定，可选）；contest 仅当高潮涉及与 NPC 的说服/谈判/魅惑对抗时输出；已有人设卡的 NPC 必须言行一致。`;
}

// 偏航重规划：玩家偏离主线后实时拟定新主线
export function replanPrompt({ outline, actIndex, player, choiceText, deviationTotal, stageHistory, npcCards, keyFacts }) {
  const acts = outline.acts || [];
  const act = acts[Math.min(Math.max(actIndex - 1, 0), acts.length - 1)];
  return `【玩家偏离了既定主线】玩家行动：${choiceText}（累计偏离度 ${deviationTotal}）
【当前局面】
${stageHistory.slice(-3).join('\n---\n')}
【当前章节】第 ${act.act} 章「${act.name}」：${act.objective}
【NPC 人设卡（言行必须符合）】
${npcCardSection(npcCards)}
【关键事实 L3（不得自相矛盾）】
${keyFactSection(keyFacts)}
请从当前局面重新拟定本章主线的剩余节点（${config.stage.replanNodeCount}~${config.stage.replanNodeCount + 2} 个），必须锚定当前章节目标，最后一个节点为高潮节点。
输出与"阶段主线生成"相同格式的 JSON（stage 对象：nodes + exit_hook）。只输出合法 JSON。`;
}
