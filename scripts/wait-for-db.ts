/**
 * Poll the database until it accepts connections.
 *
 * Deliberately has NO dependency on @prisma/client: this runs before the first
 * `prisma generate`, so importing the client here would fail with "did not
 * initialize yet".
 *
 * Two checks, because an open TCP port is not the same as a ready server —
 * Postgres binds the port a moment before it will answer queries:
 *   1. TCP connect to the host/port from DATABASE_URL
 *   2. `pg_isready` inside the container, when Docker is available
 */
import { createConnection } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, existsSync } from "node:fs";

const exec = promisify(execFile);
const MAX_SECONDS = 90;

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  // Minimal .env reader — dotenv is not guaranteed to be installed yet.
  if (existsSync(".env")) {
    for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
      const match = /^\s*DATABASE_URL\s*=\s*(.*)\s*$/.exec(line);
      if (match) return match[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  return "postgresql://citypulse:citypulse@localhost:5433/citypulse";
}

function target() {
  try {
    const url = new URL(databaseUrl());
    return { host: url.hostname || "localhost", port: Number(url.port || 5433) };
  } catch {
    return { host: "localhost", port: 5433 };
  }
}

function tcpProbe(host: string, port: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const done = (result: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/**
 * true  = server answered
 * false = server is up but rejecting / not responding
 * null  = could not run the check at all, so it tells us nothing
 *
 * Keyed off pg_isready's documented exit codes: 0 accepting, 1 rejecting,
 * 2 no response, 3 no attempt made. Anything else - Docker missing, wrong
 * directory, container not named `db` - is "no information", not "not ready".
 */
async function pgIsReady(): Promise<boolean | null> {
  try {
    await exec("docker", ["compose", "exec", "-T", "db", "pg_isready", "-U", "citypulse", "-d", "citypulse"], {
      timeout: 10_000,
    });
    return true;
  } catch (err) {
    const code = (err as { code?: number | string }).code;
    if (code === 1 || code === 2) return false;
    return null;
  }
}

async function main() {
  const { host, port } = target();
  const deadline = Date.now() + MAX_SECONDS * 1000;
  let attempt = 0;
  let consecutive = 0;

  while (Date.now() < deadline) {
    attempt++;

    if (await tcpProbe(host, port)) {
      const ready = await pgIsReady();

      if (ready === true) {
        console.log(`\nDatabase ready at ${host}:${port} after ${attempt} attempt(s).`);
        return;
      }

      // pg_isready could not tell us anything, so fall back to requiring two
      // consecutive good TCP probes — Postgres binds the port slightly before
      // it will answer, and a single probe can catch that window.
      if (ready === null) {
        consecutive++;
        if (consecutive >= 2) {
          console.log(`\nDatabase reachable at ${host}:${port} after ${attempt} attempt(s).`);
          return;
        }
      } else {
        consecutive = 0;
      }
    } else {
      consecutive = 0;
    }

    const left = Math.ceil((deadline - Date.now()) / 1000);
    process.stdout.write(`     waiting for Postgres at ${host}:${port}... ${left}s left\r`);
    await new Promise((r) => setTimeout(r, 2000));
  }

  console.error(`\nPostgres at ${host}:${port} did not become ready within ${MAX_SECONDS}s.`);
  console.error("Check the container with:  docker compose logs db");
  process.exit(1);
}

main();
