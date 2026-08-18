import test from 'node:test';
import assert from 'node:assert/strict';
import { tierOf, rollCheck, attributeMod } from '../src/dice.js';

test('档位表边界', () => {
  assert.equal(tierOf(20).tier, '大成功');
  assert.equal(tierOf(15).tier, '轻松');
  assert.equal(tierOf(10).tier, '成功');
  assert.equal(tierOf(5).tier, '费劲');
  assert.equal(tierOf(2).tier, '失败');
  assert.equal(tierOf(1).tier, '大失败');
});

test('属性保底：力量10 掷出1 至少落在「费劲」', () => {
  assert.equal(attributeMod(10), 5);
  const total = 1 + attributeMod(10);
  assert.equal(tierOf(total).tier, '费劲');
});

test('rollCheck 结构完整', () => {
  const r = rollCheck(7);
  assert.ok(r.roll >= 1 && r.roll <= 20);
  assert.equal(r.mod, 2);
  assert.equal(r.total, r.roll + r.mod);
  assert.ok(r.tier && r.label);
});
