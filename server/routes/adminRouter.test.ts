import { strict as assert } from "node:assert";
import express from "express";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createAdminRouter } from "./adminRouter.ts";
import config from "../config.ts";
// These legacy RBAC contract fixtures send Authorization: Bearer tokens.
(config as { AUTH_ENGINE: string }).AUTH_ENGINE = "supabase";

interface AuditRecord {
  actor_id: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string | null;
  reason: string | null;
}

async function runAdminRouterTests() {
  console.log("================================================================");
  console.log("STARTING PLATFORM ADMIN ROUTER & RBAC TEST SUITE");
  console.log("================================================================\n");

  const auditLogs: AuditRecord[] = [];
  const adminMembers = new Map<string, { user_id: string; role: string; revoked_at: string | null; notes: string | null }>([
    ["00000000-0000-4000-8000-000000000001", { user_id: "00000000-0000-4000-8000-000000000001", role: "super_admin", revoked_at: null, notes: "root" }],
    ["00000000-0000-4000-8000-000000000002", { user_id: "00000000-0000-4000-8000-000000000002", role: "moderator", revoked_at: null, notes: null }],
    ["00000000-0000-4000-8000-000000000003", { user_id: "00000000-0000-4000-8000-000000000003", role: "analyst", revoked_at: null, notes: null }],
    ["00000000-0000-4000-8000-000000000004", { user_id: "00000000-0000-4000-8000-000000000004", role: "support", revoked_at: null, notes: null }],
    ["00000000-0000-4000-8000-000000000005", { user_id: "00000000-0000-4000-8000-000000000005", role: "super_admin", revoked_at: "2026-10-01T00:00:00Z", notes: "revoked" }],
  ]);

  const users = new Map<string, { id: string; email: string; email_confirmed_at: string | null }>([
    ["00000000-0000-4000-8000-000000000001", { id: "00000000-0000-4000-8000-000000000001", email: "super@cowatch.test", email_confirmed_at: "2026-01-01T00:00:00Z" }],
    ["00000000-0000-4000-8000-000000000002", { id: "00000000-0000-4000-8000-000000000002", email: "mod@cowatch.test", email_confirmed_at: "2026-01-01T00:00:00Z" }],
    ["00000000-0000-4000-8000-000000000003", { id: "00000000-0000-4000-8000-000000000003", email: "analyst@cowatch.test", email_confirmed_at: "2026-01-01T00:00:00Z" }],
    ["00000000-0000-4000-8000-000000000004", { id: "00000000-0000-4000-8000-000000000004", email: "support@cowatch.test", email_confirmed_at: "2026-01-01T00:00:00Z" }],
    ["00000000-0000-4000-8000-000000000005", { id: "00000000-0000-4000-8000-000000000005", email: "revoked@cowatch.test", email_confirmed_at: "2026-01-01T00:00:00Z" }],
    ["00000000-0000-4000-8000-000000000099", { id: "00000000-0000-4000-8000-000000000099", email: "regular@cowatch.test", email_confirmed_at: "2026-01-01T00:00:00Z" }],
    ["00000000-0000-4000-8000-000000000098", { id: "00000000-0000-4000-8000-000000000098", email: "unverified@cowatch.test", email_confirmed_at: null }],
  ]);

  let roomEndCalls = 0;
  const mockSb = {
    auth: {
      getUser: async (token: string) => {
        const u = users.get(token);
        if (!u) return { data: { user: null }, error: new Error("invalid") };
        return { data: { user: { ...u, user_metadata: { role: "super_admin" } } }, error: null };
      },
      admin: {
        updateUserById: async (uid: string, attrs: Record<string, unknown>) => ({
          data: { user: { id: uid, banned_until: attrs.ban_duration === "none" ? null : "2027-01-01T00:00:00Z" } },
          error: null,
        }),
      },
    },
  };

  const mockDb = {
    query: async (sql: string, params?: any[]) => {
      const q = sql.trim();
      if (q.includes("FROM public.admin_members am") && q.includes("WHERE am.user_id = $1::uuid")) {
        const m = adminMembers.get(params![0]);
        if (m && !m.revoked_at) return { rows: [{ user_id: m.user_id, role: m.role, display_name: null }] };
        return { rows: [] };
      }
      if (q.includes("INSERT INTO public.admin_audit_logs")) {
        auditLogs.push({
          actor_id: params![0],
          actor_role: params![2],
          action: params![3],
          target_type: params![4],
          target_id: params![5],
          reason: params![8],
        });
        return { rows: [], rowCount: 1 };
      }
      if (q.includes("SELECT role FROM public.admin_members WHERE user_id = $1::uuid AND revoked_at IS NULL")) {
        const m = adminMembers.get(params![0]);
        return { rows: m && !m.revoked_at ? [{ role: m.role }] : [] };
      }
      if (q.includes("SELECT user_id, role") && q.includes("FROM public.admin_members WHERE user_id = $1::uuid")) {
        const m = adminMembers.get(params![0]);
        return { rows: m && !m.revoked_at ? [m] : [] };
      }
      if (q.includes("COUNT(*)::int AS cnt FROM public.admin_members WHERE role = 'super_admin'")) {
        const cnt = Array.from(adminMembers.values()).filter((m) => m.role === "super_admin" && !m.revoked_at).length;
        return { rows: [{ cnt }] };
      }
      if (q.includes("UPDATE public.admin_members") && q.includes("SET role = $1")) {
        const m = adminMembers.get(params![2]);
        if (m) m.role = params![0];
        return { rows: [m], rowCount: 1 };
      }
      if (q.includes("UPDATE public.admin_members") && q.includes("SET revoked_at")) {
        const m = adminMembers.get(params![1]);
        if (m) m.revoked_at = new Date().toISOString();
        return { rows: [m], rowCount: 1 };
      }
      if (q.includes("SELECT \"roomId\", owner_id, status, \"isPermanent\", joining_id FROM public.rooms")) {
        return {
          rows: [{
            roomId: "00000000-0000-4000-8000-00000000abcd",
            owner_id: "00000000-0000-4000-8000-000000000099",
            status: "active",
            isPermanent: false,
            joining_id: "1234567890",
          }],
        };
      }
      if (q.includes("end_room_authoritative")) {
        roomEndCalls++;
        return { rows: [{ result: { status: "ended", isPermanent: false } }] };
      }
      if (q.includes("SELECT account_id, enabled, plan_id FROM public.account_room_limits")) {
        return { rows: [{ account_id: params![0], enabled: true, plan_id: "free" }] };
      }
      if (q.includes("UPDATE public.account_room_limits") && q.includes("SET enabled = $1")) {
        return { rows: [{ account_id: params![1], enabled: params![0], plan_id: "free" }], rowCount: 1 };
      }
      return { rows: [{ total: 0, count: 0, cnt: 0 }], rowCount: 0 };
    },
  };

  const app = express();
  app.use(express.json());
  app.use(createAdminRouter({ postgres: mockDb as any, supabaseAdmin: mockSb as any }));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  async function req(method: string, p: string, token?: string, body?: unknown, headers?: Record<string, string>) {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(headers || {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }

  let passed = 0;
  const check = (name: string, cond: boolean) => {
    assert.ok(cond, `FAIL: ${name}`);
    console.log(`  PASS: ${name}`);
    passed++;
  };

  const SUPER = "00000000-0000-4000-8000-000000000001";
  const MOD = "00000000-0000-4000-8000-000000000002";
  const ANALYST = "00000000-0000-4000-8000-000000000003";
  const SUPPORT = "00000000-0000-4000-8000-000000000004";
  const REVOKED = "00000000-0000-4000-8000-000000000005";
  const REGULAR = "00000000-0000-4000-8000-000000000099";
  const UNVERIFIED = "00000000-0000-4000-8000-000000000098";

  try {
    // 1. Auth & zero-trust boundaries (client user_metadata.role='super_admin' MUST be ignored!)
    check("Unauthenticated /api/admin/me -> 401", (await req("GET", "/api/admin/me")).status === 401);
    check("Invalid token /api/admin/me -> 401", (await req("GET", "/api/admin/me", "bad-token")).status === 401);
    check("Unverified email -> 403", (await req("GET", "/api/admin/me", UNVERIFIED)).status === 403);
    check("Regular user with spoofed user_metadata.role='super_admin' -> 403", (await req("GET", "/api/admin/me", REGULAR)).status === 403);
    check("Revoked admin member -> 403", (await req("GET", "/api/admin/me", REVOKED)).status === 403);

    // 2. Principal resolution
    const meSuper = await req("GET", "/api/admin/me", SUPER);
    check("super_admin /api/admin/me -> 200 with access:manage", meSuper.status === 200 && meSuper.json.role === "super_admin" && meSuper.json.permissions.includes("access:manage"));

    // 3. Least-privilege RBAC denials
    check("analyst cannot access /api/admin/access/members -> 403", (await req("GET", "/api/admin/access/members", ANALYST)).status === 403);
    check("analyst cannot disable user room access -> 403", (await req("PATCH", `/api/admin/users/${REGULAR}/access`, ANALYST, { enabled: false, reason: "nope" })).status === 403);
    check("moderator cannot access /api/admin/subscriptions/plans -> 403", (await req("GET", "/api/admin/subscriptions/plans", MOD)).status === 403);
    check("moderator cannot suspend super_admin -> 403", (await req("POST", `/api/admin/users/${SUPER}/suspension`, MOD, { suspended: true, reason: "escalation attempt" })).status === 403);
    check("support cannot end room -> 403", (await req("POST", "/api/admin/rooms/00000000-0000-4000-8000-00000000abcd/end", SUPPORT, { reason: "nope" })).status === 403);
    check("super_admin cannot suspend self -> 400", (await req("POST", `/api/admin/users/${SUPER}/suspension`, SUPER, { suspended: true, reason: "self lock" })).status === 400);

    // 4. Last super_admin protection
    const demoteLast = await req("PATCH", `/api/admin/access/members/${SUPER}`, SUPER, { role: "moderator" });
    check("Cannot demote last active super_admin -> 409", demoteLast.status === 409);
    const revokeLast = await req("DELETE", `/api/admin/access/members/${SUPER}`, SUPER);
    check("Cannot revoke last active super_admin -> 409", revokeLast.status === 409);

    // 5. Authorized mutations write immutable audit logs
    const endRes = await req("POST", "/api/admin/rooms/00000000-0000-4000-8000-00000000abcd/end", MOD, { reason: "TOS violation" });
    check("moderator can end active room -> 200", endRes.status === 200 && roomEndCalls === 1);
    check("room.ended recorded in audit logs", auditLogs.some((a) => a.action === "room.ended" && a.actor_id === MOD && a.reason === "TOS violation"));

    const accRes = await req("PATCH", `/api/admin/users/${REGULAR}/access`, MOD, { enabled: false, reason: "spam control" });
    check("moderator can disable user rooms -> 200", accRes.status === 200);
    check("user.rooms_disabled recorded in audit logs", auditLogs.some((a) => a.action === "user.rooms_disabled" && a.target_id === REGULAR));

    // 6. Strict input validation & rejection of server-managed body fields
    check("Invalid UUID on room end -> 400", (await req("POST", "/api/admin/rooms/not-a-uuid/end", MOD, { reason: "bad id" })).status === 400);
    check("Missing reason on user access update -> 400", (await req("PATCH", `/api/admin/users/${REGULAR}/access`, MOD, { enabled: false, reason: "a" })).status === 400);
    check(
      "Server-managed field rejected on subscription patch -> 400",
      (await req("PATCH", `/api/admin/subscriptions/accounts/${REGULAR}`, SUPER, { plan_id: "free", reason: "test", account_id: SUPER })).status === 400,
    );
    check(
      "Server-managed field rejected on announcement create -> 400",
      (await req("POST", "/api/admin/announcements", SUPER, { title: "Notice", body: "Body text", published_at: "2020-01-01" })).status === 400,
    );
    check(
      "Server-managed field rejected on broadcast -> 400",
      (await req("POST", "/api/admin/notifications/broadcast", SUPER, { title: "Notice", body: "Body text", reason: "audit", sentByAdmin: "spoof" })).status === 400,
    );
    check(
      "Unauthenticated moderation summary -> 401",
      (await req("GET", "/api/admin/moderation/summary")).status === 401,
    );
    check(
      "Analyst cannot bulk-update moderation reports -> 403",
      (await req("POST", "/api/admin/moderation/reports/bulk", ANALYST, { ids: [REGULAR], status: "resolved" })).status === 403,
    );
    check(
      "Server-managed field rejected on bulk report update -> 400",
      (await req("POST", "/api/admin/moderation/reports/bulk", MOD, { ids: [REGULAR], status: "resolved", resolved_by: SUPER })).status === 400,
    );
    check(
      "Server-managed field rejected on report warn -> 400",
      (await req("POST", `/api/admin/moderation/reports/${REGULAR}/warn`, MOD, { message: "Please follow guidelines.", user_id: SUPER })).status === 400,
    );

    // 6b. Subscriptions & Email Operations auth and allowlist checks
    const unauthSubSum = await req("GET", "/api/admin/subscriptions/summary", "");
    check("Unauthenticated subscriptions summary -> 401", unauthSubSum.status === 401);

    const badPlanCreate = await req("POST", "/api/admin/subscriptions/plans", SUPER, {
      id: "plus",
      display_name: "Plus",
      max_total_rooms: 15,
      max_watch_rooms: 10,
      max_permanent_rooms: 5,
      max_participant_capacity: 10,
      max_room_duration_hours: 12,
      is_default: true,
    });
    check("Server-managed field rejected on plan create -> 400", badPlanCreate.status === 400);

    const analystEmailRetry = await req("POST", "/api/admin/emails/outbox/bulk-retry", ANALYST, { ids: ["00000000-0000-4000-8000-000000000099"] });
    check("Analyst cannot bulk-retry emails -> 403", analystEmailRetry.status === 403);

    const badEmailRetry = await req("POST", "/api/admin/emails/outbox/bulk-retry", SUPER, { ids: ["00000000-0000-4000-8000-000000000099"], actor_id: SUPER });
    check("Server-managed field rejected on bulk email retry -> 400", badEmailRetry.status === 400);

    // 6c. Access Control & Settings auth and allowlist checks
    const unauthSettings = await req("GET", "/api/admin/settings", "");
    check("Unauthenticated settings -> 401", unauthSettings.status === 401);

    const analystReadSettings = await req("GET", "/api/admin/settings", ANALYST);
    check("Analyst cannot read platform settings -> 403", analystReadSettings.status === 403);

    const analystAccountSettings = await req("GET", "/api/admin/account/settings", ANALYST);
    check(
      "Analyst can read personal account settings -> 200 without platform config",
      analystAccountSettings.status === 200
        && Boolean(analystAccountSettings.json?.security)
        && !("config" in (analystAccountSettings.json ?? {}))
        && !("platform" in (analystAccountSettings.json ?? {})),
    );

    const analystSessionRevoke = await req("DELETE", "/api/admin/access/sessions/00000000-0000-4000-8000-000000000099", ANALYST);
    check("Analyst cannot revoke admin sessions -> 403", analystSessionRevoke.status === 403);

    const badGrant = await req("POST", "/api/admin/access/members", SUPER, { email: "test@example.com", role: "moderator", granted_by: SUPER });
    check("Server-managed field rejected on admin grant -> 400", badGrant.status === 400);

    const badRolePatch = await req("PATCH", `/api/admin/access/members/${MOD}`, SUPER, { role: "support", revoked_at: null });
    check("Server-managed field rejected on admin role update -> 400", badRolePatch.status === 400);

    // 6d. Real platform settings & access policy enforcement checks
    const publicSettings = await req("GET", "/api/public/settings", "");
    check("Public settings endpoint -> 200 without secrets", publicSettings.status === 200 && Boolean(publicSettings.json) && typeof publicSettings.json.maintenanceMode === "boolean" && !("admin_ip_allowlist" in publicSettings.json));

    const analystSaveSettings = await req("PUT", "/api/admin/settings", ANALYST, { maintenance_mode: true });
    check("Analyst cannot modify platform settings -> 403", analystSaveSettings.status === 403);

    const badSettingsKey = await req("PUT", "/api/admin/settings", SUPER, { platform_name: "CoWatch", updated_by: SUPER });
    check("Server-managed field rejected on settings update -> 400", badSettingsKey.status === 400);

    const analystResetSettings = await req("POST", "/api/admin/settings/reset", ANALYST, {});
    check("Analyst cannot reset platform settings -> 403", analystResetSettings.status === 403);

    const analystSavePolicy = await req("PATCH", "/api/admin/access/policies", ANALYST, { max_admin_concurrent_sessions: 2 });
    check("Analyst cannot modify access policies -> 403", analystSavePolicy.status === 403);

    const badPolicyIp = await req("PATCH", "/api/admin/access/policies", SUPER, { admin_ip_allowlist: ["not-an-ip!!"] });
    check("Invalid IP rejected on access policy update -> 400", badPolicyIp.status === 400);

    // 7. Production Origin defense-in-depth check
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const evilOrigin = await req("PATCH", `/api/admin/users/${REGULAR}/access`, MOD, { enabled: false, reason: "csrf probe" }, { Origin: "https://evil.example" });
      check("Cross-origin mutation from evil origin blocked in production -> 403", evilOrigin.status === 403);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }

    // 8. Admin frontend isolation static invariant check (zero imports from customer src/)
    const adminSrcDir = path.resolve(process.cwd(), "admin/src");
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
        const p = path.join(dir, d.name);
        return d.isDirectory() ? walk(p) : [p];
      });
    const adminFiles = walk(adminSrcDir).filter((f) => /\.(ts|tsx|css)$/.test(f));
    const violations = adminFiles.filter((f) => {
      const content = fs.readFileSync(f, "utf8");
      return /\.\.\/\.\.\/(web\/)?src\/|\.\.\/(web\/)?src\//.test(content) || /window\.(alert|confirm|prompt)\(/.test(content);
    });
    check(`admin/ isolation verified (${adminFiles.length} files, 0 customer imports, 0 native dialogs)`, violations.length === 0);

    console.log(`\nADMIN ROUTER SUITE COMPLETE: ${passed} passed, 0 failed.`);
  } finally {
    server.close();
  }
}

runAdminRouterTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Admin router test failed:", err);
    process.exit(1);
  });
