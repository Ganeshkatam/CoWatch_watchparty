import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";

const ADMIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";

import { resolveTheme, isThemePreference } from "../src/theme/ThemeContext.tsx";
import { prefersReducedMotion } from "../src/theme/motion.ts";
import { Button, IconButton, Tabs, SegmentedControl, Pagination, DateRangePicker, CopyButton, KeyboardShortcutHint } from "../src/components/ui/controls.tsx";
import { FormField, FormError, TextInput, PasswordInput, Select, MultiSelect, Checkbox, RadioGroup, Switch } from "../src/components/forms/forms.tsx";
import { StatusBadge, inferStatusTone, Avatar, getInitials, DataTable, EmptyState, MetricCard, DataSummary, FilterChip, RelativeTime, formatRelativeTime } from "../src/components/data-display/dataDisplay.tsx";
import { Alert, ErrorState, ProgressIndicator, LoadingIndicator, validateConfirmationInput, ConfirmationDialog, Modal, Drawer, ResponsiveDetailPanel } from "../src/components/feedback/feedback.tsx";
import { ServiceStatus, HealthIndicator, ActivityTimeline, AuditEvent, ReportSummary, PermissionGate, JsonDiffViewer, computeJsonDiff } from "../src/components/operational/operational.tsx";
import { Breadcrumbs, PageHeader, TopNavigation, CommandPalette } from "../src/components/navigation/navigation.tsx";
import { AdminApplicationShell } from "../src/layouts/AdminApplicationShell.tsx";
import { buildAdminNavEntries, buildSearchDestinations, evaluatePasswordRules, formatRoleLabel } from "../src/lib/permissions.ts";
import {
  ADMIN_AUTO_REFRESH_GRACE_MS,
  evaluateAdminUpdateState,
  formatAdminCountdown,
  getAdminRemainingMs,
  shouldAdminAutoRefresh,
} from "../src/components/feedback/AdminUpdateIndicator.tsx";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log("=== CoWatch Admin Reusable Component & Theme Test Suite ===\n");

/* 1. Theme Resolution & Token Parity */
test("resolveTheme handles light, dark, and system preferences", () => {
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(isThemePreference("dark"), true);
  assert.equal(isThemePreference("light"), true);
  assert.equal(isThemePreference("system"), true);
  assert.equal(isThemePreference("violet"), false);
  assert.equal(isThemePreference(null), false);
});

test("tokens.css defines identical semantic token names for Light and Dark themes with zero violet/purple", () => {
  const css = fs.readFileSync(path.join(ADMIN_ROOT, "src/theme/tokens.css"), "utf8");
  const lightMatch = css.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/);
  const darkMatch = css.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);
  assert.ok(lightMatch && darkMatch, "Both [data-theme='light'] and [data-theme='dark'] blocks must exist");

  const extractVars = (block: string) =>
    [...block.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]).sort();
  const lightVars = extractVars(lightMatch[1]);
  const darkVars = extractVars(darkMatch[1]);
  assert.deepEqual(lightVars, darkVars, "Light and Dark themes must expose identical semantic token names");

  // Brand colours locked to Graphite + Burnt Orange
  assert.match(css, /--brand-primary:\s*#e1642d/i);
  assert.match(css, /--brand-primary-hover:\s*#d5521d/i);
  assert.match(css, /--brand-primary-active:\s*#bf4716/i);
  assert.match(css, /--brand-primary-deep:\s*#9f3a12/i);
  assert.match(css, /#fee6db/i);
  assert.match(css, /#3a1d12/i);

  // Zero violet/purple tokens (scan CSS declarations, ignoring header comments)
  const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(cssWithoutComments, /#6c63ff|#7c6cff|#7d75ff|#5a4be7|\b(violet|purple)\b/i);
});

test("components.css and all new component TS/TSX files have zero hardcoded HEX colours, zero Supabase imports, zero customer imports, zero native dialogs", () => {
  const componentsCss = fs.readFileSync(path.join(ADMIN_ROOT, "src/theme/components.css"), "utf8");
  assert.doesNotMatch(componentsCss, /#[0-9a-f]{3,8}\b/i, "components.css must consume semantic tokens only");

  const dirs = [
    "src/theme",
    "src/layouts",
    "src/components/ui",
    "src/components/navigation",
    "src/components/data-display",
    "src/components/forms",
    "src/components/feedback",
    "src/components/operational",
  ];
  let scanned = 0;
  for (const dir of dirs) {
    for (const file of fs.readdirSync(path.join(ADMIN_ROOT, dir))) {
      if (!file.endsWith(".ts") && !file.endsWith(".tsx")) continue;
      scanned++;
      const src = fs.readFileSync(path.join(ADMIN_ROOT, dir, file), "utf8");
      assert.doesNotMatch(src, /#[0-9a-f]{3,8}\b/i, `${dir}/${file} must not hardcode HEX colours`);
      assert.doesNotMatch(src, /@supabase\/supabase-js|lib\/supabase/i, `${dir}/${file} must not access Supabase directly`);
      assert.doesNotMatch(src, /from\s+["']\.\.\/\.\.\/\.\.\/src/i, `${dir}/${file} must not import customer app code`);
      assert.doesNotMatch(src, /\bwindow\.(alert|confirm|prompt)\b/, `${dir}/${file} must not call native dialogs`);
    }
  }
  assert.ok(scanned >= 13, `Expected >= 13 files scanned, got ${scanned}`);
});

/* 2. UI Controls */
test("Button renders variants, sizes, and loading aria-busy state", () => {
  const html = renderToStaticMarkup(
    React.createElement(Button, { variant: "primary", size: "lg", loading: true }, "Save"),
  );
  assert.match(html, /cw-btn-primary/);
  assert.match(html, /cw-btn-lg/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /disabled=""/);
  assert.match(html, /cw-spinner/);
});

test("IconButton exposes accessible label", () => {
  const html = renderToStaticMarkup(
    React.createElement(IconButton, { label: "Close panel" }, "X"),
  );
  assert.match(html, /aria-label="Close panel"/);
});

test("Tabs and SegmentedControl render active ARIA semantics", () => {
  const tabsHtml = renderToStaticMarkup(
    React.createElement(Tabs, {
      value: "reports",
      onChange: () => {},
      ariaLabel: "Moderation tabs",
      options: [
        { value: "reports", label: "Reports", count: 4 },
        { value: "bans", label: "Bans", disabled: true },
      ],
    }),
  );
  assert.match(tabsHtml, /role="tablist"/);
  assert.match(tabsHtml, /aria-selected="true"/);
  assert.match(tabsHtml, /cw-badge-brand/);
  assert.match(tabsHtml, /disabled=""/);

  const segHtml = renderToStaticMarkup(
    React.createElement(SegmentedControl, {
      value: "dark",
      onChange: () => {},
      ariaLabel: "Theme",
      options: [
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ],
    }),
  );
  assert.match(segHtml, /role="radiogroup"/);
  assert.match(segHtml, /aria-checked="true"/);
});

test("Pagination handles zero totals and clamps boundary pages", () => {
  assert.equal(
    renderToStaticMarkup(React.createElement(Pagination, { page: 1, pageSize: 25, total: 0, onPageChange: () => {} })),
    "",
  );
  const clamped = renderToStaticMarkup(
    React.createElement(Pagination, { page: 99, pageSize: 25, total: 60, onPageChange: () => {} }),
  );
  assert.match(clamped, /Showing 51–60 of 60/);
  assert.match(clamped, /3 \/ 3/);
});

test("DateRangePicker renders bounded date inputs", () => {
  const html = renderToStaticMarkup(
    React.createElement(DateRangePicker, { value: { from: "2026-12-01", to: "2026-12-31" }, onChange: () => {} }),
  );
  assert.match(html, /min="2026-12-01"/);
  assert.match(html, /max="2026-12-31"/);
});

/* 3. Data Display */
test("StatusBadge and Avatar helpers map tones and initials cleanly", () => {
  assert.equal(inferStatusTone("healthy"), "success");
  assert.equal(inferStatusTone("degraded"), "warning");
  assert.equal(inferStatusTone("suspended"), "danger");
  assert.equal(inferStatusTone("ended"), "info");
  assert.equal(inferStatusTone("super_admin"), "brand");
  assert.equal(inferStatusTone("something-custom"), "neutral");

  assert.equal(getInitials("katamganesh61@gmail.com"), "KG");
  assert.equal(getInitials("Ganesh Katam"), "GK");
  assert.equal(getInitials(""), "?");

  const badge = renderToStaticMarkup(React.createElement(StatusBadge, { value: "active" }));
  assert.match(badge, /cw-badge-success/);
  const avatar = renderToStaticMarkup(React.createElement(Avatar, { name: "Ganesh Katam", size: "lg" }));
  assert.match(avatar, /GK/);
  assert.match(avatar, /cw-avatar-lg/);
});

test("DataTable renders loading skeletons, empty state, and populated rows", () => {
  const cols = [{ key: "name", header: "Name", render: (r: { id: string; name: string }) => r.name }];
  const loadingHtml = renderToStaticMarkup(
    React.createElement(DataTable, { columns: cols, rows: [], rowKey: (r) => r.id, loading: true, skeletonRows: 3 }),
  );
  assert.equal((loadingHtml.match(/cw-skeleton/g) || []).length, 3);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(DataTable, {
      columns: cols,
      rows: [],
      rowKey: (r) => r.id,
      empty: React.createElement(EmptyState, { title: "No rooms found" }),
    }),
  );
  assert.match(emptyHtml, /No rooms found/);

  const populatedHtml = renderToStaticMarkup(
    React.createElement(DataTable, {
      columns: cols,
      rows: [{ id: "1", name: "Room Alpha" }],
      rowKey: (r) => r.id,
      selectedKey: "1",
    }),
  );
  assert.match(populatedHtml, /Room Alpha/);
  assert.match(populatedHtml, /is-selected/);
});

test("MetricCard and DataSummary render real values", () => {
  const metricHtml = renderToStaticMarkup(
    React.createElement(MetricCard, { label: "Active Rooms", value: 2, meta: "Live now" }),
  );
  assert.match(metricHtml, /Active Rooms/);
  assert.match(metricHtml, />2</);
  const summaryHtml = renderToStaticMarkup(
    React.createElement(DataSummary, { items: [{ label: "Role", value: "super_admin" }] }),
  );
  assert.match(summaryHtml, /super_admin/);
});

/* 4. Forms */
test("Form components expose error roles and aria-invalid state", () => {
  const fieldHtml = renderToStaticMarkup(
    React.createElement(
      FormField,
      { label: "Email", htmlFor: "email", required: true, error: "Invalid email" },
      React.createElement(TextInput, { id: "email", invalid: true, defaultValue: "bad" }),
    ),
  );
  assert.match(fieldHtml, /role="alert"/);
  assert.match(fieldHtml, /Invalid email/);
  assert.match(fieldHtml, /aria-invalid="true"/);

  const errHtml = renderToStaticMarkup(React.createElement(FormError, { message: "Server rejected input" }));
  assert.match(errHtml, /Server rejected input/);

  const pwdHtml = renderToStaticMarkup(React.createElement(PasswordInput, { id: "pw" }));
  assert.match(pwdHtml, /type="password"/);
  assert.match(pwdHtml, /Show password/);

  const selPlaceholderHtml = renderToStaticMarkup(
    React.createElement(Select, { placeholder: "Pick", options: [{ value: "a", label: "Alpha" }] }),
  );
  assert.match(selPlaceholderHtml, /role="combobox"/);
  assert.match(selPlaceholderHtml, /aria-expanded="false"/);
  assert.match(selPlaceholderHtml, /Pick/);

  const selValueHtml = renderToStaticMarkup(
    React.createElement(Select, { value: "a", options: [{ value: "a", label: "Alpha" }] }),
  );
  assert.match(selValueHtml, /Alpha/);

  const multiHtml = renderToStaticMarkup(
    React.createElement(MultiSelect, {
      ariaLabel: "Roles",
      value: ["mod"],
      onChange: () => {},
      options: [{ value: "mod", label: "Moderator" }, { value: "sup", label: "Support" }],
    }),
  );
  assert.match(multiHtml, /aria-pressed="true"/);
  assert.match(multiHtml, /aria-pressed="false"/);

  const checkHtml = renderToStaticMarkup(React.createElement(Checkbox, { label: "Remember", defaultChecked: true }));
  assert.match(checkHtml, /type="checkbox"/);

  const radioHtml = renderToStaticMarkup(
    React.createElement(RadioGroup, {
      name: "tier",
      ariaLabel: "Tier",
      value: "free",
      onChange: () => {},
      options: [{ value: "free", label: "Free" }],
    }),
  );
  assert.match(radioHtml, /role="radiogroup"/);

  const switchHtml = renderToStaticMarkup(
    React.createElement(Switch, { checked: true, onChange: () => {}, label: "Chat enabled" }),
  );
  assert.match(switchHtml, /role="switch"/);
  assert.match(switchHtml, /aria-checked="true"/);
});

/* 5. Feedback & 3-Tier Confirmation Validation */
test("validateConfirmationInput enforces all 3 destructive-action tiers", () => {
  assert.equal(validateConfirmationInput({ tier: "reversible", reason: "", typedValue: "" }).valid, true);

  const t2Fail = validateConfirmationInput({ tier: "reason-required", reason: "no", typedValue: "" });
  assert.equal(t2Fail.valid, false);
  assert.ok(t2Fail.reasonError);

  const t2Pass = validateConfirmationInput({ tier: "reason-required", reason: "Abuse verified", typedValue: "" });
  assert.equal(t2Pass.valid, true);

  const t3Fail = validateConfirmationInput({
    tier: "typed-confirm",
    reason: "Compromised account",
    typedValue: "wrong",
    confirmPhrase: "REVOKE ADMIN",
  });
  assert.equal(t3Fail.valid, false);
  assert.ok(t3Fail.phraseError);

  const t3Pass = validateConfirmationInput({
    tier: "typed-confirm",
    reason: "Compromised account",
    typedValue: "REVOKE ADMIN",
    confirmPhrase: "REVOKE ADMIN",
  });
  assert.equal(t3Pass.valid, true);
});

test("Alert, ErrorState, ProgressIndicator, LoadingIndicator, Modal, Drawer render properly", () => {
  const alertHtml = renderToStaticMarkup(React.createElement(Alert, { tone: "danger", title: "Failed" }, "Timeout"));
  assert.match(alertHtml, /role="alert"/);
  assert.match(alertHtml, /cw-alert-danger/);

  const errHtml = renderToStaticMarkup(
    React.createElement(ErrorState, { message: "DB unavailable", statusCode: 503, onRetry: () => {} }),
  );
  assert.match(errHtml, /503/);
  assert.match(errHtml, /Retry/);

  const progHtml = renderToStaticMarkup(React.createElement(ProgressIndicator, { value: 150, max: 100 }));
  assert.match(progHtml, /aria-valuenow="100"/);

  const loadHtml = renderToStaticMarkup(React.createElement(LoadingIndicator, { label: "Fetching" }));
  assert.match(loadHtml, /Fetching/);

  assert.equal(
    renderToStaticMarkup(React.createElement(Modal, { open: false, title: "Hidden", onClose: () => {} }, "Body")),
    "",
  );
  const openModal = renderToStaticMarkup(
    React.createElement(Modal, { open: true, title: "Edit Plan", onClose: () => {} }, "Body"),
  );
  assert.match(openModal, /role="dialog"/);
  assert.match(openModal, /Edit Plan/);

  const openDrawer = renderToStaticMarkup(
    React.createElement(Drawer, { open: true, title: "Room Detail", subtitle: "rm_123", onClose: () => {} }, "Details"),
  );
  assert.match(openDrawer, /cw-drawer/);
  assert.match(openDrawer, /rm_123/);

  const detailHtml = renderToStaticMarkup(
    React.createElement(ResponsiveDetailPanel, { open: true, ariaLabel: "User details", onClose: () => {} }, "Panel body"),
  );
  assert.match(detailHtml, /cw-users-detail/);
  assert.match(detailHtml, /Panel body/);
  assert.equal(
    renderToStaticMarkup(React.createElement(ResponsiveDetailPanel, { open: false, ariaLabel: "User details", onClose: () => {} }, "Hidden")),
    "",
  );

  // Overlay isolation & scroll containment checks
  const feedbackSrc = fs.readFileSync(path.join(ADMIN_ROOT, "src/components/feedback/feedback.tsx"), "utf8");
  assert.match(feedbackSrc, /createPortal/, "Overlays must portal to document.body so #root inert never disables them");
  assert.match(feedbackSrc, /setAttribute\("inert"/, "Open overlays must mark background inert");
  assert.match(feedbackSrc, /OVERLAY_STACK/, "Nested overlays must be stack-managed");
  assert.match(feedbackSrc, /blockBackdropScroll/, "Overlays must prevent background scroll");

  const compCss = fs.readFileSync(path.join(ADMIN_ROOT, "src/theme/components.css"), "utf8");
  assert.match(compCss, /\.cw-backdrop[\s\S]*?overscroll-behavior:\s*contain/, ".cw-backdrop must contain overscroll");
  assert.match(compCss, /\.cw-drawer-backdrop[\s\S]*?overscroll-behavior:\s*contain/, ".cw-drawer-backdrop must contain overscroll");

  const confirmHtml = renderToStaticMarkup(
    React.createElement(ConfirmationDialog, {
      open: true,
      tier: "typed-confirm",
      title: "Revoke Admin",
      description: "Revokes access immediately.",
      confirmPhrase: "REVOKE",
      onCancel: () => {},
      onConfirm: () => {},
    }),
  );
  assert.match(confirmHtml, /REVOKE/);
});

/* 6. Operational Components & PermissionGate */
test("Operational components and PermissionGate render accurately", () => {
  assert.match(renderToStaticMarkup(React.createElement(HealthIndicator, { state: "healthy" })), /cw-health-healthy/);
  assert.match(
    renderToStaticMarkup(React.createElement(ServiceStatus, { name: "PostgreSQL", state: "healthy", latencyMs: 12 })),
    /12 ms/,
  );
  assert.match(
    renderToStaticMarkup(
      React.createElement(ActivityTimeline, {
        entries: [{ id: "1", title: "Room ended", timestamp: "2027-01-01T00:00Z", state: "degraded" }],
      }),
    ),
    /Room ended/,
  );
  assert.match(
    renderToStaticMarkup(
      React.createElement(AuditEvent, {
        action: "room.ended",
        actorLabel: "owner@example.com",
        actorRole: "super_admin",
        targetType: "room",
        targetId: "abc",
        timestamp: "2027-01-01T00:00Z",
      }),
    ),
    /room\.ended/,
  );
  assert.match(
    renderToStaticMarkup(
      React.createElement(ReportSummary, {
        title: "Harassment",
        status: "pending",
        reporter: "user-a",
        target: "user-b",
        reason: "Spam",
        createdAt: "2027-01-01T00:00Z",
      }),
    ),
    /Harassment/,
  );

  // PermissionGate denies unauthorized and renders fallback
  const deniedHtml = renderToStaticMarkup(
    React.createElement(
      PermissionGate,
      {
        permission: "access:manage",
        grantedPermissions: ["overview:read"],
        fallback: React.createElement("span", null, "No access"),
      },
      React.createElement("button", null, "Grant Admin"),
    ),
  );
  assert.doesNotMatch(deniedHtml, /Grant Admin/);
  assert.match(deniedHtml, /No access/);

  const allowedHtml = renderToStaticMarkup(
    React.createElement(
      PermissionGate,
      { permission: "access:manage", grantedPermissions: ["access:manage"] },
      React.createElement("button", null, "Grant Admin"),
    ),
  );
  assert.match(allowedHtml, /Grant Admin/);
});

/* 7. Horizontal Navigation & Shell (No Permanent Sidebar) */
test("AdminApplicationShell renders horizontal TopNavigation without any permanent sidebar", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      StaticRouter,
      { location: "/users" },
      React.createElement(
        AdminApplicationShell,
        {
          environment: "PROD",
          activePath: "/users",
          onNavigate: () => {},
          onOpenSearch: () => {},
          navEntries: [
            { kind: "link", id: "overview", label: "Overview", to: "/", end: true },
            { kind: "link", id: "users", label: "Users", to: "/users" },
            {
              kind: "group",
              id: "mod",
              label: "Moderation",
              items: [{ id: "reports", label: "Abuse Reports", to: "/moderation/reports" }],
            },
          ],
        },
        React.createElement(
          PageHeader,
          {
            title: "Users",
            breadcrumbs: React.createElement(Breadcrumbs, { items: [{ label: "Platform" }, { label: "Users" }] }),
          },
        ),
      ),
    ),
  );
  assert.match(html, /cw-topnav/);
  assert.match(html, /cowatch-admin-logo-light\.webp/);
  assert.match(html, /cowatch-admin-logo-dark\.webp/);
  assert.match(html, /PROD/);
  assert.match(html, /Users/);
  assert.match(html, /is-active/);
  assert.match(html, /aria-current="page"/);
  assert.doesNotMatch(html, /<aside[^>]*class="[^"]*sidebar/i, "Must not render a permanent sidebar");

  const navOnly = renderToStaticMarkup(
    React.createElement(
      StaticRouter,
      { location: "/" },
      React.createElement(TopNavigation, { entries: [], activePath: "/", onNavigate: () => {} }),
    ),
  );
  assert.match(navOnly, /cowatch-admin-logo-light\.webp/);
});

/* 8. Permission-Filtered 6-Item Horizontal Navigation & Legacy Violet Removal */
test("buildAdminNavEntries renders 6-item hierarchy filtered strictly by granted backend permissions", () => {
  const superNav = buildAdminNavEntries([
    "overview:read",
    "users:read",
    "rooms:read",
    "moderation:read",
    "subscriptions:read",
    "announcements:read",
    "emails:read",
    "system:read",
    "audit:read",
    "access:manage",
  ]);
  assert.deepEqual(
    superNav.map((e) => e.label),
    ["Home", "Users", "Rooms", "Moderation", "Analytics", "More"],
  );
  const moreGroup = superNav.find((e) => e.id === "more");
  assert.ok(moreGroup && moreGroup.kind === "group");
  assert.ok(moreGroup.items.some((i) => i.id === "access"));
  assert.ok(moreGroup.items.some((i) => i.id === "settings" && i.to === "/settings"));
  assert.ok(!moreGroup.items.some((i) => i.id === "account"), "Personal account settings must stay isolated under Profile menu");

  const modNav = buildAdminNavEntries(["overview:read", "users:read", "rooms:read", "moderation:read"]);
  assert.deepEqual(
    modNav.map((e) => e.label),
    ["Home", "Users", "Rooms", "Moderation", "Analytics"],
  );
  assert.equal(modNav.find((e) => e.id === "more"), undefined);

  const search = buildSearchDestinations(["users:read"]);
  assert.deepEqual(search.map((d) => d.to), ["/users", "/account"]);
  assert.equal(formatRoleLabel("super_admin"), "Super Administrator");
  assert.equal(formatRoleLabel("analyst"), "Read-only Analyst");
});

test("legacy styles.css contains zero violet/purple hardcoded colours", () => {
  const legacyCss = fs.readFileSync(path.join(ADMIN_ROOT, "src/styles.css"), "utf8");
  assert.doesNotMatch(legacyCss, /#6c63ff|#7c6cff|#7d75ff|#5a4be7|rgba\(108,\s*99,\s*255/i);
});

/* 9. GSAP Motion Utility & New Reusable Components */
test("prefersReducedMotion defaults safely under SSR/Node", () => {
  assert.equal(prefersReducedMotion(), true);
});

test("CopyButton, KeyboardShortcutHint, FilterChip, RelativeTime, JsonDiffViewer, and CommandPalette work cleanly", () => {
  assert.match(renderToStaticMarkup(React.createElement(CopyButton, { value: "abc", label: "Copy ID" })), /aria-label="Copy ID"/);
  assert.match(renderToStaticMarkup(React.createElement(KeyboardShortcutHint, { keys: "Ctrl K" })), /Ctrl K/);
  assert.match(
    renderToStaticMarkup(React.createElement(FilterChip, { label: "Status", value: "active", onRemove: () => {} })),
    /Remove Status filter/,
  );

  const now = Date.parse("2027-01-01T00:00:00Z");
  assert.equal(formatRelativeTime("2026-12-31T23:55:00Z", now), "5m ago");
  assert.equal(formatRelativeTime("2026-12-31T22:00:00Z", now), "2h ago");
  assert.equal(formatRelativeTime("invalid-date", now), "—");
  assert.match(renderToStaticMarkup(React.createElement(RelativeTime, { value: "2026-12-31T23:55:00Z" })), /<time/);

  const diff = computeJsonDiff(
    { role: "moderator", notes: "old", removedKey: 1 },
    { role: "admin", notes: "old", addedKey: true },
  );
  assert.equal(diff.find((d) => d.key === "role")?.status, "changed");
  assert.equal(diff.find((d) => d.key === "notes")?.status, "unchanged");
  assert.equal(diff.find((d) => d.key === "removedKey")?.status, "removed");
  assert.equal(diff.find((d) => d.key === "addedKey")?.status, "added");

  const diffHtml = renderToStaticMarkup(
    React.createElement(JsonDiffViewer, { before: { role: "moderator" }, after: { role: "admin" } }),
  );
  assert.match(diffHtml, /is-changed/);

  const cmdHtml = renderToStaticMarkup(
    React.createElement(CommandPalette, {
      open: true,
      onClose: () => {},
      items: [{ id: "users", label: "Users", hint: "/users", onSelect: () => {} }],
    }),
  );
  assert.match(cmdHtml, /role="listbox"/);
  assert.match(cmdHtml, /is-selected/);
});

/* 10. ResetPasswordPage Rules */
test("evaluatePasswordRules checks length, number, uppercase, and special character", () => {
  assert.equal(evaluatePasswordRules("short").allValid, false);
  assert.equal(evaluatePasswordRules("lowercase1!").hasUppercase, false);
  assert.equal(evaluatePasswordRules("NoNumber!").hasNumber, false);
  assert.equal(evaluatePasswordRules("NoSpecial1").hasSpecial, false);
  assert.equal(evaluatePasswordRules("StrongPass1!").allValid, true);
});

/* 11. Admin Pages & Auth Client Invariants */
test("all admin pages exclude deprecated Ui.tsx, native dialogs, Supabase/customer imports, and hex colours in migrated pages", () => {
  const pagesDir = path.join(ADMIN_ROOT, "src/pages");
  const pageFiles = fs.readdirSync(pagesDir).filter((f) => f.endsWith(".tsx"));
  assert.ok(pageFiles.length >= 19, `Expected >= 19 admin page files, found ${pageFiles.length}`);

  const migratedPages = new Set([
    "AnalyticsPage.tsx",
    "ModerationPage.tsx",
    "AuditLogsPage.tsx",
    "AccessControlPage.tsx",
    "SubscriptionsPage.tsx",
    "NotificationsPage.tsx",
    "EmailsPage.tsx",
    "SystemPage.tsx",
  ]);

  for (const file of pageFiles) {
    const content = fs.readFileSync(path.join(pagesDir, file), "utf8");
    assert.ok(!content.includes("components/Ui"), `${file} must not import deprecated components/Ui.tsx`);
    assert.ok(!/window\.(alert|confirm|prompt)\(/.test(content), `${file} must not use native browser dialogs`);
    assert.ok(!/@supabase\/supabase-js/.test(content), `${file} must not import @supabase/supabase-js`);
    assert.ok(!/\.\.\/\.\.\/web\//.test(content), `${file} must not import from customer web/ app`);
    if (migratedPages.has(file)) {
      assert.doesNotMatch(content, /#[0-9a-fA-F]{3,8}\b/, `${file} must use semantic CSS tokens instead of hardcoded hex colours`);
    }
  }
});

test("admin permissions helpers format roles and filter search destinations strictly by backend permissions", () => {
  assert.equal(formatRoleLabel("super_admin"), "Super Administrator");
  assert.equal(formatRoleLabel("analyst"), "Read-only Analyst");
  assert.equal(formatRoleLabel("custom_role"), "custom_role");

  const analystDests = buildSearchDestinations(["overview:read", "analytics:read" as never]);
  assert.ok(analystDests.some((d) => d.id === "overview" || d.to === "/"));
  assert.ok(analystDests.some((d) => d.to === "/analytics"));
  assert.ok(!analystDests.some((d) => d.to === "/access"));
  assert.ok(!analystDests.some((d) => d.to === "/emails"));

  const superDests = buildSearchDestinations([
    "overview:read",
    "users:read",
    "rooms:read",
    "moderation:read",
    "subscriptions:read",
    "announcements:read",
    "emails:read",
    "system:read",
    "audit:read",
    "access:manage",
  ]);
  for (const target of ["/", "/users", "/rooms", "/moderation", "/analytics", "/subscriptions", "/notifications", "/emails", "/system", "/audit-logs", "/access", "/settings", "/account"]) {
    assert.ok(superDests.some((d) => d.to === target), `Expected ${target} in super_admin search destinations`);
  }
});

test("admin auth client hydrates CSRF on session load, clears on logout, and sends x-csrf-token on mutations", () => {
  const authSource = fs.readFileSync(path.join(ADMIN_ROOT, "src/lib/auth.ts"), "utf8");
  assert.match(authSource, /credentials:\s*"include"/, "admin auth client must include HttpOnly session cookies");
  assert.match(authSource, /x-csrf-token/, "admin auth client must attach x-csrf-token header on mutations");
  assert.match(authSource, /if \(res\?\.csrfToken\)\s*\{\s*setAdminCsrfToken\(res\.csrfToken\)/, "adminGetSession must hydrate CSRF token");
  assert.match(authSource, /finally\s*\{\s*setAdminCsrfToken\(null\)/, "adminLogout must clear CSRF token");
});

test("admin update detector evaluates state, countdown, and auto-refresh grace safely", () => {
  const cur = { buildId: "b1", commit: "1111111", appVersion: "1.0.0", protocolVersion: 1, deploymentTime: "2027-01-01T00:00:00Z" };
  const newer = { ...cur, buildId: "b2", commit: "2222222" };
  const breaking = { ...cur, buildId: "b3", protocolVersion: 2 };
  const t0 = 1_700_000_000_000;

  assert.equal(evaluateAdminUpdateState(cur, cur), "current");
  assert.equal(evaluateAdminUpdateState(cur, newer), "recommended");
  assert.equal(evaluateAdminUpdateState(cur, breaking), "required");
  assert.equal(formatAdminCountdown(125_000), "02:05");
  assert.equal(getAdminRemainingMs("recommended", "development", t0, t0 + ADMIN_AUTO_REFRESH_GRACE_MS), null);
  assert.equal(shouldAdminAutoRefresh("recommended", cur.buildId, newer.buildId, t0, null, t0 + ADMIN_AUTO_REFRESH_GRACE_MS - 1), false);
  assert.equal(shouldAdminAutoRefresh("recommended", cur.buildId, newer.buildId, t0, newer.buildId, t0 + ADMIN_AUTO_REFRESH_GRACE_MS + 1000), false);
  assert.equal(shouldAdminAutoRefresh("recommended", cur.buildId, newer.buildId, t0, null, t0 + ADMIN_AUTO_REFRESH_GRACE_MS), true);
});

console.log(`\nALL ADMIN COMPONENT TESTS PASSED: ${passed} passed, 0 failed.`);
