// 玩家状态 + 程序侧校验 ——「程序管状态」铁律落地（设计文档 4.3）
import { config } from './config.js';

export function defaultState({ name = '旅人', attributes = { 力量: 5, 敏捷: 5, 智力: 5, 魅力: 5, 体质: 5 } } = {}) {
  return {
    name,
    hp: 100,
    max_hp: 100,
    gold: 0,
    items: [],
    attributes,
    soft_state: { npc_relations: {}, reputation: 0, flags: {} },
  };
}

// 校验并应用 AI 建议的状态变更；AI 只"建议"，这里才是唯一写入口
// 返回 { ok, state, errors }
export function applyStateChanges(state, changes = {}) {
  const next = structuredClone(state);
  const errors = [];
  if (!changes || typeof changes !== 'object') return { ok: true, state: next, errors };

  // HP：单次变更 ±30 以内，钳制 0~max
  if (typeof changes.hp === 'number') {
    const d = Math.round(changes.hp);
    if (Math.abs(d) > config.limits.hpPerChange) {
      errors.push(`HP 变更超限(${d})，已忽略`);
    } else {
      next.hp = Math.max(0, Math.min(config.limits.hpMax, next.hp + d));
    }
  }
  // 金币：单次 ±100 以内，不允许负数
  if (typeof changes.gold === 'number') {
    const d = Math.round(changes.gold);
    if (Math.abs(d) > config.limits.goldPerChange) {
      errors.push(`金币变更超限(${d})，已忽略`);
    } else {
      next.gold = Math.max(0, Math.min(config.limits.goldMax, next.gold + d));
    }
  }
  // 道具：加入（去重）/ 移除；上限 20 件
  if (Array.isArray(changes.items)) {
    for (const it of changes.items) {
      const s = String(it).trim();
      if (s && !next.items.includes(s)) next.items.push(s);
    }
  }
  if (Array.isArray(changes.remove_items)) {
    next.items = next.items.filter((i) => !changes.remove_items.includes(i));
  }
  if (next.items.length > 20) {
    next.items = next.items.slice(0, 20);
    errors.push('道具超上限(20)，已截断');
  }
  // 属性与姓名：程序硬管理，AI 无权修改
  if (changes.attributes && typeof changes.attributes === 'object') {
    errors.push('AI 试图修改属性，已拒绝');
  }
  if (typeof changes.name === 'string') {
    errors.push('AI 试图改名，已拒绝');
  }
  // 剧情 flag
  if (changes.flags && typeof changes.flags === 'object') {
    Object.assign(next.soft_state.flags, changes.flags);
  }
  return { ok: errors.length === 0, state: next, errors };
}

export function isDead(state) {
  return state.hp <= 0;
}
