import { describe, expect, it } from "vitest";

import { ERROR_CODES } from "../../src/index.ts";
import {
    broadcastRequestFrame,
    broadcastResultFrame,
    configReloadFrame,
    executeCommandRequestFrame,
    executeCommandResultFrame,
    gameChatEventFrame,
    ipcJavaInboundFrame,
    ipcNodeInboundFrame,
    playerDeathEventFrame,
    playerJoinEventFrame,
    playerQuitEventFrame,
    readyFrame,
    shutdownFrame,
    statusEventFrame,
} from "../../src/messages/ipc.ts";

const UUID = "123e4567-e89b-12d3-a456-426614174000";
const SAMPLE_UUID_V4 = "123e4567-e89b-42d3-a456-426614174000";
const SAMPLE_XUID = "2535412345678901";

describe("IPC ready（Node→Java）", () => {
    it("携带正整数端口，事件帧无 id", () => {
        expect(
            readyFrame.safeParse({ header: { type: "ready" }, body: { wsPort: 34567 } }).success,
        ).toBe(true);
        expect(
            readyFrame.safeParse({ header: { type: "ready" }, body: { wsPort: 0 } }).success,
        ).toBe(false);
        expect(
            readyFrame.safeParse({ header: { type: "ready", id: UUID }, body: { wsPort: 1 } })
                .success,
        ).toBe(false);
    });

    it("autoRestart 可选（v0.2.1）：缺省/true/false 均过，非布尔被拒", () => {
        const base = { header: { type: "ready" }, body: { wsPort: 1 } };
        expect(readyFrame.safeParse(base).success).toBe(true);
        expect(
            readyFrame.safeParse({ ...base, body: { wsPort: 1, autoRestart: true } }).success,
        ).toBe(true);
        const parsed = readyFrame.safeParse({
            header: { type: "ready" },
            body: { wsPort: 1, autoRestart: false },
        });
        expect(parsed.success).toBe(true);
        expect(parsed.success && parsed.data.body.autoRestart).toBe(false);
        expect(
            readyFrame.safeParse({ ...base, body: { wsPort: 1, autoRestart: "yes" } }).success,
        ).toBe(false);
    });
});

describe("IPC 请求-响应（UUID 关联，1.0.0 支持可选 code）", () => {
    it("broadcast / execute_command 请求必须带 id；broadcast 携带 channel", () => {
        expect(
            broadcastRequestFrame.safeParse({
                header: { type: "broadcast", id: UUID },
                body: { channel: "10001", message: "hi" },
            }).success,
        ).toBe(true);
        expect(
            executeCommandRequestFrame.safeParse({
                header: { type: "execute_command", id: UUID },
                body: { command: "list" },
            }).success,
        ).toBe(true);
        expect(
            broadcastRequestFrame.safeParse({
                header: { type: "broadcast" },
                body: { channel: "10001", message: "hi" },
            }).success,
        ).toBe(false);
        expect(
            broadcastRequestFrame.safeParse({
                header: { type: "broadcast", id: UUID },
                body: { message: "hi" },
            }).success,
        ).toBe(false);
    });

    it("result 帧接受 ok、ok:false+error 以及可选 code，拒绝裸 false 与非法 code", () => {
        expect(
            broadcastResultFrame.safeParse({
                header: { type: "broadcast_result", id: UUID },
                body: { ok: true },
            }).success,
        ).toBe(true);
        expect(
            broadcastResultFrame.safeParse({
                header: { type: "broadcast_result", id: UUID },
                body: { ok: false, error: "no players", code: ERROR_CODES.UNAVAILABLE },
            }).success,
        ).toBe(true);
        expect(
            broadcastResultFrame.safeParse({
                header: { type: "broadcast_result", id: UUID },
                body: { ok: false, error: "no players", code: "bad-code" },
            }).success,
        ).toBe(false);
        expect(
            broadcastResultFrame.safeParse({
                header: { type: "broadcast_result", id: UUID },
                body: { ok: false },
            }).success,
        ).toBe(false);
    });

    it("execute_command_result 可带 output 行数组与可选错误 code", () => {
        expect(
            executeCommandResultFrame.safeParse({
                header: { type: "execute_command_result", id: UUID },
                body: { ok: true, output: ["Whitelisted players: Steve"] },
            }).success,
        ).toBe(true);
        expect(
            executeCommandResultFrame.safeParse({
                header: { type: "execute_command_result", id: UUID },
                body: { ok: true, output: [] },
            }).success,
        ).toBe(true);
        expect(
            executeCommandResultFrame.safeParse({
                header: { type: "execute_command_result", id: UUID },
                body: { ok: true, output: "Steve" },
            }).success,
        ).toBe(false);
        expect(
            executeCommandResultFrame.safeParse({
                header: { type: "execute_command_result", id: UUID },
                body: { ok: false, error: "执行超时", code: ERROR_CODES.TIMEOUT },
            }).success,
        ).toBe(true);
    });
});

describe("IPC 事件（Java→Node，1.0.0）", () => {
    it("game_chat / player_join / player_quit 支持可选 playerUuid，拒绝非法 playerUuid", () => {
        expect(
            gameChatEventFrame.safeParse({
                header: { type: "game_chat" },
                body: { playerName: "Alex", playerUuid: SAMPLE_UUID_V4, content: "yo" },
            }).success,
        ).toBe(true);
        expect(
            playerJoinEventFrame.safeParse({
                header: { type: "player_join" },
                body: { playerName: "Alex", playerUuid: SAMPLE_XUID },
            }).success,
        ).toBe(true);
        expect(
            playerQuitEventFrame.safeParse({
                header: { type: "player_quit" },
                body: { playerName: "Alex", playerUuid: "069a79f444e93726a5befca90e38aaf5" },
            }).success,
        ).toBe(true);

        // 非法 playerUuid 被拒
        expect(
            gameChatEventFrame.safeParse({
                header: { type: "game_chat" },
                body: { playerName: "Alex", playerUuid: "has space", content: "yo" },
            }).success,
        ).toBe(false);
        expect(
            playerJoinEventFrame.safeParse({
                header: { type: "player_join" },
                body: { playerName: "Alex", playerUuid: "" },
            }).success,
        ).toBe(false);
        expect(
            playerQuitEventFrame.safeParse({
                header: { type: "player_quit" },
                body: { playerName: "Alex", playerUuid: "a".repeat(65) },
            }).success,
        ).toBe(false);
        expect(
            playerJoinEventFrame.safeParse({
                header: { type: "player_join", id: UUID },
                body: { playerName: "Alex" },
            }).success,
        ).toBe(false);
    });

    it("status 复用 statusSnapshotSchema（支持可选 players）", () => {
        const parsed = statusEventFrame.safeParse({
            header: { type: "status" },
            body: { tps: 19.9, onlinePlayers: 2, uptimeSeconds: 600, players: ["Steve", "Alex"] },
        });
        expect(parsed.success).toBe(true);
        if (parsed.success) {
            expect(parsed.data.body.players).toEqual(["Steve", "Alex"]);
        }
        expect(
            statusEventFrame.safeParse({
                header: { type: "status" },
                body: { tps: 19.9, onlinePlayers: 0, uptimeSeconds: 600 },
            }).success,
        ).toBe(true);
        expect(
            statusEventFrame.safeParse({
                header: { type: "status" },
                body: { tps: 19.9, onlinePlayers: 1, uptimeSeconds: 600, players: [""] },
            }).success,
        ).toBe(false);
        expect(
            statusEventFrame.safeParse({
                header: { type: "status" },
                body: { tps: 19.9, onlinePlayers: -1, uptimeSeconds: 600 },
            }).success,
        ).toBe(false);
    });

    it("player_death 对齐为 playerName + 可选 playerUuid + message（允许空串），拒绝旧 player 字段", () => {
        expect(
            playerDeathEventFrame.safeParse({
                header: { type: "player_death" },
                body: {
                    playerName: "Steve",
                    playerUuid: SAMPLE_UUID_V4,
                    message: "Steve 被僵尸杀死了",
                },
            }).success,
        ).toBe(true);
        expect(
            playerDeathEventFrame.safeParse({
                header: { type: "player_death" },
                body: { playerName: "Steve", message: "" },
            }).success,
        ).toBe(true);
        // 拒绝旧 player 字段
        expect(
            playerDeathEventFrame.safeParse({
                header: { type: "player_death" },
                body: { player: "Steve", message: "boom" },
            }).success,
        ).toBe(false);
        expect(
            playerDeathEventFrame.safeParse({
                header: { type: "player_death" },
                body: { playerName: "", message: "x" },
            }).success,
        ).toBe(false);
        expect(
            playerDeathEventFrame.safeParse({
                header: { type: "player_death", id: UUID },
                body: { playerName: "Steve", message: "" },
            }).success,
        ).toBe(false);
    });

    it("IPC 不引入 WS 的 serverId/serverName/timestamp 字段（未知字段剥离），shutdown/config_reload 保持不变", () => {
        const parsed = gameChatEventFrame.safeParse({
            header: { type: "game_chat" },
            body: {
                playerName: "Alex",
                content: "yo",
                serverId: "srv-1",
                serverName: "lobby",
                timestamp: 1700000000000,
            },
        });
        expect(parsed.success).toBe(true);
        if (parsed.success) {
            expect("serverId" in parsed.data.body).toBe(false);
            expect("serverName" in parsed.data.body).toBe(false);
            expect("timestamp" in parsed.data.body).toBe(false);
        }

        expect(
            shutdownFrame.safeParse({
                header: { type: "shutdown" },
                body: { reason: "plugin disable" },
            }).success,
        ).toBe(true);
        expect(
            configReloadFrame.safeParse({ header: { type: "config_reload" }, body: {} }).success,
        ).toBe(true);
    });
});

describe("IPC 聚合帧集（按进程侧收敛）", () => {
    it("Java 收帧集只接受 Node 发出的帧", () => {
        expect(
            ipcJavaInboundFrame.safeParse({ header: { type: "ready" }, body: { wsPort: 80 } })
                .success,
        ).toBe(true);
        expect(
            ipcJavaInboundFrame.safeParse({ header: { type: "shutdown" }, body: { reason: "x" } })
                .success,
        ).toBe(false);
    });

    it("Node 收帧集只接受 Java 发出的帧", () => {
        expect(
            ipcNodeInboundFrame.safeParse({
                header: { type: "game_chat" },
                body: { playerName: "A", content: "b" },
            }).success,
        ).toBe(true);
        expect(
            ipcNodeInboundFrame.safeParse({ header: { type: "ready" }, body: { wsPort: 80 } })
                .success,
        ).toBe(false);
        expect(
            ipcNodeInboundFrame.safeParse({
                header: { type: "player_death" },
                body: { playerName: "Steve", message: "" },
            }).success,
        ).toBe(true);
        expect(
            ipcNodeInboundFrame.safeParse({ header: { type: "config_reload" }, body: {} }).success,
        ).toBe(true);
        expect(
            ipcJavaInboundFrame.safeParse({ header: { type: "config_reload" }, body: {} }).success,
        ).toBe(false);
    });
});
