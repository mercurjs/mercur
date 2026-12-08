import net from "node:net";

import { execa } from "execa";

import { checkPostgres } from "./check-postgres";

const IMAGE = "postgres:17";
const USER = "postgres";
const PASSWORD = "postgres";
const HOST = "127.0.0.1";
const READY_TIMEOUT_MS = 60_000;

export interface DockerPostgres {
  host: string;
  port: number;
  user: string;
  password: string;
  containerName: string;
}

export async function isDockerAvailable(): Promise<boolean> {
  try {
    await execa("docker", ["info"], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

const isPortFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, HOST, () => server.close(() => resolve(true)));
  });

const findFreePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, HOST, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

const containerExists = (name: string) =>
  execa("docker", ["container", "inspect", name]).then(
    () => true,
    () => false
  );

/**
 * Starts a PostgreSQL container published on loopback only, reusing the one a
 * previous run left behind for the same port.
 */
export async function startDockerPostgres(preferredPort: number): Promise<DockerPostgres> {
  const port = (await isPortFree(preferredPort)) ? preferredPort : await findFreePort();
  const containerName = `mercur-postgres-${port}`;

  if (await containerExists(containerName)) {
    await execa("docker", ["start", containerName]);
  } else {
    await execa("docker", [
      "run",
      "-d",
      "--name",
      containerName,
      "--restart",
      "unless-stopped",
      "-e",
      `POSTGRES_PASSWORD=${PASSWORD}`,
      "-p",
      `${HOST}:${port}:5432`,
      IMAGE,
    ]);
  }

  const connectionString = `postgresql://${USER}:${PASSWORD}@${HOST}:${port}/postgres`;
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if ((await checkPostgres({ connectionString })).ok) {
      return { host: HOST, port, user: USER, password: PASSWORD, containerName };
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`container ${containerName} did not accept connections within 60s`);
}
