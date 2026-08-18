# 《织梦者》Storyweaver — M1 原型

> AI 驱动的选项式冒险游戏。设计文档见 `design.md`（v0.5）。

## 运行

```bash
npm install
npm start
# 打开 http://localhost:3000
```

- 需要 `DEEPSEEK_API_KEY` 环境变量（已写入 `.env`）
- 默认端口 3000，可改 `STORYWEAVER_PORT`

## 测试

```bash
npm test
```

## API 一览

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /api/new_world | 生成世界（大纲），`{genre?, tutorial?}` |
| POST | /api/new_game | 建角色 + 开场，`{world, origin, childhood, youth}` |
| POST | /api/choose | 下一幕，`{game_id, option_index? / free_text?}` |
| GET | /api/worlds | 世界档案列表 |
| GET | /api/game/:id | 读档 |
| DELETE | /api/game/:id | 删档 |
| GET | /api/stats | 预算统计（API 调用 / token） |

## 目录

```
src/config.js    配置（模型路由 / 数值限制）
src/storage.js   本地 JSON 存储（原子写入 + .bak）
src/dice.js      d20 骰子判定（纯函数）
src/state.js     状态校验（「程序管状态」铁律）
src/prompts.js   提示词构建（大纲/开场/场景/判定/摘要/复盘）
src/ai.js        DeepSeek 客户端（重试 + JSON 容错 + 兜底）
src/game.js      游戏服务（开局/游玩/结局/世界档案）
genres/          题材包配置
public/          前端页面
data/            存档目录（自动生成）
backup/          设计文档备份
```

## API

完整 HTTP 输入接口文档见 **`API.md`**（含 curl 示例）。

## 预算

- 已记账：`data/meta.json`（api_calls / tokens），`GET /api/stats` 可查
- M1 开发期模型全部走 `deepseek-chat`，模型路由见 `src/config.js`，可随时局部升级
