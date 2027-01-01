import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Megaphone, Plus, RefreshCw, Send } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { DataTable, EmptyState, StatusBadge, type ColumnDef } from "../components/data-display";
import { Alert, ConfirmationDialog, ErrorState, Modal, useToast } from "../components/feedback";
import { Checkbox, FormActions, FormField, Select, Textarea, TextInput } from "../components/forms";
import type { AnnouncementRow } from "../types";

const LEVEL_OPTIONS = [
  { value: "info", label: "Info" },
  { value: "warning", label: "Warning" },
  { value: "maintenance", label: "Maintenance" },
  { value: "critical", label: "Critical" },
];

export const NotificationsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("announcements:write");
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const modalParam = searchParams.get("modal");
  const showCreate = canWrite && modalParam === "create";
  const showBroadcast = canWrite && modalParam === "broadcast";
  const setModalParam = useCallback(
    (next: "create" | "broadcast" | null) => {
      const params = new URLSearchParams(searchParams);
      if (next) params.set("modal", next);
      else params.delete("modal");
      setSearchParams(params, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const [items, setItems] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [level, setLevel] = useState("info");
  const [isActive, setIsActive] = useState(true);

  const [bTitle, setBTitle] = useState("");
  const [bBody, setBBody] = useState("");
  const [bSendEmail, setBSendEmail] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AnnouncementRow | null>(null);
  const [bReason, setBReason] = useState("");
  const [busy, setBusy] = useState(false);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04 });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<{ items: AnnouncementRow[] }>("/api/admin/announcements");
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load announcements");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useAdminRealtime(["notifications"], () => {
    void load();
  });

  const createAnnouncement = async () => {
    setBusy(true);
    try {
      await adminFetch("/api/admin/announcements", {
        method: "POST",
        body: { title, body, level, is_active: isActive },
      });
      push("Announcement created.", "success");
      setModalParam(null);
      setTitle("");
      setBody("");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to create announcement", "danger");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = useCallback(async (item: AnnouncementRow) => {
    try {
      await adminFetch(`/api/admin/announcements/${item.id}`, {
        method: "PATCH",
        body: { is_active: !item.is_active },
      });
      push(`Announcement ${!item.is_active ? "activated" : "deactivated"}.`, "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to update announcement", "danger");
    }
  }, [load, push]);

  const removeAnnouncement = async (id: string) => {
    try {
      await adminFetch(`/api/admin/announcements/${id}`, { method: "DELETE" });
      push("Announcement deleted.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to delete announcement", "danger");
    }
  };

  const sendBroadcast = async () => {
    setBusy(true);
    try {
      const res = await adminFetch<{ recipients: number; emailsQueued?: number }>("/api/admin/notifications/broadcast", {
        method: "POST",
        body: { title: bTitle, body: bBody, reason: bReason, sendEmail: bSendEmail },
      });
      push(
        `Sent to ${res.recipients} verified user(s)${bSendEmail ? ` (${res.emailsQueued ?? 0} email(s) queued for opted-in users)` : ""}.`,
        "success",
      );
      setModalParam(null);
      setBSendEmail(false);
      setBTitle("");
      setBBody("");
      setBReason("");
    } catch (err) {
      push(err instanceof Error ? err.message : "Broadcast failed", "danger");
    } finally {
      setBusy(false);
    }
  };

  const columns = useMemo<ColumnDef<AnnouncementRow>[]>(() => {
    const cols: ColumnDef<AnnouncementRow>[] = [
      {
        key: "title",
        header: "Title & Body",
        render: (a) => (
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>{a.title}</div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", maxWidth: 420 }}>{a.body}</div>
          </div>
        ),
      },
      { key: "level", header: "Level", render: (a) => <StatusBadge value={a.level} /> },
      { key: "status", header: "Status", render: (a) => <StatusBadge value={a.is_active ? "active" : "inactive"} /> },
      {
        key: "created",
        header: "Created",
        render: (a) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(a.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "actions",
        header: "Actions",
        align: "right",
        render: (a) => (
          <div style={{ display: "inline-flex", gap: "var(--space-2)" }}>
            <Button size="sm" variant="secondary" onClick={() => void toggleActive(a)}>
              {a.is_active ? "Deactivate" : "Activate"}
            </Button>
            <Button size="sm" variant="danger-subtle" onClick={() => setPendingDelete(a)}>
              Delete
            </Button>
          </div>
        ),
      });
    }
    return cols;
  }, [canWrite, toggleActive]);

  return (
    <div>
      <PageHeader
        title="Notifications & Announcements"
        subtitle="Manage platform announcements and send in-app notices to verified accounts"
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Notifications" }]} />}
        actions={
          <>
            <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
            {canWrite && (
              <>
                <Button size="sm" variant="secondary" leftIcon={<Send size={14} />} onClick={() => setModalParam("broadcast")}>
                  Broadcast In-App
                </Button>
                <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={() => setModalParam("create")}>
                  New Announcement
                </Button>
              </>
            )}
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      <div ref={containerRef}>
        <DataTable
          ariaLabel="Platform announcements"
          columns={columns}
          rows={items}
          rowKey={(a) => a.id}
          loading={loading}
          empty={<EmptyState icon={<Megaphone size={20} />} title="No announcements created yet" description="Create an announcement to display platform notices to users." />}
        />
      </div>

      <Modal
        open={showCreate}
        title="New Platform Announcement"
        onClose={() => setModalParam(null)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setModalParam(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={title.trim().length < 2 || body.trim().length < 2}
              onClick={() => void createAnnouncement()}
            >
              Create
            </Button>
          </FormActions>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <FormField label="Title" htmlFor="ann-title" required>
            <TextInput id="ann-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </FormField>
          <FormField label="Level" htmlFor="ann-level">
            <Select id="ann-level" value={level} options={LEVEL_OPTIONS} onChange={(e) => setLevel(e.target.value)} />
          </FormField>
          <FormField label="Body" htmlFor="ann-body" required>
            <Textarea id="ann-body" value={body} onChange={(e) => setBody(e.target.value)} rows={4} />
          </FormField>
          <Checkbox
            id="ann-active"
            label="Publish immediately"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
        </div>
      </Modal>

      <Modal
        open={showBroadcast}
        title="Broadcast In-App Notification"
        onClose={() => setModalParam(null)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setModalParam(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={bTitle.trim().length < 2 || bBody.trim().length < 2 || bReason.trim().length < 3}
              onClick={() => void sendBroadcast()}
            >
              Send Broadcast
            </Button>
          </FormActions>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <Alert tone="warning">
            Sends a platform announcement notification to every verified member.
          </Alert>
          <FormField label="Title" htmlFor="bc-title" required>
            <TextInput id="bc-title" value={bTitle} onChange={(e) => setBTitle(e.target.value)} />
          </FormField>
          <FormField label="Message" htmlFor="bc-body" required>
            <Textarea id="bc-body" value={bBody} onChange={(e) => setBBody(e.target.value)} rows={4} />
          </FormField>
          <FormField label="Audit Reason" htmlFor="bc-reason" required>
            <TextInput id="bc-reason" value={bReason} onChange={(e) => setBReason(e.target.value)} />
          </FormField>
          <Checkbox
            id="bc-send-email"
            label="Also queue email for users opted into system announcement emails"
            checked={bSendEmail}
            onChange={(e) => setBSendEmail(e.target.checked)}
          />
        </div>
      </Modal>

      <ConfirmationDialog
        open={Boolean(pendingDelete)}
        tier="reversible"
        destructive
        title="Delete Announcement"
        description={pendingDelete ? `Permanently delete "${pendingDelete.title}"?` : ""}
        confirmLabel="Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const id = pendingDelete.id;
          setPendingDelete(null);
          void removeAnnouncement(id);
        }}
      />
    </div>
  );
};
