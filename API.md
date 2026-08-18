# 《织梦者》API 接口文档

> 织梦者提供完整的 HTTP JSON **输入接口**：外部程序 / 脚本 / 其他客户端均可通过 API 驱动游戏（选题材 → 生成大纲 → 建角色 → 游玩 → 结局 → 世界延续）。
> 服务地址：`http://localhost:3000`（默认端口，可用 `STORYWEAVER_PORT` 修改）

## 通用说明

- 所有请求与响应均为 JSON（UTF-8 编码）
- 错误统一返回 `{ "error": "描述" }` + 4xx 状态码
- 无需鉴权（本地单机）；如需对外暴露，请自行加反向代理/防火墙
- 已开启 CORS（`Access-Control-Allow-Origin: *`），浏览器跨域页面也可调用
- 中文参数直接传 UTF-8 即可（curl 用 `--data` 时注意终端编码）

## 完整游玩流程

```
1. POST /api/new_world      选题材 → 得 world（含大纲，可重新生成）
2. POST /api/new_game       建角色 → 得 game_id + 开场剧情 + 选项
3. POST /api/choose         循环游玩（选项或自由输入，直到结局/死亡）
4. 结局自动生成世界档案 → 可用 POST /api/continue_world 开启续集
```

## 端点一览

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/health | 健康检查 |
| GET | /api/genres | 题材列表（5 个题材 + 骑砍式选项池） |
| POST | /api/new_world | 生成世界（大纲 + 反转/伏笔计划） |
| POST | /api/new_game | 建角色 + 开场（一次调用出背景+阶段主线） |
| POST | /api/choose | 提交选择，推进剧情（主线零成本 / 偏航重规划 / 高潮实时） |
| POST | /api/continue_world | 世界延续（扮演旧世界 NPC 续写） |
| GET | /api/worlds | 世界档案列表（已完成的世界） |
| GET | /api/games | 进行中的冒险列表 |
| GET | /api/game/:id | 读档（全量） |
| DELETE | /api/game/:id | 删档 |
| GET | /api/stats | 预算统计（API 调用次数 / token） |

---

## 详细说明与示例

### GET /api/health

```bash
curl http://localhost:3000/api/health
# → { "ok": true, "ts": 1789123456789 }
```

### GET /api/genres

```bash
curl http://localhost:3000/api/genres
```
返回题材数组，每项含 `id`、`name`、`character_options`（出身/童年/青年选项池）、`content_rating`。

### POST /api/new_world

生成世界（AI 产出冒险大纲 + 反转与伏笔计划）。

```bash
curl -X POST http://localhost:3000/api/new_world \
  -H "Content-Type: application/json" \
  -d '{"genre":"fantasy"}'
# tutorial: true 可生成内置教程局（不消耗 API）
```

响应：
```json
{
  "world_id": "uuid",
  "genre_id": "fantasy",
  "genre": { "id": "fantasy", "name": "奇幻 · 剑与魔法", "character_options": { ... } },
  "outline": {
    "title": "失落圣剑",
    "goal": "找到失落圣剑，击败魔王",
    "acts": [ { "act": 1, "name": "开端", "objective": "获得线索" } ],
    "endings": ["胜利", "悲剧"],
    "plot_twists": [ { "twist": "队友背叛", "foreshadow_plan": ["伏笔1", "伏笔2"] } ]
  },
  "tutorial": false,
  "created_at": "ISO时间"
}
```

### POST /api/new_game

创建角色并生成开场。`origin/childhood/youth` 必须来自题材的 `character_options`。

```bash
curl -X POST http://localhost:3000/api/new_game \
  -H "Content-Type: application/json" \
  -d '{"world": {...world对象...}, "origin":"铁匠之家", "childhood":"常打架", "youth":"救落水小孩"}'
```

响应：`game_id`、`player`（状态全量）、`background`、`scene`（开场）、`options`（2~4 个）、`mode`（stage/classic）、`stage_seq`、`act_index`、`node_index`。

### POST /api/choose

提交选择推进剧情。二选一：`option_index`（上一轮 options 的下标）或 `free_text`（自由输入）。

```bash
# 选项模式
curl -X POST http://localhost:3000/api/choose \
  -H "Content-Type: application/json" \
  -d '{"game_id":"uuid", "option_index":0}'
# 自由输入
curl -X POST http://localhost:3000/api/choose \
  -H "Content-Type: application/json" \
  -d '{"game_id":"uuid", "free_text":"我蹲下来检查脚印"}'
```

响应关键字段：
- `scene`：新剧情文本
- `options`：下一组选项（空数组 = 已结束）
- `player`：最新状态（HP/金币/道具/属性/flag）
- `roll`：骰子判定结果（如有）：`{roll, mod, total, tier, label}`
- `deviation`：当前偏离度 / `replan`：是否触发"你的选择改变了你的路途"
- `stage_transition`：是否刚进入新章节
- `api_calls`：本次消耗的 API 调用次数（0 = 本地推进，纯免费）
- `ending` / `death`：游戏结束时非空（含结局 type 与 summary）

### POST /api/continue_world

世界延续：扮演旧世界 NPC 开启续集（AI 生成续集大纲，旧主角命运成为核心悬念）。

```bash
curl -X POST http://localhost:3000/api/continue_world \
  -H "Content-Type: application/json" \
  -d '{"world_id":"uuid", "npc_name":"莫顿"}'
# npc_name 可省略 → 使用通用角色"旧世界的同行者"
```

响应与 `/api/new_world` 类似，额外带 `continued: true` 与 `continuation`（旧世界信息），可直接传给 `/api/new_game`。

### GET /api/worlds / GET /api/games

```bash
curl http://localhost:3000/api/worlds   # 已完成的世界档案
curl http://localhost:3000/api/games    # 进行中的冒险
```

### GET /api/game/:id / DELETE /api/game/:id

```bash
curl http://localhost:3000/api/game/<game_id>          # 读档（全量，含 history）
curl -X DELETE http://localhost:3000/api/game/<game_id> # 删档
```

### GET /api/stats

```bash
curl http://localhost:3000/api/stats
# → { "worlds": [...], "api_calls": 123, "tokens": 456789, "created_at": "..." }
```

---

## 状态字段说明（player）

```json
{
  "name": "角色名",
  "hp": 100, "max_hp": 100, "gold": 50,
  "items": ["旧地图"],
  "attributes": { "力量": 5, "敏捷": 7, "智力": 5, "魅力": 5, "体质": 5 },
  "soft_state": { "npc_relations": {}, "reputation": 0, "flags": {} }
}
```

- 属性 1~10，`属性修正 = 属性 - 5`；骰子 = d20 + 修正
- 档位：≥20 大成功 / 15~19 轻松 / 10~14 成功 / 5~9 费劲 / 2~4 失败 / ≤1 大失败
- AI 的一切状态修改都是"建议"，程序校验后才生效（拒绝越权改属性/改名）
