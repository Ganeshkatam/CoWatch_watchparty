/**
 * Zero Client Database Invariant Enforcement Test (AUD-010 / Phase F)
 *
 * Uses the TypeScript compiler AST (plus runtime proxy checks) to verify that
 * the client application (src/) has ZERO direct database access via PostgREST.
 * All data access must pass through authoritative CoWatch server REST / Socket.IO APIs.
 *
 * Note: Client-side guards and static lints are developer ergonomics and CI gates;
 * Supabase RLS policies and CoWatch server route authorization are the security boundary.
 */

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";
import ts from "typescript";
import { supabase } from "./supabaseClient";

export interface Violation {
  file: string;
  line: number;
  content: string;
  rule: string;
}

const FORBIDDEN_CLIENT_MEMBERS = new Set(["from", "rpc", "schema"]);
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

  // Pass 1: Collect imported aliases for supabase client and @supabase/supabase-js createClient
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue;
    const moduleSpecifier = getStringLiteralValue(stmt.moduleSpecifier) ?? "";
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

  // Pass 2: AST traversal for forbidden DB calls, destructuring, computed access, and secondary clients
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

    // 2. Direct or computed property access on any supabase client alias: sb.from / sb["from"]
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      if (supabaseClientAliases.has(node.expression.text) && FORBIDDEN_CLIENT_MEMBERS.has(node.name.text)) {
        pushViolation(
          node.getStart(sourceFile),
          `Direct Supabase database access (${node.expression.text}.${node.name.text}) is strictly forbidden in client code.`,
        );
      }
    }

    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const member = getStringLiteralValue(node.argumentExpression);
      if (supabaseClientAliases.has(node.expression.text) && member && FORBIDDEN_CLIENT_MEMBERS.has(member)) {
        pushViolation(
          node.getStart(sourceFile),
          `Computed Supabase database access (${node.expression.text}["${member}"]) is strictly forbidden in client code.`,
        );
      }
    }

    // 3. Object destructuring on a supabase client alias: const { from } = supabase;
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer &&
        ts.isIdentifier(node.initializer) && supabaseClientAliases.has(node.initializer.text)) {
      for (const el of node.name.elements) {
        const propName = el.propertyName
          ? (ts.isIdentifier(el.propertyName) ? el.propertyName.text : getStringLiteralValue(el.propertyName as ts.Expression))
          : (ts.isIdentifier(el.name) ? el.name.text : null);
        if (propName && FORBIDDEN_CLIENT_MEMBERS.has(propName)) {
          pushViolation(
            el.getStart(sourceFile),
            `Destructuring forbidden database method "${propName}" from Supabase client is strictly forbidden.`,
          );
        }
      }
    }

    // 4. Direct table name literals passed to .from("table") (excluding .storage.from(...))
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "from" && node.arguments.length > 0) {
      const receiverText = node.expression.expression.getText(sourceFile);
      if (!receiverText.endsWith("storage")) {
        const arg = getStringLiteralValue(node.arguments[0]);
        if (arg && FORBIDDEN_TABLE_NAMES.has(arg)) {
          pushViolation(
            node.getStart(sourceFile),
            `Direct database table reference .from('${arg}') is strictly forbidden in client application code.`,
          );
        }
      }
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
  const srcDir = path.resolve(process.cwd(), "src");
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
console.log("PASS [AST Audit]: Zero PostgREST database calls detected across client source (src/)");

// 2. Negative & Positive AST Fixture Tests
const aliasedViolations = scanSourceText(
  "src/fixture.ts",
  `import { supabase as sb } from "./supabaseClient"; const alias = sb; alias.from("rooms");`,
);
assert.ok(aliasedViolations.length >= 1, "AST scanner must catch aliased supabase.from()");

const destructuredViolations = scanSourceText(
  "src/fixture.ts",
  `import { supabase } from "./supabaseClient"; const { rpc } = supabase;`,
);
assert.ok(destructuredViolations.length >= 1, "AST scanner must catch destructured rpc");

const computedViolations = scanSourceText(
  "src/fixture.ts",
  `import { supabase } from "./supabaseClient"; supabase["schema"]("public");`,
);
assert.ok(computedViolations.length >= 1, "AST scanner must catch computed ['schema'] access");

const secondaryClientViolations = scanSourceText(
  "src/fixture.ts",
  `import { createClient } from "@supabase/supabase-js"; createClient("https://x.supabase.co", "key");`,
);
assert.ok(secondaryClientViolations.length >= 1, "AST scanner must catch secondary createClient() calls");

const permittedViolations = scanSourceText(
  "src/fixture.ts",
  `import { supabase } from "./supabaseClient"; supabase.auth.getSession(); supabase.storage.from("avatars");`,
);
assert.strictEqual(permittedViolations.length, 0, "Permitted Auth and Storage calls must pass");
console.log("PASS [AST Fixtures]: Aliased, destructured, computed, and secondary-client bypasses caught");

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

assert.ok(supabase.auth, "supabase.auth must remain accessible for session tokens");
assert.ok(supabase.storage, "supabase.storage must remain accessible for file uploads");
console.log("PASS [Permitted Channels]: supabase.auth and supabase.storage accessible without DB leakage");

console.log("\nALL ZERO CLIENT DATABASE INVARIANT TESTS PASSED WITH ZERO FAILURES.\n");
process.exit(0);
