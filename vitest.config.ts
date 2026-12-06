/**
 * Vitest 配置
 *
 * 测试文件放在 tests/ 内（biome + tsc 独立纳入检查），只测包内纯逻辑。
 * 夹具一致性门禁（tests/fixtures.test.ts）以静态 import 引入根目录 fixtures 下的全部金样本 JSON，
 * 不用 node:fs 保持 src 零 Node API。
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["tests/**/*.test.ts"],
        environment: "node",
    },
});
