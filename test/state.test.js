import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, applyStateChanges, isDead } from '../src/state.js';

test('HP 单次变更超限被忽略', () => {
  const s = defaultState();
  const r = applyStateChanges(s, { hp: -150 });
  assert.equal(r.state.hp, 100);
  assert.ok(r.errors.length > 0);
});

test('HP 正常扣减与钳制', () => {
  const s = defaultState();
  let r = applyStateChanges(s, { hp: -20 });
  assert.equal(r.state.hp, 80);
  r = applyStateChanges(r.state, { hp: 999 }); // 超限仍忽略
  assert.equal(r.state.hp, 80);
  r = applyStateChanges(r.state, { hp: 30 });
  assert.equal(r.state.hp, 100); // 钳制上限
});

test('金币不允许负数', () => {
  const s = defaultState();
  const r = applyStateChanges(s, { gold: -9999 });
  assert.equal(r.state.gold, 0);
});

test('道具加入去重与移除', () => {
  const s = defaultState();
  let r = applyStateChanges(s, { items: ['神秘钥匙', '神秘钥匙'] });
  assert.deepEqual(r.state.items, ['神秘钥匙']);
  r = applyStateChanges(r.state, { remove_items: ['神秘钥匙'] });
  assert.deepEqual(r.state.items, []);
});

test('flag 合并与死亡判定', () => {
  const s = defaultState();
  const r = applyStateChanges(s, { flags: { 发现密室: true } });
  assert.equal(r.state.soft_state.flags['发现密室'], true);
  r.state.hp = 0;
  assert.equal(isDead(r.state), true);
});
