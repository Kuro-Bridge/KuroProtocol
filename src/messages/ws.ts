/**
 * WS 侧消息（kurobridge-ws；逐帧字段表见 docs/protocol/frames.md，
 * 原始设想与 v0.2 增量沿革见主仓 KuroAdapter docs/history/draft-v0.1.md §2/§6）
 *
 * v0.2（MVP 阶段一）：chat 双向携带 channel；hello_ack ok 体携带 channelBindings（ADR-004）；
 * 新增 join / leave / status / bindings_updated 事件（Server→Peer）。
 *
 * v0.3.0（DEBT-1）：hello 增可选 token（鉴权，ADR-026 协商 + 未知帧容忍）；新增
 * command / query 请求族（Peer→Server，UUID 请求-响应）与 command_result / query_result
 * 响应（Server→Peer）；新增 death 事件（Server→Peer，按绑定频道 fan-out）。
 *
 * v0.3.1（MVP-3）：hello 增可选 client（对端自报身份串，仅连接日志辨识，不做行为分支）。
 *
 * 1.0.0 正式定稿：能力协商（capabilities）、结构化错误（errorBodySchema）、统一事件信封
 * （eventEnvelopeFields：serverId / serverName / timestamp）、玩家唯一标识 playerUuid、
 * death.playerName 对齐、hello_ack 失败体 reason → error、query_result 按 kind 判别联合体。
 *
 * 注意：chat 在两个方向 body 形状不同（playerName / sender），
 * 消费方按方向选用 GameChatFrame / PlatformChatFrame（决策 D-01/D-09）。
 * 所有 *Frame 类型均为扁平消息 { type, id?, body }（决策 D-11）。
 */
import { z } from "zod";

import {
    type ErrorBody,
    errorBodySchema,
    eventFrameSchema,
    playerUuidSchema,
    requestFrameSchema,
    statusSnapshotSchema,
    timestampSchema,
} from "../frame.js";

const PROTOCOL_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const CAPABILITY_PATTERN = /^[a-z][a-z0-9_]*$/;

/** 单个握手能力标识（snake_case，接收方忽略未知能力保持前向兼容） */
export const capabilitySchema = z.string().regex(CAPABILITY_PATTERN);

/** 握手能力列表（发送方去重、接收方按集合语义去重；上限 64 项） */
export const capabilitiesSchema = z.array(capabilitySchema).max(64);

const eventEnvelopeFields = {
    /** 服务端实例标识（可选，多服聚合与去重用） */
    serverId: z.string().min(1).optional(),
    /** 代理端场景下的子服名（可选，多服分服展示用） */
    serverName: z.string().min(1).optional(),
    /** 事件时间戳（毫秒，可选） */
    timestamp: timestampSchema.optional(),
};

const playerIdentityFields = {
    playerName: z.string().min(1),
    /** 玩家唯一标识（可选：UUIDv3/v4、无连字符 UUID、Floodgate UUID 或基岩 XUID） */
    playerUuid: playerUuidSchema.optional(),
};

// ---- Peer → Server ----

const helloBodySchema = z.object({
    peerId: z.string().min(1),
    platform: z.string().min(1),
    version: z.string().min(1),
    protocolVersion: z.string().regex(PROTOCOL_VERSION_PATTERN),
    /**
     * 鉴权 token（v0.3.0 可选；1.0.0 起非空串）：服务端配置非空 token 时未带/带错 → hello_ack
     * ok:false "auth failed" + close 1008；服务端缺省 "" = 不鉴权。
     */
    token: z.string().min(1).optional(),
    /**
     * 对端自报身份串（v0.3.1 可选，MVP-3；1.0.0 起非空串）：建议 `名称/版本` 形如 napukettoqq/1.0。
     * 服务端仅用于连接日志辨识（握手成功日志展示），不做任何行为分支。
     */
    client: z.string().min(1).optional(),
    /** 对端声明支持的可选能力列表（1.0.0 可选） */
    capabilities: capabilitiesSchema.optional(),
});

/** 对端注册（请求，Server 必须回同 id 的 hello_ack） */
export const helloFrame = requestFrameSchema("hello", helloBodySchema);
export type HelloBody = z.infer<typeof helloBodySchema>;
export type HelloFrame = z.infer<typeof helloFrame>;

const pingBodySchema = z.object({
    timestamp: timestampSchema,
});

/** 心跳请求 */
export const pingFrame = requestFrameSchema("ping", pingBodySchema);
export type PingBody = z.infer<typeof pingBodySchema>;
export type PingFrame = z.infer<typeof pingFrame>;

const platformChatBodySchema = z.object({
    /** 消息来源频道（绑定表标识，如群号） */
    channel: z.string().min(1),
    sender: z.string().min(1),
    content: z.string().min(1),
});

/** 平台 → 游戏聊天（事件；服务端按绑定表过滤未绑定频道） */
export const platformChatFrame = eventFrameSchema("chat", platformChatBodySchema);
export type PlatformChatBody = z.infer<typeof platformChatBodySchema>;
export type PlatformChatFrame = z.infer<typeof platformChatFrame>;

const commandSourceSchema = z.object({
    /** 消息来源频道（绑定表标识，如群号） */
    channel: z.string().min(1),
    /** 发送者在该频道的用户标识（协议端负责从群消息提取） */
    userId: z.string().min(1),
});

const commandBodySchema = z.object({
    /** 待执行的命令行（不含前导斜杠，如 "whitelist list"） */
    command: z.string().min(1),
    /** 命令来源（必填：管理员判定在服务端 core 侧，协议端只负责如实提取） */
    source: commandSourceSchema,
});

/** 群指令 → 执行游戏命令（请求；管理员判定/执行在服务端，响应为同 id command_result） */
export const commandFrame = requestFrameSchema("command", commandBodySchema);
export type CommandBody = z.infer<typeof commandBodySchema>;
export type CommandSource = z.infer<typeof commandSourceSchema>;
export type CommandFrame = z.infer<typeof commandFrame>;

/** 查询类别：status = 服务器状态快照（含可选 players）；bindings = 当前绑定频道列表；players = 当前在线玩家名列表 */
export const queryKindSchema = z.enum(["status", "bindings", "players"]);
export type QueryKind = z.infer<typeof queryKindSchema>;

const queryBodySchema = z.object({
    kind: queryKindSchema,
});

/** 状态/绑定查询（请求；core 本地作答，响应为同 id query_result） */
export const queryFrame = requestFrameSchema("query", queryBodySchema);
export type QueryBody = z.infer<typeof queryBodySchema>;
export type QueryFrame = z.infer<typeof queryFrame>;

// ---- Server → Peer ----

const helloAckOkBodySchema = z.object({
    ok: z.literal(true),
    serverId: z.string().min(1),
    version: z.string().min(1),
    protocolVersion: z.string().regex(PROTOCOL_VERSION_PATTERN),
    /** 服务端绑定表快照（ADR-004：随握手下发；空数组合法） */
    channelBindings: z.array(z.string().min(1)),
    /** 服务端支持/协商的能力列表（1.0.0 可选） */
    capabilities: capabilitiesSchema.optional(),
});

const helloAckBodySchema = z.discriminatedUnion("ok", [helloAckOkBodySchema, errorBodySchema]);

/** 握手结果（响应；服务端身份信息并入 body，决策 D-01；1.0.0 失败分支统一使用 errorBodySchema） */
export const helloAckFrame = requestFrameSchema("hello_ack", helloAckBodySchema);
export type HelloAckOkBody = z.infer<typeof helloAckOkBodySchema>;
export type HelloAckErrorBody = ErrorBody;
export type HelloAckBody = z.infer<typeof helloAckBodySchema>;
export type HelloAckFrame = z.infer<typeof helloAckFrame>;

const pongBodySchema = z.object({
    timestamp: timestampSchema,
});

/** 心跳响应 */
export const pongFrame = requestFrameSchema("pong", pongBodySchema);
export type PongBody = z.infer<typeof pongBodySchema>;
export type PongFrame = z.infer<typeof pongFrame>;

const gameChatBodySchema = z.object({
    /** 目标频道（服务端按绑定表逐频道 fan-out，每频道一帧） */
    channel: z.string().min(1),
    ...playerIdentityFields,
    content: z.string().min(1),
    ...eventEnvelopeFields,
});

/** 游戏 → 平台聊天（事件） */
export const gameChatFrame = eventFrameSchema("chat", gameChatBodySchema);
export type GameChatBody = z.infer<typeof gameChatBodySchema>;
export type GameChatFrame = z.infer<typeof gameChatFrame>;

const joinBodySchema = z.object({
    channel: z.string().min(1),
    ...playerIdentityFields,
    ...eventEnvelopeFields,
});

/** 玩家进服（事件，按绑定频道 fan-out） */
export const joinFrame = eventFrameSchema("join", joinBodySchema);
export type JoinBody = z.infer<typeof joinBodySchema>;
export type JoinFrame = z.infer<typeof joinFrame>;

const leaveBodySchema = z.object({
    channel: z.string().min(1),
    ...playerIdentityFields,
    ...eventEnvelopeFields,
});

/** 玩家退服（事件，按绑定频道 fan-out） */
export const leaveFrame = eventFrameSchema("leave", leaveBodySchema);
export type LeaveBody = z.infer<typeof leaveBodySchema>;
export type LeaveFrame = z.infer<typeof leaveFrame>;

const statusBodySchema = statusSnapshotSchema.extend(eventEnvelopeFields);

/** 服务器状态（事件；无 channel——全服状态而非频道消息） */
export const statusFrame = eventFrameSchema("status", statusBodySchema);
export type StatusBody = z.infer<typeof statusBodySchema>;
export type StatusFrame = z.infer<typeof statusFrame>;

const bindingsUpdatedBodySchema = z.object({
    /** 变更后的完整绑定列表（非增量；ADR-004） */
    channelBindings: z.array(z.string().min(1)),
    ...eventEnvelopeFields,
});

/** 绑定表变更推送（事件，配置变更时发给已握手对端） */
export const bindingsUpdatedFrame = eventFrameSchema("bindings_updated", bindingsUpdatedBodySchema);
export type BindingsUpdatedBody = z.infer<typeof bindingsUpdatedBodySchema>;
export type BindingsUpdatedFrame = z.infer<typeof bindingsUpdatedFrame>;

const commandResultOkBodySchema = z
    .object({
        ok: z.literal(true),
        /** 命令输出行数组（无输出时缺省；单行明确允许空串以保留命令输出中的空行排版） */
        output: z.array(z.string()).optional(),
        /** 长输出分段序号（0-based，与 isFinal 成对出现；短输出单帧返回时省略） */
        chunkIndex: z.number().int().nonnegative().optional(),
        /** 长输出总分片数（可选，>= 1；提供时须满足 chunkIndex < totalChunks 且 isFinal === (chunkIndex === totalChunks - 1)） */
        totalChunks: z.number().int().positive().optional(),
        /** 是否为最后一片（与 chunkIndex 成对出现：false 表示后续仍有同 id 分片，true 表示流结束） */
        isFinal: z.boolean().optional(),
    })
    .superRefine((body, ctx) => {
        const hasChunkIndex = body.chunkIndex !== undefined;
        const hasIsFinal = body.isFinal !== undefined;
        const hasTotalChunks = body.totalChunks !== undefined;
        if (!hasChunkIndex && !hasIsFinal && !hasTotalChunks) {
            return;
        }
        if (!hasChunkIndex) {
            ctx.addIssue({
                code: "custom",
                path: ["chunkIndex"],
                message: "分段 command_result 必须提供 chunkIndex",
            });
        }
        if (!hasIsFinal) {
            ctx.addIssue({
                code: "custom",
                path: ["isFinal"],
                message: "分段 command_result 必须提供 isFinal",
            });
        }
        if (body.chunkIndex !== undefined && body.totalChunks !== undefined) {
            if (body.chunkIndex >= body.totalChunks) {
                ctx.addIssue({
                    code: "custom",
                    path: ["chunkIndex"],
                    message: "chunkIndex 必须小于 totalChunks",
                });
            } else if (
                body.isFinal !== undefined &&
                body.isFinal !== (body.chunkIndex === body.totalChunks - 1)
            ) {
                ctx.addIssue({
                    code: "custom",
                    path: ["isFinal"],
                    message: "isFinal 必须与 chunkIndex === totalChunks - 1 一致",
                });
            }
        }
    });

/** WS 侧命令执行结果体（支持短输出单帧与长输出按同 id 流式分段回传，1.0.0 失败分支继承可选 code） */
export const wsCommandResultBodySchema = z.discriminatedUnion("ok", [
    commandResultOkBodySchema,
    errorBodySchema,
]);
export type WsCommandResultBody = z.infer<typeof wsCommandResultBodySchema>;

/** 群指令的执行结果（响应，同 id；短输出单帧返回，长输出可带 chunkIndex/isFinal/totalChunks 分段回传） */
export const commandResultFrame = requestFrameSchema("command_result", wsCommandResultBodySchema);
export type CommandResultFrame = z.infer<typeof commandResultFrame>;

const queryResultOkBodySchema = z.discriminatedUnion("kind", [
    z.object({ ok: z.literal(true), kind: z.literal("status"), data: statusSnapshotSchema }),
    z.object({
        ok: z.literal(true),
        kind: z.literal("bindings"),
        data: z.array(z.string().min(1)),
    }),
    z.object({ ok: z.literal(true), kind: z.literal("players"), data: z.array(z.string().min(1)) }),
]);

/** 查询结果体（1.0.0 按 ok 与 kind 双层判别联合体收敛 data 形状） */
export const queryResultBodySchema = z.discriminatedUnion("ok", [
    queryResultOkBodySchema,
    errorBodySchema,
]);

/** 查询结果（响应，同 id） */
export const queryResultFrame = requestFrameSchema("query_result", queryResultBodySchema);
export type QueryResultOkBody = z.infer<typeof queryResultOkBodySchema>;
export type QueryResultBody = z.infer<typeof queryResultBodySchema>;
export type QueryResultFrame = z.infer<typeof queryResultFrame>;

const deathBodySchema = z.object({
    /** 目标频道（服务端按绑定表逐频道 fan-out，每频道一帧） */
    channel: z.string().min(1),
    ...playerIdentityFields,
    /** 死亡消息文本（Bukkit deathMessage 可为 null → 服务端以空串兜底，故明确允许空串） */
    message: z.string(),
    ...eventEnvelopeFields,
});

/** 玩家死亡（事件，按绑定频道 fan-out 对齐 join/leave；1.0.0 统一为 playerName） */
export const deathFrame = eventFrameSchema("death", deathBodySchema);
export type DeathBody = z.infer<typeof deathBodySchema>;
export type DeathFrame = z.infer<typeof deathFrame>;

const advancementFrameTypeSchema = z.union([
    z.literal("task"),
    z.literal("goal"),
    z.literal("challenge"),
]);

const advancementBodySchema = z.object({
    /** 目标频道（服务端按绑定表逐频道 fan-out，每频道一帧） */
    channel: z.string().min(1),
    ...playerIdentityFields,
    /** 进度命名空间键（如 "minecraft:story/mine_diamond"） */
    advancementKey: z.string().min(1),
    /** 进度展示标题（旧版无 display API 时回退键名） */
    title: z.string().min(1),
    /** 进度框类型（可选：task / goal / challenge） */
    frameType: advancementFrameTypeSchema.optional(),
    ...eventEnvelopeFields,
});

/** 玩家达成进度/成就（事件，按绑定频道 fan-out） */
export const advancementFrame = eventFrameSchema("advancement", advancementBodySchema);
export type AdvancementFrameType = z.infer<typeof advancementFrameTypeSchema>;
export type AdvancementBody = z.infer<typeof advancementBodySchema>;
export type AdvancementFrame = z.infer<typeof advancementFrame>;

const punishmentBodySchema = z.object({
    /** 目标频道（服务端按绑定表逐频道 fan-out，每频道一帧） */
    channel: z.string().min(1),
    ...playerIdentityFields,
    /** 踢出/封禁原因（平台或操作者未提供时明确允许空串） */
    reason: z.string(),
    /** 执行操作者（可选） */
    operator: z.string().min(1).optional(),
    ...eventEnvelopeFields,
});

/** 玩家被踢出（事件，按绑定频道 fan-out，与正常主动 leave 区分） */
export const kickFrame = eventFrameSchema("kick", punishmentBodySchema);
export type KickBody = z.infer<typeof punishmentBodySchema>;
export type KickFrame = z.infer<typeof kickFrame>;

/** 玩家被封禁（事件，按绑定频道 fan-out，与正常主动 leave 区分） */
export const banFrame = eventFrameSchema("ban", punishmentBodySchema);
export type BanBody = z.infer<typeof punishmentBodySchema>;
export type BanFrame = z.infer<typeof banFrame>;

const broadcastLevelSchema = z.union([z.literal("info"), z.literal("warn"), z.literal("error")]);

const systemBroadcastBodySchema = z.object({
    /** 目标频道（服务端按绑定表逐频道 fan-out，每频道一帧） */
    channel: z.string().min(1),
    /** 广播正文 */
    content: z.string().min(1),
    /** 广播来源标识（可选，如 "system" / "tps_monitor" / 插件名） */
    source: z.string().min(1).optional(),
    /** 告警/广播级别（可选：info / warn / error） */
    level: broadcastLevelSchema.optional(),
    ...eventEnvelopeFields,
});

/** 系统/插件受控广播（事件，按绑定频道 fan-out；不破坏 chat 仅限玩家源约定） */
export const broadcastFrame = eventFrameSchema("broadcast", systemBroadcastBodySchema);
export type BroadcastLevel = z.infer<typeof broadcastLevelSchema>;
export type SystemBroadcastBody = z.infer<typeof systemBroadcastBodySchema>;
export type BroadcastFrame = z.infer<typeof broadcastFrame>;

const serverSwitchBodySchema = z.object({
    /** 目标频道（服务端按绑定表逐频道 fan-out，每频道一帧） */
    channel: z.string().min(1),
    ...playerIdentityFields,
    /** 切出子服名 */
    fromServer: z.string().min(1),
    /** 切入子服名 */
    toServer: z.string().min(1),
    ...eventEnvelopeFields,
});

/** 代理端玩家跨服切换（事件，按绑定频道 fan-out） */
export const serverSwitchFrame = eventFrameSchema("server_switch", serverSwitchBodySchema);
export type ServerSwitchBody = z.infer<typeof serverSwitchBodySchema>;
export type ServerSwitchFrame = z.infer<typeof serverSwitchFrame>;

const serverLifecycleBodySchema = z.object(eventEnvelopeFields);

/** 服务器启动就绪（事件；无 channel——全服生命周期事件） */
export const serverStartFrame = eventFrameSchema("server_start", serverLifecycleBodySchema);
export type ServerStartBody = z.infer<typeof serverLifecycleBodySchema>;
export type ServerStartFrame = z.infer<typeof serverStartFrame>;

/** 服务器即将关闭（事件；无 channel——全服生命周期事件） */
export const serverStopFrame = eventFrameSchema("server_stop", serverLifecycleBodySchema);
export type ServerStopBody = z.infer<typeof serverLifecycleBodySchema>;
export type ServerStopFrame = z.infer<typeof serverStopFrame>;

// ---- 聚合（收帧侧「接受任意已知帧」用；zod 4 不支持嵌套判别路径，故平铺 union，决策 D-09）----

/** kurobridge 服务端视角的收帧集 */
export const wsInboundFrame = z.union([
    helloFrame,
    pingFrame,
    platformChatFrame,
    commandFrame,
    queryFrame,
]);

/** 协议端视角的收帧集 */
export const wsOutboundFrame = z.union([
    helloAckFrame,
    pongFrame,
    gameChatFrame,
    joinFrame,
    leaveFrame,
    deathFrame,
    advancementFrame,
    kickFrame,
    banFrame,
    broadcastFrame,
    serverSwitchFrame,
    statusFrame,
    serverStartFrame,
    serverStopFrame,
    bindingsUpdatedFrame,
    commandResultFrame,
    queryResultFrame,
]);

/**
 * 服务端已知收帧 type 清单（两段式解析的「已知/未知」分界，ADR-026 未知帧容忍）：
 * wire 阶段取出的 type 不在此列表内 → 未知帧容忍路径；在列表内但具体校验失败 → warn 丢弃。
 */
export const WS_INBOUND_TYPES = ["hello", "ping", "chat", "command", "query"] as const;
export type WsInboundType = (typeof WS_INBOUND_TYPES)[number];

/** 协议端已知收帧 type 清单 */
export const WS_OUTBOUND_TYPES = [
    "hello_ack",
    "pong",
    "chat",
    "join",
    "leave",
    "death",
    "advancement",
    "kick",
    "ban",
    "broadcast",
    "server_switch",
    "status",
    "server_start",
    "server_stop",
    "bindings_updated",
    "command_result",
    "query_result",
] as const;
export type WsOutboundType = (typeof WS_OUTBOUND_TYPES)[number];
