import React from "react";
import {
  IconStack2,
  IconPlayerPlay,
  IconClock,
  IconFlag,
} from "@tabler/icons-react";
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
      sublabel: "",
      value: total,
      color: "var(--color-violet)",
      icon: <IconStack2 size={24} stroke={1.8} />,
    },
    {
      id: "active",
      label: "Active",
      sublabel: "Rooms you can join now",
      value: active,
      color: "var(--color-live)",
      icon: <IconPlayerPlay size={22} stroke={2} />,
    },
    {
      id: "expiring",
      label: "Expiring",
      sublabel: "Ending soon",
      value: expiring,
      color: "var(--color-warning)",
      icon: <IconClock size={22} stroke={1.8} />,
    },
    {
      id: "finished",
      label: "Finished",
      sublabel: "Completed sessions",
      value: finished,
      color: "var(--text-muted)",
      icon: <IconFlag size={22} stroke={1.8} />,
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
            <span className={styles.statIconWrap} style={{ color: stat.color }} aria-hidden="true">
              {stat.icon}
            </span>
            <span className={styles.statTextWrap}>
              <span className={styles.statValueMinimal}>
                {loading ? (
                  <span className={styles.statValueSkeleton} aria-label="Loading statistic..." />
                ) : (
                  stat.value.toString().padStart(2, "0")
                )}
              </span>
              <span className={styles.statLabelMinimal}>
                {stat.label}
              </span>
              {stat.sublabel && (
                <span className={styles.statSublabelMinimal}>
                  {stat.sublabel}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
};
