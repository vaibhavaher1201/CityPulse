/**
 * Apply a raw .sql file through Prisma's connection, so no psql client is needed
 * on the host. Statements are split on semicolons at the end of a line, which
 * handles our dollar-quoted function bodies correctly because those semicolons
 * are followed by more body text rather than a newline boundary we split on.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let current = "";
  let inDollar = false;

  for (const line of sql.split("\n")) {
    const stripped = line.trim();
    if (stripped.startsWith("--") && !inDollar) continue;

    // Toggle on each $$ occurrence so function bodies stay in one statement.
    const dollarCount = (line.match(/\$\$/g) ?? []).length;
    current += line + "\n";
    if (dollarCount % 2 === 1) inDollar = !inDollar;

    if (!inDollar && stripped.endsWith(";")) {
      const stmt = current.trim();
      if (stmt) out.push(stmt);
      current = "";
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: tsx scripts/apply-sql.ts <path-to-sql>");
    process.exit(1);
  }

  const sql = readFileSync(resolve(process.cwd(), file), "utf8");
  const statements = splitStatements(sql);

  console.log(`Applying ${statements.length} statement(s) from ${file}`);
  for (const [i, stmt] of statements.entries()) {
    const label = stmt.split("\n")[0].slice(0, 70);
    try {
      await prisma.$executeRawUnsafe(stmt);
      console.log(`  [${i + 1}/${statements.length}] ok   ${label}`);
    } catch (err) {
      console.error(`  [${i + 1}/${statements.length}] FAIL ${label}`);
      throw err;
    }
  }
  console.log("Done.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
