import net from "node:net";

import { beforeAll, describe, expect, it } from "bun:test";

import { credentialCandidates, prepareDatabase } from "../src/utils/create-db";

const closedPort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

describe("credentialCandidates", () => {
  it("tries the libpq environment first, then postgres, then the OS user", () => {
    expect(credentialCandidates({ PGUSER: "app", PGPASSWORD: "secret" }, "jane")).toEqual([
      { user: "app", password: "secret" },
      { user: "postgres", password: "" },
      { user: "postgres", password: "postgres" },
      { user: "jane", password: "" },
    ]);
  });

  it("drops empty and repeated logins", () => {
    expect(credentialCandidates({ PGUSER: "postgres" }, "postgres")).toEqual([
      { user: "postgres", password: "" },
      { user: "postgres", password: "postgres" },
    ]);
    expect(credentialCandidates({}, "")).toEqual([
      { user: "postgres", password: "" },
      { user: "postgres", password: "postgres" },
    ]);
  });
});

describe("prepareDatabase without a terminal", () => {
  let port: number;

  beforeAll(async () => {
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
    port = await closedPort();
  });

  it("scaffolds without a database when the default PostgreSQL is unreachable", async () => {
    const result = await prepareDatabase({ projectName: "my-mercur", dbHost: "127.0.0.1", dbPort: port });

    expect(result).toEqual({ status: "skipped", reason: "postgres_unreachable" });
  });

  it("fails when the unreachable server was chosen with flags", async () => {
    const result = await prepareDatabase({
      projectName: "my-mercur",
      dbHost: "127.0.0.1",
      dbPort: port,
      explicit: true,
    });

    expect(result).toEqual({ status: "failed", reason: "postgres_unreachable" });
  });

  it("fails when the given connection string is unreachable", async () => {
    const result = await prepareDatabase({
      projectName: "my-mercur",
      dbConnectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
      explicit: true,
    });

    expect(result).toEqual({ status: "failed", reason: "postgres_unreachable" });
  });
});
