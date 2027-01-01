import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Mail, RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, Pagination, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { computeSharePct, DataTable, EmptyState, FilterDropdown, MetricCard, StatusBadge, TableToolbar, type ColumnDef } from "../components/data-display";
import { ConfirmationDialog, ErrorState, useToast } from "../components/feedback";
import type { EmailOutboxRow, EmailSuppressionRow, PaginatedResponse } from "../types";

const OUTBOX_STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "PENDING", label: "PENDING" },
  { value: "RETRY", label: "RETRY" },
  { value: "PROCESSING", label: "PROCESSING" },
  { value: "SENT", label: "SENT" },
  { value: "FAILED", label: "FAILED" },
];

const VALID_EMAIL_TABS = new Set(["outbox", "suppressions"]);
const VALID_OUTBOX_STATUSES = new Set(["", "PENDING", "RETRY", "PROCESSING", "SENT", "FAILED"]);

const parseEmailPage = (raw: string | null): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
};

export const EmailsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("emails:write");
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab") || "outbox";
  const tab = (VALID_EMAIL_TABS.has(rawTab) ? rawTab : "outbox") as "outbox" | "suppressions";
  const rawStatus = (searchParams.get("status") || "").toUpperCase();
  const statusFilter = VALID_OUTBOX_STATUSES.has(rawStatus) ? rawStatus : "";
  const activePage = parseEmailPage(searchParams.get("page"));

  const setTab = (next: "outbox" | "suppressions") => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    params.set("page", "1");
    setSearchParams(params);
  };
  const setStatusFilter = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("status", next);
    else params.delete("status");
    params.set("page", "1");
    setSearchParams(params, { replace: true });
  };
  const setPageParam = (nextPage: number) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", tab);
    params.set("page", String(Math.max(1, nextPage)));
    setSearchParams(params, { replace: true });
  };

  const [summary, setSummary] = useState<{ byStatus: Array<{ status: string; count: number }>; suppressionsCount: number } | null>(null);
  const [outbox, setOutbox] = useState<EmailOutboxRow[]>([]);
  const [outboxPage, setOutboxPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [suppressions, setSuppressions] = useState<EmailSuppressionRow[]>([]);
  const [suppPage, setSuppPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingDeleteHash, setPendingDeleteHash] = useState<string | null>(null);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: tab });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sum = await adminFetch<{ byStatus: Array<{ status: string; count: number }>; suppressionsCount: number }>("/api/admin/emails/summary");
      setSummary(sum);
      if (tab === "outbox") {
        const params = new URLSearchParams({ page: String(activePage), limit: "20" });
        if (statusFilter) params.set("status", statusFilter);
        const res = await adminFetch<PaginatedResponse<EmailOutboxRow>>(`/api/admin/emails/outbox?${params}`);
        setOutbox(res.items);
        setOutboxPage(res.pagination);
      } else {
        const res = await adminFetch<PaginatedResponse<EmailSuppressionRow>>(`/api/admin/emails/suppressions?page=${activePage}&limit=20`);
        setSuppressions(res.items);
        setSuppPage(res.pagination);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load email operations");
    } finally {
      setLoading(false);
    }
  }, [tab, statusFilter, activePage]);

  useEffect(() => {
    void load();
  }, [load]);

  const retryJob = useCallback(async (id: string) => {
    try {
      await adminFetch(`/api/admin/emails/outbox/${id}/retry`, { method: "POST" });
      push("Failed email job re-queued for delivery.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Retry failed", "danger");
    }
  }, [load, push]);

  const removeSuppression = async (hash: string) => {
    try {
      await adminFetch(`/api/admin/emails/suppressions/${hash}`, { method: "DELETE" });
      push("Email suppression removed.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to remove suppression", "danger");
    }
  };

  const countFor = (s: string) =>
    summary?.byStatus
      .filter((x) => x.status.toUpperCase() === s.toUpperCase())
      .reduce((acc, x) => acc + x.count, 0) ?? 0;

  const totalOutboxCount = summary?.byStatus.reduce((acc, x) => acc + x.count, 0) ?? 0;
  const pendingRetryCount = countFor("PENDING") + countFor("RETRY");
  const processingCount = countFor("PROCESSING");
  const sentCount = countFor("SENT");
  const failedCount = countFor("FAILED");

  const outboxColumns = useMemo<ColumnDef<EmailOutboxRow>[]>(() => {
    const cols: ColumnDef<EmailOutboxRow>[] = [
      {
        key: "template",
        header: "Template / Profile",
        render: (j) => (
          <div>
            <div className="cw-mono">{j.template_key}</div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{j.delivery_profile || "default"}</div>
          </div>
        ),
      },
      { key: "status", header: "Status", render: (j) => <StatusBadge value={j.status} /> },
      { key: "attempts", header: "Attempts", render: (j) => <span className="cw-mono cw-tabular">{j.attempt_count}</span> },
      {
        key: "error",
        header: "Error / Provider ID",
        render: (j) => (
          <span
            className="cw-mono"
            style={{ display: "inline-block", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {j.last_error_code || j.provider_message_id || "—"}
          </span>
        ),
      },
      {
        key: "created",
        header: "Created",
        render: (j) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(j.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (j) =>
          j.status.toUpperCase() === "FAILED" ? (
            <Button size="sm" variant="secondary" onClick={() => void retryJob(j.id)}>
              Retry
            </Button>
          ) : (
            <span style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)" }}>—</span>
          ),
      });
    }
    return cols;
  }, [canWrite, retryJob]);

  const suppressionColumns = useMemo<ColumnDef<EmailSuppressionRow>[]>(() => {
    const cols: ColumnDef<EmailSuppressionRow>[] = [
      { key: "hash", header: "SHA-256 Email Hash", render: (s) => <span className="cw-mono">{s.email_hash.slice(0, 16)}…</span> },
      { key: "reason", header: "Reason", render: (s) => <StatusBadge value={s.reason} /> },
      { key: "source", header: "Source", render: (s) => s.source || "—" },
      {
        key: "created",
        header: "Created",
        render: (s) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(s.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (s) => (
          <Button size="sm" variant="danger-subtle" onClick={() => setPendingDeleteHash(s.email_hash)}>
            Remove
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite]);

  return (
    <div>
      <PageHeader
        title="Email Operations"
        subtitle="Outbox queue, delivery failures, retries, and recipient suppressions"
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Emails" }]} />}
        actions={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
            Refresh
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "var(--space-4)" }}>
          <MetricCard
            label="Pending / Retry"
            value={pendingRetryCount}
            loading={loading && !summary}
            trend={summary ? { pct: computeSharePct(pendingRetryCount, totalOutboxCount), label: "of outbox", isShare: true } : undefined}
          />
          <MetricCard
            label="Processing"
            value={processingCount}
            loading={loading && !summary}
            trend={summary ? { pct: computeSharePct(processingCount, totalOutboxCount), label: "of outbox", isShare: true } : undefined}
          />
          <MetricCard
            label="Sent"
            value={sentCount}
            loading={loading && !summary}
            trend={summary ? { pct: computeSharePct(sentCount, totalOutboxCount), label: "of outbox", isShare: true } : undefined}
          />
          <MetricCard
            label="Failed"
            value={failedCount}
            meta={`${summary?.suppressionsCount ?? 0} suppressed`}
            loading={loading && !summary}
            trend={summary ? { pct: computeSharePct(failedCount, totalOutboxCount), label: "of outbox", isShare: true } : undefined}
          />
        </div>

        <Tabs<"outbox" | "suppressions">
          ariaLabel="Email sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: "outbox", label: "Outbox" },
            { value: "suppressions", label: "Suppressions", count: summary?.suppressionsCount ?? 0 },
          ]}
        />

        {tab === "outbox" && (
          <DataTable
            ariaLabel="Email outbox"
            columns={outboxColumns}
            rows={outbox}
            rowKey={(j) => j.id}
            loading={loading}
            toolbar={
              <TableToolbar
                left={
                  <FilterDropdown
                    label="Status"
                    value={statusFilter}
                    options={OUTBOX_STATUS_OPTIONS}
                    onChange={(next) => {
                      setStatusFilter(next);
                    }}
                  />
                }
                hasActiveFilters={Boolean(statusFilter)}
                onClearFilters={() => {
                  setStatusFilter("");
                }}
              />
            }
            empty={<EmptyState icon={<Mail size={20} />} title="Email outbox is empty" description={statusFilter ? "No jobs match the selected status." : "Queued transactional and broadcast emails will appear here."} />}
            footer={
              <Pagination
                page={outboxPage.page}
                pageSize={outboxPage.limit}
                total={outboxPage.total}
                onPageChange={setPageParam}
              />
            }
          />
        )}

        {tab === "suppressions" && (
          <DataTable
            ariaLabel="Email suppressions"
            columns={suppressionColumns}
            rows={suppressions}
            rowKey={(s) => s.email_hash}
            loading={loading}
            empty={<EmptyState title="No suppressed email hashes" description="Bounced or complained recipient hashes will appear here." />}
            footer={
              <Pagination
                page={suppPage.page}
                pageSize={suppPage.limit}
                total={suppPage.total}
                onPageChange={setPageParam}
              />
            }
          />
        )}
      </div>

      <ConfirmationDialog
        open={Boolean(pendingDeleteHash)}
        tier="reversible"
        destructive
        title="Remove Email Suppression"
        description="Remove this recipient hash from the suppression list? Future emails may resume delivery to this address."
        confirmLabel="Remove"
        onCancel={() => setPendingDeleteHash(null)}
        onConfirm={() => {
          if (!pendingDeleteHash) return;
          const hash = pendingDeleteHash;
          setPendingDeleteHash(null);
          void removeSuppression(hash);
        }}
      />
    </div>
  );
};
