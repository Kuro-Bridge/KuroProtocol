# 连接生命周期（对端视角）

> 本文是外部协议端实现 kurobridge-ws 客户端的连接语义依据：拓扑、连接建立、握手、版本协商、
> 能力协商、鉴权、心跳、关闭码与重连、安全基线。现行协议版本 **`1.0.0`**（WS 子协议
> `WS_SUBPROTOCOL = "kurobridge-ws.v1"`）。帧名与字段以本仓 `src/` 的 zod schema 为 SSOT，
> 本文与 schema 冲突时以 schema 为准并回改本文。帧目录见[帧格式与帧目录](frames.md)。

## 角色与拓扑

- **kurobridge 永远是 WS 服务端**，协议端（你）是 WS 客户端，**主动连入**。不存在反向连接。
- 服务端支持多个对端并存：每个已握手对端都会收到全部游戏侧事件（按频道 fan-out）。但**一个
  逻辑协议端只保持一条连接**——同一逻辑端开两条连接会导致平台消息重复广播进游戏。
- 服务端监听地址/端口由 MC 服主在配置里声明（`plugins/kurobridge/config.json` 的 `ws` 段）：
  external 部署**必须配置固定端口**（`ws.port`），否则服务端用动态端口（对端无从连入）；
  `ws.host` 可选（如 `127.0.0.1` = 只听本机，适合服务端与协议端同机的隧道部署）。

## 连接建立与子协议

- URL：`ws://<host>:<port>`（路径不校验，建议用根路径 `/`）。
- **必须携带子协议头** `Sec-WebSocket-Protocol: kurobridge-ws.v1`（`WS_SUBPROTOCOL`）——缺失或
  不匹配时服务端在 HTTP 升级阶段直接拒绝（HTTP 400），不会进入协议层。
- 升级成功后立刻进入握手期：**10 秒内必须发出合法 `hello`**，否则服务端以 `close 1002`
  （`"hello timeout"`）关闭连接。

## 握手时序

```text
对端                                服务端
 │  WS 升级（子协议 kurobridge-ws.v1）   │
 │ ─────────────────────────────────► │
 │  hello（请求，id 必填）             │  10s 内必须发出
 │ ─────────────────────────────────► │
 │  hello_ack（响应，同 id）           │  或关连接（见下）
 │ ◄───────────────────────────────── │
```

### hello body 字段表

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `peerId` | `string`（非空） | 是 | 对端实例唯一标识（日志辨识用；建议含实例名/进程 id，重启后可变） |
| `platform` | `string`（非空） | 是 | 平台名（如 `qq`、`napukettoqq`） |
| `version` | `string`（非空） | 是 | 对端自身实现版本（如 `1.0.0`） |
| `protocolVersion` | `string` | 是 | 对端实现的协议版本，**必须**形如 `主.次.补丁`（`^\d+\.\d+\.\d+$`），如 `"1.0.0"` |
| `token` | `string`（非空） | 否 | 鉴权 token（1.0.0 起禁止传空串 `""`；缺省请省略键）。服务端配置非空 token 时必带且匹配 |
| `client` | `string`（非空） | 否 | 对端自报身份串（1.0.0 起禁止传空串 `""`），建议 `名称/版本` 形如 `napukettoqq/1.0`；服务端仅用于连接日志辨识，不做任何行为分支 |
| `capabilities` | `string[]` | 否 | 1.0.0 新增：对端支持的可选能力标识列表（每项须匹配 `^[a-z][a-z0-9_]*$`，最多 64 项；省略等价 `[]`） |

### hello_ack body 字段表

| 分支 | 字段 | 说明 |
|---|---|---|
| `ok: true` | `ok: true`、`serverId`（非空 `string`）、`version`（服务端程序版本，非空 `string`）、`protocolVersion`（服务端协议版本 `^\d+\.\d+\.\d+$`）、`channelBindings`（非空 `string[]`，空数组合法）、`capabilities?`（`string[]`，最多 64 项） | `channelBindings` 是服务端绑定频道**完整快照**；`capabilities` 为交集协商后的启用能力集（省略等价 `[]`） |
| `ok: false` | `ok: false`、`error`（非空 `string`）、`code?`（`^[A-Z][A-Z0-9_]*$`） | 1.0.0 统一使用 `errorBodySchema`（替代旧版 `reason`），常见 `code` 为 `"PROTOCOL_VERSION_MISMATCH"` 或 `"AUTH_FAILED"`，配合 `close 1002` / `close 1008` |

## 握手 5 步精确校验顺序

服务端收到连接并处理握手帧时，**MUST 严格按以下 5 步顺序校验**（前一步失败即终止，不进入后续步骤）：

1. **传输层帧大小上限与帧类型**：
   - 推荐配置单帧上限 `maxPayload` = **1 MiB**（1,048,576 字节），超限直接 `close 1009`（Message Too Big）。
   - 收到非文本帧（如 Binary 帧）直接 `close 1003`（Unsupported Data）。
2. **10s 握手总时限**：
   - WS 升级完成后即启动 10 秒握手定时器；超时仍未完成合法握手，服务端直接 `close 1002`（不发 `hello_ack`）。
3. **握手前帧门禁与 `hello` 结构校验**：
   - 握手完成前收到任何**非 `hello`** 帧（包括未知帧与未知请求帧）：**直接静默丢弃并记 warn/debug 日志，不得回执 `<type>_result`**（防止未鉴权连接利用未知帧探测服务端内部状态）。
   - 收到 `hello` 但未通过 `helloFrame` schema 校验（例如缺 `id`、`protocolVersion` 非三元组、`token: ""`、`client: ""`、`capabilities` 非 `snake_case` 或超 64 项）：**不回执 `hello_ack`，服务端立即 `close 1002`**。
   - 握手完成后再收到重复 `hello`：忽略并记 warn 日志。
4. **先验主版本兼容（`isProtocolVersionCompatible`）**：
   - 调用 `isProtocolVersionCompatible(hello.protocolVersion, serverProtocolVersion)`（解析 `^\d+\.\d+\.\d+$` 并比较主版本号是否相等）。
   - 主版本不同（如 `0.5.0` 连 `1.0.0`、`2.0.0` 连 `1.0.0`）：服务端先发同 `id` 的 `hello_ack { ok: false, error: "protocol version mismatch: peer=<对端版本>", code: "PROTOCOL_VERSION_MISMATCH" }`，随后 **`close 1002`**。
5. **后验 `token` 鉴权**：
   - 仅当主版本校验通过后才校验 `token`。
   - 若服务端配置了非空 `token`，而 `hello.token` 缺失或值不匹配（建议恒定时间比较）：服务端先发同 `id` 的 `hello_ack { ok: false, error: "auth failed", code: "AUTH_FAILED" }`，随后 **`close 1008`**。
   - 若服务端配置的 `token` 为空字符串（缺省），则不鉴权放行（external 部署下服务端会打 WARN 提示配置 token）。

### 握手失败的权威信号与尽力而为诊断

- **`close 1002` 与 `close 1008` 是权威的「停止重连」信号**，`hello_ack { ok: false }` 仅作为**尽力而为的诊断信息**：
  - 服务端 **SHOULD** 先 flush `hello_ack { ok: false, error, code }` 文本帧，再紧接着发送 WS close 帧（`1002` / `1008`）。
  - 客户端 **MUST NOT** 因未收到 `hello_ack` 而死等；只要观察到服务端以 `1002` 或 `1008` 关闭连接，就必须立即停止自动重连并告警（若有先前收到的 `hello_ack`，可记录其 `error` 与 `code` 辅助排查）。

## 握手能力协商（`capabilities`）

1.0.0 起，双方通过 `hello.capabilities` 与 `hello_ack.capabilities` 进行**交集型能力协商**：

- **能力标识格式**：`capabilitySchema` 约束为全小写 `snake_case`（`^[a-z][a-z0-9_]*$`），`capabilitiesSchema` 上限 64 项。
- **协商流程**：
  1. 客户端在 `hello.capabilities` 中宣告自身支持的全部能力（如 `["command_streaming"]`）。
  2. 服务端计算交集 `negotiated = clientCaps ∩ serverCaps`，写入 `hello_ack.capabilities` 返回。
  3. 客户端收到 `hello_ack` 后**防御性地再做一次交集**（`negotiated ∩ localSupportedCaps`），仅启用双方均确认的能力。
- **省略与去重**：
  - 任一端省略 `capabilities` 字段（注意：缺省必须省略键，不得传 `null`）等价于空集 `[]`，交集结果为空（即不启用任何可选能力）。
  - 发送方 **SHOULD** 对数组去重；接收方 **MUST** 按集合语义去重处理。
- **前向兼容**：遇到自己不认识但符合 `snake_case` 正则的未知能力标识时，**MUST 静默忽略**（不报错、不拒绝握手）。
- **初始登记能力（`KNOWN_CAPABILITIES`）**：
  - `"command_streaming"`（`KNOWN_CAPABILITIES.COMMAND_STREAMING`）：支持 `command_result` 长输出按同请求 `id` 分段流式回传（状态机见[帧目录](frames.md)）。仅当双方交集包含 `"command_streaming"` 时，服务端才可发送带 `chunkIndex`/`isFinal` 的分段 `command_result`。

## `channelBindings` 快照语义

- `hello_ack.channelBindings` = 握手时刻的绑定列表（**完整列表**，非增量；空数组合法）。
- 服务端配置变更（热重载）后，向全部已握手对端推 `bindings_updated` 事件——收到后以帧内列表为准刷新本地认知。
- 也可以随时发 `query { kind: "bindings" }` 拉取实时快照（见[帧目录](frames.md)）。

## 心跳与空闲检测

- 服务端空闲阈值**缺省 30s**：**任何入帧**（含 `ping`、业务帧，甚至非法帧）都会重置计时；30s 无任何帧 → 服务端判定对端失联，**`close 1001`**（`"idle timeout"`）。
- **对端保活建议**：周期发 `ping`（建议 5–15s，务必小于服务端空闲阈值）；服务端以同 `id` 的 `pong` 应答（`body.timestamp` 原样回显，可测往返延迟，服务端不做超时判定）。
- 服务端关服时先广播 `server_stop`（如能力/实现支持），再向已握手对端发 **`close 1001`**（`"server shutdown"`）——收到后按下节重连。

## 断线与重连

| 关闭场景 | close code | 对端正确行为 |
|---|---|---|
| 版本不兼容 / `hello` 非法 / `hello` 超时 | **1002** | **停止重连**——版本或握手帧错误不会自愈；应告警并等待对端/服务端升级或修正 |
| 鉴权失败 | **1008** | **停止重连**——token 错误不会自愈；应告警并等待配置修正 |
| 帧过大（> 1 MiB） / 非文本帧 | **1009** / **1003** | 检查发帧实现，避免无意义死循环重连 |
| 服务端空闲超时 / 主动关服 | **1001** | 指数退避重连 |
| 网络错误（未完成握手 / 1006 等） | — | 指数退避重连 |

- **退避建议**：1s 起步，每次 ×2，封顶 30s，加随机抖动（±20%）防惊群。
- **反模式点名**：
  - 固定短间隔（如 200ms）盲目重连——服务端重启窗口内形成重连风暴；
  - 收到 `1002` / `1008` 后仍继续重连——拒绝原因不会消失，只会刷日志；
  - 无上限无限重连且不告警——长期故障无人知晓。
- 建议：重连成功（重新握手 ok）后重置退避；连续 N 次（如 10 次）失败后放弃并告警，交由人工/上层调度恢复。

## 安全基线

- **token 必配**（强烈建议）：external 部署暴露面大于本机内嵌形态；服务端配置了 `ws` 段但 token 为空会打 WARN。token 是静态凭据：泄露需两端同步更换（服务端改配置重启 + 对端更新）。
- **明文 WS 仅限可信网络**：本协议不做 TLS/wss（明文帧可被链路窃听/篡改）。跨公网部署必须走隧道——推荐反代 TLS 终结（nginx/caddy 的 wss→ws），或 wireguard/ssh 隧道。
- 服务端 `ws.host` 支持 `127.0.0.1` 只听本机——协议端与服务端同机部署时**应当**这样配，配合隧道/反代对外暴露。
- 端口选择避开 MC 服务端口（25565）与 RCON（25575）等。
