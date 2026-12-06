<div align="center">

<img src=".github/assets/wordmark.svg" alt="KuroBridge Protocol" width="560">

**kurobridge-ws 线协议的唯一契约源**

<small>zod schema SSOT + 对端规格书 + 25 份金样本，装包即得</small>

<p>
  <img src="https://img.shields.io/badge/协议-1.0.0-0969DA?style=flat" alt="协议：1.0.0">
  &emsp;
  <img src="https://img.shields.io/npm/v/@kuro-bridge/protocol?style=flat" alt="npm：@kuro-bridge/protocol">
  &emsp;
  <img src="https://img.shields.io/badge/子协议-kurobridge--ws.v1-3E7C7C?style=flat" alt="子协议：kurobridge-ws.v1">
  &emsp;
  <img src="https://img.shields.io/badge/帧面-入站%205%20·%20出站%2017-57606A?style=flat" alt="帧面：入站 5 · 出站 17">
  &emsp;
  <img src="https://img.shields.io/badge/许可-MIT-6E7781?style=flat" alt="许可：MIT">
</p>

<p>
  <a href="#契约构成">契约构成</a> ·
  <a href="#帧目录">帧目录</a> ·
  <a href="#金样本与三方校验">金样本与三方校验</a> ·
  <a href="#工作流">工作流</a> ·
  <a href="#english">English</a>
</p>

</div>

---

## 生态定位

```text
KuroBridge 生态（协议视角）
│
├─ 协议契约 SSOT · KuroProtocol（← 本仓，独立仓）
│    kurobridge-ws v1.0.0：zod schema + 对端规格书 + 25 份金样本
│    全部实现经 npm 依赖 @kuro-bridge/protocol ^1.0.0 消费
│
├─ MC 侧 · WS 服务端（对端主动连入，服务端不回连）
│    ├─ KuroAdapter · 全量线：Paper JAR + 内嵌 Node 业务核心
│    └─ KuroAdapter-Pure · 纯净线：纯 Java Paper 插件
│
└─ 聊天侧 · WS 客户端（连入上述服务端）
     ├─ Adapter-koishi · 官方对端：koishi-plugin-kurobridge（Koishi v4 插件）
     └─ napukettoqq 等第三方对端
```

所有实现阵营——全量线、纯净线与第三方对端——以本仓为契约源：**帧名与字段以 `src/` 的 zod schema 为唯一可编辑来源**，规格书与金样本是它的投影，不是并列真相。

## 契约构成

| 构件 | 位置 | 角色 |
| :--- | :--- | :--- |
| **Schema** | `src/` | zod schema 全集（线格式骨架 + WS / IPC 帧定义 + 错误码与能力原语），帧名与字段的 SSOT |
| **规格书** | [`docs/protocol/`](docs/README.md) | 跨仓对端接入规格：连接生命周期（lifecycle）、帧目录（frames）、IPC 内部通道（ipc）、版本模型（versioning） |
| **金样本** | `fixtures/v1.0/` | 25 份 1.0.0 行为样本 + `SHA256SUMS`，随 npm 包分发的物理契约（格式见 [`docs/protocol/fixtures.md`](docs/protocol/fixtures.md)；`v0.4/`、`v0.5/` 历史只读） |
| **沿革** | [`docs/protocol/versioning.md`](docs/protocol/versioning.md) | 协议 0.1 → 1.0.0 简史、0.5.0 → 1.0.0 Breaking 迁移表与 bump 规则 |
| **决策** | [`docs/architecture/decisions.md`](docs/architecture/decisions.md) | ADR-001~005 结论（SSOT 收口、校验器导出、金样本分发、OIDC 发布流水线、1.0.0 正式定稿） |

版本协商与兼容：`hello` 期校验 `protocolVersion` 主版本一致即兼容（`isProtocolVersionCompatible`，`1.0.0` 与 `1.1.0` 互相兼容；`0.5.0` 或 `2.0.0` 握手期返回 `PROTOCOL_VERSION_MISMATCH` 并 `close 1002`）；支持 `capabilities` 交集协商与开放式 `ERROR_CODES` 结构化错误体。

## 帧目录

对端 → 服务端（`wsInboundFrame`，5 种）：

| 帧 | 用途 | 要点 |
| :--- | :--- | :--- |
| `hello` | 握手 | `peerId` / `platform` / `version` / `protocolVersion` / `token?` / `client?` / `capabilities?`（`token`/`client` 禁空串） |
| `ping` | 心跳 | 应用层保活；服务端空闲阈值 30s |
| `chat` | 平台 → 游戏聊天 | 命中服务端绑定频道才广播 |
| `command` | 群指令 → 服务器命令 | 管理员判定在 MC 侧 |
| `query` | 查询 | `status`、`bindings` 或 `players` |

服务端 → 对端（`wsOutboundFrame`，17 种）：

| 帧 | 用途 | 要点 |
| :--- | :--- | :--- |
| `hello_ack` | 握手应答 | ok 携带 `channelBindings` 与交集协商后 `capabilities?`；失败体 `error` + `code?`（版本不符 close 1002，token 不符 close 1008） |
| `pong` | 心跳应答 | 回应 `ping` |
| `chat` | 游戏 → 平台聊天 | 按绑定频道 fan-out；支持 `playerUuid?` 与统一事件信封 `[ENV]`（`serverId?` / `serverName?` / `timestamp?`） |
| `join` | 玩家进服 | `channel` + `playerName` + `playerUuid?` + `[ENV]` |
| `leave` | 玩家退服 | `channel` + `playerName` + `playerUuid?` + `[ENV]` |
| `death` | 玩家死亡 | `channel` + `playerName`（1.0.0 对齐）+ `playerUuid?` + 可空 `message` + `[ENV]` |
| `advancement` | 玩家达成进度 | `channel` + `playerName` + `playerUuid?` + `advancementKey` + `title` + `frameType?` + `[ENV]` |
| `kick` | 玩家被踢出 | `channel` + `playerName` + `playerUuid?` + 可空 `reason` + `operator?` + `[ENV]` |
| `ban` | 玩家被封禁 | `channel` + `playerName` + `playerUuid?` + 可空 `reason` + `operator?` + `[ENV]` |
| `broadcast` | 系统/插件广播 | `channel` + `content` + `source?` + `level?` + `[ENV]` |
| `server_switch` | 代理端跨服切换 | `channel` + `playerName` + `playerUuid?` + `fromServer` + `toServer` + `[ENV]` |
| `status` | 状态快照 | `tps` / `onlinePlayers` / `uptimeSeconds` + `players?` + `[ENV]`，无 `channel` |
| `server_start` | 服务器启动就绪 | 全服生命周期事件（无 `channel`），`[ENV]` |
| `server_stop` | 服务器即将关闭 | 全服生命周期事件（无 `channel`），`[ENV]` |
| `bindings_updated` | 绑定变更 | 携带完整列表（非增量）+ `[ENV]` |
| `command_result` | 指令结果 | 与请求同 `id`；支持单帧、流式分段（`command_streaming` 能力协商）与 `error` + `code?` |
| `query_result` | 查询结果 | 与请求同 `id`；ok 分支按 `kind` 判别联合体约束 `data`，失败体 `error` + `code?` |

> IPC 帧（`src/messages/ipc.ts`，12 帧）属主仓 Java 薄壳 ↔ Node 子进程专用通道，纯净线与 WS 对端不消费。

## 金样本与三方校验

`fixtures/v1.0/` 随 npm 包分发——**装包即得，消费方无需跨仓手拷**（份数以 `SHA256SUMS` 行数为准，勿硬编码）：

| 子目录 | 份数 | 覆盖 |
| :--- | :--- | :--- |
| `handshake/` | 3 | 握手成功（含 `capabilities` 交集协商）；版本不符 `PROTOCOL_VERSION_MISMATCH` + close 1002；token 不符 `AUTH_FAILED` + close 1008 |
| `frames/` | 15 | `chat` 双向、游戏与扩展事件（含 `playerUuid` 与 `[ENV]`）、生命周期、心跳、绑定更新、`command` 单帧/分段/EOF 尾帧/中途异常/`FORBIDDEN`、强类型 `query` 往返与 `UNAVAILABLE`/`INVALID_PARAMS` |
| `tolerance/` | 7 | wire 骨架拒绝、已知体未知字段剥离、非法 body 静默丢弃 vs 已知请求 `INVALID_PARAMS`、未知 event / request（`UNKNOWN_FRAME_TYPE`）/ result 防乒乓三分支 |

三条校验路径，层层独立：

| 路径 | 方式 | 场景 |
| :--- | :--- | :--- |
| 包内两方校验 | `npx kuro-bridge-verify-fixtures` | 任何消费方装包即验：目录 ↔ `SHA256SUMS` + sha256 实算（bin 以 TS 源码分发，需 Node ≥ 22.18） |
| 程序化消费 | `import { validateFixture } from "@kuro-bridge/protocol"` | 测试与工具内嵌校验（ADR-002 纯函数校验器） |
| 仓内门禁 | `pnpm gate` | 本仓提交前唯一权威门禁（含夹具三方一致 + 版本锚 + 文档死链） |

消费方：KuroProtocol 自身测试、KuroAdapter `golden.fixtures.test.ts`、KuroAdapter-Pure `FixtureConformanceTest`、kurobridge 插件 `golden.fixtures.test.ts`——**任何一方与金样本漂移，对应仓测试立即变红**。

## 工作流

```bash
pnpm install        # mise 提供 Node 26
pnpm check          # biome check + tsc --noEmit（含 scripts/ 独立 tsconfig）
pnpm fix            # biome 自动修复 + tsc
pnpm test           # vitest run（含夹具一致性门禁）
pnpm build          # tsdown 双格式构建（dist/index.mjs + dist/index.cjs，ADR-001）
pnpm gate           # 提交前唯一权威门禁：check + test + build + 夹具三方一致 + 版本锚 + 死链检查
```

## 硬性规则

> [!CAUTION]
> **四件套同改**：任何协议变更 = 一次提交同时改齐 ① `src/` schema ② `docs/protocol/` 规格文档 ③ `fixtures/` 金样本 ④ `docs/protocol/versioning.md`。缺一即门禁红。

> [!CAUTION]
> **`src/` 零 Node API**：协议包必须在任意 JS 运行时可用；包版本 ≡ 协议版本，发布只能从本仓出、
> 且只经 `.github/workflows/release.yml`（OIDC 可信发布 + `release` environment 审批，无长期
> token；操作手册见 [`docs/guides/release.md`](docs/guides/release.md)）。完整约束见 [AGENTS.md](AGENTS.md)。

## 发布状态

- **现行**：`@kuro-bridge/protocol@1.0.0`（2026-12-06 `1.0.0` 协议定稿、待经 OIDC 流水线上架；前序版本 `0.5.0`、`0.4.1`、`0.4.0` 见[版本简史](docs/protocol/versioning.md)）。
- **发布线**：`.github/workflows/release.yml`——push main 的提交若携带未上架版本，经 `prepare`
  门禁与发布件终验后停在 `release` environment 审批，批准后由 OIDC 上架并自动打 tag；仓内不存
  任何 npm token。细节见[发布手册](docs/guides/release.md)。
- **旧线**：`0.1.0`（2026-09-15 拆仓前夜自主仓 `bridge/protocol` 误发：包版本与内嵌协议版本错位、exports 缺 require）已 deprecate。
- 背景与事故记录见 [`docs/architecture/decisions.md`](docs/architecture/decisions.md) ADR-001。

## 来源

2026-09-15 自主仓 KuroAdapter（commit `59d3be7`）`bridge/protocol/` 平移拆分，canonical 远端 `Kuro-Bridge/KuroProtocol`。

---

## English

KuroProtocol is the single source of truth for the `kurobridge-ws` wire protocol (v1.0.0): zod schemas (authoritative), the cross-repo peer specification, and 25 golden fixtures (`fixtures/v1.0/`) shipped inside the npm package `@kuro-bridge/protocol` (package version = protocol version). All KuroBridge implementations — the full-line KuroAdapter, the pure-Java KuroAdapter-Pure, and the Koishi / third-party peers — consume this package and fail their tests on any drift.

```bash
pnpm install && pnpm gate
```

*Released under the [MIT License](./LICENSE).*
