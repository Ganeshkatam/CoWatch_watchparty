import React from "react";
import {
  IconAlertCircle,
  IconLock,
  IconPlayerPlayFilled,
} from "@tabler/icons-react";
import styles from "./EmptyWatchState.module.css";

interface EmptyWatchStateProps {
  haveLock: boolean;
  onOpenAddMedia: () => void;
}

export const EmptyWatchState: React.FC<EmptyWatchStateProps> = ({
  haveLock,
  onOpenAddMedia,
}) => {
  return (
    <div className={styles.stageWrapper}>
      <div className={styles.horizonGlow} />

      <div className={styles.emptyContainer}>
        <div className={styles.playIconWrapper}>
          <div className={styles.playIconGlow} />
          <button
            type="button"
            className={styles.playIconBox}
            disabled={!haveLock}
            onClick={haveLock ? onOpenAddMedia : undefined}
            aria-label={haveLock ? "Add media to room" : "Room controls are locked by the host"}
            title={haveLock ? "Add media to room" : undefined}
            style={{
              cursor: haveLock ? "pointer" : "default",
              border: "none",
            }}
          >
            <IconPlayerPlayFilled size={30} />
          </button>
        </div>

        <h2 className={styles.emptyTitle}>Nothing playing yet</h2>
        <p className={styles.emptySubtitle}>
          Choose something to watch with your friends.
        </p>
        <p className={styles.emptySecondary}>
          Add a video, share your screen, or browse together.
        </p>

        {!haveLock && (
          <div className={styles.lockNotice} role="status" aria-live="polite">
            <IconLock size={14} />
            <span>Room controls are locked by the host</span>
          </div>
        )}
      </div>
    </div>
  );
};

interface NonPlayableMediaStateProps {
  haveLock?: boolean;
}

export const NonPlayableMediaState: React.FC<NonPlayableMediaStateProps> = () => {
  return (
    <div className={styles.stageWrapper}>
      <div className={styles.emptyContainer}>
        <div className={styles.unsupportedIcon}>
          <IconAlertCircle size={26} stroke={1.5} />
        </div>
        <div>
          <h3 className={styles.emptyTitle} style={{ fontSize: "18px" }}>
            It doesn't look like this is a media file
          </h3>
          <p className={styles.emptySubtitle}>
            Try using a direct video URL or screen share instead of a web page link.
          </p>
        </div>
      </div>
    </div>
  );
};
