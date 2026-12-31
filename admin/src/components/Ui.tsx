import React from "react";
import { X } from "lucide-react";
import type { Pagination } from "../types";

export const StatusBadge: React.FC<{ value: string | null | undefined }> = ({ value }) => {
  const v = (value || "unknown").toLowerCase();
  let cls = "badge";
  if (["active", "healthy", "ready", "sent", "resolved", "actioned", "enabled", "verified", "delivered"].includes(v)) {
    cls += " badge-success";
  } else if (["pending", "investigating", "inactive", "reviewed", "stun_only", "degraded", "processing", "warning"].includes(v)) {
    cls += " badge-warning";
  } else if (["failed", "expired", "banned", "suspended", "critical", "unreachable", "bounced", "disabled", "revoked"].includes(v)) {
    cls += " badge-danger";
  } else if (["ended", "dismissed", "new", "info", "scheduled", "maintenance"].includes(v)) {
    cls += " badge-info";
  }
  return <span className={cls}>{value || "—"}</span>;
};

export const Modal: React.FC<{
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, onClose, children }) => (
  <div className="modal-backdrop" onClick={onClose}>
    <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-header">
        <h3 className="modal-title">{title}</h3>
        <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close">
          <X size={14} />
        </button>
      </div>
      {children}
    </div>
  </div>
);

export const PaginationBar: React.FC<{
  pagination: Pagination;
  onPageChange: (page: number) => void;
}> = ({ pagination, onPageChange }) => {
  if (pagination.total === 0) return null;
  return (
    <div className="pagination">
      <span>
        Page {pagination.page} of {Math.max(1, pagination.totalPages)} · {pagination.total} total
      </span>
      <div className="row-gap">
        <button
          type="button"
          className="btn btn-sm"
          disabled={pagination.page <= 1}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
};

export const PermissionNotice: React.FC<{ label?: string }> = ({ label }) => (
  <div className="card">
    <div className="alert alert-warning" style={{ marginBottom: 0 }}>
      You do not have permission to view {label || "this section"}.
    </div>
  </div>
);
