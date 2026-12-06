/**
 * 帧格式：线格式 `{ header: { type, id? }, body }`（draft 见主仓 KuroAdapter docs/history/draft-v0.1.md §1，
 * 逐帧字段表见 docs/protocol/frames.md）。
 *
 * WS 与 IPC 复用同一帧结构（决策 D-04）。解析后 transform 为**扁平消息**
 * `{ type, id?, body }`（决策 D-11）：TS 无法对嵌套判别（obj.header.type）收窄，
 * 扁平化后消费方可直接 switch/if 收窄。线格式不变，Java 侧不受影响。
 *
 * 事件消息（单向通知）无 id；请求/响应消息 id 必填（UUID 关联，ADR-010）。
 * 事件帧携带 id 会被严格拒绝（尽早暴露方向用错）。
 */
import { z } from "zod";

const TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const PLAYER_UUID_PATTERN = /^[\x21-\x7E]{1,64}$/;

export const frameHeaderSchema = z.object({
    type: z.string().regex(TYPE_PATTERN),
    id: z.uuid().optional(),
});

export type FrameHeader = z.infer<typeof frameHeaderSchema>;

/**
 * 通用线格式帧（两段式解析的第一段，ADR-026）：只约束帧骨架（type 受 snake_case、
 * id 存在时须 UUID、body 任意），供消费方「先取 type、再分发到具体 schema」。
 * 未知帧容忍（WS 服务端收帧侧）据此区分请求帧（带 id）与事件帧（无 id）。
 */
export const wireFrameSchema = z.object({
    header: frameHeaderSchema,
    body: z.unknown(),
});

export type WireFrame = z.infer<typeof wireFrameSchema>;

/** 扁平事件消息 */
export interface EventMessage<T extends string, B> {
    type: T;
    body: B;
}

/** 扁平请求/响应消息（UUID 关联） */
export interface RequestMessage<T extends string, B> {
    type: T;
    id: string;
    body: B;
}

/** 事件帧（单向通知，携带 id 即校验失败） */
export function eventFrameSchema<const T extends string, B extends z.ZodType>(type: T, body: B) {
    return z
        .object({
            header: z.strictObject({ type: z.literal(type) }),
            body,
        })
        .transform((frame) => {
            // zod v4 对泛型成员的对象输出推断不足（body 键丢失），此处用结构断言收拢
            const wire = frame as { header: { type: T }; body: z.output<B> };
            return { type: wire.header.type, body: wire.body } satisfies EventMessage<
                T,
                z.output<B>
            >;
        });
}

/** 请求/响应帧（id 必填） */
export function requestFrameSchema<const T extends string, B extends z.ZodType>(type: T, body: B) {
    return z
        .object({
            header: frameHeaderSchema.extend({ type: z.literal(type), id: z.uuid() }),
            body,
        })
        .transform((frame) => {
            const wire = frame as { header: { type: T; id: string }; body: z.output<B> };
            return {
                type: wire.header.type,
                id: wire.header.id,
                body: wire.body,
            } satisfies RequestMessage<T, z.output<B>>;
        });
}

/** 出帧：扁平消息 → 线格式 JSON 文本（单行，可直接走 WS 文本帧 / IPC JSON-lines） */
export function encodeFrame(message: {
    type: string;
    body: unknown;
    id?: string | undefined;
}): string {
    const header: { type: string; id?: string } = { type: message.type };
    if (message.id !== undefined) {
        header.id = message.id;
    }
    return JSON.stringify({ header, body: message.body });
}

/** 初始标准错误码（1.0.0：用于结构化错误体的可选 code 字段，非封闭集合） */
export const ERROR_CODES = {
    PROTOCOL_VERSION_MISMATCH: "PROTOCOL_VERSION_MISMATCH",
    AUTH_FAILED: "AUTH_FAILED",
    UNKNOWN_FRAME_TYPE: "UNKNOWN_FRAME_TYPE",
    INVALID_PARAMS: "INVALID_PARAMS",
    FORBIDDEN: "FORBIDDEN",
    TIMEOUT: "TIMEOUT",
    UNAVAILABLE: "UNAVAILABLE",
    INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type KnownErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** 结构化错误码（UPPER_SNAKE_CASE，允许未来/第三方扩展码） */
export const errorCodeSchema = z.string().regex(ERROR_CODE_PATTERN);

/** 通用错误结果体（1.0.0：ok:false + 非空 error + 可选结构化 code） */
export const errorBodySchema = z.object({
    ok: z.literal(false),
    error: z.string().min(1),
    code: errorCodeSchema.optional(),
});

export type ErrorBody = z.infer<typeof errorBodySchema>;

/** 毫秒时间戳（非负整数） */
export const timestampSchema = z.number().int().nonnegative();

/** 玩家唯一标识（1..64 位可打印非空白 ASCII；兼容 UUIDv3/v4、无连字符 UUID、Floodgate UUID 与基岩 XUID） */
export const playerUuidSchema = z.string().regex(PLAYER_UUID_PATTERN);

/** 服务器状态快照（WS status 事件、query_result(kind="status") 与 IPC status 共用） */
export const statusSnapshotSchema = z.object({
    /** 1 分钟 TPS 均值（Paper getTPS()[0]） */
    tps: z.number().nonnegative(),
    onlinePlayers: z.number().int().nonnegative(),
    uptimeSeconds: z.number().int().nonnegative(),
    /** 当前在线玩家名列表（可选，向后兼容） */
    players: z.array(z.string().min(1)).optional(),
});

export type StatusSnapshot = z.infer<typeof statusSnapshotSchema>;

/** 请求-响应的通用结果体 */
export const resultBodySchema = z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true) }),
    errorBodySchema,
]);

export type ResultBody = z.infer<typeof resultBodySchema>;

/**
 * IPC 侧命令执行结果体（v0.3.0；1.0.0 失败分支继承可选 code）：
 * ok 分支增可选 `output`（命令输出行，收集型 CommandSender 回传；空输出不产生字段——
 * JSON.stringify 落盘时 undefined 键自然省略）。
 * 仅供 IPC `execute_command_result` 使用（WS 侧 `command_result` 支持长输出分段，使用 `wsCommandResultBodySchema`）；
 * `broadcast_result` 保持无 output 的通用结果体。
 */
export const commandResultBodySchema = z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), output: z.array(z.string()).optional() }),
    errorBodySchema,
]);

export type CommandResultBody = z.infer<typeof commandResultBodySchema>;
