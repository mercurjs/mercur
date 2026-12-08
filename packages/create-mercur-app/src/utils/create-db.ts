import os from "node:os";
import path from "path";

import { execa } from "execa";
import type { Ora } from "ora";
import pg from "pg";
import prompts from "prompts";

import {
  checkPostgres,
  classifyPostgresError,
  hostAndPort,
  printPostgresFix,
  type PostgresFailure,
} from "./check-postgres";
import { isDockerAvailable, startDockerPostgres } from "./docker-postgres";
import { getPackageManager } from "./get-package-manager";
import { highlighter } from "./highlighter";
import { logger } from "./logger";
import { manageEnvFiles } from "./manage-env-files";
import { markDemoDataSeeded } from "./mark-demo-data";
import { spinner } from "./spinner";

const DEFAULT_DB_HOST = "localhost";
const DEFAULT_DB_PORT = 5432;
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1"];
const API_DIR = "packages/api";
const ADMIN_EMAIL = "admin@mercur-test.com";

interface DbSetupArgs {
  projectDir: string;
  spinner?: Ora;
}

export type DatabaseFailureReason =
  | "postgres_unreachable"
  | "postgres_auth"
  | "postgres_unknown"
  | "database_missing"
  | "database_exists"
  | "database_create"
  | "docker"
  | "build"
  | "migrate"
  | "seed";

export type DatabaseSource = "local" | "docker" | "connection_string";

export interface PreparedDatabase {
  dbName: string;
  connectionString: string;
}

export type PrepareDatabaseResult =
  | ({ status: "ready"; source: DatabaseSource } & PreparedDatabase)
  | { status: "skipped"; reason: DatabaseFailureReason }
  | { status: "failed"; reason: DatabaseFailureReason };

export interface SetupDatabaseResult {
  success: boolean;
  dbName: string;
  connectionString: string | null;
  reason?: DatabaseFailureReason;
  inviteToken?: string | null;
  publishableKey?: string | null;
}

interface Server {
  host: string;
  port: number;
}

interface Login {
  user: string;
  password: string;
}

type Target =
  | { kind: "connection-string"; connectionString: string }
  | ({ kind: "server"; source: "local" | "docker"; login?: Login } & Server);

type Attempt =
  | { ok: true; database: PreparedDatabase }
  | { ok: false; reason: DatabaseFailureReason; failure?: PostgresFailure; message?: string };

const POSTGRES_FAILURE_REASONS: Record<PostgresFailure["reason"], DatabaseFailureReason> = {
  unreachable: "postgres_unreachable",
  auth: "postgres_auth",
  "missing-database": "database_missing",
  unknown: "postgres_unknown",
};

const postgresFailure = (failure: PostgresFailure): Attempt => ({
  ok: false,
  reason: POSTGRES_FAILURE_REASONS[failure.reason],
  failure,
});

/**
 * Resolves credentials and creates the project database before anything is
 * downloaded or installed, so a missing or misconfigured PostgreSQL surfaces in
 * seconds instead of after the dependency install. A failure is not fatal: an
 * interactive run is offered a way forward, and a non-interactive run that
 * didn't ask for a specific database scaffolds without one.
 */
export async function prepareDatabase(args: {
  projectName: string;
  dbConnectionString?: string;
  dbHost?: string;
  dbPort?: number;
  /** The database was chosen with flags, so falling back silently would be wrong. */
  explicit?: boolean;
  spinner?: Ora;
}): Promise<PrepareDatabaseResult> {
  const interactive = Boolean(process.stdin.isTTY);
  const server: Server = {
    host: args.dbHost ?? DEFAULT_DB_HOST,
    port: args.dbPort ?? DEFAULT_DB_PORT,
  };

  let target: Target = args.dbConnectionString
    ? { kind: "connection-string", connectionString: args.dbConnectionString }
    : { kind: "server", source: "local", ...server };

  const run = (): Promise<Attempt> =>
    target.kind === "connection-string"
      ? useConnectionString(target.connectionString, args.projectName)
      : createProjectDatabase({
          target,
          projectName: args.projectName,
          interactive,
          spinner: args.spinner,
        });

  let attempt = await run();

  while (!attempt.ok) {
    args.spinner?.stop();

    const failedAt =
      target.kind === "connection-string"
        ? hostAndPort(target.connectionString, server)
        : { host: target.host, port: target.port };

    if (attempt.failure) {
      printPostgresFix(attempt.failure, failedAt, { skipDbHint: !interactive && Boolean(args.explicit) });
    } else if (attempt.message) {
      logger.error(attempt.message);
    }

    if (!interactive) {
      if (args.explicit) {
        return { status: "failed", reason: attempt.reason };
      }
      logger.warn("No usable PostgreSQL found, so the project is created without a database.");
      return { status: "skipped", reason: attempt.reason };
    }

    const isLocal = LOCAL_HOSTS.includes(failedAt.host);
    const choice = await askRecovery({
      canRetry: attempt.reason !== "docker",
      canUseDocker: isLocal && (await isDockerAvailable()),
    });

    if (choice === "skip") {
      return { status: "skipped", reason: attempt.reason };
    }
    if (!choice) {
      return { status: "failed", reason: attempt.reason };
    }

    if (choice === "connection-string") {
      const connectionString = await askConnectionString();
      if (!connectionString) {
        continue;
      }
      target = { kind: "connection-string", connectionString };
    }

    if (choice === "docker") {
      args.spinner?.start("Starting PostgreSQL in Docker (the first run downloads the image)...");
      try {
        const container = await startDockerPostgres(server.port);
        args.spinner?.info(
          `PostgreSQL is running in the Docker container ${highlighter.info(container.containerName)}.`
        );
        target = {
          kind: "server",
          source: "docker",
          host: container.host,
          port: container.port,
          login: { user: container.user, password: container.password },
        };
      } catch (err) {
        attempt = {
          ok: false,
          reason: "docker",
          message: `Could not start PostgreSQL in Docker${err instanceof Error ? `: ${err.message}` : ""}.`,
        };
        continue;
      }
    }

    args.spinner?.start("Preparing database...");
    attempt = await run();
  }

  return {
    status: "ready",
    source: target.kind === "connection-string" ? "connection_string" : target.source,
    ...attempt.database,
  };
}

type Recovery = "docker" | "retry" | "connection-string" | "skip";

async function askRecovery({
  canRetry,
  canUseDocker,
}: {
  canRetry: boolean;
  canUseDocker: boolean;
}): Promise<Recovery | undefined> {
  const choices: { title: string; value: Recovery }[] = [];
  if (canUseDocker) {
    choices.push({ title: "Start PostgreSQL in Docker for me", value: "docker" });
  }
  if (canRetry) {
    choices.push({ title: "Try again", value: "retry" });
  }
  choices.push(
    { title: "Enter a PostgreSQL connection string", value: "connection-string" },
    { title: "Continue without a database (set it up later)", value: "skip" }
  );

  const { recovery } = await prompts({
    type: "select",
    name: "recovery",
    message: "How would you like to continue?",
    choices,
    initial: 0,
  });

  return recovery as Recovery | undefined;
}

async function askConnectionString(): Promise<string | undefined> {
  const { connectionString } = await prompts({
    type: "text",
    name: "connectionString",
    message: "PostgreSQL connection string",
    initial: "postgresql://postgres:postgres@localhost:5432/postgres",
    format: (value: string) => value.trim(),
    validate: (value: string) =>
      /^postgres(ql)?:\/\/.+/.test(value.trim()) || "Expected postgresql://user:password@host:port/database",
  });

  return connectionString || undefined;
}

async function useConnectionString(connectionString: string, projectName: string): Promise<Attempt> {
  const check = await checkPostgres({ connectionString });
  if (!check.ok) {
    return postgresFailure(check);
  }
  return {
    ok: true,
    database: { dbName: databaseNameOf(connectionString) ?? projectName, connectionString },
  };
}

async function createProjectDatabase({
  target,
  projectName,
  interactive,
  spinner: spinnerRef,
}: {
  target: Server & { login?: Login };
  projectName: string;
  interactive: boolean;
  spinner?: Ora;
}): Promise<Attempt> {
  const { host, port } = target;

  const credentials = await resolveCredentials({
    host,
    port,
    logins: target.login ? [target.login] : credentialCandidates(),
    interactive: interactive && !target.login,
    spinner: spinnerRef,
  });
  if (!("client" in credentials)) {
    return postgresFailure(credentials);
  }

  const { client } = credentials;
  try {
    const dbName = await pickDatabaseName({
      client,
      initial: projectName.replace(/[^a-zA-Z0-9]/g, "-"),
      interactive,
      spinner: spinnerRef,
    });
    if (!dbName) {
      return { ok: false, reason: "database_exists" };
    }

    if (spinnerRef) {
      spinnerRef.text = `Creating database "${dbName}"...`;
    }
    await client.query(`CREATE DATABASE "${dbName}"`);

    return {
      ok: true,
      database: {
        dbName,
        connectionString: formatConnectionString({
          user: credentials.user,
          password: credentials.password,
          host,
          port,
          db: dbName,
        }),
      },
    };
  } catch (err) {
    return {
      ok: false,
      reason: "database_create",
      message: `Error creating database${err instanceof Error ? `: ${err.message}` : ""}.`,
    };
  } finally {
    await client.end().catch(() => {});
  }
}

export async function initializeDatabase(
  args: DbSetupArgs & PreparedDatabase
): Promise<SetupDatabaseResult> {
  const { projectDir, spinner, dbName, connectionString } = args;

  // Medusa needs DATABASE_URL in .env before running migrations
  await manageEnvFiles({
    projectDir,
    databaseUri: connectionString,
  });

  const migration = await runMigrations({ projectDir, spinner, connectionString });
  if (!migration.ok) {
    return { success: false, dbName, connectionString: null, reason: migration.step };
  }

  const seeded = await seedDatabase({ projectDir, spinner });
  if (!seeded) {
    return { success: false, dbName, connectionString: null, reason: "seed" };
  }

  await markDemoDataSeeded({ connectionString });

  const inviteToken = await createAdminInvite({ projectDir });

  const publishableKey = await getPublishableKey({ connectionString });

  // Now that the storefront .env exists, inject the seeded publishable key.
  if (publishableKey) {
    await manageEnvFiles({
      projectDir,
      databaseUri: connectionString,
      publishableKey,
    });
  }

  return {
    success: true,
    dbName,
    connectionString,
    inviteToken,
    publishableKey,
  };
}

async function getPublishableKey({
  connectionString,
}: {
  connectionString: string;
}): Promise<string | null> {
  const client = new pg.Client({ connectionString });

  try {
    await client.connect();
    const result = await client.query(
      `SELECT token FROM api_key WHERE type = 'publishable' AND revoked_at IS NULL AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1;`
    );
    return result.rows[0]?.token ?? null;
  } catch (err) {
    logger.error(
      `Error reading publishable API key${err instanceof Error ? `: ${err.message}` : ""}.`
    );
    return null;
  } finally {
    await client.end().catch(() => {});
  }
}

interface Credentials {
  client: pg.Client;
  user: string;
  password: string;
}

/**
 * Connects to the `postgres` maintenance database, falling back to the
 * connection's default database (Postgres resolves it to the username) on
 * servers where `postgres` was dropped.
 */
async function connectToMaintenanceDb(connection: {
  user: string;
  password: string;
  host: string;
  port: number;
}): Promise<pg.Client> {
  const connect = async (database?: string) => {
    const client = new pg.Client({ ...connection, database, connectionTimeoutMillis: 5000 });
    try {
      await client.connect();
      return client;
    } catch (err) {
      await client.end().catch(() => {});
      throw err;
    }
  };

  try {
    return await connect("postgres");
  } catch (err) {
    if (classifyPostgresError(err).reason !== "missing-database") {
      throw err;
    }
    return connect();
  }
}

/**
 * Logins worth trying before asking: the libpq environment, the stock
 * `postgres` superuser with no password or the Docker image's usual one, and
 * the OS user, which Homebrew and Postgres.app make the superuser.
 */
export function credentialCandidates(
  env: NodeJS.ProcessEnv = process.env,
  osUser: string = osUsername()
): Login[] {
  const candidates: Login[] = [
    { user: env.PGUSER ?? "", password: env.PGPASSWORD ?? "" },
    { user: "postgres", password: "" },
    { user: "postgres", password: "postgres" },
    { user: osUser, password: "" },
  ];

  const seen = new Set<string>();
  return candidates.filter(({ user, password }) => {
    const key = `${user}\0${password}`;
    if (!user || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function osUsername(): string {
  try {
    return os.userInfo().username;
  } catch {
    return "";
  }
}

async function resolveCredentials({
  host,
  port,
  logins,
  interactive,
  spinner: spinnerRef,
}: {
  host: string;
  port: number;
  logins: Login[];
  interactive: boolean;
  spinner?: Ora;
}): Promise<Credentials | PostgresFailure> {
  if (spinnerRef) {
    spinnerRef.text = `Connecting to PostgreSQL at ${host}:${port}...`;
  }

  let rejection: PostgresFailure = {
    ok: false,
    reason: "auth",
    message: "no login was accepted",
  };

  for (const login of logins) {
    try {
      const client = await connectToMaintenanceDb({ ...login, host, port });
      return { client, ...login };
    } catch (err) {
      rejection = classifyPostgresError(err);
      if (rejection.reason !== "auth") {
        return rejection;
      }
    }
  }

  if (!interactive) {
    return rejection;
  }

  spinnerRef?.stop();

  logger.break();
  logger.log(
    `PostgreSQL at ${host}:${port} needs a username and password. Enter the credentials Mercur should use to create the project database.`
  );
  logger.break();

  const MAX_ATTEMPTS = 3;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const attemptSuffix = attempt > 1 ? ` (attempt ${attempt}/${MAX_ATTEMPTS})` : "";

    const answers = await prompts([
      {
        type: "text",
        name: "postgresUsername",
        message: `Enter your Postgres username${attemptSuffix}`,
        initial: "postgres",
      },
      {
        type: "password",
        name: "postgresPassword",
        message: "Enter your Postgres password",
      },
    ]);

    if (!answers.postgresUsername) {
      return { ok: false, reason: "auth", message: "no credentials entered" };
    }

    const user = answers.postgresUsername as string;
    const password = (answers.postgresPassword as string | undefined) ?? "";

    spinnerRef?.start("Connecting to PostgreSQL...");

    try {
      const client = await connectToMaintenanceDb({ user, password, host, port });
      return { client, user, password };
    } catch (err) {
      spinnerRef?.stop();
      rejection = classifyPostgresError(err);
      if (attempt < MAX_ATTEMPTS && rejection.reason === "auth") {
        logger.warn(`Attempt ${attempt}/${MAX_ATTEMPTS} failed: ${rejection.message}`);
        continue;
      }
      return rejection;
    }
  }

  return rejection;
}

async function pickDatabaseName({
  client,
  initial,
  interactive,
  spinner: spinnerRef,
}: {
  client: pg.Client;
  initial: string;
  interactive: boolean;
  spinner?: Ora;
}): Promise<string | null> {
  let dbName = initial;
  let suffix = 2;

  while (await doesDbExist(client, dbName)) {
    if (!interactive) {
      dbName = `${initial}-${suffix++}`;
      continue;
    }

    spinnerRef?.stop();
    const { newDbName } = await prompts({
      type: "text",
      name: "newDbName",
      message: `A database named "${dbName}" already exists. Enter a name for the new database:`,
      initial: `${initial}-2`,
      validate: (input: string) => (input && input.trim().length > 0) || "Name is required",
    });

    if (!newDbName) {
      logger.error(
        `Database "${dbName}" already exists. Drop it (dropdb ${dbName}), choose another project name, or pass --db-connection-string to use it as is.`
      );
      return null;
    }

    dbName = (newDbName as string).trim();
    spinnerRef?.start(`Checking database "${dbName}"...`);
  }

  return dbName;
}

async function doesDbExist(
  client: pg.Client,
  dbName: string
): Promise<boolean> {
  const result = await client.query(
    "SELECT 1 FROM pg_catalog.pg_database WHERE datname = $1",
    [dbName]
  );
  return (result.rowCount ?? 0) > 0;
}

function databaseNameOf(connectionString: string): string | null {
  try {
    const name = decodeURIComponent(new URL(connectionString).pathname.slice(1));
    return name || null;
  } catch {
    return null;
  }
}

function formatConnectionString({
  user,
  password,
  host,
  port = DEFAULT_DB_PORT,
  db,
}: {
  user: string;
  password: string;
  host: string;
  port?: number;
  db: string;
}): string {
  const encodedPassword = encodeURIComponent(password);
  return `postgresql://${encodeURIComponent(user)}:${encodedPassword}@${host}:${port}/${db}`;
}

async function migrationsTableExists(connectionString: string): Promise<boolean> {
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    const result = await client.query(
      "SELECT to_regclass('public.mikro_orm_migrations') IS NOT NULL AS exists"
    );
    return Boolean(result.rows[0]?.exists);
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

function lastLines(output: string, count = 20): string {
  return output.trim().split("\n").slice(-count).join("\n");
}

async function runMigrations({
  projectDir,
  spinner: parentSpinner,
  connectionString,
}: DbSetupArgs & { connectionString: string }): Promise<
  { ok: true } | { ok: false; step: "build" | "migrate" }
> {
  const apiDir = path.join(projectDir, API_DIR);
  const packageManager = await getPackageManager(apiDir);
  const migrationSpinner = parentSpinner || spinner("Running migrations...").start();

  const buildCmd = packageManager === "yarn"
    ? ["yarn", "run", "build"]
    : packageManager === "pnpm"
      ? ["pnpm", "run", "build"]
      : packageManager === "bun"
        ? ["bun", "run", "build"]
        : ["npm", "run", "build"];

  const runnerCmd = packageManager === "yarn"
    ? ["yarn"]
    : packageManager === "pnpm"
      ? ["pnpm", "exec"]
      : packageManager === "bun"
        ? ["bunx"]
        : ["npx"];

  let output = "";
  let step: "build" | "migrate" = "build";
  try {
    // Build first - compiles TypeScript so ts-node is not needed
    migrationSpinner.text = "Building project...";
    await execa(buildCmd[0], buildCmd.slice(1), { cwd: apiDir });

    step = "migrate";
    migrationSpinner.text = "Running database migrations...";
    const result = await execa(
      runnerCmd[0],
      [...runnerCmd.slice(1), "medusa", "db:migrate"],
      { cwd: apiDir, all: true }
    );
    output = result.all ?? "";
  } catch (err) {
    output =
      (err as { all?: string }).all ?? (err instanceof Error ? err.message : String(err));
  }

  // `db:migrate` can exit 0 without migrating, so confirm against the database.
  if (await migrationsTableExists(connectionString)) {
    if (!parentSpinner) {
      migrationSpinner.succeed("Migrations completed successfully.");
    }
    return { ok: true };
  }

  migrationSpinner.fail("Failed to run migrations.");
  if (output) {
    logger.log(lastLines(output));
  }
  const check = await checkPostgres({ connectionString });
  if (!check.ok) {
    printPostgresFix(
      check,
      hostAndPort(connectionString, { host: DEFAULT_DB_HOST, port: DEFAULT_DB_PORT })
    );
  }
  return { ok: false, step };
}

async function createAdminInvite({ projectDir }: { projectDir: string }): Promise<string | null> {
  const apiDir = path.join(projectDir, API_DIR);
  const packageManager = await getPackageManager(apiDir);

  const runnerCmd = packageManager === "yarn"
    ? ["yarn"]
    : packageManager === "pnpm"
      ? ["pnpm", "exec"]
      : packageManager === "bun"
        ? ["bunx"]
        : ["npx"];

  try {
    const result = await execa(runnerCmd[0], [...runnerCmd.slice(1), "medusa", "user", "-e", ADMIN_EMAIL, "--invite"], {
      cwd: apiDir,
    });

    // Parse token from stdout - same approach as Medusa CLI
    const match = result.stdout.match(/Invite token: (?<token>.+)/);
    return match?.groups?.token || null;
  } catch (err) {
    logger.error(
      `Error creating admin invite${err instanceof Error ? `: ${err.message}` : ""}.`
    );
    return null;
  }
}

async function seedDatabase({ projectDir, spinner: parentSpinner }: DbSetupArgs): Promise<boolean> {
  const apiDir = path.join(projectDir, API_DIR);
  const packageManager = await getPackageManager(apiDir);
  const seedSpinner = parentSpinner || spinner("Seeding database...").start();

  try {
    const seedCmd = packageManager === "yarn"
      ? ["yarn", "seed"]
      : packageManager === "pnpm"
        ? ["pnpm", "run", "seed"]
        : packageManager === "bun"
          ? ["bun", "run", "seed"]
          : ["npm", "run", "seed"];

    seedSpinner.text = "Seeding database with demo data...";
    await execa(seedCmd[0], seedCmd.slice(1), { cwd: apiDir });

    if (!parentSpinner) {
      seedSpinner.succeed("Database seeded successfully.");
    }
    return true;
  } catch (err) {
    seedSpinner.fail("Failed to seed database.");
    logger.error(
      `Error seeding database${err instanceof Error ? `: ${err.message}` : ""}.`
    );
    return false;
  }
}
