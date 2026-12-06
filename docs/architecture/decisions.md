# 决策档案

本仓 ADR-001~005 为拆仓后的协议仓独立编号（与主仓编号体系相互独立）；拆仓前的协议历史 ADR
（如主仓 ADR-026 兼容协商、ADR-030 品牌迁移）见主仓 KuroAdapter 的决策台账。

## ADR-001 协议 SSOT 收口与发布线唯一（2026-09-16）

拆仓后主仓 `bridge/protocol` 副本仍被主仓三消费方以 `workspace:*` 绑定，且 npm 上出现从主仓
误发的 `0.1.0`——包版本轴与内嵌协议版本错位、`exports` 缺 require（CJS 消费方解析失败）。

- **结论**：协议演进的唯一合法路径 = 改本仓 `src/`（四件套同改）。阶段 1 冻结主仓副本为只读
  镜像并加字节级门禁、主仓包 `private: true`；阶段 2（2026-09-18 已全部执行）本仓首发 0.4.0
  （npm latest）、0.1.0 deprecate、主仓删镜像、三消费方与上游对端切 `^0.4.0`。
- **原则**：**发布只能从 SSOT 仓出**——包版本 ≡ 协议版本的语义只在 SSOT 仓成立；任何同名包
  的第二份 package.json 必须 `private`。
- **现行落点**：版本锚 `pnpm verify:version`（包版本 ≡ `src/meta.ts` 的 `PROTOCOL_VERSION`）；
  发布流程见[发布手册](../guides/release.md)。

## ADR-002 fixtures 契约校验导出 validateFixture（2026-09-17）

金样本契约校验原本内联在 `tests/fixtures.test.ts`（与 vitest 耦合，包消费方不可达），三个实现
阵营各自手写同一套校验逻辑，漂移只是时间问题。

- **结论**：校验逻辑提炼为 `src/fixtures.ts` 纯函数 `validateFixture`（零 Node API，数据进、
  结果出，不抛异常），聚合四层规则：元 schema parse → reject.stage 声明一致性 → 逐帧三分支
  （accept 必过方向 schema；reject.wire 必拒 wire 骨架；reject.dispatch 过骨架且必拒方向
  schema）→ behavior.reply 引用格式与索引界。
- **边界**：明确**不导出行为语义执行器**——close code/reason 与 reply 帧的实跑验证依赖各实现
  的鉴权、handler 与连接设施，协议包只承载期望声明（`expect.behavior`），执行归各消费方。

## ADR-003 金样本随主包分发 + bin 校验命令（2026-09-17）

金样本是协议的物理半边契约，此前只能跨仓手拷分发，消费方守卫只数份数不校内容。

- **结论**：`package.json` 的 `files` 增补 `fixtures` 全目录（含 `SHA256SUMS`）与
  `scripts/verify-fixtures.ts`，bin `kuro-bridge-verify-fixtures`——装包即得金样本，一条命令
  校验。金样本与 schema 同 tar，「包版本 ≡ 协议版本」一词覆盖两者。
- **不新增 exports 子路径**：JSON 金样本的消费方式是文件读取 + SHA256SUMS 比对，不经模块
  import——避开 exports 封闭与 JSON import 的 CJS/ESM 差异；模块化消费走 `validateFixture`。
- **脚本双模式自动降级**：仓内运行 = 三方一致（fixtures 目录 ↔ `SHA256SUMS` ↔ 测试注册表，
  另加逐文件 sha256 实算）；包内运行 = 两方（目录 ↔ `SHA256SUMS`）。版本目录由包 version 推导
  （`0.4.0` → `v0.4`），把「包版本 ↔ 目录」锚进机器。

## ADR-004 发布流水线：OIDC 可信发布 + environment 审批（2026-10-24）

0.4.0 之前的发布是人工手册（gate → 本机 `pnpm publish` → tag），发布权落在一个长期 npm
登录态上；协议包一旦上架不可撤回，而版本号是手写四件套的一部分，没有 changeset 那种「可审的
版本 diff」。

- **结论**：发布改由 `.github/workflows/release.yml` 承担，三段式：`prepare`（检测 → `pnpm gate`
  → `pnpm verify:release` → 打包 artifact，无 `id-token`）→ `publish`（`environment: release`
  审批 + `id-token: write`，只解包 + 预检 + `npm publish --ignore-scripts`）→ `tag`
  （`contents: write` 打 `v<version>`）。发布条件 =「main 上的 `package.json` 版本不在
  registry」，registry 比对使重跑幂等。
- **不引入 changesets**：本仓版本 ≡ 协议版本，bump 由四件套手写并与 `PROTOCOL_VERSION` 机器
  锚定；changeset 的自动 bump 会与 `verify:version` 及「版本即契约」语义冲突。
- **不引入 GitHub App / 版本提交**：没有自动写 main 的动作（版本提交就是协议变更提交本身），
  因此不需要 installation token 与 ruleset bypass；发布权收敛为「能 push main + 能过
  environment 审批」。
- **保留 environment（尽管本仓不接受外部 PR）**：它承担两件事——① 不可逆上架前的人工闸
  （协议版本不可撤回、下游按版本 pin，审批前先看 `verify:release` 的四项机器证据）；② 把
  OIDC 签发钉死在 main（deployment branch policy 是约束 ref 的机制；npm 的 claim 只绑
  repo + workflow 文件 + environment）。单维护者可自审，故它是「停顿 + 被窃 token 的告警」，
  不是「第二双眼睛」；减摩擦时可只删 Required reviewers、保留 environment 与分支策略。
- **代价**：每次发布多一次审批点击；npm 信任配置 2 天内必须完成首发，使「配配置」与「发版本」
  必须同行；artifact 保留 30 天，审批拖过期需 dispatch 重跑（registry 比对保证幂等）。
- **现行落点**：流水线与排障见[发布手册](../guides/release.md)；版本锚、夹具锚、版本史行与
  发布件清单由 `scripts/verify-release.ts`（`pnpm verify:release`）机器校验。

## ADR-005 1.0.0 正式定稿与演进护栏（2026-12-06）

0.x 阶段（`0.1.0`–`0.5.0`）承担了原型验证与多阵营（KuroAdapter / KuroAdapter-Pure / Koishi /
第三方对端）接入磨合，遗留了 `death.player` 与 `playerName` 命名分裂、`hello_ack` 失败使用
`reason` 而业务结果用 `error`、`query_result` 缺 `kind` 导致弱类型、`command_result` 缺能力协商
门控以及错误码仅靠自然语言字符串等债务。借升入 `1.0.0` 正式版窗口期一次收口，之后进入 `1.x`
稳定演进期。

- **保持 `WS_SUBPROTOCOL = "kurobridge-ws.v1"`，靠主版本 `1 !== 0` 隔离 0.x 预发布**：`0.4.x`–`0.5.x`
  视为 `kurobridge-ws.v1` 的 `0.x` 预发布；`isProtocolVersionCompatible` 对 `0.x` 与 `1.x` 返回
  `false` 并以 `PROTOCOL_VERSION_MISMATCH` + `close 1002` 阻断重连，无需为告别 `0.x` 提前消耗
  `.v2`。自 `1.0.0` 起，未来任何破坏 `1.x` 向后兼容的变更**必须**同时 bump 至 `2.0.0` 与
  `"kurobridge-ws.v2"`。
- **一次性 Breaking 清理（收口 0.x 债务）**：
  - `death` / `player_death` 玩家字段统一对齐为 `playerName`；
  - `hello_ack` 失败体由 `{ ok: false, reason }` 统一为 `errorBodySchema`（`error` + 可选 `code`）；
  - `hello.token` 与 `hello.client` 禁止空串 `""`；
  - `query_result` 成功分支改按 `kind` 判别联合体，消除无类型 `data` 的类型断言；
  - 全部 13 个 WS 出站事件统一 `eventEnvelopeFields`（`serverId?` / `serverName?` / `timestamp?`），
    8 个 WS 玩家事件与 4 个 IPC 玩家事件增可选 `playerUuid`；IPC `status` 复用 `statusSnapshotSchema`
    支持可选 `players`。
- **交集型 `capabilities` 协商（初始登记 `command_streaming`）**：由客户端在 `hello.capabilities`
  宣告支持集，服务端计算 `clientCaps ∩ serverCaps` 返回于 `hello_ack.capabilities`，客户端再防御性
  求交集；任一端省略等价 `[]`、未知 `snake_case` 静默忽略。使长输出流式分段等可选特性具备显式协商
  准入，不再盲发。
- **开放式 `ERROR_CODES` 模型**：初始定义 8 个标准错误码，校验正则放宽为任意 `UPPER_SNAKE_CASE`
  （`^[A-Z][A-Z0-9_]*$`），保证 1.x 小版本或实现方扩展新错误码时不破坏旧消费方的反序列化，
  消费方对未知码回退通用错误处理。
- **`1.x` `header` 冻结与未知/非法请求处置**：整个 `1.x` 系列冻结 `header` 仅含 `{ type, id? }`，
  一切新增字段进入 `body`（配合未知键剥离实现前向兼容）；非 `hello` 且带合法 UUID `id` 的已知请求
  帧（如未来 1.1 新 `query.kind`）body 校验失败时回同 `id` `INVALID_PARAMS`，避免请求方死等超时；
  握手前非 `hello` 帧静默丢弃、不回执，防止未鉴权探测。


