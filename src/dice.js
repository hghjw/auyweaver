// 骰子判定：d20 + 属性修正 → 档位（纯函数，设计文档 4.10）
// 属性 1~10，修正 = 属性 - 5（力量 7 → +2）；高属性天然带"差骰子保底"

export function attributeMod(attr) {
  return attr - 5;
}

export function rollD20() {
  return Math.floor(Math.random() * 20) + 1;
}

// 总点数 → 档位（设计文档 4.10 档位表）
export function tierOf(total) {
  if (total >= 20) return { tier: '大成功', label: '完美执行' };
  if (total >= 15) return { tier: '轻松', label: '无代价成功' };
  if (total >= 10) return { tier: '成功', label: '轻微代价' };
  if (total >= 5) return { tier: '费劲', label: '成功但代价明显' };
  if (total >= 2) return { tier: '失败', label: '真失败' };
  return { tier: '大失败', label: '惨败' };
}

// 一次完整判定
export function rollCheck(attr) {
  const roll = rollD20();
  const mod = attributeMod(attr);
  const total = roll + mod;
  return { roll, mod, total, ...tierOf(total) };
}
