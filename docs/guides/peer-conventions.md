# 对端业务约定与跨语言实现指引

> 本文是外部对端（QQ 群服互通如 napukettoqq / Koishi 插件、Java/Kotlin/C++ 等多语言实现）接入时的业务映射与序列化实践约定；线协议语义见[连接生命周期](../protocol/lifecycle.md)与[帧目录](../protocol/frames.md)。

## 跨语言实现硬约束

- **可选字段缺省必须省略键，严禁序列化为 `null`**：
  - 本协议 `zod` schema 中所有可选字段使用 `.optional()`（不接受 `null`）。如果对端或服务端将缺省字段序列化为 `"playerUuid": null` 或 `"capabilities": null`，接收方 `safeParse` 会直接拒绝。
  - **Java（Jackson）**：DTO 类或全局 `ObjectMapper` **MUST** 配置 `@JsonInclude(JsonInclude.Include.NON_NULL)`。
  - **Kotlin（kotlinx.serialization）**：保持默认的 `explicitNulls = false`（勿开启 `explicitNulls = true`）。
  - **C++（`nlohmann::json`）**：未设置的 `std::optional` 字段不得写入 `nullptr`；仅在 `has_value()` 时插入键。
- **`capabilities` 交集协商实践**：
  - 对端在 `hello.capabilities` 声明自身支持的可选能力集合（例如 `["command_streaming"]`），接收 `hello_ack` 后**防御性再次与本地支持集求交集**，避免服务端异常返回未声明的能力；同时按集合语义去重并忽略不认识的 `snake_case` 能力标识。
- **`ERROR_CODES` 分支建议**：
  - 优先按 `body.code`（而非 `body.error` 自然语言文本）做程序分支，例如 `FORBIDDEN` 提示无权限、`TIMEOUT` 提示命令超时、`UNAVAILABLE` 提示状态暂不可用、`INVALID_PARAMS` 提示参数不被当前版本支持。
  - 遇到未认识的 `UPPER_SNAKE_CASE` 扩展错误码时**不得报错或断连**，回退展示 `body.error` 即可。

## QQ 群服互通业务约定

- **channel = QQ 群号字符串**：服务端绑定表（`config.channels`）的 SSOT 在服主配置里；群号以
  字符串承载（避免大号段精度问题）。对端不得自造频道——发未绑定频道的 `chat` 会被丢弃；想接
  新群请引导服主改服务端配置。
- **admins 的 userId = QQ 号**：`command` 的 `source.userId` 必须是群成员的 QQ 号字符串，
  服务端按 `(channel, userId)` 匹配管理员表。
- **command 触发形式由协议端定义**：以什么前缀触发（如 `/服主`、`!cmd`）、如何解析命令行，
  都是协议端侧的职责；服务端只收「已提取的命令行 + 来源」。
- **富文本 → 文本降级建议**（游戏侧只收纯文本）：
  - @提及 → `@昵称` 文本；
  - 图片 → `[图片]` 占位；
  - 表情 → `[表情:名称]` 占位（或 QQ 原生 face 文本）；
  - 多段消息（引用/转发）建议拒绝或拼接为首段文本；
  - 空白内容（纯图片等降级后为空）不发送（协议要求 `content` 非空）。
- **反向渲染**：游戏侧事件均为纯文本（`content` / `message` / `playerName`），协议端自行决定 QQ
  侧富文本包装（如加「[MC]」前缀区分来源）。
