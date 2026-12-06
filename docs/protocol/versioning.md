# 版本模型与 bump 规则

> 版本 SSOT：`src/meta.ts` 的 `PROTOCOL_VERSION`；**包版本 ≡ 协议版本**（`package.json` 的
> `version` 与之恒等，`pnpm verify:version` 机器锚定）。现行 **`1.0.0`**。

## 双层版本模型

- **WS 子协议字符串**（`WS_SUBPROTOCOL` = `"kurobridge-ws.v1"`）：大版本边界。`0.4.x–0.5.x` 属于
  `kurobridge-ws.v1` 的 `0.x` 预发布阶段（依靠 `hello.protocolVersion` 的主版本 `0 !== 1` 与 `1.x`
  隔离，握手期以 `PROTOCOL_VERSION_MISMATCH` + `close 1002` 阻断旧端重连）。
  **自 `1.0.0` 起，任何破坏 `1.x` 向后兼容的变更必须同时 bump 至 `2.0.0` 并升 `WS_SUBPROTOCOL = "kurobridge-ws.v2"`**，在 HTTP 升级握手阶段直接拒绝对端。
- **`hello.protocolVersion`**（语义化三元组 `^\d+\.\d+\.\d+$`）：在同主版本兼容区间内做小版本标识与能力协商（配合 `hello.capabilities` / `hello_ack.capabilities`）。
- **`1.x` `header` 冻结约定**：在整个 `1.x` 主版本系列内，`header` 形状冻结为仅含 `{ type, id? }`；一切新增字段必须放入 `body`（不得扩展 `header`）。

## 兼容判定

**主版本号相同即兼容**（minor/patch 自由浮动）：`1.0.0` 与 `1.1.0` / `1.0.1` 互相兼容；`0.5.0` 或
`2.0.0` 与 `1.0.0` 互不兼容。实现为本仓 `src/meta.ts` 纯函数 `isProtocolVersionCompatible`（解析
`^\d+\.\d+\.\d+$` 三元组比较主版本号；任一侧格式非法即返回 `false`）。不兼容时走标准拒绝路径
（`hello_ack { ok: false, error, code: "PROTOCOL_VERSION_MISMATCH" }` + `close 1002`）。

## bump 粒度规则与先例

| 变更类型 | 粒度 | 说明 / 先例 |
|---|---|---|
| 破坏性线协议变更（改字段名、收紧已有必填/格式、改语义） | **major**（`1.x` → `2.0.0` + `.v2`） | `1.0.0`（收口 `0.x` 历史债务的一次性 Breaking 清理） |
| 向后兼容的功能扩展（新增可选帧、新增 `body` 可选字段、新增 `capability`） | **minor**（`1.0.0` → `1.1.0`） | 0.2.0、0.3.0、0.5.0；若在 `1.x` 为 `query` 新增 `kind` 枚举值，应配套 `capability` 宣告，或让请求方处理服务端返回的 `INVALID_PARAMS` 回退 |
| 仅修复文档/发布件/非线协议元数据、或追加无行为分支的日志元数据 | **patch**（`1.0.0` → `1.0.1`） | 0.2.1、0.3.1、0.4.1 |

**安全网**：两段式解析 + 未知帧容忍（未知请求帧回 `<type>_result { ok: false, error: "unknown frame type", code: "UNKNOWN_FRAME_TYPE" }`、未知事件帧忽略、未知 `_result` 不回执防乒乓）+ 已知帧 `body` 未知字段剥离 + 非 `hello` 且含合法 UUID `id` 的已知请求帧参数非法回 `INVALID_PARAMS`——使服务端与对端在同一主版本内可安全独立演进。

## 0.5.0 → 1.0.0 Breaking 迁移对照表

`1.0.0` 在保持 `WS_SUBPROTOCOL = "kurobridge-ws.v1"` 的前提下，通过主版本 `0 !== 1` 与 `0.x` 隔离，一次性清理了 `0.x` 阶段遗留的命名不一致与非结构化错误/响应设计：

| 变更面 | `0.5.0` 旧契约 | `1.0.0` 新契约 | 迁移动作 |
|---|---|---|---|
| 握手主版本 | `protocolVersion: "0.5.0"`（主版本 `0`） | `protocolVersion: "1.0.0"`（主版本 `1`） | 两端升级后将 `hello.protocolVersion` / `hello_ack.protocolVersion` 切为 `"1.0.0"` |
| `hello` 鉴权与身份串 | `token?: string` / `client?: string`（未限制空串） | `token?: string.min(1)` / `client?: string.min(1)` | 缺省时必须省略键，不得传 `""` 或 `null` |
| `hello` / `hello_ack` 能力协商 | 无 `capabilities` 字段 | 可选 `capabilities?: string[]`（`snake_case`，最多 64 项，交集协商） | 支持分段流式时携带 `["command_streaming"]`，并在收到 `hello_ack` 后做交集判定 |
| `hello_ack` 失败体 | `{ ok: false, reason: string }` | `{ ok: false, error: string, code?: ErrorCode }`（`errorBodySchema`） | 字段 `reason` 改为 `error`，并消费可选 `code`（`PROTOCOL_VERSION_MISMATCH` / `AUTH_FAILED`） |
| 错误体结构 | 仅 `{ ok: false, error: string }` | 统一 `errorBodySchema`：`{ ok: false, error: string, code?: string }` | 优先按 `code`（`ERROR_CODES`）做分支判断，未知 `code` 回退通用失败处理 |
| `death` / `player_death` 玩家名 | 字段名为 `player` | 统一对齐为 `playerName` | WS `death` 与 IPC `player_death` 读写均改用 `playerName` |
| `query_result` 成功体 | `{ ok: true, data: unknown }`（弱类型） | 按 `kind` 判别联合体：`{ ok: true, kind: "status" \| "bindings" \| "players", data }` | 服务端响应必须携带 `kind`，对端按 `(ok, kind)` 收窄 `data` 类型 |
| 玩家标识与统一事件信封 | 仅部分事件含 `serverId` / `serverName`；无 `playerUuid` | 8 个玩家事件与 4 个 IPC 玩家事件支持可选 `playerUuid`；全 13 个 WS 出站事件支持 `serverId?` / `serverName?` / `timestamp?` | 消费方按可选字段读取，缺省省略键禁传 `null` |
| IPC `status` | 仅 `{ tps, onlinePlayers, uptimeSeconds }` | 复用 `statusSnapshotSchema`，支持可选 `players` | Java 侧可随 `status` 上报在线玩家列表（无 `serverId`/`serverName`/`timestamp`） |

## 版本简史

| 协议版本 | 日期 | 阶段 | 内容 | 出处 |
|---|---|---|---|---|
| 0.1.0 | 2026-09-12~13 | 原型 | 首版定稿：双层版本（子协议 `kurobot-ws.v1` + `hello.protocolVersion`，当时协商为精确相等）；单程握手 hello/hello_ack（废除草案的双向 hello）；帧格式 `{header:{type,id?},body}` 与 transform 解析层；WS/IPC 统一 id 规则（事件帧无 id、请求/响应帧 UUID 必填）；ping/pong 心跳；chat 双向（同 type 不同 body） | PROTOTYPE-NOTES、draft-v0.1 |
| 0.2.0 | 2026-09-13 | MVP-1 | channel 体系：chat 双向 body 加 `channel`、游戏事件按绑定频道 fan-out；新增 join / leave / status / bindings_updated（**完整列表**推送）；hello_ack 携带 `channelBindings` 快照。服务端健壮性（行为非帧变更）：hello 10s 超时 close 1002、空闲 30s close 1001 | MVP1-NOTES |
| 0.2.1 | 2026-09-13 | DEBT-2 | **仅 IPC 侧**：ready 帧增可选 `autoRestart`；WS 侧无变化、对端无感 | DEBT2-NOTES |
| 0.3.0 | 2026-09-13 | DEBT-1 | `hello.token` 鉴权（失败 close 1008；校验顺序先版本 1002 后鉴权 1008）；**版本协商改主版本兼容区间**（ADR-026）；command / command_result 请求族（body 带 source，管理员判定在服务端）；query / query_result（kind=status/bindings）；death 事件；未知帧两段式容忍；IPC 侧 config_reload、execute_command_result.output | DEBT1-PROMPT、ADR-026/027 |
| 0.3.1 | 2026-09-13 | MVP-3 | `hello.client` 可选自报身份串（仅日志辨识，无行为分支）；配套 config `ws` 监听段（非帧变更） | ADR-028 |
| （无 bump） | 2026-09-14 | MVP-4 | napuketto CLI 嵌入（ADR-029）——协议 0.3.1 **一字不动**；QR 登录走文件交接，主动放弃 IPC 帧方案（即不做 0.3.2） | MVP4-NOTES |
| **0.4.0** | 2026-09-14 | 改名 | **Breaking（唯一）**：握手子协议 `kurobot-ws.v1` → `kurobridge-ws.v1`、`PROTOCOL_NAME` 同步改名（品牌迁移 KuroBot → KuroBridge，ADR-030）。`.v1` 大版本不变，**帧 schema 形状零变化**；one-name-only——旧名对端握手期直接拒绝，不做双名兼容、不做自动迁移。npm scope 同步 `@kurobot/*` → `@kuro-bridge/*` | ADR-030、RENAME-NOTES |
| （拆仓） | 2026-09-15 | KuroProtocol | 本仓建立：自主仓 `59d3be7` 平移（协议内容零改动），接管协议演进；包 `@kuro-bridge/protocol` 版本对齐 **0.4.0** | 本仓决策档案 ADR-001 |
| **0.4.1** | 2026-10-24 | 发布工程 | 发布件与元数据修复：bin 切 TS 源码分发（Node ≥ 22.18 类型擦除）、补 `repository`（provenance 校验必需）、发布链改 OIDC 可信发布（ADR-004）。**线协议零变更**：schema / 帧目录 / 金样本均不动，`fixtures/v0.4/` 继续有效 | 本仓 ADR-004 |
| **0.5.0** | 2026-12-06 | 协议扩展 | 新增 `server_start` / `server_stop` 生命周期事件、`advancement` / `kick` / `ban` / `broadcast` / `server_switch` 出站事件；`query` 增 `kind="players"`、`status` 增可选 `players`；全出站事件增可选多服标识 `serverId` / `serverName`；`command_result` 支持长输出同 id 分段流式回传（`chunkIndex` / `totalChunks` / `isFinal`）。新建 `fixtures/v0.5/` 金样本目录（19 份） | 本仓 commits `8d0d2e7`、`5537dae`、`874d803` |
| **1.0.0** | 2026-12-06 | 正式定稿 | **1.0.0 正式发布定稿**（保持 `WS_SUBPROTOCOL = "kurobridge-ws.v1"`，依靠主版本 `1 !== 0` 与 `0.x` 隔离）：新增握手能力协商 `capabilities` / `KNOWN_CAPABILITIES`（含 `command_streaming`）；统一结构化错误模型 `ERROR_CODES`（8 项初始标准码，开放式 `UPPER_SNAKE_CASE`）与 `errorBodySchema`（`hello_ack` 失败体 `reason` → `error` + `code?`）；13 个 WS 出站事件统一 `eventEnvelopeFields`（`serverId?` / `serverName?` / `timestamp?`）；8 个 WS 玩家事件与 4 个 IPC 玩家事件增可选 `playerUuid`；`death` / `player_death` 玩家字段对齐 `playerName`；`query_result` ok 分支改为按 `kind` 判别联合体；IPC `status` 复用 `statusSnapshotSchema`；`hello.token`/`client` 禁空串；明确 `1.x` `header` 冻结与非 `hello` 请求校验失败回 `INVALID_PARAMS`。新建 `fixtures/v1.0/` 金样本集（25 份） | 本仓 ADR-005 |

0.1.0 → 0.4.0 的演进发生在主仓 KuroAdapter（出处列的 ADR 编号与阶段册均指主仓台账，见
`src/meta.ts` 版本史注释）；本仓自 0.4.0 起接管协议演进。

## 现行变更流程（四件套同改）

任何协议变更 = 一次提交同时改齐：① `src/` schema ② `docs/protocol/` 规格文档（lifecycle /
frames / ipc 按变更面）③ `fixtures/` 金样本（新版本开新目录，见[金样本契约](fixtures.md)）
④ 本篇（简史加行 + bump 依据）。缺任何一件 = 工作未完成（AGENTS.md 硬性约束）。

语义变更需先在本篇立条目（含出处），再动 schema；协议语义禁止自行发明。
