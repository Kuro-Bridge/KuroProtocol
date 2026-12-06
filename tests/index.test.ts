import { describe, expect, it } from "vitest";

import {
    ERROR_CODES,
    encodeFrame,
    errorBodySchema,
    errorCodeSchema,
    isProtocolVersionCompatible,
    KNOWN_CAPABILITIES,
    PROTOCOL_NAME,
    PROTOCOL_VERSION,
    playerUuidSchema,
    statusSnapshotSchema,
    timestampSchema,
    WS_INBOUND_TYPES,
    WS_OUTBOUND_TYPES,
    WS_SUBPROTOCOL,
    wireFrameSchema,
} from "../src/index.ts";

describe("protocol 元信息（1.0.0）", () => {
    it("协议名、版本号与 WS 子协议符合 1.0.0 规范", () => {
        expect(PROTOCOL_NAME).toBe("kurobridge-ws");
        expect(PROTOCOL_VERSION).toBe("1.0.0");
        expect(WS_SUBPROTOCOL).toBe("kurobridge-ws.v1");
        expect(KNOWN_CAPABILITIES.COMMAND_STREAMING).toBe("command_streaming");
        expect(WS_INBOUND_TYPES).toHaveLength(5);
        expect(WS_OUTBOUND_TYPES).toHaveLength(17);
    });
});

describe("协议版本兼容判定（1.0.0，ADR-026：主版本相同即兼容）", () => {
    it("同主版本兼容：1.0.0 与 1.1.0 / 1.0.1 互相兼容", () => {
        expect(isProtocolVersionCompatible("1.0.0", PROTOCOL_VERSION)).toBe(true);
        expect(isProtocolVersionCompatible("1.1.0", PROTOCOL_VERSION)).toBe(true);
        expect(isProtocolVersionCompatible(PROTOCOL_VERSION, "1.2.3")).toBe(true);
        expect(isProtocolVersionCompatible("0.2.0", "0.3.0")).toBe(true);
    });

    it("主版本不同（如 0.5.0 / 2.0.0）或格式非法均不兼容", () => {
        expect(isProtocolVersionCompatible("0.5.0", PROTOCOL_VERSION)).toBe(false);
        expect(isProtocolVersionCompatible(PROTOCOL_VERSION, "0.5.0")).toBe(false);
        expect(isProtocolVersionCompatible("2.0.0", PROTOCOL_VERSION)).toBe(false);
        expect(isProtocolVersionCompatible("1.0", PROTOCOL_VERSION)).toBe(false);
        expect(isProtocolVersionCompatible("latest", PROTOCOL_VERSION)).toBe(false);
        expect(isProtocolVersionCompatible("", PROTOCOL_VERSION)).toBe(false);
    });
});

describe("通用原语与错误模型（1.0.0）", () => {
    it("ERROR_CODES、errorCodeSchema 与 errorBodySchema", () => {
        expect(ERROR_CODES.PROTOCOL_VERSION_MISMATCH).toBe("PROTOCOL_VERSION_MISMATCH");
        expect(ERROR_CODES.AUTH_FAILED).toBe("AUTH_FAILED");
        expect(ERROR_CODES.UNKNOWN_FRAME_TYPE).toBe("UNKNOWN_FRAME_TYPE");
        expect(ERROR_CODES.INVALID_PARAMS).toBe("INVALID_PARAMS");
        expect(ERROR_CODES.FORBIDDEN).toBe("FORBIDDEN");
        expect(ERROR_CODES.TIMEOUT).toBe("TIMEOUT");
        expect(ERROR_CODES.UNAVAILABLE).toBe("UNAVAILABLE");
        expect(ERROR_CODES.INTERNAL_ERROR).toBe("INTERNAL_ERROR");

        for (const code of Object.values(ERROR_CODES)) {
            expect(errorCodeSchema.safeParse(code).success).toBe(true);
        }
        expect(errorCodeSchema.safeParse("CUSTOM_ERR_2").success).toBe(true);
        expect(errorCodeSchema.safeParse("lower_case").success).toBe(false);
        expect(errorCodeSchema.safeParse("1BAD").success).toBe(false);
        expect(errorCodeSchema.safeParse("").success).toBe(false);

        expect(errorBodySchema.safeParse({ ok: false, error: "boom" }).success).toBe(true);
        expect(
            errorBodySchema.safeParse({
                ok: false,
                error: "auth failed",
                code: ERROR_CODES.AUTH_FAILED,
            }).success,
        ).toBe(true);
        expect(errorBodySchema.safeParse({ ok: false, error: "" }).success).toBe(false);
        expect(errorBodySchema.safeParse({ ok: true, error: "x" }).success).toBe(false);
    });

    it("timestampSchema 与 statusSnapshotSchema", () => {
        expect(timestampSchema.safeParse(0).success).toBe(true);
        expect(timestampSchema.safeParse(1700000000000).success).toBe(true);
        expect(timestampSchema.safeParse(-1).success).toBe(false);
        expect(timestampSchema.safeParse(1.5).success).toBe(false);

        expect(
            statusSnapshotSchema.safeParse({
                tps: 20,
                onlinePlayers: 1,
                uptimeSeconds: 10,
                players: ["Steve"],
            }).success,
        ).toBe(true);
    });

    it("playerUuidSchema 合法与非法格式", () => {
        const validIds = [
            "123e4567-e89b-12d3-a456-426614174000", // UUIDv4
            "069a79f4-44e9-3726-a5be-fca90e38aaf5", // 离线 UUIDv3
            "069a79f444e93726a5befca90e38aaf5", // 无连字符 UUID
            "00000000-0000-0000-0009-01f123456789", // Floodgate UUID
            "2535412345678901", // 基岩版 XUID
            "a".repeat(64), // 64 字符边界
        ];
        for (const id of validIds) {
            expect(playerUuidSchema.safeParse(id).success).toBe(true);
        }

        const invalidIds = [
            "",
            "has space",
            "has\ttab",
            "has\nnewline",
            "ctrl\x00char",
            "ctrl\x1fchar",
            "del\x7fchar",
            "非ASCII",
            "a".repeat(65),
        ];
        for (const id of invalidIds) {
            expect(playerUuidSchema.safeParse(id).success).toBe(false);
        }
    });
});

describe("通用线格式帧 wireFrameSchema 与 encodeFrame", () => {
    it("只约束骨架：type 受 snake_case、id 可选（存在时须 UUID）、body 任意", () => {
        expect(
            wireFrameSchema.safeParse({
                header: { type: "anything_new" },
                body: { whatever: true },
            }).success,
        ).toBe(true);
        expect(
            wireFrameSchema.safeParse({
                header: { type: "anything_new", id: "123e4567-e89b-12d3-a456-426614174000" },
                body: null,
            }).success,
        ).toBe(true);
        expect(wireFrameSchema.safeParse({ header: { type: "BadType" }, body: {} }).success).toBe(
            false,
        );
        expect(
            wireFrameSchema.safeParse({
                header: { type: "x", id: "not-a-uuid" },
                body: {},
            }).success,
        ).toBe(false);
        expect(wireFrameSchema.safeParse({ header: {}, body: {} }).success).toBe(false);
    });

    it("encodeFrame 接受 string | undefined 的 id 且省略未定义的 id", () => {
        const optionalId: string | undefined = undefined;
        const withId = JSON.parse(
            encodeFrame({
                type: "command_result",
                id: "123e4567-e89b-12d3-a456-426614174000",
                body: { ok: true },
            }),
        );
        expect(withId.header.id).toBe("123e4567-e89b-12d3-a456-426614174000");

        const withoutId = JSON.parse(encodeFrame({ type: "death", body: { ok: 1 } }));
        expect("id" in withoutId.header).toBe(false);

        const explicitUndefinedId = JSON.parse(
            encodeFrame({ type: "death", id: optionalId, body: { ok: 1 } }),
        );
        expect("id" in explicitUndefinedId.header).toBe(false);
    });
});
