# KuroProtocol 工程指南

> 本文件是项目级指令。开始任何工作前，先读本文件与 `docs/protocol/versioning.md`（版本演进与
> bump 规则）→ `docs/protocol/lifecycle.md` 与 `docs/protocol/frames.md`（跨仓规格契约）
> → `docs/protocol/fixtures.md`（夹具格式）。文档总入口见 `docs/README.md`。

## 本仓是什么

kurobridge-ws 协议的家：zod schema SSOT + 对端接入规格书 + 金样本夹具，发布名 `@kuro-bridge/protocol`。
KuroBridge 生态的契约源——消费方包括主仓 KuroAdapter（全量线：Java 薄壳 + Node 业务核心）、
KuroAdapter-Pure（纯净线：纯 Java Paper 插件）与第三方对端（napukettoqq / koishi 插件 / 其它实现）。

2026-09-15 自主仓 KuroAdapter（commit `59d3be7`）`bridge/protocol/` 平移拆分而来。

## 硬性约束（违反 = 错误）

1. **SSOT 唯一**：`src/` 的 zod schema 是 kurobridge-ws 消息类型的唯一来源。任何消费方（含姊妹仓）
   禁止手写消息类型，必须 `import { ... } from "@kuro-bridge/protocol"`。
2. **四件套同改**：任何协议变更 = 一次提交同时改齐 ① `src/` schema ② `docs/protocol/` 规格文档
   （lifecycle / frames / ipc 按变更面）③ `fixtures/` 金样本（格式变更另改 `docs/protocol/fixtures.md`）
   ④ `docs/protocol/versioning.md`。缺任何一件 = 工作未完成。
3. **包版本 ≡ 协议版本**：`package.json` 的 `version` ≡ `src/meta.ts` 的 `PROTOCOL_VERSION`。
   拆仓首发 0.4.0 即对齐协议 0.4.0；此后协议 bump 即包 bump，不存在「包版本独立演进」。
4. **`src/` 零 Node API**：禁止 `fs` / `process` / `ws` 等任何 Node 依赖（tsconfig `types: []` 强制），
   target ES2020，QuickJS（LSE）可直接跑。测试文件同样不引入 Node API（夹具用静态 JSON import）。
5. **fixtures 是跨仓库物理契约**：`fixtures/v0.4/*.json` 会被实现阵营（如 KuroAdapter-Pure）按 pin
   版本拷贝进各自测试资源消费。只随协议版本新增目录（`fixtures/` 下的 `v<version>/`），不修改已发布版本的夹具。
6. **protocol/ 规格文档是跨仓库规格契约**：文档与 schema 冲突时以 `src/` schema 为准，并回改文档。
7. **协议语义禁止自行发明**：语义变更需先在 `docs/protocol/versioning.md` 立条目（含出处），再动 schema。

## 工作流

```bash
pnpm install            # 安装依赖（mise：node 26）
pnpm check              # biome check + tsc --noEmit（已含 lint 与类型检查，勿重复单跑）
pnpm fix                # biome 自动修复 + tsc
pnpm test               # vitest run（默认 --reporter=agent --silent=passed-only，低噪音）
pnpm build              # tsdown 双格式构建（人类使用，含产物清单）
pnpm build:quiet        # tsdown --logLevel error（AI/门禁使用，仅报错）
pnpm gate               # 提交前门禁（唯一权威）：check+test+build:quiet+verify:fixtures+verify:version+verify:docs
pnpm verify:release     # 发布前终验（版本锚 / 夹具目录 / 版本史行 / npm pack 发布件清单；依赖 build）
```

> **AI 上下文节流指引**：日常改动优先单文件精确验证（如 `pnpm exec vitest run tests/messages/ws.test.ts`），构建走 `pnpm build:quiet`；`pnpm check` / `pnpm gate` 已包含 lint、typecheck 与静默构建，禁止在已跑 `check` / `gate` 后重复执行全量 `lint` 或裸 `pnpm build` 刷屏。

`verify:release` 必须在 `pnpm gate`（含 build）之后跑；`pnpm verify:trust` 只在发布链的
publish 环（有 `id-token: write`）有意义，本地会直接拒绝。

发布：**只能从本仓出、且只经 `.github/workflows/release.yml`**（npm 可信发布 / OIDC，
`release` environment 审批，仓内无长期 token；构建期代码与 token 分 job）。push main 时若
`package.json` 版本尚未上架即触发，registry 比对保证幂等；版本 ≡ 协议版本由四件套手写，
**不引入 changesets**。environment / npm 信任配置 / ruleset 等前置见 `.github/workflows/release.yml`。
**已发布**：0.4.1（2026-10-24 经 OIDC 上架 npmjs，latest；0.4.0 为 2026-09-18 拆仓首发）；npm 旧线 0.1.0（拆仓前夜从主仓
误发，两轴错位、exports 缺 require）已 deprecate。后续发布经 `.github/workflows/release.yml` 触发，
背景与事故记录见 `docs/architecture/decisions.md` ADR-001。

金样本随包分发（ADR-003）：`package.json` 的 `files` 含 `fixtures`，bin
`kuro-bridge-verify-fixtures`——装包即得 `fixtures/v0.4/` + `SHA256SUMS`，包内一条命令两方
校验（目录 ↔ SHA256SUMS + sha256 实算）。新增夹具流程：加 JSON + 重算 `SHA256SUMS` + 在
`tests/fixtures.test.ts` 登记 import 与注册表条目（无需改任何份数字），详见 `docs/protocol/fixtures.md`。

## 代码风格（biome 已强制，手动也须遵守）

- 缩进 **space+4**，行尾 **LF**，双引号 + 分号 + 尾逗号，行宽 100（对齐主仓 KuroAdapter 的 biome.json）。
- TS `strict` 全家桶 + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` +
  `verbatimModuleSyntax` + `erasableSyntaxOnly` + `noUnusedLocals/Parameters` 均为 error。
- 类型导入一律 `import type`；禁止 `any`（例外必须注释说明原因）。
- 相对导入带 `.js` 扩展名（NodeNext + ESM）。

## 实现模式

- **协议演进**：先读 `docs/protocol/versioning.md` 的 bump 规则（主版本兼容区间协商、breaking = 握手子协议字符串），
  判定本次变更是 patch / minor / major，再按四件套同改落地。
- **新帧落地顺序**：schema（`src/messages/ws.ts`）→ 单测（对齐 `*.test.ts` 正反用例风格）→
  `docs/protocol/frames.md` 帧目录 → fixtures 金样本 → `docs/protocol/versioning.md` 条目。
- **IPC 帧（`src/messages/ipc.ts`）**：属主仓 KuroAdapter 全量线（Java 薄壳 ↔ Node 子进程）专用命名空间，
  本仓只托管 schema；纯净线（KuroAdapter-Pure）不消费。
