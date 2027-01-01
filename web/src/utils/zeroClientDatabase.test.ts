/**
 * Zero Client Database Invariant Enforcement Test (AUD-010 / Phase F)
 *
 * Uses the TypeScript compiler AST (plus runtime proxy checks) to verify that
 * the client application (src/) has ZERO direct database access via PostgREST,
 * direct DB SDKs, connection strings, or direct browser Storage SDK calls.
 * All data & storage orchestration must pass through authoritative CoWatch Express APIs.
 *
 * Permitted on frontend:
 * - supabase.auth (identity/session tokens only, pending Phase 2 Auth migration)
 * - supabase.channel / supabase.removeChannel (Realtime preference sync only)
 *
 * Note: Client-side guards and static lints are developer ergonomics and CI gates;
 * Supabase RLS policies and CoWatch server route authorization are the security boundary.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert";
import ts from "typescript";
import { supabase } from "./supabaseClient";

export interface Violation {
  file: string;
  line: number;
  content: string;
  rule: string;
}

const FORBIDDEN_CLIENT_MEMBERS = new Set(["from", "rpc", "schema", "storage"]);
const FORBIDDEN_TABLE_NAMES = new Set([
  "profiles",
  "public_profiles",
  "rooms",
  "room_admissions",
  "room_bans",
  "room_invitations",
  "room_messages",
  "announcements",
  "notifications",
  "email_outbox",
  "user_roles",
  "subscriptions",
  "audit_logs",
]);
const FORBIDDEN_DB_PACKAGES = new Set([
  "pg",
  "postgres",
  "@neondatabase/serverless",
  "prisma",
  "@prisma/client",
  "drizzle-orm",
  "kysely",
  "mysql2",
  "sqlite3",
  "better-sqlite3",
]);

function getLineText(sourceFile: ts.SourceFile, pos: number): { line: number; text: string } {
  const { line } = sourceFile.getLineAndCharacterOfPosition(pos);
  const lines = sourceFile.text.split("\n");
  return { line: line + 1, text: (lines[line] ?? "").trim() };
}

function getStringLiteralValue(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return null;
}

function getTemplateOrStringText(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join("");
  }
  return null;
}

export function scanSourceText(relativePath: string, sourceText: string): Violation[] {
  const normalizedPath = relativePath.replace(/\\/g, "/");
  const isSupabaseClientModule = normalizedPath.endsWith("src/utils/supabaseClient.ts");
  const scriptKind = normalizedPath.endsWith(".tsx") || normalizedPath.endsWith(".jsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(normalizedPath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);

  const violations: Violation[] = [];
  const supabaseClientAliases = new Set<string>();
  const createClientAliases = new Set<string>();

  const pushViolation = (pos: number, rule: string) => {
    const { line, text } = getLineText(sourceFile, pos);
    violations.push({ file: normalizedPath, line, content: text, rule });
  };

  // Pass 1: Collect imported aliases and forbid DB SDK imports
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue;
    const moduleSpecifier = getStringLiteralValue(stmt.moduleSpecifier) ?? "";

    if (FORBIDDEN_DB_PACKAGES.has(moduleSpecifier)) {
      pushViolation(
        stmt.getStart(sourceFile),
        `Database SDK import "${moduleSpecifier}" is strictly forbidden in client code.`,
      );
    }

    const namedBindings = stmt.importClause.namedBindings;
    if (!namedBindings || !ts.isNamedImports(namedBindings)) continue;

    if (moduleSpecifier === "@supabase/supabase-js") {
      for (const el of namedBindings.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (imported === "createClient") {
          createClientAliases.add(el.name.text);
        }
      }
    }

    if (moduleSpecifier.endsWith("/supabaseClient") || moduleSpecifier.endsWith("/supabaseClient.js") ||
        moduleSpecifier.endsWith("/supabaseClient.ts") || moduleSpecifier === "./supabaseClient" ||
        moduleSpecifier === "./supabaseClient.js") {
      for (const el of namedBindings.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (imported === "supabase") {
          supabaseClientAliases.add(el.name.text);
        }
      }
    }
  }

  // Also track local variable aliases: const c = supabase;
  const collectAliases = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isIdentifier(node.initializer) && supabaseClientAliases.has(node.initializer.text)) {
        supabaseClientAliases.add(node.name.text);
      }
    }
    ts.forEachChild(node, collectAliases);
  };
  collectAliases(sourceFile);

  // Pass 2: AST traversal for forbidden DB calls, Storage SDK, PostgREST, secrets, and dynamic bypasses
  const visit = (node: ts.Node) => {
    // 1. Secondary createClient(...) outside supabaseClient.ts
    if (!isSupabaseClientModule && ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (createClientAliases.has(node.expression.text)) {
        pushViolation(
          node.getStart(sourceFile),
          "Secondary createClient() call is forbidden outside src/utils/supabaseClient.ts.",
        );
      }
    }

    // 2. Direct or computed property access on any supabase client alias: sb.from / sb["from"] / sb.storage
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      if (supabaseClientAliases.has(node.expression.text) && FORBIDDEN_CLIENT_MEMBERS.has(node.name.text)) {
        pushViolation(
          node.getStart(sourceFile),
          `Direct Supabase ${node.name.text} access (${node.expression.text}.${node.name.text}) is strictly forbidden in client code.`,
        );
      }
    }

    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const member = getStringLiteralValue(node.argumentExpression);
      if (supabaseClientAliases.has(node.expression.text) && member && FORBIDDEN_CLIENT_MEMBERS.has(member)) {
        pushViolation(
          node.getStart(sourceFile),
          `Computed Supabase ${member} access (${node.expression.text}["${member}"]) is strictly forbidden in client code.`,
        );
      }
    }

    // 3. Dynamic Reflect.get(supabase, "from" | "rpc" | "schema" | "storage")
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Reflect" &&
      node.expression.name.text === "get" &&
      node.arguments.length >= 2 &&
      ts.isIdentifier(node.arguments[0]) &&
      supabaseClientAliases.has(node.arguments[0].text)
    ) {
      const member = getStringLiteralValue(node.arguments[1]);
      if (member && FORBIDDEN_CLIENT_MEMBERS.has(member)) {
        pushViolation(
          node.getStart(sourceFile),
          `Dynamic Reflect.get(${node.arguments[0].text}, "${member}") bypass is strictly forbidden in client code.`,
        );
      }
    }

    // 4. Object destructuring on a supabase client alias: const { from } = supabase;
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer &&
        ts.isIdentifier(node.initializer) && supabaseClientAliases.has(node.initializer.text)) {
      for (const el of node.name.elements) {
        const propName = el.propertyName
          ? (ts.isIdentifier(el.propertyName) ? el.propertyName.text : getStringLiteralValue(el.propertyName as ts.Expression))
          : (ts.isIdentifier(el.name) ? el.name.text : null);
        if (propName && FORBIDDEN_CLIENT_MEMBERS.has(propName)) {
          pushViolation(
            el.getStart(sourceFile),
            `Destructuring forbidden Supabase member "${propName}" from client is strictly forbidden.`,
          );
        }
      }
    }

    // 5. Direct table name literals passed to .from("table")
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "from" && node.arguments.length > 0) {
      const arg = getStringLiteralValue(node.arguments[0]);
      if (arg && FORBIDDEN_TABLE_NAMES.has(arg)) {
        pushViolation(
          node.getStart(sourceFile),
          `Direct database table reference .from('${arg}') is strictly forbidden in client application code.`,
        );
      }
    }

    // 6. Direct PostgREST URLs (/rest/v1), DB connection strings, or server-only env keys in string/template literals
    const literalText = getTemplateOrStringText(node);
    if (literalText !== null) {
      if (/\/rest\/v1(?:\/|$|\?)/i.test(literalText)) {
        pushViolation(
          node.getStart(sourceFile),
          "Direct PostgREST HTTP endpoint (/rest/v1) is strictly forbidden in client code.",
        );
      }
      if (/postgres(?:ql)?:\/\//i.test(literalText)) {
        pushViolation(
          node.getStart(sourceFile),
          "Database connection string literal (postgres:// / postgresql://) is strictly forbidden in client code.",
        );
      }
      if (/\b(?:DATABASE_URL|SUPABASE_SECRET_KEY)\b/.test(literalText)) {
        pushViolation(
          node.getStart(sourceFile),
          "Server-only database/service-role env key reference is strictly forbidden in client code.",
        );
      }
    }

    // 7. Direct env property access to DATABASE_URL / SUPABASE_SECRET_KEY
    if (ts.isPropertyAccessExpression(node) &&
        (node.name.text === "DATABASE_URL" || node.name.text === "SUPABASE_SECRET_KEY")) {
      pushViolation(
        node.getStart(sourceFile),
        `Server-only credential access (${node.name.text}) is strictly forbidden in client code.`,
      );
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

function scanDirectory(dir: string, violations: Violation[]): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") {
        continue;
      }
      scanDirectory(fullPath, violations);
    } else if (entry.isFile()) {
      if (!/\.(tsx?|jsx?)$/.test(entry.name)) {
        continue;
      }
      if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx") || entry.name.endsWith(".spec.ts")) {
        continue;
      }

      const relativePath = path.relative(process.cwd(), fullPath).replace(/\\/g, "/");
      const content = fs.readFileSync(fullPath, "utf-8");
      violations.push(...scanSourceText(relativePath, content));
    }
  }
}

export function runZeroClientDatabaseAudit(): { passed: boolean; violations: Violation[] } {
  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const violations: Violation[] = [];
  scanDirectory(srcDir, violations);
  return { passed: violations.length === 0, violations };
}

// CLI test runner
console.log("=== Zero Client Database Invariant Certification (AST + Runtime) ===");

// 1. AST Static Scan Verification across src/
const result = runZeroClientDatabaseAudit();
if (!result.passed) {
  console.error("FAIL: Zero Client Database Invariant Violations Detected!");
  for (const v of result.violations) {
    console.error(`  [${v.file}:${v.line}] ${v.rule}`);
    console.error(`    > ${v.content}\n`);
  }
  process.exit(1);
}
console.log("PASS [AST Audit]: Zero PostgREST, Storage SDK, DB SDK, or connection-string violations in src/");

// 2. Negative & Positive AST Fixture Tests
assert.ok(
  scanSourceText("src/fixture.ts", `import { supabase as sb } from "./supabaseClient"; const alias = sb; alias.from("rooms");`).length >= 1,
  "AST scanner must catch aliased supabase.from()",
);
assert.ok(
  scanSourceText("src/fixture.ts", `import { supabase } from "./supabaseClient"; const { rpc } = supabase;`).length >= 1,
  "AST scanner must catch destructured rpc",
);
assert.ok(
  scanSourceText("src/fixture.ts", `import { supabase } from "./supabaseClient"; supabase["schema"]("public");`).length >= 1,
  "AST scanner must catch computed ['schema'] access",
);
assert.ok(
  scanSourceText("src/fixture.ts", `import { supabase } from "./supabaseClient"; Reflect.get(supabase, "from");`).length >= 1,
  "AST scanner must catch Reflect.get dynamic bypass",
);
assert.ok(
  scanSourceText("src/fixture.ts", `import { supabase } from "./supabaseClient"; supabase.storage.from("avatars");`).length >= 1,
  "AST scanner must catch direct supabase.storage usage post-Phase 1",
);
assert.ok(
  scanSourceText("src/fixture.ts", `import { createClient } from "@supabase/supabase-js"; createClient("https://x.supabase.co", "key");`).length >= 1,
  "AST scanner must catch secondary createClient() calls",
);
assert.ok(
  scanSourceText("src/fixture.ts", `import { Pool } from "pg";`).length >= 1,
  "AST scanner must catch database SDK imports",
);
assert.ok(
  scanSourceText("src/fixture.ts", "const url = `${baseUrl}/rest/v1/profiles`;").length >= 1,
  "AST scanner must catch direct PostgREST /rest/v1 URLs",
);
assert.ok(
  scanSourceText("src/fixture.ts", `const dsn = "postgresql://user:pass@localhost:5432/db";`).length >= 1,
  "AST scanner must catch database connection strings",
);
assert.ok(
  scanSourceText("src/fixture.ts", `const k = import.meta.env.DATABASE_URL;`).length >= 1,
  "AST scanner must catch server-only DB env keys",
);

const permittedViolations = scanSourceText(
  "src/fixture.ts",
  `import { supabase } from "./supabaseClient"; supabase.auth.getSession(); supabase.channel("public:profiles:1").subscribe(); Array.from([1, 2]);`,
);
assert.strictEqual(permittedViolations.length, 0, "Permitted Auth, Realtime, and Array.from calls must pass");
console.log("PASS [AST Fixtures]: All bypass, PostgREST, DB SDK, Storage SDK, and connection-string fixtures caught");

// 3. Runtime Proxy & Global Isolation Verification
assert.strictEqual(
  (globalThis as Record<string, unknown>).__supabase,
  undefined,
  "Raw Supabase client must NOT be exposed on globalThis.__supabase",
);
console.log("PASS [Global Isolation]: globalThis.__supabase is undefined (raw client not exposed)");

for (const method of ["from", "rpc", "schema"] as const) {
  let threw = false;
  try {
    const fn = (supabase as unknown as Record<string, unknown>)[method];
    void fn;
  } catch (e: unknown) {
    if (e instanceof Error && e.message.includes("CLIENT_DATABASE_ACCESS_FORBIDDEN")) {
      threw = true;
    }
  }
  assert.strictEqual(threw, true, `Accessing supabase.${method} must throw CLIENT_DATABASE_ACCESS_FORBIDDEN`);
}
console.log("PASS [Runtime Guard]: from, rpc, and schema blocked even on property access/destructuring");

let authBlocked = false;
try {
  const fn = (supabase as unknown as Record<string, unknown>).auth;
  void fn;
} catch (e: unknown) {
  if (e instanceof Error && e.message.includes("SUPABASE_AUTH_REMOVED")) {
    authBlocked = true;
  }
}
assert.strictEqual(authBlocked, true, "Accessing supabase.auth must throw SUPABASE_AUTH_REMOVED");
console.log("PASS [Legacy Auth Removed]: supabase.auth disabled on client");

console.log("\nALL ZERO CLIENT DATABASE INVARIANT TESTS PASSED WITH ZERO FAILURES.\n");
process.exit(0);
