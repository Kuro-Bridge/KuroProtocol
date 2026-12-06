# 架构总览（@kuro-bridge/protocol）

本包是 `kurobridge-ws` 线协议消息类型的 **zod schema SSOT**：全项目唯一的消息类型来源，
任何文件（含姊妹仓）禁止手写消息类型，必须 `import { ... } from "@kuro-bridge/protocol"`。

## 硬约束

- **零框架依赖**：运行时仅 `zod`，零 Node API（tsconfig `types: []` 强制），任意 JS 运行时
  （含 QuickJS/LSE）可跑。
- **schema 即产物**：类型全部 `z.infer` 推导，无代码生成步骤。
- **消费方运行时验证**：对端数据不可信，一律 `schema.safeParse()`。

## 模块地图

| 模块 | 职责 |
|---|---|
| `src/meta.ts` | 协议名 `kurobridge-ws`、`PROTOCOL_VERSION`（`1.0.0`）、WS 子协议 `kurobridge-ws.v1`、已知能力表 `KNOWN_CAPABILITIES`、主版本兼容判定 `isProtocolVersionCompatible` |
| `src/frame.ts` | 线格式骨架与帧工厂（`wireFrameSchema`、`frameHeaderSchema`、`eventFrameSchema`、`requestFrameSchema`、`encodeFrame`），以及公共原语（`ERROR_CODES`、`errorCodeSchema`、`errorBodySchema`、`timestampSchema`、`playerUuidSchema`、`statusSnapshotSchema`、`resultBodySchema`、`commandResultBodySchema`） |
| `src/messages/ws.ts` | WS 侧全部帧 schema：对端→服务端 5 帧、服务端→对端 17 帧、双向聚合 union（`wsInboundFrame` / `wsOutboundFrame`）、能力协商 schema（`capabilitySchema` / `capabilitiesSchema`）、`queryKindSchema` / `queryResultBodySchema`、`wsCommandResultBodySchema`、已知类型清单 `WS_INBOUND_TYPES` / `WS_OUTBOUND_TYPES` |
| `src/messages/ipc.ts` | IPC 侧 12 个帧 schema（Node→Java 3 帧 + Java→Node 9 帧；Java 薄壳 ↔ Node 子进程内部通道）与双向聚合 union（`ipcNodeInboundFrame` / `ipcJavaInboundFrame`），语义见 [IPC 内部通道](../protocol/ipc.md) |
| `src/fixtures.ts` | 金样本契约校验纯函数 `validateFixture` 与 `fixtureSchema`（元 schema + 四层一致性规则） |
| `src/index.ts` | 聚合导出面（5 个 WS 入站帧 + 17 个 WS 出站帧 + 12 个 IPC 帧 schema 与类型、聚合 union、版本与能力常量、标准错误码与公共原语、fixtures 校验器） |

## 帧层设计

### 线格式与 `1.x` 冻结

单条 WS 文本帧 / 一行 IPC JSON-lines 共用同一结构（决策 D-04）：

```json
{"header": {"type": "hello", "id": "<uuid>"}, "body": {}}
```

- `type` 全小写 `snake_case`（`^[a-z][a-z0-9_]*$`）。
- `1.x` 系列冻结 `header` 仅含 `{ type, id? }`，一切扩展字段置于 `body`。
- 请求/响应帧 `id` 必填（UUID，响应复用请求 `id` 关联）；事件帧无 `id`——携带 `id` 会被
  `eventFrameSchema` 严格拒绝（尽早暴露方向用错）。
- 所有可选字段缺省时**必须省略键、严禁序列化为 `null`**。

### 两段式解析

收帧侧先以通用骨架 `wireFrameSchema`（`{ header: { type, id? }, body: unknown }`）取 `type` 与可选 `id`，再分发到具体方向 schema（ADR-026）。
- `type` 不在 `WS_INBOUND_TYPES` / `WS_OUTBOUND_TYPES` 清单内 → 走未知帧三分支容忍路径（未知事件忽略；已握手后的未知请求回 `<type>_result { ok: false, error, code: "UNKNOWN_FRAME_TYPE" }`；未知 `_result` 不回执防乒乓）。
- `type` 在清单内但具体 schema 校验失败 → 剥离 `body` 未知键后若仍失败，事件帧/缺 `id` 帧 warn 丢弃（`hello` 非法立即 `close 1002`）；非 `hello` 且带合法 UUID `id` 的已知请求帧 SHOULD 回同 `id` `<type>_result { ok: false, error, code: "INVALID_PARAMS" }`。

### 扁平消息 transform

解析成功后 transform 为扁平消息 `{ type, id?, body }`（决策 D-11）：TS 无法对嵌套判别
（`obj.header.type`）收窄，扁平化后消费方可直接 switch/if 收窄。线格式不变，Java/C++/其它语言侧不受影响。

### 帧工厂与聚合

- `eventFrameSchema(type, body)` / `requestFrameSchema(type, body)` 把 `id` 规则编码进 schema：
  事件帧严格拒绝 `id`，请求帧强制 UUID。
- 方向聚合 union（`wsInboundFrame` / `wsOutboundFrame` / `ipcNodeInboundFrame` /
  `ipcJavaInboundFrame`）采用平铺 `z.union([...])`（决策 D-09）：zod 4 不支持嵌套判别路径
  （`z.discriminatedUnion("header.type")` 抛错），每个消息的帧 schema 单独导出，消费方按方向选用。
- 出帧 `encodeFrame`：扁平消息 → 单行 JSON 文本，可直接走 WS 文本帧与 IPC JSON-lines。

### 公共原语、能力协商与结果体

- **结构化错误体**：`errorBodySchema`（`{ ok: false, error, code?: errorCodeSchema }`）与开放式标准错误码表 `ERROR_CODES`（8 项初始标准码），供 `hello_ack`、`command_result`、`query_result`、未知请求回执及 IPC 结果帧共用。
- **能力协商**：`hello` / `hello_ack` 通过 `capabilitiesSchema` 做交集协商，初始登记 `KNOWN_CAPABILITIES.COMMAND_STREAMING`（`"command_streaming"`）。
- **状态快照与玩家标识**：`statusSnapshotSchema`（WS `status`、`query_result(kind="status")` 与 IPC `status` 共用）；`playerUuidSchema`（兼容在线/离线/无连字符/Floodgate UUID 与基岩 XUID）；`timestampSchema`（非负整数毫秒）。
- **结果体**：
  - `resultBodySchema`：`{ ok: true }` 或 `errorBodySchema`（IPC `broadcast_result`）。
  - `commandResultBodySchema`：`{ ok: true, output?: string[] }` 或 `errorBodySchema`（仅 IPC `execute_command_result` 使用）。
  - `wsCommandResultBodySchema`：在 `output` 基础上支持 `chunkIndex` / `totalChunks` / `isFinal` 流式分段与 `errorBodySchema`（WS `command_result` 使用）。
  - `queryResultBodySchema`：按 `ok` 与 `kind` 双层判别联合体绑定 `data` 形状与 `errorBodySchema`（WS `query_result` 使用）。
