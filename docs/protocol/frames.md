# 帧格式与帧目录

> 帧名与字段以本仓 `src/` 的 zod schema 为 SSOT（`src/frame.ts` 骨架与公共原语、`src/messages/ws.ts`
> 逐帧定义）；本文与 schema 冲突时以 schema 为准并回改本文。连接/握手语义见
> [连接生命周期](lifecycle.md)，IPC 内部通道见 [IPC 内部通道](ipc.md)。

## 线格式与硬性编码契约

单条 WS **文本帧** = 一行 JSON（UTF-8），与 IPC 共用（决策 D-04）：

```json
{"header": {"type": "<帧名>", "id": "<UUID>"}, "body": {}}
```

| 规则 | 说明 |
|---|---|
| 帧名 `type` | 全小写 `snake_case`（`^[a-z][a-z0-9_]*$`） |
| **请求/响应帧**（成对） | `header.id` **必填**，合法 UUID；响应复用请求的 `id` 做关联 |
| **事件帧**（单向） | **无 `header.id`**；携带 `id` 会被 `eventFrameSchema`（`strictObject` header）严格拒绝（尽早暴露方向用错） |
| `1.x` `header` 冻结 | 1.x 全系列 `header` 仅包含 `{ type, id? }`（见[版本模型](versioning.md)），一切新增字段必须放入 `body` |
| **可选字段缺省禁 `null`** | **所有可选字段缺省时 MUST 省略键，严禁序列化为 `null`**（Java Jackson 须配 `@JsonInclude(NON_NULL)`，C++ `nlohmann::json` 勿写入 `nullptr`，Kotlin `kotlinx.serialization` 勿将缺省可选字段显式输出 `null`）；`zod` `optional()` 不接受 `null` |
| 未知字段剥离 | 服务端与对端对已知帧 `body` 应做非严格解析：**多余未知字段会被剥离而不报错**（前向兼容未来 1.x 新增字段） |

### 公共原语

- **`timestamp`（`timestampSchema`）**：UTC 毫秒时间戳，非负安全整数（`z.number().int().nonnegative()`）。跨语言侧应以 64 位有符号整数（`int64` / Java `long` / C++ `int64_t`）承载，且值不得超过 IEEE-754 安全整数上限 `2^53 - 1`（`9007199254740991`）。
- **`playerUuid`（`playerUuidSchema`）**：玩家唯一标识，1..64 位可打印非空白 ASCII（`^[\x21-\x7E]{1,64}$`），兼容在线 UUIDv4、离线 UUIDv3、无连字符 UUID、Floodgate UUID 与基岩版 XUID。
- **`[ENV]` 统一事件信封（`eventEnvelopeFields`）**：1.0.0 起**全部 13 个出站事件**均支持可选携带：
  - `serverId?`（非空 `string`）：服务端实例标识（多服聚合与去重用）
  - `serverName?`（非空 `string`）：代理端场景下的子服名（多服分服展示用）
  - `timestamp?`（`timestampSchema`）：事件发生 UTC 毫秒时间戳

`id` 规则总览：`hello` / `ping` / `command` / `query` 是入站请求（`id` 必填）；`hello_ack` / `pong` /
`command_result` / `query_result` 是出站响应（同 `id` 回）；其余为事件（无 `id`）。

## 结构化错误模型（`ERROR_CODES` & `errorBodySchema`）

1.0.0 起，所有请求-响应的失败分支（`hello_ack`、`command_result`、`query_result`、未知请求回执 `<type>_result` 及 IPC 侧结果帧）统一采用 `errorBodySchema`：

```json
{ "ok": false, "error": "<非空可读描述>", "code": "<可选 UPPER_SNAKE_CASE 错误码>" }
```

- `error`：非空 `string`（必填，人类可读诊断信息）。
- `code`：可选 `errorCodeSchema`（`^[A-Z][A-Z0-9_]*$`）。消费方应优先按 `code` 分支、缺失时回退文本/默认处置。

### 初始标准错误码表（`ERROR_CODES`，8 个）

| 错误码 | 典型触发场景 |
|---|---|
| `PROTOCOL_VERSION_MISMATCH` | `hello.protocolVersion` 主版本与服务端不兼容（配 `close 1002`） |
| `AUTH_FAILED` | `hello.token` 缺失或与服务端配置不匹配（配 `close 1008`） |
| `UNKNOWN_FRAME_TYPE` | 已握手连接收到未知请求帧（回 `<type>_result`） |
| `INVALID_PARAMS` | 已握手连接收到非 `hello` 且含合法 UUID `id` 的已知请求帧，但 `body` 校验失败（如未知 `query.kind`） |
| `FORBIDDEN` | `command` 请求的 `(source.channel, source.userId)` 未命中服务端管理员配置 |
| `TIMEOUT` | 服务端执行命令或下游操作超时 |
| `UNAVAILABLE` | 目标状态或服务暂不可用（如尚无 `status` 快照缓存、handler 未注册） |
| `INTERNAL_ERROR` | 服务端内部异常或分段命令流中途异常中止 |

**开放式演进规则**：`ERROR_CODES` 为初始标准码集而**非封闭集合**（`errorCodeSchema` 接受任意符合 `^[A-Z][A-Z0-9_]*$` 的大写蛇形码）。1.x 小版本或实现方扩展出未认识的错误码时，消费方**不得**在反序列化层拒绝该错误帧，而应将其视为通用失败并展示 `error` 文本。

## 帧目录：对端 → 服务端（`wsInboundFrame`，5 帧）

`WS_INBOUND_TYPES = ["hello", "ping", "chat", "command", "query"]`

| 帧 | 类型 | `body` 字段 | 说明 |
|---|---|---|---|
| `hello` | 请求（`id`） | 见[lifecycle 字段表](lifecycle.md) | 握手（必须首帧；支持可选 `token` / `client` / `capabilities`） |
| `ping` | 请求（`id`） | `timestamp`: `timestampSchema` | 心跳；响应同 `id` `pong` |
| `chat` | 事件（无 `id`） | `channel`、`sender`、`content`（均非空 `string`） | 平台 → 游戏聊天。`channel` 未绑定进服务端绑定表时被服务端静默丢弃（debug 日志） |
| `command` | 请求（`id`） | `command`（非空 `string`）、`source`: `{ channel, userId }`（均非空 `string`） | 执行服务器命令。`command` **不含前导斜杠**；响应同 `id` `command_result` |
| `query` | 请求（`id`） | `kind`: `"status"` \| `"bindings"` \| `"players"` | 状态/绑定/在线玩家查询；响应同 `id` `query_result` |

### `command` 语义细节

- 管理员判定在**服务端**：`source.channel` + `source.userId` 命中服务端配置 `admins` 才执行；否则同 `id` 回 `command_result { ok: false, error: "forbidden", code: "FORBIDDEN" }`。
- 执行者语义 = 服务器控制台（`say` 等命令以 CONSOLE 名义生效）。
- 长命令可能数秒才回——请求-响应按 `id` 异步关联；服务端 IPC 超时（缺省 10s）回 `{ ok: false, error: "...", code: "TIMEOUT" }`。
- 命令输出行在 `ok` 分支的 `output?: string[]`（无输出时省略键；单个元素明确允许为空串 `""` 以保留命令输出中的空行排版）。

### `command_result` 分段流式状态机规范

当命令输出较长时，服务端可复用同一请求 `id` 分段回传 `command_result`（`wsCommandResultBodySchema`），**消费端与服务端 MUST 遵守以下状态机约束**：

1. **能力准入前提**：仅当双方在握手期协商出 `"command_streaming"`（见[连接生命周期](lifecycle.md)）时，服务端才允许对同一 `id` 发送多帧分段 `command_result`；未协商该能力时，服务端只允许回单帧完整结果或错误帧。
2. **模式互斥**：
   - **单帧模式**：省略 `chunkIndex`、`totalChunks`、`isFinal` 三个字段（`{ ok: true, output? }`）。
   - **分段模式**：`chunkIndex`（0-based 非负整数）与 `isFinal`（布尔）**MUST 成对出现**；`totalChunks`（正整数 `>= 1`）可选。单帧不得只出现其中一个或仅出现 `totalChunks`。
3. **严格连续递增与 `totalChunks` 一致性**：
   - 同 `id` 的分片序号必须严格从 `0` 开始连续递增（`0, 1, 2, ...`）。
   - 若携带 `totalChunks`，全流期间 `totalChunks` 不得变更，且每片必须满足 `chunkIndex < totalChunks` 以及 `isFinal === (chunkIndex === totalChunks - 1)`。
4. **未知 `totalChunks` 与空 EOF 尾帧**：
   - 服务端无法预先获知总片数时可省略 `totalChunks`，连续发送 `chunkIndex: 0, 1, ...`（`isFinal: false`）。
   - 此时允许最后发出一帧省略 `output` 的空 EOF 尾帧以明确收口，例如 `{ ok: true, chunkIndex: 2, isFinal: true }`。
5. **中途异常终结**：
   - 分段流尚未收到 `isFinal: true` 时，若服务端发生异常，可直接发出同 `id` 的错误帧 `{ ok: false, error, code? }`（如 `code: "INTERNAL_ERROR"`）。
   - 消费端收到错误帧后应立即将该命令流终结为失败状态、释放已缓存分片。
6. **终结后冗余帧 / 乱序 / 重复处置**：
   - **正常终结（`isFinal: true`）或错误终结（`ok: false`）后**：同一 `id` 的任何后续冗余帧直接丢弃（warn 日志）。
   - **重复帧**（已接收过的 `chunkIndex`）：直接丢弃，不重复追加输出。
   - **乱序或跳号**（收到 `chunkIndex !== expectedNextIndex`，例如漏片）：立即中止该流并判为失败、释放缓冲。
7. **连接断开与资源保护**：
   - WS 连接断开时，所有未完结的分段流状态立即清零销毁（不跨重连续传）。
   - 推荐消费端为每个进行中的流设置 **30s 流间空闲超时**（连续两片间隔超 30s 判失败并清理）以及**单流缓冲上限**，防止内存无限增长。

### `query` / `query_result` 判别联合体细节

1.0.0 起，`query_result` 的 `ok: true` 分支为按 `kind` 判别的联合体（`queryResultBodySchema`），**`kind` 必填**且与 `data` 形状一一绑定：

- `kind: "status"`：`{ ok: true, kind: "status", data: StatusSnapshot }`（`{ tps, onlinePlayers, uptimeSeconds, players? }`）
- `kind: "bindings"`：`{ ok: true, kind: "bindings", data: string[] }`（非空频道 ID 列表实时快照）
- `kind: "players"`：`{ ok: true, kind: "players", data: string[] }`（非空在线玩家名列表快照）
- 失败分支：`{ ok: false, error: string, code?: string }`（如尚无状态快照时回 `{ ok: false, error: "no status yet", code: "UNAVAILABLE" }`）

## 帧目录：服务端 → 对端（`wsOutboundFrame`，17 帧）

`WS_OUTBOUND_TYPES = ["hello_ack", "pong", "chat", "join", "leave", "death", "advancement", "kick", "ban", "broadcast", "server_switch", "status", "server_start", "server_stop", "bindings_updated", "command_result", "query_result"]`

以下 13 个事件帧中，`[ENV]` 代表 `eventEnvelopeFields`（`serverId?`, `serverName?`, `timestamp?`）：

| 帧 | 类型 | `body` 字段 | 说明 |
|---|---|---|---|
| `hello_ack` | 响应（同 `hello` `id`） | 见[lifecycle](lifecycle.md) | 握手结果（ok 携带身份、`channelBindings` 与协商后 `capabilities?`；失败体 `error` + `code?`） |
| `pong` | 响应（同 `ping` `id`） | `timestamp`: `timestampSchema` | 心跳应答（原样回显 `timestamp`） |
| `chat` | 事件 | `channel`、`playerName`、`playerUuid?`、`content`、`[ENV]` | 游戏 → 平台聊天（玩家在游戏内发言） |
| `join` | 事件 | `channel`、`playerName`、`playerUuid?`、`[ENV]` | 玩家进服 |
| `leave` | 事件 | `channel`、`playerName`、`playerUuid?`、`[ENV]` | 玩家退服 |
| `death` | 事件 | `channel`、`playerName`、`playerUuid?`、`message`（**允许空串**）、`[ENV]` | 玩家死亡；1.0.0 起对齐为 `playerName`（替代旧版 `player`）；`message` 为 `null` 时以空串兜底 |
| `advancement` | 事件 | `channel`、`playerName`、`playerUuid?`、`advancementKey`、`title`、`frameType?`（`"task"` \| `"goal"` \| `"challenge"`）、`[ENV]` | 玩家达成进度/成就（服务端过滤 `recipes/*`；旧版无 display API 时省略 `frameType` 且 `title` 回退键名） |
| `kick` | 事件 | `channel`、`playerName`、`playerUuid?`、`reason`（**允许空串**）、`operator?`、`[ENV]` | 玩家被踢出，与正常主动 `leave` 区分 |
| `ban` | 事件 | `channel`、`playerName`、`playerUuid?`、`reason`（**允许空串**）、`operator?`、`[ENV]` | 玩家被封禁，与正常主动 `leave` 区分 |
| `broadcast` | 事件 | `channel`、`content`、`source?`、`level?`（`"info"` \| `"warn"` \| `"error"`）、`[ENV]` | 受控的系统/插件公告（如 TPS 告警），不破坏 `chat` 仅限玩家源约定 |
| `server_switch` | 事件 | `channel`、`playerName`、`playerUuid?`、`fromServer`、`toServer`、`[ENV]` | 代理端（Velocity / Bungee）玩家跨服切换事件 |
| `status` | 事件 | `tps`（`>= 0`）、`onlinePlayers`（非负整数）、`uptimeSeconds`（非负整数）、`players?`（非空 `string[]`）、`[ENV]` | 服务器状态。**无 `channel`**（全服状态而非频道消息） |
| `server_start` | 事件 | `[ENV]` | 服务器启动就绪通知。**无 `channel`**（全服生命周期事件） |
| `server_stop` | 事件 | `[ENV]` | 服务器即将关闭通知（建议在发 WS `close 1001` 前广播）。**无 `channel`** |
| `bindings_updated` | 事件 | `channelBindings`: 非空 `string[]`、`[ENV]` | 绑定表变更推送——**变更后完整列表**（非增量） |
| `command_result` | 响应（同 `command` `id`） | ok：`{ ok: true, output?, chunkIndex?, totalChunks?, isFinal? }`；error：`{ ok: false, error, code? }` | 命令执行结果（单帧或流式分段状态机见上） |
| `query_result` | 响应（同 `query` `id`） | ok：`{ ok: true, kind, data }`；error：`{ ok: false, error, code? }` | `data` 形状由 `kind` 判别决定（见上） |

**fan-out 语义**：`chat` / `join` / `leave` / `death` / `advancement` / `kick` / `ban` / `broadcast` / `server_switch` 按绑定频道逐频道发**一帧一频道**（`channel` 即本帧所属频道）；`status`、`server_start`、`server_stop`、`bindings_updated` 无 `channel`，面向全体已握手对端广播。

## 两段式解析与未知帧容忍

主版本兼容区间（1.x 对 1.y）要求服务端与对端**永不因未来小版本新增字段或新帧而崩溃断连**。收帧侧执行标准两段式解析（`wireFrameSchema` → 具体方向 schema）：

### 第一段：线格式骨架（`wireFrameSchema`）

- 校验 `{ header: { type, id? }, body: unknown }`：`type` 必须符合 `^[a-z][a-z0-9_]*$`，`id` 若存在必须为合法 UUID。
- 失败 → warn 丢弃、不回执、不断连（但入帧仍重置服务端 30s 空闲计时）。

### 第二段：分发、容忍与参数回执

1. **握手完成前**（服务端）：
   - 仅允许 `hello`（非法 `hello` 直接 `close 1002`）。其它所有帧（无论已知或未知）直接丢弃、**不回执**。
2. **已知 `type`（在 `WS_INBOUND_TYPES` / `WS_OUTBOUND_TYPES` 内）**：
   - `body` 多余未知字段：**剥离并正常放行**。
   - 若具体 schema 校验失败（含事件帧错带 `id`、请求帧缺少 `id`、或 `body` 字段不合法）：
     - **事件帧**或**缺有效 UUID `id` 的帧**：warn 丢弃、不回执、不断连。
     - **非 `hello` 且 `header.id` 为合法 UUID 的已知请求帧**（例如未来 1.1 新增 `query { kind: "worlds" }` 发往 1.0.0 服务端）：服务端 **SHOULD** 回同 `id` 的 `<type>_result` `{ ok: false, error: "...", code: "INVALID_PARAMS" }` 并不断连，避免请求方死等超时。
3. **未知 `type`（不在已知清单内）**：
   - **未知事件帧**（无 `id`）→ 忽略 + debug 日志，不断连。
   - **未知 `<type>_result` 响应帧**（`type` 以 `_result` 结尾）→ 忽略不回执（防乒乓无限循环），不断连。
   - **未知请求帧**（带合法 UUID `id` 且不以 `_result` 结尾）→ 回同 `id` 的 `<type>_result { ok: false, error: "unknown frame type", code: "UNKNOWN_FRAME_TYPE" }`，不断连。

## 完整时序示例（1.0.0）

以下为一次完整的 `1.0.0` 会话（`P→` 对端发出，`S→` 服务端发出；JSON 为便于阅读做了换行美化，**实际线格式为单行文本**）：

```text
# 1. WS 升级：GET ws://mc.example.com:25580，头带 Sec-WebSocket-Protocol: kurobridge-ws.v1
P→ {"header":{"type":"hello","id":"3f9d2c1e-8b4a-4c3e-9a2d-7f1e5b6c8d90"},
    "body":{"peerId":"napuketto-01","platform":"napukettoqq","version":"1.0.0",
            "protocolVersion":"1.0.0","token":"s3cret","client":"napukettoqq/1.0",
            "capabilities":["command_streaming"]}}
S→ {"header":{"type":"hello_ack","id":"3f9d2c1e-8b4a-4c3e-9a2d-7f1e5b6c8d90"},
    "body":{"ok":true,"serverId":"survival-1","version":"1.0.0",
            "protocolVersion":"1.0.0","channelBindings":["114514","1919810"],
            "capabilities":["command_streaming"]}}

# 2. 心跳（周期 5–15s）
P→ {"header":{"type":"ping","id":"a1b2c3d4-1111-4222-8333-444455556666"},
    "body":{"timestamp":1760000000000}}
S→ {"header":{"type":"pong","id":"a1b2c3d4-1111-4222-8333-444455556666"},
    "body":{"timestamp":1760000000000}}

# 3. 游戏 → 平台（含 playerUuid 与统一事件信封 serverId / serverName / timestamp）
S→ {"header":{"type":"chat"},
    "body":{"channel":"114514","playerName":"Steve",
            "playerUuid":"123e4567-e89b-42d3-a456-426614174000",
            "content":"大家好","serverId":"survival-1","serverName":"survival","timestamp":1760000001000}}
S→ {"header":{"type":"join"},
    "body":{"channel":"114514","playerName":"Alex",
            "playerUuid":"069a79f4-44e9-3726-a5be-fca90e38aaf5",
            "serverId":"survival-1","timestamp":1760000002000}}
S→ {"header":{"type":"death"},
    "body":{"channel":"114514","playerName":"Steve","playerUuid":"2535412345678901",
            "message":"Steve fell from a high place","serverId":"survival-1","timestamp":1760000003000}}
S→ {"header":{"type":"status"},
    "body":{"tps":20,"onlinePlayers":2,"uptimeSeconds":3600,"players":["Alex","Steve"],
            "serverId":"survival-1","timestamp":1760000004000}}

# 4. 平台 → 游戏（命中绑定频道才进游戏广播）
P→ {"header":{"type":"chat"},"body":{"channel":"114514","sender":"群友A","content":"你好 MC"}}

# 5. 群指令往返（单帧与分段流式）
P→ {"header":{"type":"command","id":"c0ffee00-0000-4000-8000-000000000001"},
    "body":{"command":"whitelist list","source":{"channel":"114514","userId":"10001"}}}
S→ {"header":{"type":"command_result","id":"c0ffee00-0000-4000-8000-000000000001"},
    "body":{"ok":true,"output":["There are 1 whitelisted player(s): Steve"]}}
# 非管理员同请求 → {"ok":false,"error":"forbidden","code":"FORBIDDEN"}

# 6. 强类型查询往返（query_result ok 分支携带 kind）
P→ {"header":{"type":"query","id":"c0ffee00-0000-4000-8000-000000000002"},"body":{"kind":"bindings"}}
S→ {"header":{"type":"query_result","id":"c0ffee00-0000-4000-8000-000000000002"},
    "body":{"ok":true,"kind":"bindings","data":["114514","1919810"]}}
P→ {"header":{"type":"query","id":"c0ffee00-0000-4000-8000-000000000003"},"body":{"kind":"status"}}
S→ {"header":{"type":"query_result","id":"c0ffee00-0000-4000-8000-000000000003"},
    "body":{"ok":true,"kind":"status",
            "data":{"tps":20,"onlinePlayers":2,"uptimeSeconds":3600,"players":["Alex","Steve"]}}}
P→ {"header":{"type":"query","id":"c0ffee00-0000-4000-8000-000000000004"},"body":{"kind":"players"}}
S→ {"header":{"type":"query_result","id":"c0ffee00-0000-4000-8000-000000000004"},
    "body":{"ok":true,"kind":"players","data":["Alex","Steve"]}}

# 7. 服务端配置热重载 → 绑定变更推送（完整列表）
S→ {"header":{"type":"bindings_updated"},
    "body":{"channelBindings":["114514","1919810","233333"],"serverId":"survival-1","timestamp":1760000100000}}

# 8. 服务端关机
S→ {"header":{"type":"server_stop"},"body":{"serverId":"survival-1","timestamp":1760003600000}}
S→ close(1001, "server shutdown")   → 对端指数退避重连（重连策略见[连接生命周期](lifecycle.md)）
```
