/**
 * 协议元信息（ADR-003：双层版本）
 *
 * - WS_SUBPROTOCOL：大版本（不兼容变化，握手期拒绝）。
 * - PROTOCOL_VERSION：语义化小版本，hello 期能力协商（主版本兼容区间，ADR-026）。
 */

export const PROTOCOL_NAME = "kurobridge-ws" as const;

/**
 * 语义化版本（ADR-026：hello.protocolVersion 按主版本兼容区间协商——0.2.0 对端可连
 * 0.3.0 服务端；v0.3.0 增鉴权 token、command/query 请求族、death 事件、config_reload
 * ——DEBT-1，未知帧容忍为协商安全网；v0.3.1 增 hello 可选 client（对端自报身份，
 * MVP-3，仅日志辨识不做行为分支）；v0.4.0 品牌迁移 kurobot-ws → kurobridge-ws
 * （ADR-030：唯一 breaking 是握手子协议字符串，帧形状零变化）；v0.4.1 发布工程补丁
 * （bin 切 TS 源码分发 / 补 repository 元数据 / 发布链改 OIDC，线协议零变更）；v0.5.0
 * 增 server_start/server_stop 生命周期事件、status.players / query players、
 * advancement/kick/ban/broadcast/server_switch 出站事件、全出站事件多服标识
 * serverId/serverName，以及 command_result 长输出流式分段回传；1.0.0 正式定稿：
 * 增握手能力协商 capabilities / KNOWN_CAPABILITIES、结构化错误模型 ERROR_CODES /
 * errorBodySchema（hello_ack 失败体 reason → error + 可选 code）、统一事件信封
 * eventEnvelopeFields（全 13 个出站事件携带可选 serverId/serverName/timestamp）、
 * 玩家事件 playerUuid、death/player_death 字段对齐 playerName、query_result 按 kind
 * 判别联合体，以及 IPC status 复用 statusSnapshotSchema 支持可选 players）
 */
export const PROTOCOL_VERSION = "1.0.0" as const;

/** WS 子协议（ADR-003：大版本，保持 .v1，0.x 视为 v1 预发布；未来 2.0.0 升 .v2） */
export const WS_SUBPROTOCOL = "kurobridge-ws.v1" as const;

/** 已知握手能力标识表（1.0.0：hello / hello_ack 能力协商） */
export const KNOWN_CAPABILITIES = {
    /** 支持 command_result 长输出按同 id 分段流式回传 */
    COMMAND_STREAMING: "command_streaming",
} as const;

export type KnownCapability = (typeof KNOWN_CAPABILITIES)[keyof typeof KNOWN_CAPABILITIES];

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

function parseMajor(version: string): number | null {
    const match = VERSION_PATTERN.exec(version);
    if (match === null) {
        return null;
    }
    const major = Number.parseInt(match[1] as string, 10);
    return Number.isNaN(major) ? null : major;
}

/**
 * 协议版本兼容判定（ADR-026）：主版本号相同即兼容（0.2.0 对端可连 0.3.0 服务端）。
 * 任一侧不满足语义化三元组格式 → 不兼容（hello schema 已强制格式，此处防御性兜底）。
 */
export function isProtocolVersionCompatible(peerVersion: string, serverVersion: string): boolean {
    const peer = parseMajor(peerVersion);
    const server = parseMajor(serverVersion);
    return peer !== null && server !== null && peer === server;
}
