import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { adminFetch } from "../lib/api";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { ChartContainer, DataSummary, EmptyState, MetricCard, StatusBadge } from "../components/data-display";
import { ErrorState, Skeleton } from "../components/feedback";

interface DailyPoint {
  day: string;
  count: number;
}

interface AnalyticsPayload {
  generatedAt: string;
  windowDays: number;
  series: {
    signups: DailyPoint[];
    roomsCreated: DailyPoint[];
  };
  trends?: {
    signups: { current: number; previous: number; changePct: number | null };
    roomsCreated: { current: number; previous: number; changePct: number | null };
    emailDeliveryRate: { current: number | null; previous: number | null; changePts: number | null };
    feedbackAvgRating: { current: number | null; previous: number | null; changePct: number | null };
  };
  breakdowns: {
    roomsByStatus: Array<{ status: string; count: number }>;
    roomsByPolicy: Array<{ policy: string; count: number }>;
    reportsByStatus: Array<{ status: string; count: number }>;
    emailsByStatus: Array<{ status: string; count: number }>;
    plans: Array<{ plan_id: string; count: number }>;
  };
  feedback: {
    total: number;
    avgRating: number | null;
    newCount: number;
    actionedCount: number;
  };
  emailDeliveryRate: number | null;
}

const MiniBarChart: React.FC<{ points: DailyPoint[]; colorVar: string; label: string }> = ({
  points,
  colorVar,
  label,
}) => {
  const max = Math.max(1, ...points.map((p) => p.count));
  const total = points.reduce((s, p) => s + p.count, 0);
  if (total === 0) {
    return <EmptyState title={`No ${label} in this window`} description="Try expanding the date range." />;
  }
  return (
    <div role="img" aria-label={`${label}: ${total} total across ${points.length} days`} style={{ width: "100%" }}>
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 3,
          height: 140,
          paddingTop: "var(--space-2)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        {points.map((pt) => {
          const pct = Math.max(pt.count > 0 ? 6 : 2, Math.round((pt.count / max) * 100));
          return (
            <div
              key={pt.day}
              title={`${pt.day}: ${pt.count}`}
              style={{
                flex: 1,
                minWidth: 2,
                height: `${pct}%`,
                background: pt.count > 0 ? colorVar : "var(--bg-elevated)",
                borderRadius: "var(--radius-sm) var(--radius-sm) 0 0",
              }}
            />
          );
        })}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          marginTop: "var(--space-2)",
          fontSize: "var(--text-xs)",
          color: "var(--text-muted)",
        }}
      >
        <span>{points[0]?.day}</span>
        <span className="cw-tabular">{total} total</span>
        <span>{points[points.length - 1]?.day}</span>
      </div>
    </div>
  );
};

const VALID_WINDOWS = new Set(["7", "30", "90"]);

export const AnalyticsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawDays = searchParams.get("days") || "30";
  const days = (VALID_WINDOWS.has(rawDays) ? rawDays : "30") as "7" | "30" | "90";
  const setDays = (next: "7" | "30" | "90") => {
    const params = new URLSearchParams(searchParams);
    params.set("days", next);
    setSearchParams(params, { replace: true });
  };
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useStaggerChildren(gridRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<AnalyticsPayload>(`/api/admin/analytics?days=${days}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  const signupsTotal = data?.series.signups.reduce((s, p) => s + p.count, 0) ?? 0;
  const roomsTotal = data?.series.roomsCreated.reduce((s, p) => s + p.count, 0) ?? 0;

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle="Real-time PostgreSQL rollups for growth, rooms, moderation, and email delivery"
        breadcrumbs={<Breadcrumbs items={[{ label: "Analytics" }]} />}
        actions={
          <>
            <SegmentedControl<"7" | "30" | "90">
              ariaLabel="Analytics window"
              value={days}
              onChange={setDays}
              options={[
                { value: "7", label: "7d" },
                { value: "30", label: "30d" },
                { value: "90", label: "90d" },
              ]}
            />
            <Button size="sm" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      {!error && (
        <div ref={gridRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-4)" }}>
            <MetricCard
              label={`New Users (${days}d)`}
              value={signupsTotal}
              meta="Verified & pending signups"
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.signups.changePct,
                      label: `vs. prev ${days}d`,
                      fallbackText: data.trends.signups.current ? `+${data.trends.signups.current} new` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label={`Rooms Created (${days}d)`}
              value={roomsTotal}
              meta="All room kinds"
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.roomsCreated.changePct,
                      label: `vs. prev ${days}d`,
                      fallbackText: data.trends.roomsCreated.current ? `+${data.trends.roomsCreated.current} new` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label="Email Delivery Rate"
              value={data?.emailDeliveryRate !== null && data?.emailDeliveryRate !== undefined ? `${data.emailDeliveryRate}%` : "N/A"}
              meta="Sent / (Sent + Failed)"
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.emailDeliveryRate.changePts,
                      label: `vs. prev ${days}d`,
                    }
                  : undefined
              }
            />
            <MetricCard
              label="Avg Feedback Rating"
              value={data?.feedback.avgRating !== null && data?.feedback.avgRating !== undefined ? `${data.feedback.avgRating} / 5` : "N/A"}
              meta={`${data?.feedback.total ?? 0} total submissions`}
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.feedbackAvgRating.changePct,
                      label: `vs. prev ${days}d`,
                    }
                  : undefined
              }
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "var(--space-4)" }}>
            <ChartContainer title="User Signups" subtitle={`Daily count over the last ${days} days`}>
              {loading ? <Skeleton height={160} /> : <MiniBarChart points={data?.series.signups ?? []} colorVar="var(--brand-primary)" label="user signups" />}
            </ChartContainer>
            <ChartContainer title="Rooms Created" subtitle={`Daily count over the last ${days} days`}>
              {loading ? <Skeleton height={160} /> : <MiniBarChart points={data?.series.roomsCreated ?? []} colorVar="var(--viz-teal)" label="rooms created" />}
            </ChartContainer>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "var(--space-4)" }}>
            <ChartContainer title="Rooms by Status">
              {loading ? (
                <Skeleton height={100} />
              ) : (data?.breakdowns.roomsByStatus.length ?? 0) === 0 ? (
                <EmptyState title="No rooms" description="No room records found." />
              ) : (
                <DataSummary
                  items={(data?.breakdowns.roomsByStatus ?? []).map((r) => ({
                    label: r.status,
                    value: <span className="cw-tabular">{r.count}</span>,
                  }))}
                />
              )}
            </ChartContainer>

            <ChartContainer title="Access Policy & Plans">
              {loading ? (
                <Skeleton height={100} />
              ) : (
                <DataSummary
                  items={[
                    ...(data?.breakdowns.roomsByPolicy ?? []).map((p) => ({
                      label: `Policy: ${p.policy}`,
                      value: <StatusBadge value={String(p.count)} tone="neutral" />,
                    })),
                    ...(data?.breakdowns.plans ?? []).map((pl) => ({
                      label: `Plan: ${pl.plan_id}`,
                      value: <span className="cw-tabular">{pl.count}</span>,
                    })),
                  ]}
                />
              )}
            </ChartContainer>

            <ChartContainer title="Email Outbox & Moderation">
              {loading ? (
                <Skeleton height={100} />
              ) : (
                <DataSummary
                  items={[
                    ...(data?.breakdowns.emailsByStatus ?? []).map((e) => ({
                      label: `Email: ${e.status}`,
                      value: <span className="cw-tabular">{e.count}</span>,
                    })),
                    ...(data?.breakdowns.reportsByStatus ?? []).map((r) => ({
                      label: `Report: ${r.status}`,
                      value: <span className="cw-tabular">{r.count}</span>,
                    })),
                  ]}
                />
              )}
            </ChartContainer>
          </div>
        </div>
      )}
    </div>
  );
};
