#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = resolve(SCRIPT_DIR, "..");
const WRANGLER_BIN = join(PACKAGE_DIR, "node_modules", ".bin", "wrangler");
const TOKEN_PREFIX = "molf_tok_";
const DEFAULT_SCOPE = "village:participate";

function printUsage() {
  console.error(`Usage:
  node scripts/tokens.mjs create --user <userId> --display-name <name> [--token-name <label>] [--remote] [--json]
  node scripts/tokens.mjs list [--user <userId>] [--remote] [--json]
  node scripts/tokens.mjs revoke --id <tokenId> [--remote] [--json]`);
}

function assertValidText(value, label, maxLen = 128) {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) {
    throw new Error(`${label} must be between 1 and ${maxLen} characters`);
  }
  if (trimmed !== value) {
    throw new Error(`${label} must not have leading or trailing whitespace`);
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new Error(`${label} must not contain control characters`);
    }
  }
  return value;
}

function sqlLiteral(value) {
  if (value === null) {
    return "NULL";
  }
  if (typeof value !== "string") {
    throw new TypeError("SQL literal value must be string or null");
  }
  if (value.includes("\0")) {
    throw new Error("SQL string must not contain NUL bytes");
  }
  return `'${value.replaceAll("'", "''")}'`;
}

function parseCliArgs(argv) {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    printUsage();
    process.exit(subcommand ? 0 : 1);
  }

  const flags = {
    user: undefined,
    displayName: undefined,
    tokenName: undefined,
    id: undefined,
    remote: false,
    json: false,
  };

  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    switch (arg) {
      case "--":
        break;
      case "--remote":
        flags.remote = true;
        break;
      case "--json":
        flags.json = true;
        break;
      case "--user":
        i += 1;
        flags.user = rest[i];
        if (flags.user === undefined) {
          throw new Error("--user requires a value");
        }
        break;
      case "--display-name":
        i += 1;
        flags.displayName = rest[i];
        if (flags.displayName === undefined) {
          throw new Error("--display-name requires a value");
        }
        break;
      case "--token-name":
        i += 1;
        flags.tokenName = rest[i];
        if (flags.tokenName === undefined) {
          throw new Error("--token-name requires a value");
        }
        break;
      case "--id":
        i += 1;
        flags.id = rest[i];
        if (flags.id === undefined) {
          throw new Error("--id requires a value");
        }
        break;
      case "--help":
      case "-h":
        printUsage();
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { subcommand, flags };
}

function executeD1Sql(sql, { remote }) {
  const args = [
    "d1",
    "execute",
    "DB",
    remote ? "--remote" : "--local",
    "--command",
    sql,
    "--json",
  ];
  if (remote) {
    args.push("--yes");
  }
  const stdout = execFileSync(WRANGLER_BIN, args, {
    cwd: PACKAGE_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const parsed = JSON.parse(stdout);
  if (!Array.isArray(parsed)) {
    throw new Error("Unexpected wrangler d1 execute JSON output");
  }
  for (const entry of parsed) {
    if (entry && entry.success === false) {
      throw new Error(`D1 execution failed: ${JSON.stringify(entry)}`);
    }
  }
  return parsed;
}

function handleCreate(flags) {
  const userId = assertValidText(flags.user, "--user", 128);
  const displayName = assertValidText(flags.displayName, "--display-name", 64);
  const tokenName =
    flags.tokenName !== undefined
      ? assertValidText(flags.tokenName, "--token-name", 64)
      : `dev-${userId}`.slice(0, 64);

  const rawToken = `${TOKEN_PREFIX}${randomBytes(24).toString("hex")}`;
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenId = `tok_${randomUUID()}`;
  const createdAt = new Date().toISOString();

  const sql = [
    `INSERT OR IGNORE INTO users (id, display_name, role, created_at) VALUES (${sqlLiteral(userId)}, ${sqlLiteral(displayName)}, 'player', ${sqlLiteral(createdAt)});`,
    `INSERT INTO api_tokens (id, user_id, token_hash, token_prefix, name, scope, created_at) VALUES (${sqlLiteral(tokenId)}, ${sqlLiteral(userId)}, ${sqlLiteral(tokenHash)}, ${sqlLiteral(tokenPrefix)}, ${sqlLiteral(tokenName)}, ${sqlLiteral(DEFAULT_SCOPE)}, ${sqlLiteral(createdAt)});`,
  ].join("\n");

  executeD1Sql(sql, { remote: flags.remote });

  const output = {
    tokenId,
    userId,
    tokenPrefix,
    scope: DEFAULT_SCOPE,
    token: rawToken,
    createdAt,
  };

  if (flags.json) {
    console.log(JSON.stringify(output, null, 2));
    return;
  }

  console.log(`tokenId:     ${tokenId}`);
  console.log(`userId:      ${userId}`);
  console.log(`displayName: ${displayName}`);
  console.log(`tokenName:   ${tokenName}`);
  console.log(`tokenPrefix: ${tokenPrefix}`);
  console.log(`scope:       ${DEFAULT_SCOPE}`);
  console.log(`createdAt:   ${createdAt}`);
  console.log(
    "このトークンはこの 1 回のみ表示されます（保存はハッシュ化済み）:",
  );
  console.log(rawToken);
}

function handleList(flags) {
  const userId =
    flags.user !== undefined
      ? assertValidText(flags.user, "--user", 128)
      : null;
  const whereClause =
    userId !== null ? ` WHERE user_id = ${sqlLiteral(userId)}` : "";
  const sql = `SELECT id, user_id, token_prefix, name, scope, last_used_at, revoked_at, created_at FROM api_tokens${whereClause} ORDER BY created_at DESC;`;

  const results = executeD1Sql(sql, { remote: flags.remote });
  const rows = Array.isArray(results[0]?.results) ? results[0].results : [];

  if (flags.json) {
    console.log(JSON.stringify({ tokens: rows }, null, 2));
    return;
  }

  if (rows.length === 0) {
    console.log("No API tokens found.");
    return;
  }

  for (const row of rows) {
    const status = row.revoked_at ? `revoked (${row.revoked_at})` : "active";
    console.log(
      [
        `id=${row.id}`,
        `user=${row.user_id}`,
        `prefix=${row.token_prefix}`,
        `name=${row.name}`,
        `scope=${row.scope}`,
        `status=${status}`,
        `lastUsed=${row.last_used_at ?? "never"}`,
        `createdAt=${row.created_at}`,
      ].join(" "),
    );
  }
}

function handleRevoke(flags) {
  const tokenId = assertValidText(flags.id, "--id", 128);
  const revokedAt = new Date().toISOString();
  const selectSql = `SELECT id, user_id, token_prefix, name, scope, revoked_at FROM api_tokens WHERE id = ${sqlLiteral(tokenId)};`;
  const sql = [
    selectSql,
    `UPDATE api_tokens SET revoked_at = ${sqlLiteral(revokedAt)} WHERE id = ${sqlLiteral(tokenId)} AND revoked_at IS NULL;`,
    selectSql,
  ].join("\n");

  const results = executeD1Sql(sql, { remote: flags.remote });
  const beforeRow =
    (Array.isArray(results[0]?.results) ? results[0].results[0] : null) ?? null;
  if (beforeRow === null) {
    throw new Error(`API token not found: ${tokenId}`);
  }

  const afterRow =
    (Array.isArray(results[2]?.results) ? results[2].results[0] : null) ??
    beforeRow;
  const newlyRevoked = beforeRow.revoked_at === null;

  const output = {
    tokenId: afterRow.id,
    userId: afterRow.user_id,
    tokenPrefix: afterRow.token_prefix,
    revoked: newlyRevoked,
    alreadyRevoked: !newlyRevoked,
    revokedAt: afterRow.revoked_at,
  };

  if (flags.json) {
    console.log(JSON.stringify(output, null, 2));
    return;
  }

  if (output.revoked) {
    console.log(`Revoked token ${output.tokenId} at ${output.revokedAt}`);
  } else {
    console.log(
      `Token ${output.tokenId} was already revoked at ${output.revokedAt}`,
    );
  }
}

function main() {
  const { subcommand, flags } = parseCliArgs(process.argv.slice(2));
  switch (subcommand) {
    case "create":
      handleCreate(flags);
      break;
    case "list":
      handleList(flags);
      break;
    case "revoke":
      handleRevoke(flags);
      break;
    default:
      printUsage();
      throw new Error(`Unknown subcommand: ${subcommand}`);
  }
}

try {
  main();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exit(1);
}
