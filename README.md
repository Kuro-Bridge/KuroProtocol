<div align="center">
<h1 id="kuroprotocol">
  <img src=".github/assets/wordmark.svg" alt="KuroBridge Protocol" width="560">
</h1>
<p>
  <a href="https://github.com/Kuro-Bridge/Protocol/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Kuro-Bridge/Protocol/ci.yml?style=flat-square&label=CI" alt="CI"></a>&emsp;
  <a href="https://www.npmjs.com/package/@kuro-bridge/protocol"><img src="https://img.shields.io/npm/v/@kuro-bridge/protocol?style=flat-square&label=npm" alt="npm"></a>&emsp;
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License"></a>
</p>
</div>

**KuroProtocol** 是 `kurobridge-ws` 线协议的唯一契约源（SSOT），以 `src/` 的 zod schema 为权威定义，向所有 MC 服务端与聊天对端分发类型校验、规格文档与金样本夹具（包版本 ≡ 协议版本）

## 契约

| 构件 | 位置 | 说明 |
| :--- | :--- | :--- |
| **Schema** | [`src/`](./src/) | zod schema 全集，唯一可编辑来源 |
| **规格书** | [`docs/protocol/`](./docs/README.md) | 连接生命周期、帧目录、IPC 通道与版本模型 |
| **金样本** | [`fixtures/v1.0/`](./fixtures/v1.0/) | 随 npm 包分发的行为样本与 `SHA256SUMS` |

## 协议消费

| 阵营 | 实现 |
| :--- | :--- |
| **MC 服务端** | [**KuroAdapter**](https://github.com/Kuro-Bridge/Omni) · **KuroAdapter Pure**（[JE](https://github.com/Kuro-Bridge/PureJE) · [BE](https://github.com/Kuro-Bridge/PureBE)） |
| **聊天对端** | [**Adapter-koishi**](https://github.com/Kuro-Bridge/Adapter-Koishi)（官方）· 第三方对端 |

## 文档

完整文档路由见 [文档索引](./docs/README.md)：

- **协议规格**：[连接生命周期](./docs/protocol/lifecycle.md) · [帧目录](./docs/protocol/frames.md) · [IPC 通道](./docs/protocol/ipc.md) · [金样本契约](./docs/protocol/fixtures.md) · [版本模型](./docs/protocol/versioning.md)
- **架构与指南**：[架构总览](./docs/architecture/overview.md) · [架构决策](./docs/architecture/decisions.md) · [对端业务约定](./docs/guides/peer-conventions.md) · [发布手册](./docs/guides/release.md)

## English

**KuroProtocol** (`@kuro-bridge/protocol`) is the single source of truth for the `kurobridge-ws` wire protocol, shipping authoritative zod schemas, cross-repo specifications, and golden fixtures (`fixtures/v1.0/`) in one npm package (package version = protocol version).

- **Verify fixtures**: `npx kuro-bridge-verify-fixtures` (Node.js 22.18+)
- **Develop**: `pnpm install && pnpm gate`
- **Documentation**: Maintained in Chinese; see [docs/README.md](./docs/README.md).

*MIT License ([LICENSE](./LICENSE)).*
