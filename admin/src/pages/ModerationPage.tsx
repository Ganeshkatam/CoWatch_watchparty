import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Copyright,
  Flag,
  HelpCircle,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
  ShieldBan,
  Tv,
  UserX,
  Video,
  X,
} from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { formatRoleLabel } from "../lib/permissions";
import { useCountUp, useOverlayAnimation, useStaggerChildren } from "../theme/motion";
import { Button, CopyButton, IconButton, Pagination, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import {
  DataTable,
  EmptyState,
  FilterDropdown,
  KpiTrend,
  RelativeTime,
  SearchInput,
  StatusBadge,
  type ColumnDef,
} from "../components/data-display";
import { ConfirmationDialog, ErrorState, Modal, ResponsiveDetailPanel, Skeleton, useToast } from "../components/feedback";
import { FormActions, FormField, Select, Textarea } from "../components/forms";
import type {
  AbuseReportRow,
  FeedbackRow,
  ModerationSummary,
  PaginatedResponse,
  RoomBanRow,
} from "../types";

interface ReportHistoryRow {
  id: string;
  actor_label: string;
  actor_role: string;
  action: string;
  reason: string | null;
  created_at: string;
}

interface RelatedReportRow {
  id: string;
  category: string;
  priority: "high" | "medium" | "low";
  status: string;
  reason: string;
  created_at: string;
}

interface ReportDetailPayload {
  report: AbuseReportRow;
  history: ReportHistoryRow[];
  related: RelatedReportRow[];
}

const ALLOWED_FEEDBACK_TRANSITIONS: Record<string, string[]> = {
  new: ["reviewed", "dismissed"],
  reviewed: ["actioned", "dismissed", "new"],
  actioned: ["reviewed", "dismissed"],
  dismissed: ["reviewed"],
};

const CATEGORY_LABELS: Record<string, string> = {
  inappropriate_content: "Inappropriate Content",
  harassment: "Harassment",
  spam: "Spam",
  hate_speech: "Hate Speech",
  copyright: "Copyright",
  other: "Other",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Open",
  investigating: "In Review",
  resolved: "Resolved",
  dismissed: "Dismissed",
};

const PRIORITY_LABELS: Record<string, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

const REPORT_TYPE_OPTIONS = [
  { value: "inappropriate_content", label: "Inappropriate Content" },
  { value: "harassment", label: "Harassment" },
  { value: "hate_speech", label: "Hate Speech" },
  { value: "spam", label: "Spam" },
  { value: "copyright", label: "Copyright" },
  { value: "other", label: "Other" },
];

const REPORT_STATUS_OPTIONS = [
  { value: "pending", label: "Open" },
  { value: "investigating", label: "In Review" },
  { value: "resolved", label: "Resolved" },
  { value: "dismissed", label: "Dismissed" },
];

const REPORT_PRIORITY_OPTIONS = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

const REPORT_WINDOW_OPTIONS = [
  { value: "7", label: "Last 7 Days" },
  { value: "30", label: "Last 30 Days" },
  { value: "90", label: "Last 90 Days" },
  { value: "365", label: "Last Year" },
];

const VALID_MOD_TABS = new Set(["reports", "feedback", "bans"]);
const VALID_DETAIL_TABS = new Set(["details", "history", "related"]);
const VALID_CATEGORIES = new Set(REPORT_TYPE_OPTIONS.map((o) => o.value));
const VALID_STATUSES = new Set(REPORT_STATUS_OPTIONS.map((o) => o.value));
const VALID_PRIORITIES = new Set(REPORT_PRIORITY_OPTIONS.map((o) => o.value));
const VALID_DAYS = new Set(REPORT_WINDOW_OPTIONS.map((o) => o.value));

function parsePositivePage(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function categoryIcon(category: string): React.ReactNode {
  switch (category) {
    case "inappropriate_content":
      return <Video size={14} />;
    case "harassment":
    case "hate_speech":
      return <UserX size={14} />;
    case "spam":
      return <MessageSquareWarning size={14} />;
    case "copyright":
      return <Copyright size={14} />;
    default:
      return <HelpCircle size={14} />;
  }
}

function priorityTone(priority?: string): "danger" | "warning" | "success" {
  if (priority === "high") return "danger";
  if (priority === "medium") return "warning";
  return "success";
}

function reportStatusTone(status: string): "warning" | "info" | "success" | "neutral" {
  if (status === "pending") return "warning";
  if (status === "investigating") return "info";
  if (status === "resolved") return "success";
  return "neutral";
}

function shortReportCode(id: string): string {
  return `#R-${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

function formatActionLabel(action: string): string {
  const map: Record<string, string> = {
    "report.pending": "Marked as open",
    "report.investigating": "Moved to review",
    "report.resolved": "Resolved report",
    "report.dismissed": "Dismissed report",
    "report.user_warned": "Sent warning notice",
    "report.bulk_investigating": "Bulk moved to review",
    "report.bulk_resolved": "Bulk resolved",
    "report.bulk_dismissed": "Bulk dismissed",
  };
  return map[action] ?? action.replace(/[._]/g, " ");
}

const ModKpiCard: React.FC<{
  icon: React.ReactNode;
  tone: "brand" | "warning" | "success";
  label: string;
  value: number | string;
  right?: React.ReactNode;
}> = ({ icon, tone, label, value, right }) => {
  const animated = useCountUp(value);
  return (
    <div className="cw-dash-kpi">
      <span className={`cw-mod-icon-badge is-${tone}`} aria-hidden="true">
        {icon}
      </span>
      <div className="cw-dash-kpi-body">
        <div className="cw-dash-kpi-label">{label}</div>
        <div className="cw-dash-kpi-value cw-tabular">{animated}</div>
      </div>
      {right}
    </div>
  );
};

export const ModerationPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("moderation:write");
  const canRestrictUsers = hasPermission("users:write");
  const canReadRooms = hasPermission("rooms:read");
  const canReadUsers = hasPermission("users:read");
  const toast = useToast();
  const navigate = useNavigate();
  const { reportId } = useParams<{ reportId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const kpiRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);

  const rawTab = searchParams.get("tab") || "reports";
  const tab = (VALID_MOD_TABS.has(rawTab) ? rawTab : "reports") as "reports" | "feedback" | "bans";
  const activePage = parsePositivePage(searchParams.get("page"));
  const search = searchParams.get("q") ?? "";
  const categoryFilter = VALID_CATEGORIES.has(searchParams.get("category") ?? "")
    ? (searchParams.get("category") as string)
    : "";
  const statusFilter = VALID_STATUSES.has(searchParams.get("status") ?? "")
    ? (searchParams.get("status") as string)
    : "";
  const priorityFilter = VALID_PRIORITIES.has(searchParams.get("priority") ?? "")
    ? (searchParams.get("priority") as string)
    : "";
  const daysFilter = VALID_DAYS.has(searchParams.get("days") ?? "")
    ? (searchParams.get("days") as string)
    : "";
  const detailTab = (VALID_DETAIL_TABS.has(searchParams.get("detail") ?? "")
    ? searchParams.get("detail")
    : "details") as "details" | "history" | "related";
  const feedbackParamId = tab === "feedback" ? searchParams.get("feedback") || "" : "";

  const updateParams = useCallback(
    (mutate: (next: URLSearchParams) => void, replace = true) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutate(next);
          return next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );

  const [summary, setSummary] = useState<ModerationSummary | null>(null);
  const [reports, setReports] = useState<AbuseReportRow[]>([]);
  const [reportPage, setReportPage] = useState({ page: activePage, limit: 20, total: 0, totalPages: 1 });
  const [feedbackItems, setFeedbackItems] = useState<FeedbackRow[]>([]);
  const [feedbackPage, setFeedbackPage] = useState({ page: activePage, limit: 20, total: 0, totalPages: 1 });
  const [bans, setBans] = useState<RoomBanRow[]>([]);
  const [banPage, setBanPage] = useState({ page: activePage, limit: 20, total: 0, totalPages: 1 });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [selectedReport, setSelectedReport] = useState<AbuseReportRow | null>(null);
  const [detail, setDetail] = useState<ReportDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [resolveModalOpen, setResolveModalOpen] = useState(false);
  const [nextReportStatus, setNextReportStatus] = useState("resolved");
  const [reportNotes, setReportNotes] = useState("");

  const [warnModalOpen, setWarnModalOpen] = useState(false);
  const [warnMessage, setWarnMessage] = useState("");

  const [restrictDialogOpen, setRestrictDialogOpen] = useState(false);
  const [bulkAction, setBulkAction] = useState<"investigating" | "resolved" | "dismissed" | null>(null);
  const [pendingBanRevoke, setPendingBanRevoke] = useState<RoomBanRow | null>(null);

  const fbModal = useMemo(
    () => (canWrite && feedbackParamId ? feedbackItems.find((f) => f.id === feedbackParamId) ?? null : null),
    [canWrite, feedbackParamId, feedbackItems],
  );
  const [nextFbStatus, setNextFbStatus] = useState("reviewed");
  const [fbNotes, setFbNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const reportsRef = useRef(reports);
  reportsRef.current = reports;

  const isDrawerOpen = tab === "reports" && Boolean(reportId || selectedReport);
  useStaggerChildren(kpiRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: summary ? String(summary.totalReports) : undefined });
  useOverlayAnimation(detailRef, isDrawerOpen, "drawer");

  useEffect(() => {
    if (!fbModal) return;
    const validNext = ALLOWED_FEEDBACK_TRANSITIONS[fbModal.status] || [];
    setNextFbStatus(validNext[0] || "reviewed");
    setFbNotes(fbModal.review_notes || "");
  }, [fbModal?.id, fbModal?.status, fbModal?.review_notes]);

  const loadSummary = useCallback(async () => {
    try {
      const res = await adminFetch<ModerationSummary>("/api/admin/moderation/summary");
      setSummary(res);
    } catch {
      // summary is supplementary; keep page functional
    }
  }, []);

  const loadReports = useCallback(
    async (page: number) => {
      const params = new URLSearchParams({ page: String(page), limit: "20" });
      if (search.trim()) params.set("q", search.trim());
      if (categoryFilter) params.set("category", categoryFilter);
      if (statusFilter) params.set("status", statusFilter);
      if (priorityFilter) params.set("priority", priorityFilter);
      if (daysFilter) params.set("days", daysFilter);
      const res = await adminFetch<PaginatedResponse<AbuseReportRow>>(`/api/admin/moderation/reports?${params}`);
      setReports(res.items);
      setReportPage(res.pagination);
      setSelectedIds(new Set());
    },
    [search, categoryFilter, statusFilter, priorityFilter, daysFilter],
  );

  const loadFeedback = useCallback(async (page: number) => {
    const res = await adminFetch<PaginatedResponse<FeedbackRow>>(`/api/admin/feedback?page=${page}&limit=20`);
    setFeedbackItems(res.items);
    setFeedbackPage(res.pagination);
  }, []);

  const loadBans = useCallback(async (page: number) => {
    const res = await adminFetch<PaginatedResponse<RoomBanRow>>(`/api/admin/moderation/bans?page=${page}&limit=20`);
    setBans(res.items);
    setBanPage(res.pagination);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([
        loadSummary(),
        tab === "reports"
          ? loadReports(activePage)
          : tab === "feedback"
            ? loadFeedback(activePage)
            : loadBans(activePage),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load moderation items.");
    } finally {
      setLoading(false);
    }
  }, [tab, activePage, loadSummary, loadReports, loadFeedback, loadBans]);

  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), tab === "reports" && search ? 220 : 0);
    return () => window.clearTimeout(id);
  }, [refresh, tab, search]);

  useAdminRealtime(["moderation"], () => {
    void refresh();
  });

  const fetchDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await adminFetch<ReportDetailPayload>(`/api/admin/moderation/reports/${encodeURIComponent(id)}`);
      setDetail(res);
      setSelectedReport(res.report);
    } catch (err) {
      setDetail(null);
      setDetailError(err instanceof Error ? err.message : "Could not load report details.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== "reports" || !reportId) {
      setSelectedReport(null);
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    const match = reportsRef.current.find((r) => r.id === reportId);
    setSelectedReport(match ?? null);
    setDetail(null);
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    adminFetch<ReportDetailPayload>(`/api/admin/moderation/reports/${encodeURIComponent(reportId)}`)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setSelectedReport(res.report);
      })
      .catch((err) => {
        if (cancelled) return;
        setDetail(null);
        setDetailError(err instanceof Error ? err.message : "Could not load report details.");
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reportId, tab]);

  const openReport = useCallback(
    (r: AbuseReportRow) => {
      setSelectedReport(r);
      const next = new URLSearchParams(searchParams);
      next.delete("tab");
      if (r.id !== reportId) next.delete("detail");
      const qs = next.toString();
      navigate(`/moderation/${encodeURIComponent(r.id)}${qs ? `?${qs}` : ""}`);
    },
    [navigate, reportId, searchParams],
  );

  const closeReport = useCallback(() => {
    setSelectedReport(null);
    setDetail(null);
    setDetailError(null);
    const next = new URLSearchParams(searchParams);
    next.delete("detail");
    const qs = next.toString();
    navigate(`/moderation${qs ? `?${qs}` : ""}`);
  }, [navigate, searchParams]);

  const setTab = (nextTab: "reports" | "feedback" | "bans") => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === "reports") next.delete("tab");
    else next.set("tab", nextTab);
    next.delete("page");
    next.delete("detail");
    next.delete("feedback");
    const qs = next.toString();
    navigate(`/moderation${qs ? `?${qs}` : ""}`);
  };

  const toggleSelectedId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = reports.length > 0 && reports.every((r) => selectedIds.has(r.id));
  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(reports.map((r) => r.id)));
    }
  };

  const submitReportUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReport) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/moderation/reports/${encodeURIComponent(selectedReport.id)}`, {
        method: "PATCH",
        body: { status: nextReportStatus, notes: reportNotes.trim() || undefined },
      });
      toast.success(`Report marked as ${STATUS_LABELS[nextReportStatus] || nextReportStatus}.`);
      setResolveModalOpen(false);
      setReportNotes("");
      await Promise.all([loadSummary(), loadReports(activePage), fetchDetail(selectedReport.id)]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update report.");
    } finally {
      setBusy(false);
    }
  };

  const submitWarnUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReport || warnMessage.trim().length < 5) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/moderation/reports/${encodeURIComponent(selectedReport.id)}/warn`, {
        method: "POST",
        body: { message: warnMessage.trim(), reason: `Warning issued for report ${shortReportCode(selectedReport.id)}` },
      });
      toast.success("Warning notice sent to the member.");
      setWarnModalOpen(false);
      setWarnMessage("");
      await fetchDetail(selectedReport.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send warning.");
    } finally {
      setBusy(false);
    }
  };

  const submitRestrictUser = async (reason: string) => {
    if (!selectedReport?.target_user_id) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/users/${encodeURIComponent(selectedReport.target_user_id)}/access`, {
        method: "PATCH",
        body: { enabled: false, reason },
      });
      toast.success("Room access restricted for this member.");
      setRestrictDialogOpen(false);
      await Promise.all([loadSummary(), fetchDetail(selectedReport.id)]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not restrict access.");
    } finally {
      setBusy(false);
    }
  };

  const submitBulkAction = async (reason: string) => {
    if (!bulkAction || selectedIds.size === 0) return;
    setBusy(true);
    try {
      const res = await adminFetch<{ updatedCount: number }>("/api/admin/moderation/reports/bulk", {
        method: "POST",
        body: { ids: Array.from(selectedIds), status: bulkAction, notes: reason },
      });
      toast.success(`Updated ${res.updatedCount} report${res.updatedCount === 1 ? "" : "s"}.`);
      setBulkAction(null);
      await Promise.all([loadSummary(), loadReports(activePage)]);
      if (selectedReport && selectedIds.has(selectedReport.id)) {
        void fetchDetail(selectedReport.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update selected reports.");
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
      toast.success(`Feedback updated to ${nextFbStatus}.`);
      updateParams((next) => next.delete("feedback"), false);
      await loadFeedback(activePage);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update feedback.");
    } finally {
      setBusy(false);
    }
  };

  const revokeBan = async (banId: string) => {
    try {
      await adminFetch(`/api/admin/moderation/bans/${banId}`, { method: "DELETE" });
      toast.success("Restriction removed.");
      await Promise.all([loadSummary(), loadBans(activePage)]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove restriction.");
    }
  };

  const hasReportFilters = Boolean(search || categoryFilter || statusFilter || priorityFilter || daysFilter);

  const feedbackColumns = useMemo<ColumnDef<FeedbackRow>[]>(() => {
    const cols: ColumnDef<FeedbackRow>[] = [
      {
        key: "type",
        header: "Type / Source",
        render: (f) => (
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", textTransform: "capitalize" }}>
              {f.type}
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{f.context}</div>
          </div>
        ),
      },
      { key: "message", header: "Message", render: (f) => <div style={{ maxWidth: 380 }}>{f.message}</div> },
      { key: "rating", header: "Rating", render: (f) => <span className="cw-tabular">{f.rating ?? "—"}</span> },
      { key: "status", header: "Status", render: (f) => <StatusBadge value={f.status} /> },
      {
        key: "created",
        header: "Submitted",
        render: (f) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}><RelativeTime value={f.created_at} /></span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (f) => (
          <Button size="sm" variant="secondary" onClick={() => updateParams((n) => n.set("feedback", f.id), false)}>
            Review
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite, updateParams]);

  const banColumns = useMemo<ColumnDef<RoomBanRow>[]>(() => {
    const cols: ColumnDef<RoomBanRow>[] = [
      { key: "room", header: "Room", render: (b) => b.roomTitle || "Watch Room" },
      { key: "identity", header: "Member", render: (b) => b.username || "Guest" },
      { key: "reason", header: "Reason", render: (b) => b.reason || "—" },
      {
        key: "created",
        header: "Added",
        render: (b) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}><RelativeTime value={b.created_at} /></span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (b) => (
          <Button size="sm" variant="danger-subtle" onClick={() => setPendingBanRevoke(b)}>
            Remove
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite]);

  return (
    <div className="cw-dash">
      <PageHeader
        title="Moderation"
        subtitle="Review reports, take action, and keep CoWatch safe and enjoyable."
        breadcrumbs={<Breadcrumbs items={[{ label: "Moderation" }]} />}
        actions={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void refresh()} loading={loading}>
            Refresh
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void refresh()} />}

      <Tabs<"reports" | "feedback" | "bans">
        ariaLabel="Moderation sections"
        value={tab}
        onChange={setTab}
        options={[
          { value: "reports", label: "Reports", count: summary?.totalReports ?? reportPage.total },
          { value: "feedback", label: "Feedback", count: summary?.feedbackCount ?? feedbackPage.total },
          { value: "bans", label: "Restricted Records", count: summary?.bansCount ?? banPage.total },
        ]}
      />

      {/* 4 Live KPI Cards */}
      <div ref={kpiRef} className="cw-dash-kpi-grid">
        <ModKpiCard
          icon={<Flag size={20} />}
          tone="brand"
          label="Open Reports"
          value={summary?.openReports ?? "—"}
          right={
            summary && summary.openToday > 0 ? (
              <span className="cw-mod-today-pill cw-tabular">+{summary.openToday} today</span>
            ) : undefined
          }
        />
        <ModKpiCard
          icon={<Clock size={20} />}
          tone="warning"
          label="In Review"
          value={summary?.inReview ?? "—"}
        />
        <ModKpiCard
          icon={<CheckCircle2 size={20} />}
          tone="success"
          label="Resolved (7d)"
          value={summary?.resolved7d ?? "—"}
          right={
            summary ? (
              <KpiTrend
                pct={summary.resolvedChangePct}
                label="vs. prev 7d"
                fallbackText={summary.resolved7d > 0 ? `+${summary.resolved7d} new` : "—"}
              />
            ) : undefined
          }
        />
        <ModKpiCard
          icon={<ShieldBan size={20} />}
          tone="brand"
          label="Active Restrictions"
          value={summary?.activeRestrictions ?? "—"}
        />
      </div>

      {tab === "reports" && (
        <>
          <div className="cw-users-toolbar">
            <SearchInput
              value={search}
              onChange={(val) =>
                updateParams((next) => {
                  if (val) next.set("q", val);
                  else next.delete("q");
                  next.delete("page");
                }, true)
              }
              placeholder="Search by report ID, member, or room..."
              ariaLabel="Search reports"
            />
            <FilterDropdown
              label="Types"
              value={categoryFilter}
              onChange={(val) =>
                updateParams((next) => {
                  if (val) next.set("category", val);
                  else next.delete("category");
                  next.delete("page");
                }, false)
              }
              options={REPORT_TYPE_OPTIONS}
            />
            <FilterDropdown
              label="Status"
              value={statusFilter}
              onChange={(val) =>
                updateParams((next) => {
                  if (val) next.set("status", val);
                  else next.delete("status");
                  next.delete("page");
                }, false)
              }
              options={REPORT_STATUS_OPTIONS}
            />
            <FilterDropdown
              label="Priority"
              value={priorityFilter}
              onChange={(val) =>
                updateParams((next) => {
                  if (val) next.set("priority", val);
                  else next.delete("priority");
                  next.delete("page");
                }, false)
              }
              options={REPORT_PRIORITY_OPTIONS}
            />
            <FilterDropdown
              label="Period"
              value={daysFilter}
              onChange={(val) =>
                updateParams((next) => {
                  if (val) next.set("days", val);
                  else next.delete("days");
                  next.delete("page");
                }, false)
              }
              options={REPORT_WINDOW_OPTIONS}
            />
          </div>

          <div className={`cw-users-layout${isDrawerOpen ? "" : " no-detail"}`}>
            <div className="cw-table-wrap">
              {loading ? (
                <div style={{ padding: "var(--space-4)", display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} height={42} />
                  ))}
                </div>
              ) : reports.length === 0 ? (
                <EmptyState
                  icon={<ShieldAlert size={20} />}
                  title="No matching reports"
                  description={hasReportFilters ? "Try adjusting your search or filters." : "New reports will appear here for review."}
                  action={
                    hasReportFilters ? (
                      <Button
                        size="sm"
                        onClick={() =>
                          updateParams((next) => {
                            next.delete("q");
                            next.delete("category");
                            next.delete("status");
                            next.delete("priority");
                            next.delete("days");
                            next.delete("page");
                          }, false)
                        }
                      >
                        Clear filters
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="cw-table-scroll">
                  <table className="cw-table">
                    <thead>
                      <tr>
                        {canWrite && (
                          <th style={{ width: 38 }}>
                            <input
                              type="checkbox"
                              className="cw-mod-checkbox"
                              aria-label="Select all reports on page"
                              checked={allVisibleSelected}
                              onChange={toggleAllVisible}
                            />
                          </th>
                        )}
                        <th>Report</th>
                        <th>Type</th>
                        <th>Reported By</th>
                        <th>Target</th>
                        <th>Details</th>
                        <th>Priority</th>
                        <th>Status</th>
                        <th>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reports.map((r) => {
                        const isSel = (reportId ?? selectedReport?.id) === r.id;
                        const isChecked = selectedIds.has(r.id);
                        return (
                          <tr
                            key={r.id}
                            className={isSel ? "is-selected" : undefined}
                            style={{ cursor: "pointer" }}
                            onClick={() => openReport(r)}
                          >
                            {canWrite && (
                              <td onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  className="cw-mod-checkbox"
                                  aria-label={`Select report ${shortReportCode(r.id)}`}
                                  checked={isChecked}
                                  onChange={() => toggleSelectedId(r.id)}
                                />
                              </td>
                            )}
                            <td style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", whiteSpace: "nowrap" }}>
                              {shortReportCode(r.id)}
                            </td>
                            <td>
                              <div style={{ display: "inline-flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" }}>
                                <span className="cw-mod-cat-icon" aria-hidden="true">
                                  {categoryIcon(r.category)}
                                </span>
                                <span style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)" }}>
                                  {CATEGORY_LABELS[r.category] || r.category}
                                </span>
                              </div>
                            </td>
                            <td style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                              {r.reporter_display_name || r.reporter_username || "Member"}
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              {r.target_room_title ? (
                                <div>
                                  <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>Room</div>
                                  <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{r.target_room_title}</div>
                                </div>
                              ) : r.target_display_name || r.target_username ? (
                                <span style={{ color: "var(--text-primary)" }}>
                                  {r.target_display_name || r.target_username}
                                </span>
                              ) : (
                                <span style={{ color: "var(--text-muted)" }}>—</span>
                              )}
                            </td>
                            <td>
                              <div style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text-secondary)" }}>
                                {r.reason}
                              </div>
                            </td>
                            <td>
                              <StatusBadge
                                tone={priorityTone(r.priority)}
                                value={r.priority || "low"}
                                label={PRIORITY_LABELS[r.priority || "low"] || "Low"}
                              />
                            </td>
                            <td>
                              <StatusBadge
                                tone={reportStatusTone(r.status)}
                                value={r.status}
                                label={STATUS_LABELS[r.status] || r.status}
                              />
                            </td>
                            <td style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)", whiteSpace: "nowrap" }}>
                              <RelativeTime value={r.created_at} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {canWrite && selectedIds.size > 0 && (
                <div className="cw-mod-bulk-bar">
                  <span style={{ fontSize: "var(--text-sm)", fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
                    {selectedIds.size} selected
                  </span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
                    <Button size="sm" variant="secondary" onClick={() => setBulkAction("investigating")}>
                      Move to Review
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => setBulkAction("resolved")}>
                      Resolve
                    </Button>
                    <Button size="sm" variant="danger-subtle" onClick={() => setBulkAction("dismissed")}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}

              <Pagination
                page={activePage}
                pageSize={reportPage.limit}
                total={reportPage.total}
                onPageChange={(p) =>
                  updateParams((next) => {
                    if (p <= 1) next.delete("page");
                    else next.set("page", String(p));
                  }, false)
                }
              />
            </div>

            <ResponsiveDetailPanel
              open={isDrawerOpen}
              ariaLabel="Report details"
              onClose={closeReport}
              panelRef={detailRef}
            >
                {!selectedReport && detailLoading ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                    <Skeleton height={44} />
                    <Skeleton height={22} />
                    <Skeleton height={22} />
                  </div>
                ) : !selectedReport && detailError ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <IconButton size="sm" label="Close report details" onClick={closeReport}>
                        <X size={16} />
                      </IconButton>
                    </div>
                    <ErrorState message={detailError} onRetry={reportId ? () => void fetchDetail(reportId) : undefined} />
                  </div>
                ) : selectedReport ? (
                  <>
                    <div className="cw-users-detail-head">
                      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, minWidth: 0 }}>
                        <span className="cw-mod-cat-icon" aria-hidden="true" style={{ width: 34, height: 34 }}>
                          <Flag size={16} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: "var(--weight-bold)", fontSize: "var(--text-lg)", color: "var(--text-heading)" }}>
                            {shortReportCode(selectedReport.id)}
                          </div>
                          <div style={{ fontSize: "var(--text-sm)", color: "var(--text-primary)" }}>
                            {CATEGORY_LABELS[selectedReport.category] || selectedReport.category}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", marginTop: 2 }}>
                            Created · {formatDate(selectedReport.created_at)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        <StatusBadge
                          tone={reportStatusTone(selectedReport.status)}
                          value={selectedReport.status}
                          label={STATUS_LABELS[selectedReport.status] || selectedReport.status}
                        />
                        <CopyButton value={selectedReport.id} label="Copy report ID" />
                        <IconButton size="sm" label="Close report details" onClick={closeReport}>
                          <X size={16} />
                        </IconButton>
                      </div>
                    </div>

                    {selectedReport.target_room_id && (
                      <div className="cw-mod-room-preview">
                        <span className="cw-mod-room-thumb" aria-hidden="true">
                          <Tv size={20} />
                        </span>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {selectedReport.target_room_title || "Watch Room"}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                            {selectedReport.target_room_is_live
                              ? `Live now · ${selectedReport.target_room_live_participants ?? 0} watching`
                              : selectedReport.target_room_status || "Offline"}
                          </div>
                        </div>
                        {canReadRooms && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => navigate(`/rooms/${encodeURIComponent(selectedReport.target_room_id!)}`)}
                          >
                            View
                          </Button>
                        )}
                      </div>
                    )}

                    <div className="cw-users-detail-meta">
                      <div className="cw-users-detail-row">
                        <span className="cw-users-detail-label">Reported by</span>
                        <span className="cw-users-detail-value">
                          {selectedReport.reporter_display_name || selectedReport.reporter_username || "Member"}
                        </span>
                      </div>
                      <div className="cw-users-detail-row">
                        <span className="cw-users-detail-label">Priority</span>
                        <span className="cw-users-detail-value">
                          <StatusBadge
                            tone={priorityTone(selectedReport.priority)}
                            value={selectedReport.priority || "low"}
                            label={PRIORITY_LABELS[selectedReport.priority || "low"] || "Low"}
                          />
                        </span>
                      </div>
                      {selectedReport.target_user_id && (
                        <div className="cw-users-detail-row">
                          <span className="cw-users-detail-label">Member</span>
                          <span className="cw-users-detail-value">
                            {canReadUsers ? (
                              <button
                                type="button"
                                className="cw-link-btn"
                                onClick={() => navigate(`/users/${encodeURIComponent(selectedReport.target_user_id!)}`)}
                              >
                                {selectedReport.target_display_name || selectedReport.target_username || "View member"}
                              </button>
                            ) : (
                              selectedReport.target_display_name || selectedReport.target_username || "Member"
                            )}
                          </span>
                        </div>
                      )}
                    </div>

                    <Tabs
                      ariaLabel="Report detail sections"
                      value={detailTab}
                      onChange={(next) =>
                        updateParams((p) => {
                          if (next === "details") p.delete("detail");
                          else p.set("detail", next);
                        }, false)
                      }
                      options={[
                        { value: "details", label: "Details" },
                        { value: "history", label: "History", count: detail?.history.length },
                        { value: "related", label: "Related", count: detail?.related.length },
                      ]}
                    />

                    {detailLoading ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                        <Skeleton height={18} />
                        <Skeleton height={18} />
                      </div>
                    ) : detailError ? (
                      <ErrorState message={detailError} onRetry={() => void fetchDetail(selectedReport.id)} />
                    ) : detailTab === "details" ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                        <div style={{ fontSize: "var(--text-sm)", fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
                          Report Details
                        </div>
                        <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)", lineHeight: 1.55 }}>
                          {selectedReport.reason}
                        </p>
                      </div>
                    ) : detailTab === "history" ? (
                      detail && detail.history.length > 0 ? (
                        <div>
                          {detail.history.map((h) => (
                            <div key={h.id} className="cw-mod-history-item">
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                                <span style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)", fontSize: "var(--text-sm)" }}>
                                  {formatActionLabel(h.action)}
                                </span>
                                <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                                  <RelativeTime value={h.created_at} />
                                </span>
                              </div>
                              <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)" }}>
                                {h.actor_label} · {formatRoleLabel(h.actor_role)}
                              </div>
                              {h.reason && (
                                <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                                  {h.reason}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <EmptyState title="No actions recorded yet" description="Updates on this report will appear here." />
                      )
                    ) : detail && detail.related.length > 0 ? (
                      <div>
                        {detail.related.map((rel) => (
                          <button
                            key={rel.id}
                            type="button"
                            className="cw-analytics-host-row"
                            style={{ marginBottom: "var(--space-2)" }}
                            onClick={() => navigate(`/moderation/${encodeURIComponent(rel.id)}`)}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", fontSize: "var(--text-sm)" }}>
                                {shortReportCode(rel.id)} · {CATEGORY_LABELS[rel.category] || rel.category}
                              </div>
                              <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {rel.reason}
                              </div>
                            </div>
                            <StatusBadge
                              tone={reportStatusTone(rel.status)}
                              value={rel.status}
                              label={STATUS_LABELS[rel.status] || rel.status}
                            />
                          </button>
                        ))}
                      </div>
                    ) : (
                      <EmptyState title="No related reports" description="No other reports target this member or room." />
                    )}

                    {canWrite && (
                      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", paddingTop: "var(--space-2)", borderTop: "1px solid var(--divider)" }}>
                        <div style={{ fontSize: "var(--text-sm)", fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
                          Take Action
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
                          {selectedReport.target_user_id && (
                            <Button
                              size="sm"
                              variant="secondary"
                              leftIcon={<AlertTriangle size={13} />}
                              onClick={() => {
                                setWarnMessage("Please follow CoWatch community guidelines when hosting or joining watch rooms.");
                                setWarnModalOpen(true);
                              }}
                            >
                              Warn User
                            </Button>
                          )}
                          {canRestrictUsers && selectedReport.target_user_id && selectedReport.target_rooms_enabled !== false && (
                            <Button
                              size="sm"
                              variant="danger-subtle"
                              leftIcon={<Ban size={13} />}
                              onClick={() => setRestrictDialogOpen(true)}
                            >
                              Restrict Access
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="primary"
                            leftIcon={<CheckCircle2 size={13} />}
                            onClick={() => {
                              setNextReportStatus(selectedReport.status === "pending" ? "investigating" : "resolved");
                              setReportNotes("");
                              setResolveModalOpen(true);
                            }}
                          >
                            {selectedReport.status === "resolved" ? "Update Status" : "Resolve Report"}
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                ) : null}
              </ResponsiveDetailPanel>
          </div>
        </>
      )}

      {tab === "feedback" && (
        <DataTable
          ariaLabel="User feedback"
          columns={feedbackColumns}
          rows={feedbackItems}
          rowKey={(f) => f.id}
          loading={loading}
          empty={<EmptyState title="No feedback yet" description="Member feedback submissions will appear here." />}
          footer={
            <Pagination
              page={feedbackPage.page}
              pageSize={feedbackPage.limit}
              total={feedbackPage.total}
              onPageChange={(p) =>
                updateParams((next) => {
                  if (p <= 1) next.delete("page");
                  else next.set("page", String(p));
                }, false)
              }
            />
          }
        />
      )}

      {tab === "bans" && (
        <DataTable
          ariaLabel="Restricted records"
          columns={banColumns}
          rows={bans}
          rowKey={(b) => b.id}
          loading={loading}
          empty={<EmptyState title="No active restrictions" description="Active room bans will appear here." />}
          footer={
            <Pagination
              page={banPage.page}
              pageSize={banPage.limit}
              total={banPage.total}
              onPageChange={(p) =>
                updateParams((next) => {
                  if (p <= 1) next.delete("page");
                  else next.set("page", String(p));
                }, false)
              }
            />
          }
        />
      )}

      {/* Resolve / Update Report Modal */}
      <Modal
        open={resolveModalOpen && Boolean(selectedReport)}
        title={selectedReport ? `Update ${shortReportCode(selectedReport.id)}` : "Update Report"}
        onClose={() => setResolveModalOpen(false)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setResolveModalOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form="mod-resolve-form" variant="primary" loading={busy}>
              Save Update
            </Button>
          </FormActions>
        }
      >
        <form id="mod-resolve-form" onSubmit={(e) => void submitReportUpdate(e)} style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <FormField label="Status" htmlFor="mod-report-status">
            <Select
              id="mod-report-status"
              value={nextReportStatus}
              options={REPORT_STATUS_OPTIONS}
              onChange={(e) => setNextReportStatus(e.target.value)}
            />
          </FormField>
          <FormField label="Notes (saved to activity history)" htmlFor="mod-report-notes">
            <Textarea
              id="mod-report-notes"
              value={reportNotes}
              onChange={(e) => setReportNotes(e.target.value)}
              rows={3}
              placeholder="Summarize your review decision..."
            />
          </FormField>
        </form>
      </Modal>

      {/* Warn User Modal */}
      <Modal
        open={warnModalOpen && Boolean(selectedReport?.target_user_id)}
        title="Send Warning Notice"
        onClose={() => setWarnModalOpen(false)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setWarnModalOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form="mod-warn-form" variant="primary" loading={busy} disabled={warnMessage.trim().length < 5}>
              Send Warning
            </Button>
          </FormActions>
        }
      >
        <form id="mod-warn-form" onSubmit={(e) => void submitWarnUser(e)} style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <FormField label="Message to member" htmlFor="mod-warn-message" required>
            <Textarea
              id="mod-warn-message"
              value={warnMessage}
              onChange={(e) => setWarnMessage(e.target.value)}
              rows={4}
            />
          </FormField>
        </form>
      </Modal>

      {/* Restrict Room Access Confirmation */}
      <ConfirmationDialog
        open={restrictDialogOpen && Boolean(selectedReport?.target_user_id)}
        tier="reason-required"
        destructive
        title="Restrict Member Access"
        description="This blocks the member from creating new watch rooms until an administrator restores access."
        confirmLabel="Restrict Access"
        loading={busy}
        onCancel={() => setRestrictDialogOpen(false)}
        onConfirm={({ reason }) => void submitRestrictUser(reason)}
      />

      {/* Bulk Action Confirmation */}
      <ConfirmationDialog
        open={Boolean(bulkAction && selectedIds.size > 0)}
        tier="reason-required"
        destructive={bulkAction === "dismissed"}
        title={`Update ${selectedIds.size} Selected Report${selectedIds.size === 1 ? "" : "s"}`}
        description={
          bulkAction
            ? `This will mark all ${selectedIds.size} selected reports as ${STATUS_LABELS[bulkAction] || bulkAction}.`
            : ""
        }
        confirmLabel="Apply Update"
        loading={busy}
        onCancel={() => setBulkAction(null)}
        onConfirm={({ reason }) => void submitBulkAction(reason)}
      />

      {/* Feedback Triage Modal */}
      <Modal
        open={Boolean(fbModal)}
        title="Review Feedback"
        onClose={() => updateParams((n) => n.delete("feedback"), false)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => updateParams((n) => n.delete("feedback"), false)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => void submitFeedbackUpdate()}>
              Save
            </Button>
          </FormActions>
        }
      >
        {fbModal && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>{fbModal.message}</p>
            <FormField label="Next Status" htmlFor="mod-fb-status">
              <Select
                id="mod-fb-status"
                value={nextFbStatus}
                options={(ALLOWED_FEEDBACK_TRANSITIONS[fbModal.status] || []).map((st) => ({
                  value: st,
                  label: st.charAt(0).toUpperCase() + st.slice(1),
                }))}
                onChange={(e) => setNextFbStatus(e.target.value)}
              />
            </FormField>
            <FormField label="Review Notes" htmlFor="mod-fb-notes">
              <Textarea id="mod-fb-notes" value={fbNotes} onChange={(e) => setFbNotes(e.target.value)} rows={3} />
            </FormField>
          </div>
        )}
      </Modal>

      {/* Remove Restriction Confirmation */}
      <ConfirmationDialog
        open={Boolean(pendingBanRevoke)}
        tier="reason-required"
        destructive
        title="Remove Restriction"
        description={
          pendingBanRevoke
            ? `Remove this restriction for ${pendingBanRevoke.username || "this guest"} in ${pendingBanRevoke.roomTitle || "this room"}?`
            : ""
        }
        confirmLabel="Remove"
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
