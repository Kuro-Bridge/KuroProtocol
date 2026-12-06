import { describe, expect, it } from "vitest";

import { ERROR_CODES, KNOWN_CAPABILITIES } from "../../src/index.ts";
import {
    advancementFrame,
    banFrame,
    bindingsUpdatedFrame,
    broadcastFrame,
    capabilitiesSchema,
    capabilitySchema,
    commandFrame,
    commandResultFrame,
    deathFrame,
    gameChatFrame,
    helloAckFrame,
    helloFrame,
    joinFrame,
    kickFrame,
    leaveFrame,
    pingFrame,
    platformChatFrame,
    pongFrame,
    type QueryResultBody,
    queryFrame,
    queryResultBodySchema,
    queryResultFrame,
    serverStartFrame,
    serverStopFrame,
    serverSwitchFrame,
    statusFrame,
    WS_INBOUND_TYPES,
    WS_OUTBOUND_TYPES,
    wsInboundFrame,
    wsOutboundFrame,
} from "../../src/messages/ws.ts";

const UUID = "123e4567-e89b-12d3-a456-426614174000";
const SAMPLE_UUID_V4 = "123e4567-e89b-42d3-a456-426614174000";
const SAMPLE_XUID = "2535412345678901";

describe("WS 侧 hello / hello_ack（1.0.0）", () => {
    it("合法 hello 通过，且 id 必填（UUID）", () => {
        const parsed = helloFrame.safeParse({
            header: { type: "hello", id: UUID },
            body: { peerId: "stub", platform: "stub", version: "1.0.0", protocolVersion: "1.0.0" },
        });
        expect(parsed.success).toBe(true);
    });

    it("缺 id 或 protocolVersion 非三元组被拒", () => {
        expect(
            helloFrame.safeParse({
                header: { type: "hello" },
                body: {
                    peerId: "stub",
                    platform: "stub",
                    version: "1.0.0",
                    protocolVersion: "1.0.0",
                },
            }).success,
        ).toBe(false);
        expect(
            helloFrame.safeParse({
                header: { type: "hello", id: UUID },
                body: {
                    peerId: "stub",
                    platform: "stub",
                    version: "1.0.0",
                    protocolVersion: "1.0",
                },
            }).success,
        ).toBe(false);
    });

    it("hello 的 token 与 client 可选且拒绝空串及非字符串", () => {
        const base = {
            peerId: "stub",
            platform: "napukettoqq",
            version: "1.0.0",
            protocolVersion: "1.0.0",
        };
        expect(
            helloFrame.safeParse({ header: { type: "hello", id: UUID }, body: base }).success,
        ).toBe(true);
        const withMeta = helloFrame.safeParse({
            header: { type: "hello", id: UUID },
            body: { ...base, token: "s3cret", client: "napukettoqq/1.0" },
        });
        expect(withMeta.success).toBe(true);
        if (withMeta.success) {
            expect(withMeta.data.body.client).toBe("napukettoqq/1.0");
            expect(withMeta.data.body.token).toBe("s3cret");
        }

        // 1.0.0: 空串被拒
        expect(
            helloFrame.safeParse({
                header: { type: "hello", id: UUID },
                body: { ...base, token: "" },
            }).success,
        ).toBe(false);
        expect(
            helloFrame.safeParse({
                header: { type: "hello", id: UUID },
                body: { ...base, client: "" },
            }).success,
        ).toBe(false);
        expect(
            helloFrame.safeParse({
                header: { type: "hello", id: UUID },
                body: { ...base, token: 123 },
            }).success,
        ).toBe(false);
        expect(
            helloFrame.safeParse({
                header: { type: "hello", id: UUID },
                body: { ...base, client: 42 },
            }).success,
        ).toBe(false);
    });

    it("capabilities 校验：有效、空数组、未知 snake_case、允许重复、max 64 边界、非法字符拒绝", () => {
        expect(capabilitySchema.safeParse(KNOWN_CAPABILITIES.COMMAND_STREAMING).success).toBe(true);
        expect(capabilitySchema.safeParse("future_feature_2").success).toBe(true);
        expect(capabilitySchema.safeParse("CamelCase").success).toBe(false);
        expect(capabilitySchema.safeParse("bad-dash").success).toBe(false);
        expect(capabilitySchema.safeParse("1starts_with_digit").success).toBe(false);
        expect(capabilitySchema.safeParse("").success).toBe(false);

        expect(capabilitiesSchema.safeParse([]).success).toBe(true);
        expect(
            capabilitiesSchema.safeParse([
                KNOWN_CAPABILITIES.COMMAND_STREAMING,
                KNOWN_CAPABILITIES.COMMAND_STREAMING,
                "future_cap",
            ]).success,
        ).toBe(true);
        expect(
            capabilitiesSchema.safeParse(Array.from({ length: 64 }, (_, i) => `cap_${i}`)).success,
        ).toBe(true);
        expect(
            capabilitiesSchema.safeParse(Array.from({ length: 65 }, (_, i) => `cap_${i}`)).success,
        ).toBe(false);

        const helloWithCaps = helloFrame.safeParse({
            header: { type: "hello", id: UUID },
            body: {
                peerId: "stub",
                platform: "stub",
                version: "1.0.0",
                protocolVersion: "1.0.0",
                capabilities: [KNOWN_CAPABILITIES.COMMAND_STREAMING, "custom_future_cap"],
            },
        });
        expect(helloWithCaps.success).toBe(true);
    });

    it("hello_ack ok 携带服务端身份/channelBindings/可选 capabilities；失败使用 error+可选 code，拒绝旧 reason", () => {
        const ok = helloAckFrame.safeParse({
            header: { type: "hello_ack", id: UUID },
            body: {
                ok: true,
                serverId: "srv-1",
                version: "1.0.0",
                protocolVersion: "1.0.0",
                channelBindings: ["10001", "10002"],
                capabilities: [KNOWN_CAPABILITIES.COMMAND_STREAMING],
            },
        });
        expect(ok.success).toBe(true);
        expect(
            helloAckFrame.safeParse({
                header: { type: "hello_ack", id: UUID },
                body: {
                    ok: true,
                    serverId: "srv-1",
                    version: "1.0.0",
                    protocolVersion: "1.0.0",
                    channelBindings: [],
                },
            }).success,
        ).toBe(true);

        // 1.0.0 失败体：error + 可选 code
        expect(
            helloAckFrame.safeParse({
                header: { type: "hello_ack", id: UUID },
                body: { ok: false, error: "protocol mismatch" },
            }).success,
        ).toBe(true);
        expect(
            helloAckFrame.safeParse({
                header: { type: "hello_ack", id: UUID },
                body: {
                    ok: false,
                    error: "auth failed",
                    code: ERROR_CODES.AUTH_FAILED,
                },
            }).success,
        ).toBe(true);

        // 拒绝旧版 reason 字段及非法错误体
        expect(
            helloAckFrame.safeParse({
                header: { type: "hello_ack", id: UUID },
                body: { ok: false, reason: "protocol mismatch" },
            }).success,
        ).toBe(false);
        expect(
            helloAckFrame.safeParse({
                header: { type: "hello_ack", id: UUID },
                body: { ok: false, error: "bad", code: "invalid-code" },
            }).success,
        ).toBe(false);
        expect(
            helloAckFrame.safeParse({
                header: { type: "hello_ack", id: UUID },
                body: { ok: false },
            }).success,
        ).toBe(false);
    });

    it("未知字段在解析后被安全剥离（前向兼容）", () => {
        const parsed = helloFrame.safeParse({
            header: { type: "hello", id: UUID },
            body: {
                peerId: "stub",
                platform: "stub",
                version: "1.0.0",
                protocolVersion: "1.0.0",
                futureField: "ignored",
            },
        });
        expect(parsed.success).toBe(true);
        if (parsed.success) {
            expect("futureField" in parsed.data.body).toBe(false);
        }
    });
});

describe("WS 侧心跳", () => {
    it("ping / pong 均为请求-响应帧（id 必填，非负整数 timestamp）", () => {
        expect(
            pingFrame.safeParse({
                header: { type: "ping", id: UUID },
                body: { timestamp: 1700000000000 },
            }).success,
        ).toBe(true);
        expect(
            pongFrame.safeParse({
                header: { type: "pong", id: UUID },
                body: { timestamp: 1700000000000 },
            }).success,
        ).toBe(true);
        expect(
            pingFrame.safeParse({ header: { type: "ping" }, body: { timestamp: 1 } }).success,
        ).toBe(false);
        expect(
            pingFrame.safeParse({ header: { type: "ping", id: UUID }, body: { timestamp: -1 } })
                .success,
        ).toBe(false);
    });
});

describe("WS 侧 chat 双向同型不同体", () => {
    it("游戏聊天（channel+playerName）与平台聊天（channel+sender）各自通过自己的 schema", () => {
        const game = {
            header: { type: "chat" },
            body: {
                channel: "10001",
                playerName: "Steve",
                playerUuid: SAMPLE_UUID_V4,
                content: "hello world",
            },
        };
        const platform = {
            header: { type: "chat" },
            body: { channel: "10001", sender: "群里的小明", content: "大家好" },
        };
        expect(gameChatFrame.safeParse(game).success).toBe(true);
        expect(platformChatFrame.safeParse(platform).success).toBe(true);
        expect(gameChatFrame.safeParse(platform).success).toBe(false);
        expect(platformChatFrame.safeParse(game).success).toBe(false);
        expect(
            platformChatFrame.safeParse({
                header: { type: "chat" },
                body: { sender: "小明", content: "大家好" },
            }).success,
        ).toBe(false);
    });
});

describe("WS 侧出站事件、playerUuid 与统一 eventEnvelopeFields（1.0.0）", () => {
    it("death 使用 playerName + message（允许空串），拒绝旧 player 字段", () => {
        expect(
            deathFrame.safeParse({
                header: { type: "death" },
                body: { channel: "10001", playerName: "Steve", message: "Steve 掉进了虚空" },
            }).success,
        ).toBe(true);
        expect(
            deathFrame.safeParse({
                header: { type: "death" },
                body: {
                    channel: "10001",
                    playerName: "Steve",
                    playerUuid: SAMPLE_XUID,
                    message: "",
                },
            }).success,
        ).toBe(true);
        // 拒绝旧版 player 字段
        expect(
            deathFrame.safeParse({
                header: { type: "death" },
                body: { channel: "10001", player: "Steve", message: "boom" },
            }).success,
        ).toBe(false);
        expect(
            deathFrame.safeParse({
                header: { type: "death", id: UUID },
                body: { channel: "10001", playerName: "Steve", message: "" },
            }).success,
        ).toBe(false);
    });

    it("8 个玩家事件均支持合法 playerUuid 并拒绝非法 playerUuid", () => {
        const validUuids = [
            "069a79f4-44e9-3726-a5be-fca90e38aaf5", // UUIDv3
            SAMPLE_UUID_V4, // UUIDv4
            "069a79f444e93726a5befca90e38aaf5", // 无连字符
            "00000000-0000-0000-0009-01f123456789", // Floodgate
            SAMPLE_XUID, // XUID
        ];
        for (const playerUuid of validUuids) {
            expect(
                joinFrame.safeParse({
                    header: { type: "join" },
                    body: { channel: "10001", playerName: "Steve", playerUuid },
                }).success,
            ).toBe(true);
        }

        const invalidUuids = ["", "bad space", "ctrl\x07", "x".repeat(65)];
        for (const playerUuid of invalidUuids) {
            expect(
                leaveFrame.safeParse({
                    header: { type: "leave" },
                    body: { channel: "10001", playerName: "Steve", playerUuid },
                }).success,
            ).toBe(false);
        }
    });

    it("全部 13 个出站事件均支持 eventEnvelopeFields（serverId / serverName / timestamp）", () => {
        const envelope = {
            serverId: "survival-1",
            serverName: "survival",
            timestamp: 1700000000000,
        };
        const samples = [
            {
                header: { type: "chat" },
                body: { channel: "10001", playerName: "Steve", content: "hi", ...envelope },
            },
            {
                header: { type: "join" },
                body: { channel: "10001", playerName: "Steve", ...envelope },
            },
            {
                header: { type: "leave" },
                body: { channel: "10001", playerName: "Steve", ...envelope },
            },
            {
                header: { type: "death" },
                body: { channel: "10001", playerName: "Steve", message: "", ...envelope },
            },
            {
                header: { type: "advancement" },
                body: {
                    channel: "10001",
                    playerName: "Steve",
                    advancementKey: "minecraft:story/root",
                    title: "Minecraft",
                    ...envelope,
                },
            },
            {
                header: { type: "kick" },
                body: { channel: "10001", playerName: "Steve", reason: "", ...envelope },
            },
            {
                header: { type: "ban" },
                body: { channel: "10001", playerName: "Steve", reason: "Cheating", ...envelope },
            },
            {
                header: { type: "server_switch" },
                body: {
                    channel: "10001",
                    playerName: "Steve",
                    fromServer: "lobby",
                    toServer: "survival",
                    ...envelope,
                },
            },
            {
                header: { type: "broadcast" },
                body: { channel: "10001", content: "系统公告", ...envelope },
            },
            {
                header: { type: "status" },
                body: { tps: 20, onlinePlayers: 1, uptimeSeconds: 100, ...envelope },
            },
            {
                header: { type: "server_start" },
                body: { ...envelope },
            },
            {
                header: { type: "server_stop" },
                body: { ...envelope },
            },
            {
                header: { type: "bindings_updated" },
                body: { channelBindings: ["10001"], ...envelope },
            },
        ];

        expect(samples).toHaveLength(13);
        for (const sample of samples) {
            const parsed = wsOutboundFrame.safeParse(sample);
            expect(parsed.success).toBe(true);
            if (parsed.success) {
                const body = parsed.data.body as Record<string, unknown>;
                expect(body["serverId"]).toBe("survival-1");
                expect(body["serverName"]).toBe("survival");
                expect(body["timestamp"]).toBe(1700000000000);
            }
        }

        // 非法 timestamp 拒绝
        expect(
            bindingsUpdatedFrame.safeParse({
                header: { type: "bindings_updated" },
                body: { channelBindings: [], timestamp: -1 },
            }).success,
        ).toBe(false);
        expect(
            statusFrame.safeParse({
                header: { type: "status" },
                body: { tps: 20, onlinePlayers: 0, uptimeSeconds: 10, timestamp: 1.5 },
            }).success,
        ).toBe(false);
        expect(
            serverStartFrame.safeParse({ header: { type: "server_start" }, body: { serverId: "" } })
                .success,
        ).toBe(false);
        expect(
            serverStopFrame.safeParse({ header: { type: "server_stop" }, body: { serverName: "" } })
                .success,
        ).toBe(false);
    });
});

describe("WS 侧 command / query 请求族与响应（1.0.0）", () => {
    it("command 请求：command + source{channel,userId} 必填", () => {
        expect(
            commandFrame.safeParse({
                header: { type: "command", id: UUID },
                body: {
                    command: "whitelist list",
                    source: { channel: "stub-channel", userId: "stub-admin" },
                },
            }).success,
        ).toBe(true);
        expect(
            commandFrame.safeParse({
                header: { type: "command", id: UUID },
                body: { command: "whitelist list" },
            }).success,
        ).toBe(false);
    });

    it("query 请求：kind 仅接受 status / bindings / players", () => {
        for (const kind of ["status", "bindings", "players"] as const) {
            expect(
                queryFrame.safeParse({ header: { type: "query", id: UUID }, body: { kind } })
                    .success,
            ).toBe(true);
        }
        expect(
            queryFrame.safeParse({
                header: { type: "query", id: UUID },
                body: { kind: "whitelist" },
            }).success,
        ).toBe(false);
    });

    it("command_result 完整合法与非法分片组合矩阵", () => {
        // 单帧模式（允许 output 元素为空串）
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: { ok: true },
            }).success,
        ).toBe(true);
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: { ok: true, output: ["line1", "", "line3"] },
            }).success,
        ).toBe(true);

        // 合法分片：带 totalChunks
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: {
                    ok: true,
                    output: ["line-1"],
                    chunkIndex: 0,
                    totalChunks: 2,
                    isFinal: false,
                },
            }).success,
        ).toBe(true);
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: {
                    ok: true,
                    output: ["line-2"],
                    chunkIndex: 1,
                    totalChunks: 2,
                    isFinal: true,
                },
            }).success,
        ).toBe(true);
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: {
                    ok: true,
                    output: ["only-chunk"],
                    chunkIndex: 0,
                    totalChunks: 1,
                    isFinal: true,
                },
            }).success,
        ).toBe(true);

        // 合法分片：未知 totalChunks（含空 EOF 尾帧）
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: { ok: true, output: ["part"], chunkIndex: 0, isFinal: false },
            }).success,
        ).toBe(true);
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: { ok: true, chunkIndex: 1, isFinal: true },
            }).success,
        ).toBe(true);

        // 中途失败（带可选 code）
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: { ok: false, error: "stream aborted", code: ERROR_CODES.TIMEOUT },
            }).success,
        ).toBe(true);
        expect(
            commandResultFrame.safeParse({
                header: { type: "command_result", id: UUID },
                body: { ok: false, error: "forbidden" },
            }).success,
        ).toBe(true);

        // 非法分片组合
        const invalidBodies: unknown[] = [
            // chunkIndex === totalChunks - 1 但 isFinal: false
            { ok: true, output: ["last"], chunkIndex: 1, totalChunks: 2, isFinal: false },
            // chunkIndex < totalChunks - 1 但 isFinal: true
            { ok: true, output: ["first"], chunkIndex: 0, totalChunks: 2, isFinal: true },
            // chunkIndex >= totalChunks
            { ok: true, output: ["oob"], chunkIndex: 2, totalChunks: 2, isFinal: true },
            // 仅提供其一或仅 totalChunks
            { ok: true, output: ["part"], chunkIndex: 0 },
            { ok: true, output: ["part"], isFinal: true },
            { ok: true, output: ["part"], totalChunks: 2 },
            // 类型或范围错误（不得被剥离进单帧模式）
            { ok: true, chunkIndex: "0", isFinal: true },
            { ok: true, chunkIndex: -1, isFinal: false },
            { ok: true, chunkIndex: 0, totalChunks: 0, isFinal: true },
            { ok: true, chunkIndex: 0, isFinal: "yes" },
            // 失败缺少 error
            { ok: false },
        ];
        for (const body of invalidBodies) {
            expect(
                commandResultFrame.safeParse({
                    header: { type: "command_result", id: UUID },
                    body,
                }).success,
            ).toBe(false);
        }
    });

    it("query_result 判别联合体与无 as TypeScript 类型收窄", () => {
        const statusRes = queryResultFrame.safeParse({
            header: { type: "query_result", id: UUID },
            body: {
                ok: true,
                kind: "status",
                data: { tps: 20, onlinePlayers: 1, uptimeSeconds: 60, players: ["Steve"] },
            },
        });
        expect(statusRes.success).toBe(true);
        if (statusRes.success) {
            const body: QueryResultBody = statusRes.data.body;
            if (body.ok && body.kind === "status") {
                const tps: number = body.data.tps;
                expect(tps).toBe(20);
            } else {
                expect.unreachable();
            }
        }

        const bindingsRes = queryResultBodySchema.safeParse({
            ok: true,
            kind: "bindings",
            data: ["10001", "10002"],
        });
        expect(bindingsRes.success).toBe(true);
        if (bindingsRes.success && bindingsRes.data.ok && bindingsRes.data.kind === "bindings") {
            const list: string[] = bindingsRes.data.data;
            expect(list).toEqual(["10001", "10002"]);
        }

        const playersRes = queryResultBodySchema.safeParse({
            ok: true,
            kind: "players",
            data: ["Steve", "Alex"],
        });
        expect(playersRes.success).toBe(true);
        if (playersRes.success && playersRes.data.ok && playersRes.data.kind === "players") {
            const list: string[] = playersRes.data.data;
            expect(list).toEqual(["Steve", "Alex"]);
        }

        const errRes = queryResultFrame.safeParse({
            header: { type: "query_result", id: UUID },
            body: { ok: false, error: "no status yet", code: ERROR_CODES.UNAVAILABLE },
        });
        expect(errRes.success).toBe(true);
        if (errRes.success && !errRes.data.body.ok) {
            expect(errRes.data.body.code).toBe("UNAVAILABLE");
        }

        // kind 与 data 不匹配 / 缺 kind 被拒
        expect(
            queryResultBodySchema.safeParse({
                ok: true,
                kind: "status",
                data: ["10001"],
            }).success,
        ).toBe(false);
        expect(
            queryResultBodySchema.safeParse({
                ok: true,
                kind: "bindings",
                data: { tps: 20, onlinePlayers: 0, uptimeSeconds: 0 },
            }).success,
        ).toBe(false);
        expect(queryResultBodySchema.safeParse({ ok: true, data: [] }).success).toBe(false);
        expect(
            queryResultBodySchema.safeParse({ ok: true, kind: "unknown", data: [] }).success,
        ).toBe(false);
    });
});

describe("WS 聚合帧集（按方向收敛）", () => {
    it("WS_INBOUND_TYPES（5）与 WS_OUTBOUND_TYPES（17）清单完整且无方向越界", () => {
        expect(WS_INBOUND_TYPES).toEqual(["hello", "ping", "chat", "command", "query"]);
        expect(WS_OUTBOUND_TYPES).toEqual([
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
        ]);
    });

    it("服务端收帧集与协议端收帧集方向严格隔离", () => {
        expect(
            wsInboundFrame.safeParse({
                header: { type: "hello", id: UUID },
                body: {
                    peerId: "stub",
                    platform: "stub",
                    version: "1.0.0",
                    protocolVersion: "1.0.0",
                },
            }).success,
        ).toBe(true);
        expect(
            wsInboundFrame.safeParse({
                header: { type: "chat" },
                body: { channel: "10001", playerName: "Steve", content: "hi" },
            }).success,
        ).toBe(false);
        expect(
            wsInboundFrame.safeParse({
                header: { type: "bindings_updated" },
                body: { channelBindings: [] },
            }).success,
        ).toBe(false);

        expect(
            wsOutboundFrame.safeParse({
                header: { type: "chat" },
                body: { channel: "10001", sender: "小明", content: "hi" },
            }).success,
        ).toBe(false);
        expect(
            wsOutboundFrame.safeParse({
                header: { type: "query_result", id: UUID },
                body: { ok: true, kind: "bindings", data: [] },
            }).success,
        ).toBe(true);
        expect(
            wsOutboundFrame.safeParse({
                header: { type: "death" },
                body: { channel: "10001", playerName: "Steve", message: "boom" },
            }).success,
        ).toBe(true);
    });

    it("扩展事件（advancement / kick / ban / broadcast / server_switch）校验", () => {
        expect(
            advancementFrame.safeParse({
                header: { type: "advancement" },
                body: {
                    channel: "10001",
                    playerName: "Steve",
                    advancementKey: "minecraft:story/mine_diamond",
                    title: "Diamonds!",
                    frameType: "task",
                },
            }).success,
        ).toBe(true);
        expect(
            advancementFrame.safeParse({
                header: { type: "advancement" },
                body: {
                    channel: "10001",
                    playerName: "Steve",
                    advancementKey: "minecraft:story/mine_diamond",
                    title: "Diamonds!",
                    frameType: "unknown",
                },
            }).success,
        ).toBe(false);
        expect(
            kickFrame.safeParse({
                header: { type: "kick" },
                body: { channel: "10001", playerName: "Griefer", reason: "", operator: "Console" },
            }).success,
        ).toBe(true);
        expect(
            banFrame.safeParse({
                header: { type: "ban" },
                body: { channel: "10001", playerName: "Cheater", reason: "Hacking" },
            }).success,
        ).toBe(true);
        expect(
            broadcastFrame.safeParse({
                header: { type: "broadcast" },
                body: {
                    channel: "10001",
                    content: "TPS 过低",
                    source: "tps_monitor",
                    level: "warn",
                },
            }).success,
        ).toBe(true);
        expect(
            broadcastFrame.safeParse({
                header: { type: "broadcast" },
                body: { channel: "10001", content: "msg", level: "debug" },
            }).success,
        ).toBe(false);
        expect(
            serverSwitchFrame.safeParse({
                header: { type: "server_switch" },
                body: {
                    channel: "10001",
                    playerName: "Steve",
                    fromServer: "lobby",
                    toServer: "survival",
                },
            }).success,
        ).toBe(true);
        expect(
            serverSwitchFrame.safeParse({
                header: { type: "server_switch" },
                body: {
                    channel: "10001",
                    playerName: "Steve",
                    fromServer: "",
                    toServer: "survival",
                },
            }).success,
        ).toBe(false);
    });
});
