# 金样本契约（fixtures）

> **物理契约**：`fixtures/` 下的 `v<版本>/` 目录是 KuroBridge 生态实现阵营的跨仓一致性样本——
> 消费方按版本目录整目录消费（npm 包自带全目录，或跨仓拷贝进各自测试资源）；TS 侧由
> `tests/fixtures.test.ts` 做一致性门禁（正样本必须被 zod parse 通过、拒绝样本必须被拒）。
> 格式变更属协议仓结构性变更，须同步更新本文件与所有消费方。

## 目录结构

```text
fixtures/
├── v0.4/              历史只读夹具（0.4.x 冻结，严禁修改）
├── v0.5/              历史只读夹具（0.5.x 冻结，严禁修改）
└── v1.0/              现行 1.0.0 金样本集（25 份）
    ├── SHA256SUMS     全部夹具的 sha256 清单（份数 = 本文件行数；相对本目录路径，内容校验锚点，格式兼容 sha256sum -c）
    ├── handshake/     握手链路：成功（含 capabilities 协商）/ 版本协商拒绝 / token 鉴权拒绝
    ├── frames/        业务帧：chat 双向、游戏与扩展事件、生命周期、心跳、bindings_updated、command 单帧/流式分段/EOF/中途异常/forbidden、query 强类型往返与错误体
    └── tolerance/     两段式解析与容忍：wire 骨架拒绝 / 未知帧三分支 / 未知字段剥离 / 非法 body 静默丢弃 vs 已知请求 INVALID_PARAMS
```

每份 JSON = 一个场景。目录只随协议版本新增（`fixtures/` 下开新的 `v<major>.<minor>` 目录），**已发布或历史版本目录（`fixtures/v0.4/`、`fixtures/v0.5/`）内的夹具绝对只读、不得修改**。版本目录名由包 `version` 推导（`1.0.0` → `v1.0`，取 `major.minor`；`scripts/verify-fixtures.ts` 据此把「包版本 ↔ 目录」锚进机器，错位即红）。

## 字段格式

```json
{
    "name": "handshake-hello-success",
    "note": "场景说明（人类阅读）",
    "source": "出处（模块 / 测试用例 / 规格文档章节）",
    "frames": [
        {
            "dir": "peer->server",
            "frame": { "header": { "type": "hello", "id": "<uuid>" }, "body": {} }
        }
    ],
    "expect": {
        "schema": "accept",
        "reject": { "stage": "wire" },
        "behavior": { "reply": "frames[1]", "close": { "code": 1002, "reason": "..." } }
    }
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | 是 | kebab-case 场景名，仓内唯一 |
| `note` | 是 | 场景语义说明 |
| `source` | 是 | 样本出处（模块、用例名或文档章节），保证可溯源 |
| `frames[].dir` | 是 | `"peer->server"`（对端→服务端，用 `wsInboundFrame` 校验）或 `"server->peer"`（服务端→对端，用 `wsOutboundFrame`） |
| `frames[].frame` | 是 | 线格式帧原样（`{header, body}`，未摊平） |
| `expect.schema` | 是 | `"accept"`：每帧按方向 schema 解析必须通过；`"reject"`：见 `reject.stage` |
| `expect.reject.stage` | reject 时必填 | `"wire"`：每帧连 `wireFrameSchema` 骨架都必须拒绝（type 违反 snake_case、id 非 UUID、缺 header 等）；`"dispatch"`：每帧过 wire 骨架、但方向 schema 拒绝（两段式解析第二段：未知 type、已知 type 但 body 非法、事件帧带 id 等） |
| `expect.behavior` | 是 | 行为契约**注记**（非 zod 可验，供消费方测试实现）：`reply` = 期望回执帧（`"frames[N]"` 引用本文件第 N 帧，或 `null`）；`close` = 期望关闭行为（`{code, reason}` 或 `null`）。形状与引用经 `validateFixture` 校验（本仓 ADR-002，见[决策档案](../architecture/decisions.md)） |

## 约定

- **reject 样本要求每一帧命中同一拒绝阶段**；混合场景（如先骨架合法帧、后骨架非法帧，或「被拒请求 + 合法回执帧」）拆成多份文件。
- `behavior.reply` 引用的回执帧本身也放在 `frames` 里（`dir` 按其方向），这样回执内容同样被
  schema 门禁覆盖。
- 事件帧不带 `id`、请求/响应帧必带 UUID `id`——这是被校验的契约本身，不是夹具的装饰。

## 维护（四件套同改的一环）

- 协议任何变更 = `src/` schema + `docs/protocol/` 规格文档 + `fixtures/` + `docs/protocol/versioning.md`
  同批落地（AGENTS.md 硬性约束）。
- **新增夹具四步**：加 JSON 金样本 → 重算 `SHA256SUMS` → 在 `tests/fixtures.test.ts` 登记
  import 与注册表条目 → 跑校验命令确认。**无需改任何份数字**——份数真相 = `SHA256SUMS`
  行数 = 注册表长度，由校验命令机器比对。
- `SHA256SUMS` 格式要求：`<64位小写sha256><两个空格><相对路径正斜杠>`，按相对路径字典序排列、LF 换行，例如在版本目录下执行：
  `cd fixtures/v1.0 && sha256sum frames/*.json handshake/*.json tolerance/*.json > SHA256SUMS`
- 校验命令两条：仓内 `pnpm verify:fixtures`（三方一致：fixtures 目录 ↔ `SHA256SUMS` ↔
  `tests/fixtures.test.ts` 注册表，另加逐文件 sha256 实算）；包内 `npx kuro-bridge-verify-fixtures`
  （两方：目录 ↔ `SHA256SUMS` + 实算，本仓 ADR-003）。
- TS 门禁 `tests/fixtures.test.ts` 以**静态 import** 逐份消费（保持 `src/` 零 Node API）。
- 消费方按包内版本目录（`fixtures/` 下的 `v<major>.<minor>/`）消费并以 `SHA256SUMS` 校验
  （bin 命令或测试内嵌 `validateFixture`）；跨仓手拷时在测试资源旁留 pin 记录（来源 + 版本 +
  日期）。
