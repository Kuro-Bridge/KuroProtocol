# IPC 内部通道（Java 薄壳 ↔ Node 子进程）

> 本文描述 `src/messages/ipc.ts` 定义的帧语义。该通道是主仓 KuroAdapter 全量线专用（Paper
> 插件 Java 薄壳 ↔ 内嵌 Node 业务核心），纯净线（KuroAdapter-Pure）与 WS 对端不消费。

## 通道定位

- 传输：stdin/stdout **JSON-lines**（每行一帧，复用 WS 线格式，决策 D-04）。
- 两端同仓同版发布（lockstep）：**不做未知帧容忍**——未知帧 = 版本错位 bug，保持 warn + 丢弃
  响亮暴露（与 WS 侧的容忍策略相反，后者是对端版本浮动的安全网）。
- 命名对齐：IPC 帧名描述 Bukkit 事件源（`game_chat` / `player_join` / `player_death`），WS 帧
  名是协议事件（`chat` / `join` / `death`）。`channel` 概念只在 Node 侧业务存在，IPC 帧一律不
  携带（Java 零业务）；channel fan-out 是 Node 侧职责。
- **不携带 WS 事件信封字段**：IPC 明确不引入 WS 的 `serverId` / `serverName` / `timestamp`（由 Node 侧按需要附加到 WS 出站事件）；Java 侧无需构造这些字段，若意外传出也会被 `zod` 剥离。
- 事件帧无 `id`、请求/响应帧同 `id` 关联（与 WS 一致）。可选字段缺省时同样**MUST 省略键、禁止输出 `null`**（Java Jackson 须配 `@JsonInclude(NON_NULL)`）。

## Node → Java（3 帧）

| 帧 | 类型 | `body` 字段 | 说明 |
|---|---|---|---|
| `ready` | 事件 | `wsPort`: int（正）、`autoRestart`?: boolean（缺省 true） | WS 服务端已就绪，携带动态端口；`autoRestart` 上报宿主自动重启开关（业务配置 `runtime.autoRestart`，Java 侧缺省按 true 处理） |
| `broadcast` | 请求（`id`） | `channel`、`message`（均非空） | 游戏内广播请求。Java 侧 MVP 只广播不区分频道，`channel` 字段保留给未来按频道渲染 |
| `execute_command` | 请求（`id`） | `command`（非空） | 执行服务器命令请求 |

## Java → Node（9 帧）

| 帧 | 类型 | `body` 字段 | 说明 |
|---|---|---|---|
| `game_chat` | 事件 | `playerName`、`playerUuid?`、`content` | 游戏聊天（Bukkit 事件桥接产生）；1.0.0 新增可选 `playerUuid` |
| `player_join` | 事件 | `playerName`、`playerUuid?` | 玩家进服（`PlayerJoinEvent` 桥接）；1.0.0 新增可选 `playerUuid` |
| `player_quit` | 事件 | `playerName`、`playerUuid?` | 玩家退服（`PlayerQuitEvent` 桥接）；1.0.0 新增可选 `playerUuid` |
| `player_death` | 事件 | `playerName`、`playerUuid?`、`message`（**允许空串**） | 玩家死亡（`PlayerDeathEvent` 桥接）；**1.0.0 Breaking 对齐为 `playerName`**（替代旧版 `player`，与其余玩家事件及 WS `death` 一致），新增可选 `playerUuid`；`message` 为 `deathMessage` 的 plain 序列化，可为 `null` → Java 侧以空串兜底 |
| `status` | 事件 | `tps`（`>= 0`）、`onlinePlayers`（非负整数）、`uptimeSeconds`（非负整数）、`players?`（非空 `string[]`） | 服务器状态（Java 在 join/quit 等时机推送）；1.0.0 直接复用 `statusSnapshotSchema`，支持可选 `players` |
| `shutdown` | 事件 | `reason`（非空） | 关机通知；随后 Java 会关 stdin，stdin EOF 为最终兜底（决策 D-08） |
| `config_reload` | 事件 | 空对象 `{}` | 配置重载通知（`/kurobridge reload` 触发）；无参数——重载后 core 重读全部配置。未知字段会被 `zod` 剥离 |
| `broadcast_result` | 响应（同 `id`） | `{ ok: true }` 或 `{ ok: false, error, code? }` | `broadcast` 的响应（`resultBodySchema`，1.0.0 失败分支支持可选 `code`） |
| `execute_command_result` | 响应（同 `id`） | ok：`{ ok: true, output?: string[] }`；error：`{ ok: false, error, code? }` | `execute_command` 的响应（`commandResultBodySchema`，仅 IPC 使用，无流式分段字段；空输出省略 `output` 键；1.0.0 失败分支支持可选 `code`） |

## 聚合 union（决策 D-09：平铺 union）

- `ipcNodeInboundFrame`（Node 收帧集，9 帧）：`game_chat` / `player_join` / `player_quit` /
  `player_death` / `status` / `config_reload` / `broadcast_result` / `execute_command_result` /
  `shutdown`。
- `ipcJavaInboundFrame`（Java 收帧集，3 帧）：`ready` / `broadcast` / `execute_command`。
