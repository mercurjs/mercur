import type { E2EConfig } from "e2e"
import { web } from "@e2e-dev/web"
import { claudeCode } from "@e2e-dev/acp"

const stack = process.env.FACTORY_STACK ?? "stack.sh"

export default {
  agents: { default: { executor: claudeCode({ model: "sonnet" }) } },
  timeout: 300_000,
  targets: [
    {
      engine: web(),
      app: {
        url: "http://localhost:7100",
        command: {
          executable: "sh",
          args: [stack],
          inheritEnv: ["FACTORY_*", "PATH", "HOME", "DB_*"],
          startupTimeout: 900_000,
          shutdownTimeout: 30_000,
          log: "stack.log",
        },
      },
    },
  ],
} satisfies E2EConfig
