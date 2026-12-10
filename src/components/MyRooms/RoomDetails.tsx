import React, { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useHistory } from "react-router-dom";
import {
  Title,
  Text,
  Badge,
  Button,
  Group,
  Modal,
  Loader,
  Paper,
  ActionIcon,
  Tooltip,
  Alert,
  Stack,
} from "@mantine/core";
import {
  IconArrowLeft,
  IconPlayerPlayFilled,
  IconCopy,
  IconSettings,
  IconLock,
  IconLockOpen,
  IconEye,
  IconEyeOff,
  IconCheck,
  IconCalendar,
  IconClock,
  IconUsers,
  IconMessage,
  IconShieldCheck,
  IconAlertTriangle,
} from "@tabler/icons-react";
import { MODAL_SIZES } from "../../utils/designSystem";
import {
  IconInfoCircle,
  IconExternalLink,
  IconActivity,
  IconInfinity,
  IconTrash,
  IconUserPlus,
  IconRefresh,
} from "@tabler/icons-react";
import { getRoomUrl, isTerminalRoom, apiFetch } from "../../utils/utils";
import { formatJoiningCodeForDisplay } from "../../utils/roomIdentifier";
import { supabase } from "../../utils/supabaseClient";
import styles from "./RoomDetails.module.css";
import { EditRoomModal } from "./RoomCard";
import { InviteModal } from "../Modal/InviteModal";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";
import { sanitizeServerErrorMessage } from "../../utils/userMessages";
interface LifecycleEvent {
  id: string;
  actor: string;
  event: string;
  previousStatus: string | null;
  newStatus: string | null;
  previousExpiresAt: string | null;
  newExpiresAt: string | null;
  reason: string | null;
  timestamp: string;
}

export interface RoomRecentMessage {
  id?: string;
  profile_picture?: string | null;
  profile_name?: string | null;
  message: string;
  created_at: string;
}

export interface RoomDetailsData {
  roomId: string;
  joiningId?: string;
  accessPolicy?: "open" | "passcode";
  isPasscodeProtected: boolean;
  currentPasscode?: string | null;
  creationTime: string;
  roomTitle: string;
  roomDescription: string | null;
  coverPhoto: string | null;
  isChatDisabled: boolean;
  isSubRoom: boolean;
  status: "scheduled" | "active" | "inactive" | "expiring" | "expired" | "ended";
  startedAt: string | null;
  expiresAt: string | null;
  endedAt: string | null;
  isPermanent: boolean;
  owner_id?: string;
  max_participants?: number;
  lifecycleEvents: LifecycleEvent[];
  recentMessages?: RoomRecentMessage[];
  chatSummary?: {
    messagesCount: number;
    lastMessageAt: string | null;
  };
}

const getStatusConfig = (status: RoomDetailsData["status"], isPermanent?: boolean) => {
  if (isPermanent && status === "active") {
    return {
      label: "Permanent",
      color: "teal",
      dotClass: styles.active,
      description: "Room is active and saved permanently.",
      badgeColor: "teal",
    };
  }
  switch (status) {
    case "active":
      return {
        label: "Active",
        color: "green",
        dotClass: styles.active,
        description: "People are watching right now.",
        badgeColor: "green",
      };
    case "inactive":
      return {
        label: "Inactive",
        color: "yellow",
        dotClass: styles.inactive,
        description: "Session inactive. Starts when the host opens the room.",
        badgeColor: "yellow",
      };
    case "expiring":
      return {
        label: "Closing Soon",
        color: "orange",
        dotClass: styles.expiring,
        description: "This room will close soon unless extended.",
        badgeColor: "orange",
      };
    case "scheduled":
      return {
        label: "Scheduled",
        color: "blue",
        dotClass: styles.scheduled,
        description: "Set up for an upcoming watch party.",
        badgeColor: "blue",
      };
    case "ended":
      return {
        label: "Ended",
        color: "gray",
        dotClass: styles.ended,
        description: "This watch party has finished.",
        badgeColor: "gray",
      };
    default:
      return {
        label: status || "Unknown",
        color: "gray",
        dotClass: styles.inactive,
        description: "Room status.",
        badgeColor: "gray",
      };
  }
};

export const RoomDetails = () => {
  const { roomId } = useParams<{ roomId: string }>();
  const history = useHistory();
  const [room, setRoom] = useState<RoomDetailsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(true);
  const [copiedPassword, setCopiedPassword] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedRoomId, setCopiedRoomId] = useState(false);
  const [copiedJoiningCode, setCopiedJoiningCode] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [editModalOpened, setEditModalOpened] = useState(false);
  const [inviteModalOpened, setInviteModalOpened] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  useDocumentMetadata({
    title: room?.roomTitle ? `${room.roomTitle} - Room Details` : "Room Details",
    description: "Manage room preferences, passcode, lifecycle, and view activity statistics.",
    noIndex: true,
  }, [room?.roomTitle]);

  const isFetchingRef = useRef(false);
  const queuedRefreshRef = useRef(false);
  const requestGenRef = useRef(0);
  const copyTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    return () => {
      Object.values(copyTimersRef.current).forEach((timerId) => {
        window.clearTimeout(timerId);
      });
      copyTimersRef.current = {};
    };
  }, []);

  // Reset stale room data immediately when route roomId changes
  useEffect(() => {
    requestGenRef.current += 1;
    isFetchingRef.current = false;
    queuedRefreshRef.current = false;
    setRoom(null);
    setError(null);
    setRefreshError(null);
    setLoading(true);
  }, [roomId]);

  const fetchRoomDetails = useCallback(async (silent = false) => {
    if (isFetchingRef.current) {
      queuedRefreshRef.current = true;
      return;
    }
    const gen = requestGenRef.current;
    isFetchingRef.current = true;
    if (!silent) {
      setLoading(true);
    } else {
      setIsRefreshing(true);
    }
    try {
      const user = await supabase.auth.getUser();
      if (!user.data.user) throw new Error("Not authenticated");

      const data = await apiFetch<RoomDetailsData>(`/roomDetails?roomId=${encodeURIComponent(roomId)}`, {
        requireAuth: true,
      });
      if (gen !== requestGenRef.current) return;
      setRoom(data);
      setError(null);
      setRefreshError(null);
      setLastUpdatedAt(Date.now());
    } catch (err: any) {
      if (gen !== requestGenRef.current) return;
      const safeErr = sanitizeServerErrorMessage(err);
      if (!silent) {
        setError(safeErr);
      } else {
        setRefreshError("Unable to refresh");
      }
    } finally {
      isFetchingRef.current = false;
      if (gen === requestGenRef.current) {
        if (!silent) {
          setLoading(false);
        } else {
          setIsRefreshing(false);
        }
        if (queuedRefreshRef.current) {
          queuedRefreshRef.current = false;
          void fetchRoomDetails(true);
        }
      }
    }
  }, [roomId]);

  const isRoomEnded = isTerminalRoom(room);
  const currentPasscode = isRoomEnded ? "" : (room?.currentPasscode || "");

  useEffect(() => {
    fetchRoomDetails(false);

    let intervalId: any = null;

    const startPolling = () => {
      if (!intervalId) {
        intervalId = setInterval(() => {
          if (document.visibilityState === "visible") {
            fetchRoomDetails(true);
          }
        }, 10000);
      }
    };

    const stopPolling = () => {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        fetchRoomDetails(true);
        startPolling();
      } else {
        stopPolling();
      }
    };

    if (document.visibilityState === "visible") {
      startPolling();
    }

    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      stopPolling();
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [fetchRoomDetails]);

  const scheduleCopyReset = (key: string, setter: (v: boolean) => void) => {
    if (copyTimersRef.current[key]) {
      window.clearTimeout(copyTimersRef.current[key]);
    }
    copyTimersRef.current[key] = window.setTimeout(() => {
      setter(false);
      delete copyTimersRef.current[key];
    }, 2000);
  };

  const handleCopyUrl = () => {
    if (!room || !navigator.clipboard?.writeText) return;
    const target = room.joiningId || room.roomId;
    const url = getRoomUrl(target);
    navigator.clipboard.writeText(url).then(() => {
      setCopiedUrl(true);
      scheduleCopyReset("url", setCopiedUrl);
    }).catch(() => setCopiedUrl(false));
  };

  const handleCopyRoomId = () => {
    if (!room || !navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(room.roomId).then(() => {
      setCopiedRoomId(true);
      scheduleCopyReset("roomId", setCopiedRoomId);
    }).catch(() => setCopiedRoomId(false));
  };

  const handleCopyJoiningCode = () => {
    if (!room?.joiningId || !navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(room.joiningId).then(() => {
      setCopiedJoiningCode(true);
      scheduleCopyReset("joiningCode", setCopiedJoiningCode);
    }).catch(() => setCopiedJoiningCode(false));
  };

  const handleCopyPassword = () => {
    if (!currentPasscode || isRoomEnded || !navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(currentPasscode).then(() => {
      setCopiedPassword(true);
      scheduleCopyReset("password", setCopiedPassword);
    }).catch(() => setCopiedPassword(false));
  };

  const handleDelete = async () => {
    if (!room) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch(`/deleteRoom?roomId=${encodeURIComponent(room.roomId)}`, {
        method: "DELETE",
        requireAuth: true,
      });
      history.push("/myrooms");
    } catch (e: unknown) {
      console.error("Failed to delete room:", e);
      setIsDeleting(false);
      const raw = e instanceof Error ? e.message : "Failed to delete room";
      setDeleteError(sanitizeServerErrorMessage(raw));
    }
  };

  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", minHeight: "60vh" }}>
        <Loader size="lg" color="violet" />
      </div>
    );
  }

  if (error || !room) {
    return (
      <div className={styles.container}>
        <Button variant="subtle" leftSection={<IconArrowLeft size={16} />} onClick={() => history.push("/myrooms")} mb="xl">
          Back to My Rooms
        </Button>
        <Paper withBorder p="xl" radius="md" style={{ textAlign: "center", maxWidth: 520, margin: "0 auto" }}>
          <Title order={3} c="red" mb="sm">Something went wrong</Title>
          <Text mb="lg">{error || "Could not load this room."}</Text>
          <Group justify="center">
            <Button
              variant="light"
              color="violet"
              leftSection={<IconRefresh size={16} />}
              loading={loading}
              onClick={() => fetchRoomDetails(false)}
            >
              Try Again
            </Button>
          </Group>
        </Paper>
      </div>
    );
  }

  const isOpenable = !isTerminalRoom(room);
  const primaryId = (room.roomId || "").replace(/^\//, "");
  const urlPath = room.status === "inactive"
    ? `/join/${primaryId}?user=host&start=waiting`
    : `/watch/${primaryId}`;
  const statusConfig = getStatusConfig(room.status, room.isPermanent);

  // Time remaining calculator
  const getExpiresIn = () => {
    if (isRoomEnded) return "Expired";
    if (!room.expiresAt) return null;
    const expiryMs = new Date(room.expiresAt).getTime();
    if (!Number.isFinite(expiryMs)) return null;
    const diff = expiryMs - Date.now();
    if (diff <= 0) return "Expired";
    if (diff < 60000) return "< 1m left";
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    if (hours > 0) return `${hours}h ${mins}m left`;
    return `${mins}m left`;
  };

  const expiresInText = getExpiresIn();

  return (
    <div className={styles.container}>
      {/* BREADCRUMBS */}
      <div className={styles.breadcrumb}>
        <span className={styles.breadcrumbLink} onClick={() => history.push("/myrooms")}>
          <IconArrowLeft size={15} /> My Rooms
        </span>
        <span className={styles.breadcrumbSeparator}>/</span>
        <span className={styles.breadcrumbCurrent}>{room.roomTitle || room.roomId}</span>
      </div>

      {/* HERO SECTION */}
      <div className={styles.hero}>
        {room.coverPhoto ? (
          <>
            <img src={room.coverPhoto} alt={room.roomTitle ? `${room.roomTitle} cover` : ""} className={styles.heroCover} />
            <div className={styles.heroScrim} />
          </>
        ) : (
          <>
            <div className={styles.heroFallbackBg} />
            <div className={styles.heroScrim} />
          </>
        )}

        <div className={styles.heroContent}>
          {/* Top Bar inside Hero */}
          <div className={styles.heroTopRow}>
            <Button
              variant="transparent"
              leftSection={<IconArrowLeft size={16} />}
              onClick={() => history.push("/myrooms")}
              pl={0}
              color="gray"
              style={{ color: "rgba(255,255,255,0.75)" }}
            >
              Back to My Rooms
            </Button>

            <div className={styles.statusPill}>
              <div className={`${styles.pulseDot} ${statusConfig.dotClass}`} />
              <span style={{ color: "rgba(255,255,255,0.9)" }}>{statusConfig.label}</span>
            </div>
          </div>

          {/* Bottom Row inside Hero */}
          <div className={styles.heroBottomRow}>
            <div className={styles.heroMeta}>
              <h1 className={styles.heroTitle}>
                {room.roomTitle || "Watch Party Room"}
              </h1>

              {room.roomDescription && (
                <p className={styles.heroDescription}>
                  {room.roomDescription}
                </p>
              )}

              <Tooltip label={copiedUrl ? "Copied to clipboard!" : "Click to copy invite link"} withArrow>
                <button
                  type="button"
                  className={styles.heroUrlBadge}
                  onClick={handleCopyUrl}
                  aria-label="Copy room invite link"
                  style={{ border: "1px solid rgba(255, 255, 255, 0.14)", font: "inherit" }}
                >
                  {copiedUrl ? <IconCheck size={14} color="var(--color-success)" /> : <IconCopy size={14} />}
                  <span>/watch/{primaryId}</span>
                </button>
              </Tooltip>
            </div>

            <div className={styles.heroActions}>
              {isOpenable && (
                <Button
                  size="md"
                  className={styles.primaryOpenBtn}
                  onClick={() => history.push(urlPath)}
                  leftSection={<IconPlayerPlayFilled size={16} />}
                >
                  {room.status === "inactive" ? "Start Session" : "Join Room"}
                </Button>
              )}
              <Tooltip
                label="Cannot edit room details while session is active"
                disabled={room.status !== "active"}
                withArrow
              >
                <Button
                  size="md"
                  className={styles.glassBtn}
                  disabled={room.status === "active"}
                  onClick={() => setEditModalOpened(true)}
                  leftSection={<IconSettings size={16} />}
                >
                  Edit
                </Button>
              </Tooltip>
              <Button
                size="md"
                className={styles.glassBtn}
                onClick={() => setInviteModalOpened(true)}
                leftSection={<IconUserPlus size={16} />}
              >
                Invite
              </Button>
              <Tooltip
                label={
                  refreshError
                    ? `Unable to refresh${lastUpdatedAt ? ` (last updated ${new Date(lastUpdatedAt).toLocaleTimeString()})` : ""}`
                    : "Refresh room details"
                }
                withArrow
              >
                <ActionIcon
                  size="input-md"
                  className={styles.glassBtn}
                  color={refreshError ? "orange" : undefined}
                  onClick={() => fetchRoomDetails(true)}
                  loading={isRefreshing}
                  aria-label={refreshError ? "Unable to refresh room details, click to retry" : "Refresh room details"}
                  style={{ minWidth: 42, height: 42 }}
                >
                  <IconRefresh size={16} />
                </ActionIcon>
              </Tooltip>
            </div>
          </div>
        </div>
      </div>

      {/* QUICK STATS ROW */}
      <div className={styles.statsRow}>
        <div className={styles.statCard}>
          <div className={styles.statIconWrap} style={{ backgroundColor: "var(--status-success-soft)" }}>
            <IconActivity size={22} color="var(--color-success)" />
          </div>
          <div className={styles.statInfo}>
            <span className={styles.statLabel}>Room Status</span>
            <span className={styles.statValue}>{statusConfig.label}</span>
            <span className={styles.statSubtitle}>{statusConfig.description}</span>
          </div>
        </div>

        <div className={styles.statCard}>
          <div className={styles.statIconWrap} style={{ backgroundColor: "var(--accent-primary-soft)" }}>
            <IconUsers size={22} color="var(--color-violet)" />
          </div>
          <div className={styles.statInfo}>
            <span className={styles.statLabel}>Session State</span>
            <span className={styles.statValue}>
              {room.status === "active"
                ? "In Progress"
                : isRoomEnded
                  ? "Ended"
                  : room.status === "scheduled"
                    ? "Scheduled"
                    : "Standby"}
            </span>
            <span className={styles.statSubtitle}>
              {room.max_participants ? `Max ${room.max_participants} participants` : statusConfig.description}
            </span>
          </div>
        </div>

        <div className={styles.statCard}>
          <div
            className={styles.statIconWrap}
            style={{
              backgroundColor: room.isPermanent ? "var(--status-success-soft)" : "var(--status-warning-soft)",
            }}
          >
            {room.isPermanent ? <IconInfinity size={22} color="var(--color-teal)" /> : <IconClock size={22} color="var(--color-warning)" />}
          </div>
          <div className={styles.statInfo}>
            <span className={styles.statLabel}>Room Expiry</span>
            <span className={styles.statValue}>
              {room.isPermanent ? "Never Expires" : (expiresInText || "Temporary")}
            </span>
            <span className={styles.statSubtitle}>
              {room.isPermanent ? "Saved forever" : "Renews when used"}
            </span>
          </div>
        </div>

        <div className={styles.statCard}>
          <div className={styles.statIconWrap} style={{ backgroundColor: "var(--surface-hover)" }}>
            <IconMessage size={22} color="var(--color-pink)" />
          </div>
          <div className={styles.statInfo}>
            <span className={styles.statLabel}>Chat</span>
            <span className={styles.statValue}>{room.chatSummary ? room.chatSummary.messagesCount : 0} Messages</span>
            <span className={styles.statSubtitle}>
              {room.chatSummary?.lastMessageAt
                ? `Last message: ${new Date(room.chatSummary.lastMessageAt).toLocaleDateString()}`
                : "No messages yet"}
            </span>
          </div>
        </div>
      </div>

      {/* BENTO CONTENT GRID */}
      <div className={styles.bentoGrid}>
        {/* LEFT COLUMN: DETAILS & SETTINGS */}
        <div>
          {/* Card 1: Room Details */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconInfoCircle size={18} />
                </div>
                <span>Room Details</span>
              </div>
            </div>

            <div className={styles.tileGrid}>
              <div className={styles.tile}>
                <span className={styles.tileLabel}>Room ID</span>
                <div className={styles.tileValue}>
                  <span className={styles.codeBadge}>{room.roomId}</span>
                  <Tooltip label={copiedRoomId ? "Copied!" : "Copy room ID"} withArrow>
                    <ActionIcon
                      size="xs"
                      variant="subtle"
                      color={copiedRoomId ? "green" : "gray"}
                      onClick={handleCopyRoomId}
                      aria-label="Copy Room ID"
                    >
                      {copiedRoomId ? <IconCheck size={14} /> : <IconCopy size={14} />}
                    </ActionIcon>
                  </Tooltip>
                </div>
              </div>

              {room.joiningId && (
                <div className={styles.tile}>
                  <span className={styles.tileLabel}>Public Joining Code</span>
                  <div className={styles.tileValue}>
                    <span className={styles.codeBadge}>{formatJoiningCodeForDisplay(room.joiningId)}</span>
                    <Tooltip label={copiedJoiningCode ? "Copied!" : "Copy Joining Code"} withArrow>
                      <ActionIcon
                        size="xs"
                        variant="subtle"
                        color={copiedJoiningCode ? "green" : "gray"}
                        onClick={handleCopyJoiningCode}
                        aria-label="Copy Joining Code"
                      >
                        {copiedJoiningCode ? <IconCheck size={14} /> : <IconCopy size={14} />}
                      </ActionIcon>
                    </Tooltip>
                  </div>
                </div>
              )}

              <div className={styles.tile}>
                <span className={styles.tileLabel}>
                  <IconCalendar size={13} />
                  Created
                </span>
                <span className={styles.tileValue}>
                  {new Date(room.creationTime).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              </div>

              <div className={styles.tile}>
                <span className={styles.tileLabel}>
                  <IconLock size={13} />
                  Password
                </span>
                <div className={styles.tileValue}>
                  {isRoomEnded ? (
                    <Badge
                      color="gray"
                      variant="light"
                      size="md"
                      radius="md"
                      style={{ fontWeight: 600 }}
                    >
                      Unavailable (Room Ended)
                    </Badge>
                  ) : (room.accessPolicy ? room.accessPolicy === "passcode" : room.isPasscodeProtected) ? (
                    currentPasscode ? (
                      <Group gap={6} align="center">
                        <span
                          style={{
                            fontFamily: showPassword ? "inherit" : "monospace",
                            letterSpacing: showPassword ? "normal" : "2px",
                            fontWeight: 700,
                          }}
                        >
                          {showPassword ? currentPasscode : "••••••••"}
                        </span>
                        <Tooltip label={showPassword ? "Hide password" : "Show password"} withArrow>
                          <ActionIcon
                            size="xs"
                            variant="subtle"
                            color="gray"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label="Toggle password visibility"
                          >
                            {showPassword ? <IconEyeOff size={14} /> : <IconEye size={14} />}
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label={copiedPassword ? "Copied!" : "Copy password"} withArrow>
                          <ActionIcon
                            size="xs"
                            variant="subtle"
                            color={copiedPassword ? "green" : "gray"}
                            onClick={handleCopyPassword}
                            aria-label="Copy password"
                          >
                            {copiedPassword ? <IconCheck size={14} /> : <IconCopy size={14} />}
                          </ActionIcon>
                        </Tooltip>
                        <Badge
                          color="violet"
                          variant="light"
                          size="md"
                          radius="md"
                          style={{ fontWeight: 600, border: "1px solid rgba(139, 92, 246, 0.25)" }}
                        >
                          Password Protected
                        </Badge>
                      </Group>
                    ) : (
                      <Badge
                        color="violet"
                        variant="light"
                        size="md"
                        radius="md"
                        leftSection={<IconLock size={13} />}
                        style={{ fontWeight: 600, border: "1px solid rgba(139, 92, 246, 0.25)" }}
                      >
                        Password Protected
                      </Badge>
                    )
                  ) : (
                    <Badge
                      color="gray"
                      variant="light"
                      size="md"
                      radius="md"
                      leftSection={<IconLockOpen size={13} />}
                      style={{ fontWeight: 600 }}
                    >
                      Open Room
                    </Badge>
                  )}
                </div>
              </div>

              <div className={styles.tile}>
                <span className={styles.tileLabel}>Room Type</span>
                <div className={styles.tileValue}>
                  <Badge
                    color={room.isPermanent ? "teal" : "blue"}
                    variant="light"
                    size="md"
                    radius="md"
                    style={{
                      fontWeight: 600,
                      border: room.isPermanent
                        ? "1px solid rgba(20, 184, 166, 0.25)"
                        : "1px solid rgba(59, 130, 246, 0.25)",
                    }}
                  >
                    {room.isPermanent ? "Permanent Room" : "Temporary Room"}
                  </Badge>
                  {room.isSubRoom && (
                    <Badge color="gray" variant="outline" size="md" radius="md" style={{ fontWeight: 600 }}>
                      Sub-Room
                    </Badge>
                  )}
                </div>
              </div>

              <div className={styles.tile} style={{ gridColumn: "1 / -1" }}>
                <span className={styles.tileLabel}>Invite Link</span>
                <div className={styles.tileValue}>
                  <a
                    href={urlPath}
                    onClick={(e) => {
                      e.preventDefault();
                      history.push(urlPath);
                    }}
                    style={{
                      color: "var(--color-violet)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      textDecoration: "underline",
                      fontWeight: 600,
                    }}
                  >
                    {window.location.origin}{urlPath}
                    <IconExternalLink size={14} />
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Settings */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconSettings size={18} />
                </div>
                <span>Room Settings</span>
              </div>
            </div>

            <div className={styles.tileGrid}>
              <div className={styles.tile}>
                <span className={styles.tileLabel}>Live Chat</span>
                <div className={styles.tileValue}>
                  <Badge
                    color={room.isChatDisabled ? "gray" : "green"}
                    variant="light"
                    size="md"
                    radius="md"
                    style={{
                      fontWeight: 600,
                      border: room.isChatDisabled
                        ? "1px solid rgba(156, 163, 175, 0.25)"
                        : "1px solid rgba(16, 185, 129, 0.25)",
                    }}
                  >
                    {room.isChatDisabled ? "Turned Off" : "Turned On"}
                  </Badge>
                </div>
              </div>

              <div className={styles.tile}>
                <span className={styles.tileLabel}>Video Controls</span>
                <div className={styles.tileValue}>
                  <Badge
                    color="violet"
                    variant="light"
                    size="md"
                    radius="md"
                    leftSection={<IconShieldCheck size={13} />}
                    style={{ fontWeight: 600, border: "1px solid rgba(139, 92, 246, 0.25)" }}
                  >
                    Host Only
                  </Badge>
                </div>
              </div>

              <div className={styles.tile} style={{ gridColumn: "1 / -1" }}>
                <span className={styles.tileLabel}>Description</span>
                <div className={styles.tileValue}>
                  {room.roomDescription ? (
                    <Text size="sm" c="var(--text-secondary)" style={{ fontStyle: "italic" }}>
                      "{room.roomDescription}"
                    </Text>
                  ) : (
                    <Text size="sm" c="dimmed">
                      No description added yet. Click "Edit" to add one.
                    </Text>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Card 3: Danger Zone */}
          <div className={styles.dangerCard}>
            <div className={styles.dangerInfo}>
              <div className={styles.dangerTitle}>
                <IconAlertTriangle size={16} />
                <span>Danger Zone</span>
              </div>
              <div className={styles.dangerDesc}>
                Delete this room forever. All messages and room settings will be lost. You cannot undo this.
              </div>
            </div>
            <Button
              color="red"
              variant="outline"
              onClick={() => setDeleteConfirm(true)}
              leftSection={<IconTrash size={15} />}
            >
              Delete Room
            </Button>
          </div>
        </div>

        {/* RIGHT COLUMN: STATUS & RECENT ACTIVITY */}
        <div>
          {/* Card 4: Status & Timing */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconClock size={18} />
                </div>
                <span>Status & Timing</span>
              </div>
              <Badge color={statusConfig.badgeColor} variant="light" size="sm">
                {statusConfig.label}
              </Badge>
            </div>

            <div
              className={`${styles.lifecycleBanner} ${room.isPermanent ? styles.permanent : room.status === "active" ? styles.active : styles.inactive}`}
            >
              <div>
                <Text fw={700} size="sm" c="var(--text-primary)">
                  {statusConfig.label}
                </Text>
                <Text size="xs" c="var(--text-secondary)" mt={4} style={{ lineHeight: 1.5 }}>
                  {statusConfig.description}
                </Text>
              </div>
            </div>

            {room.status === "active" && !room.isPermanent && room.expiresAt && (
              <div style={{ marginBottom: "20px" }}>
                <div className={styles.countdownBig}>
                  {expiresInText || "—"}
                </div>
                <div className={styles.countdownLabel}>Time left until room closes</div>
              </div>
            )}

            <div className={styles.tileGrid} style={{ gridTemplateColumns: "1fr" }}>
              <div className={styles.tile}>
                <span className={styles.tileLabel}>Last Used</span>
                <span className={styles.tileValue}>
                  {room.lifecycleEvents && room.lifecycleEvents.length > 0
                    ? (() => {
                        const latestMs = room.lifecycleEvents.reduce((max, ev) => {
                          const t = new Date(ev.timestamp).getTime();
                          return Number.isFinite(t) && t > max ? t : max;
                        }, 0);
                        return latestMs > 0
                          ? new Date(latestMs).toLocaleString(undefined, {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "Never used yet";
                      })()
                    : "Never used yet"}
                </span>
              </div>

              <div className={styles.tile}>
                <span className={styles.tileLabel}>Session Start</span>
                <span className={styles.tileValue}>
                  {room.startedAt && Number.isFinite(new Date(room.startedAt).getTime())
                    ? new Date(room.startedAt).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "Starts when host opens room"}
                </span>
              </div>
            </div>
          </div>

          {/* Card 5: Recent Messages */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconMessage size={18} />
                </div>
                <span>Recent Messages</span>
              </div>
            </div>
            {room.isChatDisabled && (
              <Text size="xs" c="dimmed" mb="sm">
                Live chat is currently turned off; previous messages remain visible.
              </Text>
            )}

            {room.recentMessages && room.recentMessages.length > 0 ? (
              <div className={styles.timeline}>
                {room.recentMessages.slice(0, 10).map((msg, index) => (
                  <div key={msg.id || index} className={styles.timelineItem}>
                    {index < Math.min(room.recentMessages!.length, 10) - 1 && (
                      <div className={styles.timelineLine} />
                    )}
                    <div className={styles.timelineNode}>
                      {msg.profile_picture ? (
                        <img 
                          src={msg.profile_picture} 
                          alt=""
                          style={{ width: 16, height: 16, borderRadius: "50%", objectFit: "cover" }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: "50%",
                            backgroundColor: "var(--color-violet)",
                          }}
                        />
                      )}
                    </div>
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineTitle} style={{ wordBreak: 'break-word' }}>
                        <span style={{ fontWeight: 600 }}>{msg.profile_name || "Unknown"}</span>: {msg.message}
                      </div>
                      <div className={styles.timelineTime}>
                        {new Date(msg.created_at).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.emptyStateContainer}>
                <div className={styles.emptyStateIconWrap}>
                  <IconMessage size={22} color="var(--color-violet)" />
                </div>
                <Text fw={600} size="sm" c="var(--text-primary)">
                  No Messages Yet
                </Text>
                <Text size="xs" c="dimmed" ta="center" style={{ maxWidth: 260 }}>
                  Chat messages sent in this room will appear here.
                </Text>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* DELETE CONFIRMATION MODAL */}
      <Modal
        opened={deleteConfirm}
        onClose={() => {
          setDeleteConfirm(false);
          setDeleteError(null);
        }}
        title="Delete Room"
        centered
        size={MODAL_SIZES.sm}
      >
        <Stack gap="md">
          {deleteError && (
            <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
              {deleteError}
            </Alert>
          )}
          <Text size="sm">
            Are you sure you want to delete <strong>{room.roomTitle || room.roomId}</strong> forever? You will not be able to get it back.
          </Text>
          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => {
                setDeleteConfirm(false);
                setDeleteError(null);
              }}
              disabled={isDeleting}
            >
              Keep Room
            </Button>
            <Button color="red" onClick={handleDelete} loading={isDeleting}>
              Delete Room
            </Button>
          </Group>
        </Stack>
      </Modal>

      {inviteModalOpened && (
        <InviteModal
          roomId={room.roomId}
          joiningId={room.joiningId}
          passcode={isRoomEnded ? undefined : (room.currentPasscode || undefined)}
          closeInviteModal={() => setInviteModalOpened(false)}
          isHost={true}
          isOwner={true}
        />
      )}

      {/* EDIT ROOM MODAL */}
      <EditRoomModal
        room={{
          roomId: room.roomId,
          joiningId: room.joiningId,
          creationTime: room.creationTime,
          roomTitle: room.roomTitle,
          roomDescription: room.roomDescription,
          coverPhoto: room.coverPhoto,
          isChatDisabled: room.isChatDisabled,
          isPasscodeProtected: room.isPasscodeProtected,
          currentPasscode: isRoomEnded ? null : room.currentPasscode,
          isSubRoom: room.isSubRoom,
          status: room.status,
          startedAt: room.startedAt,
          endedAt: room.endedAt,
          expiresAt: room.expiresAt,
          isPermanent: room.isPermanent,
        }}
        opened={editModalOpened}
        onClose={() => setEditModalOpened(false)}
        onSuccess={() => fetchRoomDetails(true)}
      />
    </div>
  );
};
