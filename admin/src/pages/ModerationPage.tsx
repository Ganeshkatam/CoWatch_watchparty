import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, Pagination, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { DataTable, EmptyState, StatusBadge, type ColumnDef } from "../components/data-display";
import { ConfirmationDialog, ErrorState, Modal, useToast } from "../components/feedback";
import { FormActions, FormField, Select, Textarea } from "../components/forms";
import type { AbuseReportRow, FeedbackRow, PaginatedResponse, RoomBanRow } from "../types";

const ALLOWED_FEEDBACK_TRANSITIONS: Record<string, string[]> = {
  new: ["reviewed", "dismissed"],
  reviewed: ["actioned", "dismissed", "new"],
  actioned: ["reviewed", "dismissed"],
  dismissed: ["reviewed"],
};

const REPORT_STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "investigating", label: "Investigating" },
  { value: "resolved", label: "Resolved" },
  { value: "dismissed", label: "Dismissed" },
];

const VALID_MOD_TABS = new Set(["reports", "feedback", "bans"]);

const parsePositivePage = (raw: string | null): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
};

export const ModerationPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("moderation:write");
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab") || "reports";
  const tab = (VALID_MOD_TABS.has(rawTab) ? rawTab : "reports") as "reports" | "feedback" | "bans";
  const activePage = parsePositivePage(searchParams.get("page"));
  const reportParamId = tab === "reports" ? searchParams.get("report") || "" : "";
  const feedbackParamId = tab === "feedback" ? searchParams.get("feedback") || "" : "";

  const setTab = (next: "reports" | "feedback" | "bans") => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    params.set("page", "1");
    params.delete("report");
    params.delete("feedback");
    setSearchParams(params);
  };
  const setPageParam = (nextPage: number) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", tab);
    params.set("page", String(Math.max(1, nextPage)));
    params.delete("report");
    params.delete("feedback");
    setSearchParams(params, { replace: true });
  };
  const setModalParam = useCallback(
    (key: "report" | "feedback", id: string | null) => {
      const params = new URLSearchParams(searchParams);
      params.delete("report");
      params.delete("feedback");
      if (id) params.set(key, id);
      setSearchParams(params, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const [reports, setReports] = useState<AbuseReportRow[]>([]);
  const [reportPage, setReportPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [feedbackItems, setFeedbackItems] = useState<FeedbackRow[]>([]);
  const [feedbackPage, setFeedbackPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [bans, setBans] = useState<RoomBanRow[]>([]);
  const [banPage, setBanPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reportModal = useMemo(
    () => (canWrite && reportParamId ? reports.find((r) => r.id === reportParamId) ?? null : null),
    [canWrite, reportParamId, reports],
  );
  const [nextReportStatus, setNextReportStatus] = useState("investigating");
  const [pendingBanRevoke, setPendingBanRevoke] = useState<RoomBanRow | null>(null);
  const [reportNotes, setReportNotes] = useState("");

  const fbModal = useMemo(
    () => (canWrite && feedbackParamId ? feedbackItems.find((f) => f.id === feedbackParamId) ?? null : null),
    [canWrite, feedbackParamId, feedbackItems],
  );
  const [nextFbStatus, setNextFbStatus] = useState("reviewed");
  const [fbNotes, setFbNotes] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!reportModal) return;
    setNextReportStatus(reportModal.status === "pending" ? "investigating" : "resolved");
    setReportNotes("");
  }, [reportModal?.id, reportModal?.status]);

  useEffect(() => {
    if (!fbModal) return;
    const validNext = ALLOWED_FEEDBACK_TRANSITIONS[fbModal.status] || [];
    setNextFbStatus(validNext[0] || "reviewed");
    setFbNotes(fbModal.review_notes || "");
  }, [fbModal?.id, fbModal?.status, fbModal?.review_notes]);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: tab });

  const loadReports = useCallback(async (page = 1) => {
    const res = await adminFetch<PaginatedResponse<AbuseReportRow>>(`/api/admin/moderation/reports?page=${page}&limit=20`);
    setReports(res.items);
    setReportPage(res.pagination);
  }, []);

  const loadFeedback = useCallback(async (page = 1) => {
    const res = await adminFetch<PaginatedResponse<FeedbackRow>>(`/api/admin/feedback?page=${page}&limit=20`);
    setFeedbackItems(res.items);
    setFeedbackPage(res.pagination);
  }, []);

  const loadBans = useCallback(async (page = 1) => {
    const res = await adminFetch<PaginatedResponse<RoomBanRow>>(`/api/admin/moderation/bans?page=${page}&limit=20`);
    setBans(res.items);
    setBanPage(res.pagination);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === "reports") await loadReports(activePage);
      else if (tab === "feedback") await loadFeedback(activePage);
      else await loadBans(activePage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load moderation data");
    } finally {
      setLoading(false);
    }
  }, [tab, activePage, loadReports, loadFeedback, loadBans]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const submitReportUpdate = async () => {
    if (!reportModal) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/moderation/reports/${reportModal.id}`, {
        method: "PATCH",
        body: { status: nextReportStatus, notes: reportNotes.trim() || undefined },
      });
      push(`Report updated to ${nextReportStatus}.`, "success");
      setModalParam("report", null);
      await loadReports(activePage);
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to update report", "danger");
    } finally {
      setBusy(false);
    }
  };

  const submitFeedbackUpdate = async () => {
    if (!fbModal) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/feedback/${fbModal.id}/status`, {
        method: "PATCH",
        body: {
          status: nextFbStatus,
          review_notes: fbNotes.trim() || undefined,
          expected_status: fbModal.status,
        },
      });
      push(`Feedback updated to ${nextFbStatus}.`, "success");
      setModalParam("feedback", null);
      await loadFeedback(activePage);
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to update feedback", "danger");
    } finally {
      setBusy(false);
    }
  };

  const revokeBan = async (banId: string) => {
    try {
      await adminFetch(`/api/admin/moderation/bans/${banId}`, { method: "DELETE" });
      push("Room ban revoked.", "success");
      await loadBans(activePage);
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to revoke ban", "danger");
    }
  };

  const reportColumns = useMemo<ColumnDef<AbuseReportRow>[]>(() => {
    const cols: ColumnDef<AbuseReportRow>[] = [
      {
        key: "reason",
        header: "Category / Reason",
        render: (r) => (
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>{r.category}</div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", maxWidth: 360 }}>{r.reason}</div>
          </div>
        ),
      },
      { key: "reporter", header: "Reporter", render: (r) => r.reporter_username || r.reporter_user_id.slice(0, 8) },
      {
        key: "target",
        header: "Target",
        render: (r) => <span className="cw-mono">{r.target_username || r.target_user_id || r.target_room_id || "—"}</span>,
      },
      { key: "status", header: "Status", render: (r) => <StatusBadge value={r.status} /> },
      {
        key: "created",
        header: "Filed",
        render: (r) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(r.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (r) => (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setModalParam("report", r.id)}
          >
            Update
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite, setModalParam]);

  const feedbackColumns = useMemo<ColumnDef<FeedbackRow>[]>(() => {
    const cols: ColumnDef<FeedbackRow>[] = [
      {
        key: "type",
        header: "Type / Context",
        render: (f) => (
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>{f.type}</div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{f.context}</div>
          </div>
        ),
      },
      {
        key: "message",
        header: "Message",
        render: (f) => <div style={{ maxWidth: 360 }}>{f.message}</div>,
      },
      { key: "rating", header: "Rating", render: (f) => <span className="cw-mono cw-tabular">{f.rating ?? "—"}</span> },
      { key: "status", header: "Status", render: (f) => <StatusBadge value={f.status} /> },
      {
        key: "created",
        header: "Submitted",
        render: (f) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(f.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (f) => (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setModalParam("feedback", f.id)}
          >
            Triage
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite, setModalParam]);

  const banColumns = useMemo<ColumnDef<RoomBanRow>[]>(() => {
    const cols: ColumnDef<RoomBanRow>[] = [
      { key: "room", header: "Room", render: (b) => b.roomTitle || b.roomId.slice(0, 8) },
      {
        key: "identity",
        header: "Banned Identity",
        render: (b) => <span className="cw-mono">{b.username || b.user_id || b.client_identity}</span>,
      },
      { key: "reason", header: "Reason", render: (b) => b.reason || "—" },
      {
        key: "created",
        header: "Created",
        render: (b) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(b.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (b) => (
          <Button size="sm" variant="danger-subtle" onClick={() => setPendingBanRevoke(b)}>
            Revoke Ban
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite]);

  return (
    <div>
      <PageHeader
        title="Moderation"
        subtitle="Abuse reports, user feedback triage, and active room bans"
        breadcrumbs={<Breadcrumbs items={[{ label: "Moderation" }]} />}
        actions={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void refresh()} disabled={loading}>
            Refresh
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void refresh()} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
        <Tabs<"reports" | "feedback" | "bans">
          ariaLabel="Moderation sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: "reports", label: "Abuse Reports", count: reportPage.total },
            { value: "feedback", label: "Feedback", count: feedbackPage.total },
            { value: "bans", label: "Room Bans", count: banPage.total },
          ]}
        />

        {tab === "reports" && (
          <DataTable
            ariaLabel="Abuse reports"
            columns={reportColumns}
            rows={reports}
            rowKey={(r) => r.id}
            loading={loading}
            empty={<EmptyState icon={<ShieldAlert size={20} />} title="No abuse reports found" description="Open user reports will appear here for review." />}
            footer={
              <Pagination
                page={reportPage.page}
                pageSize={reportPage.limit}
                total={reportPage.total}
                onPageChange={setPageParam}
              />
            }
          />
        )}

        {tab === "feedback" && (
          <DataTable
            ariaLabel="User feedback"
            columns={feedbackColumns}
            rows={feedbackItems}
            rowKey={(f) => f.id}
            loading={loading}
            empty={<EmptyState title="No feedback submissions found" description="Submitted feedback items will appear here for triage." />}
            footer={
              <Pagination
                page={feedbackPage.page}
                pageSize={feedbackPage.limit}
                total={feedbackPage.total}
                onPageChange={setPageParam}
              />
            }
          />
        )}

        {tab === "bans" && (
          <DataTable
            ariaLabel="Active room bans"
            columns={banColumns}
            rows={bans}
            rowKey={(b) => b.id}
            loading={loading}
            empty={<EmptyState title="No active room bans" description="Active bans placed inside rooms will be listed here." />}
            footer={
              <Pagination
                page={banPage.page}
                pageSize={banPage.limit}
                total={banPage.total}
                onPageChange={setPageParam}
              />
            }
          />
        )}
      </div>

      <Modal
        open={Boolean(reportModal)}
        title="Update Abuse Report"
        onClose={() => setModalParam("report", null)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setModalParam("report", null)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => void submitReportUpdate()}>
              Save
            </Button>
          </FormActions>
        }
      >
        {reportModal && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>{reportModal.reason}</p>
            <FormField label="Status" htmlFor="mod-report-status">
              <Select
                id="mod-report-status"
                value={nextReportStatus}
                options={REPORT_STATUS_OPTIONS}
                onChange={(e) => setNextReportStatus(e.target.value)}
              />
            </FormField>
            <FormField label="Audit Notes" htmlFor="mod-report-notes">
              <Textarea id="mod-report-notes" value={reportNotes} onChange={(e) => setReportNotes(e.target.value)} rows={3} />
            </FormField>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(fbModal)}
        title="Triage Feedback"
        onClose={() => setModalParam("feedback", null)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setModalParam("feedback", null)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => void submitFeedbackUpdate()}>
              Save
            </Button>
          </FormActions>
        }
      >
        {fbModal && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>{fbModal.message}</p>
            <FormField label={`Next Status (current: ${fbModal.status})`} htmlFor="mod-fb-status">
              <Select
                id="mod-fb-status"
                value={nextFbStatus}
                options={(ALLOWED_FEEDBACK_TRANSITIONS[fbModal.status] || []).map((st) => ({ value: st, label: st }))}
                onChange={(e) => setNextFbStatus(e.target.value)}
              />
            </FormField>
            <FormField label="Review Notes" htmlFor="mod-fb-notes">
              <Textarea id="mod-fb-notes" value={fbNotes} onChange={(e) => setFbNotes(e.target.value)} rows={3} />
            </FormField>
          </div>
        )}
      </Modal>

      <ConfirmationDialog
        open={Boolean(pendingBanRevoke)}
        tier="reason-required"
        destructive
        title="Revoke Room Ban"
        description={
          pendingBanRevoke
            ? `Revoke ban for ${pendingBanRevoke.username || pendingBanRevoke.user_id || pendingBanRevoke.client_identity || "this user"} in room ${pendingBanRevoke.roomTitle || pendingBanRevoke.roomId.slice(0, 8)}?`
            : ""
        }
        confirmLabel="Revoke Ban"
        onCancel={() => setPendingBanRevoke(null)}
        onConfirm={() => {
          if (!pendingBanRevoke) return;
          const id = pendingBanRevoke.id;
          setPendingBanRevoke(null);
          void revokeBan(id);
        }}
      />
    </div>
  );
};
