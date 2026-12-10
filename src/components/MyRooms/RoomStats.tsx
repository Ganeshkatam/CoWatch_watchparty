import React from "react";
import { type RoomSummary } from "./MyRooms";
import styles from "./MyRooms.module.css";

interface RoomStatsProps {
  rooms: RoomSummary[];
  loading?: boolean;
  selectedStatus?: string;
  onSelectStatus?: (status: string) => void;
  statsOverride?: {
    total: number;
    active: number;
    expiring: number;
    finished: number;
  };
}

export const RoomStats: React.FC<RoomStatsProps> = ({
  rooms,
  loading = false,
  selectedStatus,
  onSelectStatus,
  statsOverride,
}) => {
  const total = statsOverride ? statsOverride.total : rooms.length;
  const active = statsOverride ? statsOverride.active : rooms.filter((r) => r.status === "active").length;
  const expiring = statsOverride ? statsOverride.expiring : rooms.filter((r) => r.status === "expiring").length;
  const finished = statsOverride
    ? statsOverride.finished
    : rooms.filter((r) => r.status === "expired" || r.status === "ended").length;

  const stats = [
    {
      id: "all",
      label: "Total Rooms",
      value: total,
      color: "#c084fc",
    },
    {
      id: "active",
      label: "Active",
      value: active,
      color: "#4ade80",
    },
    {
      id: "expiring",
      label: "Expiring",
      value: expiring,
      color: "#fbbf24",
    },
    {
      id: "finished",
      label: "Finished",
      value: finished,
      color: "#a1a1b5",
    },
  ];

  return (
    <div className={styles.statsMinimal} role="group" aria-label="Room statistics">
      {stats.map((stat) => {
        const isSelected = selectedStatus === stat.id;
        const isClickable = Boolean(onSelectStatus);
        const isDimmed = Boolean(selectedStatus && selectedStatus !== "all" && !isSelected);

        return (
          <button
            type="button"
            key={stat.id}
            onClick={() => {
              if (onSelectStatus && !loading) {
                onSelectStatus(isSelected ? "all" : stat.id);
              }
            }}
            aria-pressed={isSelected}
            disabled={loading || !isClickable}
            className={`${styles.statItemMinimal} ${isSelected ? styles.statItemActive : ""} ${isDimmed ? styles.statItemDimmed : ""} ${loading ? styles.statItemLoading : ""}`}
            title={isClickable && !loading ? `Filter by ${stat.label}` : undefined}
          >
            <span
              className={styles.statLabelMinimal}
              style={{ color: stat.color }}
            >
              {stat.label}
            </span>
            <span className={styles.statValueMinimal}>
              {loading ? (
                <span className={styles.statValueSkeleton} aria-label="Loading statistic..." />
              ) : (
                stat.value.toString().padStart(2, "0")
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
};
