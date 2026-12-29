import { createHash } from "node:crypto"

export const generateDeterministicEntityId = (prefix: string, ...parts: string[]) =>
  `${prefix}_${createHash("sha256").update(parts.join(":")).digest("hex").slice(0, 32)}`
