import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCw, ScrollText } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useStaggerChildren } from "../theme/motion";
import { Button, Pagination } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { DataSummary, DataTable, EmptyState, StatusBadge, TableToolbar, type ColumnDef } from "../components/data-display";
import { ErrorState, Modal } from "../components/feedback";
import { TextInput } from "../components/forms";
import { JsonDiffViewer } from "../components/operational";
import type { AuditLogRow, PaginatedResponse } from "../types";

const parseAuditPage = (raw: string | null): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
};

export const AuditLogsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const actionFilter = searchParams.get("action") || "";
  const targetTypeFilter = searchParams.get("targetType") || "";
  const activePage = parseAuditPage(searchParams.get("page"));
  const inspectId = searchParams.get("inspect") || "";

  const updateFilter = (key: "action" | "targetType", value: string) => {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    params.set("page", "1");
    params.delete("inspect");
    setSearchParams(params, { replace: true });
  };
  const setPageParam = (nextPage: number) => {
    const params = new URLSearchParams(searchParams);
    params.set("page", String(Math.max(1, nextPage)));
    params.delete("inspect");
    setSearchParams(params, { replace: true });
  };
  const setInspectParam = useCallback(
    (id: string | null) => {
      const params = new URLSearchParams(searchParams);
      if (id) params.set("inspect", id);
      else params.delete("inspect");
      setSearchParams(params, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const [items, setItems] = useState<AuditLogRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 30, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const detail = useMemo(
    () => (inspectId ? items.find((row) => row.id === inspectId) ?? null : null),
    [inspectId, items],
  );
  const containerRef = useRef<HTMLDivElement>(null);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04 });

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: "30" });
    if (actionFilter.trim()) params.set("action", actionFilter.trim());
    if (targetTypeFilter.trim()) params.set("targetType", targetTypeFilter.trim());
    try {
      const res = await adminFetch<PaginatedResponse<AuditLogRow>>(`/api/admin/audit-logs?${params}`);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit logs");
    } finally {
      setLoading(false);
    }
  }, [actionFilter, targetTypeFilter]);

  useEffect(() => {
    void load(activePage);
  }, [load, activePage]);

  useAdminRealtime(["audit"], () => {
    void load(activePage);
  });

  const hasFilters = Boolean(actionFilter.trim() || targetTypeFilter.trim());

  const columns = useMemo<ColumnDef<AuditLogRow>[]>(() => [
    {
      key: "time",
      header: "Time",
      render: (row) => (
        <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
          {formatDate(row.created_at)}
        </span>
      ),
    },
    {
      key: "actor",
      header: "Actor",
      render: (row) => (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)", alignItems: "flex-start" }}>
          <span style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>{row.actor_label}</span>
          <StatusBadge value={row.actor_role} tone="brand" />
        </div>
      ),
    },
    { key: "action", header: "Action", render: (row) => <span className="cw-mono">{row.action}</span> },
    {
      key: "target",
      header: "Target",
      render: (row) => (
        <span className="cw-mono">
          {row.target_type}
          {row.target_id ? `:${row.target_id.slice(0, 12)}` : ""}
        </span>
      ),
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => <div style={{ maxWidth: 260 }}>{row.reason || "—"}</div>,
    },
    {
      key: "details",
      header: "Details",
      align: "right",
      render: (row) => (
        <Button size="sm" variant="secondary" onClick={() => setInspectParam(row.id)}>
          Inspect
        </Button>
      ),
    },
  ], [setInspectParam]);

  return (
    <div>
      <PageHeader
        title="Audit Logs"
        subtitle="Permanent record of administrator actions across the platform"
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Audit Logs" }]} />}
        actions={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load(activePage)} disabled={loading}>
            Refresh
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load(activePage)} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
        <DataTable
          ariaLabel="Audit logs"
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          loading={loading}
          toolbar={
            <TableToolbar
              left={
                <>
                  <TextInput
                    aria-label="Filter by exact action"
                    placeholder="Filter by action name"
                    value={actionFilter}
                    onChange={(e) => updateFilter("action", e.target.value)}
                    className="cw-toolbar-input"
                  />
                  <TextInput
                    aria-label="Filter by target type"
                    placeholder="Target type (e.g. user, room)"
                    value={targetTypeFilter}
                    onChange={(e) => updateFilter("targetType", e.target.value)}
                    className="cw-toolbar-input"
                  />
                </>
              }
              hasActiveFilters={hasFilters}
              onClearFilters={() => {
                setSearchParams({ page: "1" }, { replace: true });
              }}
            />
          }
          empty={<EmptyState icon={<ScrollText size={20} />} title="No audit entries found" description={hasFilters ? "Try clearing the active filters." : "Privileged admin actions will be recorded here."} />}
          footer={
            <Pagination
              page={pagination.page}
              pageSize={pagination.limit}
              total={pagination.total}
              onPageChange={setPageParam}
            />
          }
        />
      </div>

      <Modal
        open={Boolean(detail)}
        title={detail ? `Audit Entry: ${detail.action}` : "Audit Entry"}
        maxWidth={680}
        onClose={() => setInspectParam(null)}
        footer={
          <Button variant="secondary" onClick={() => setInspectParam(null)}>
            Close
          </Button>
        }
      >
        {detail && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <DataSummary
              items={[
                { label: "Actor", value: `${detail.actor_label} (${detail.actor_role})` },
                { label: "Target", value: <span className="cw-mono">{`${detail.target_type} / ${detail.target_id || "—"}`}</span> },
                { label: "IP Address", value: <span className="cw-mono">{detail.ip_address || "—"}</span> },
                { label: "Timestamp", value: formatDate(detail.created_at) },
                { label: "Reason", value: detail.reason || "—" },
              ]}
            />
            {(detail.before_state || detail.after_state) && (
              <div>
                <div style={{ fontSize: "var(--text-xs)", fontWeight: "var(--weight-semibold)", color: "var(--text-secondary)", marginBottom: "var(--space-2)" }}>
                  State Changes
                </div>
                <JsonDiffViewer before={detail.before_state} after={detail.after_state} />
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
