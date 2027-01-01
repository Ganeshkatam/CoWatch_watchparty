import React, { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useHistory, useLocation, Link } from "react-router-dom";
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
  IconDownload,
  IconShare,
} from "@tabler/icons-react";
import { getRoomUrl, isTerminalRoom, apiFetch } from "../../utils/utils";
import { formatJoiningCodeForDisplay } from "../../utils/roomIdentifier";
import { getCurrentUser } from "../../utils/supabaseClient";
import styles from "./RoomDetails.module.css";
import { EditRoomModal } from "./RoomCard";
import { InviteModal } from "../Modal/InviteModal";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";
import QRCode from "react-qr-code";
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
  const location = useLocation();
  const [room, setRoom] = useState<RoomDetailsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedPassword, setCopiedPassword] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedRoomId, setCopiedRoomId] = useState(false);
  const [copiedJoiningCode, setCopiedJoiningCode] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const modalParam = new URLSearchParams(location.search).get("modal");
  const setModalParam = useCallback(
    (next: "edit" | "invite" | null) => {
      const params = new URLSearchParams(location.search);
      if (next) params.set("modal", next);
      else params.delete("modal");
      const qs = params.toString();
      history.replace(`${location.pathname}${qs ? `?${qs}` : ""}`);
    },
    [history, location.pathname, location.search],
  );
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
  const qrFrameRef = useRef<HTMLDivElement>(null);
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
    setStartError(null);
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
      const user = await getCurrentUser();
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
  const urlPath = `/watch/${encodeURIComponent(primaryId)}`;
  const statusConfig = getStatusConfig(room.status, room.isPermanent);

  const handleStartSession = async () => {
    if (!room || isStarting || !primaryId) return;
    setIsStarting(true);
    setStartError(null);
    try {
      await apiFetch("/startRoom", {
        method: "POST",
        requireAuth: true,
        body: { roomId: primaryId },
      });
      history.push(urlPath);
    } catch (e: unknown) {
      const raw = e instanceof Error ? e.message : "Failed to start room session.";
      setStartError(sanitizeServerErrorMessage(raw));
      setIsStarting(false);
    }
  };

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

  const shareTarget = (room.joiningId || room.roomId || "").replace(/^\//, "").trim();
  const shareUrl = shareTarget ? getRoomUrl(shareTarget) : "";

  const handleDownloadQr = () => {
    const svg = qrFrameRef.current?.querySelector("svg") as SVGSVGElement | null;
    if (!svg || !shareTarget) return;

    const svgData = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
    const blobUrl = URL.createObjectURL(blob);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const img = new Image();

    const slug = (room.roomTitle || shareTarget)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || shareTarget;

    img.onload = () => {
      canvas.width = 400;
      canvas.height = 400;
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 20, 20, 360, 360);
        const a = document.createElement("a");
        a.download = `cowatch-${slug}-qr.png`;
        a.href = canvas.toDataURL("image/png");
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
      URL.revokeObjectURL(blobUrl);
    };

    img.src = blobUrl;
  };

  const handleShareRoom = async () => {
    if (!shareUrl) return;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: room.roomTitle || "CoWatch Room",
          text: "Join my CoWatch watch party",
          url: shareUrl,
        });
        return;
      } catch (err: any) {
        if (err?.name === "AbortError") return;
      }
    }
    handleCopyUrl();
  };

  const isPasscodeProtected = room.accessPolicy ? room.accessPolicy === "passcode" : Boolean(room.isPasscodeProtected);
  const createdDateText = new Date(room.creationTime).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const lastUsedText = (() => {
    if (!room.lifecycleEvents || room.lifecycleEvents.length === 0) return "Never used yet";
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
  })();
  const startedAtText =
    room.startedAt && Number.isFinite(new Date(room.startedAt).getTime())
      ? new Date(room.startedAt).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;

  const sessionStages = [
    {
      key: "created",
      label: "Created",
      value: createdDateText,
      state: "done" as const,
    },
    {
      key: "started",
      label: "Started",
      value: startedAtText || "Awaiting host",
      state: startedAtText ? ("done" as const) : ("pending" as const),
    },
    {
      key: "progress",
      label: "In Progress",
      value:
        room.status === "active" || room.status === "expiring"
          ? "Live now"
          : isRoomEnded
            ? "Completed"
            : room.status === "scheduled"
              ? "Scheduled"
              : "Standby",
      state:
        room.status === "active" || room.status === "expiring"
          ? ("active" as const)
          : isRoomEnded
            ? ("done" as const)
            : ("pending" as const),
    },
    {
      key: "ends",
      label: "Ends",
      value: room.isPermanent
        ? "Never (Permanent)"
        : isRoomEnded
          ? "Ended"
          : expiresInText || (room.expiresAt ? new Date(room.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "When closed"),
      state: isRoomEnded
        ? ("done" as const)
        : room.status === "expiring"
          ? ("active" as const)
          : ("pending" as const),
    },
  ];

  const recentMessages = room.recentMessages ? room.recentMessages.slice(0, 8) : [];
  const recentLifecycle = !recentMessages.length && room.lifecycleEvents
    ? [...room.lifecycleEvents]
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, 6)
    : [];

  return (
    <div className={styles.container}>
      {/* BREADCRUMBS */}
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <Link to="/" className={styles.breadcrumbLink}>Home</Link>
        <span className={styles.breadcrumbSeparator} aria-hidden="true">/</span>
        <Link to="/myrooms" className={styles.breadcrumbLink}>My Rooms</Link>
        <span className={styles.breadcrumbSeparator} aria-hidden="true">/</span>
        <span className={styles.breadcrumbCurrent}>{room.roomTitle || room.roomId}</span>
      </nav>

      {/* COMPACT HORIZONTAL ROOM HERO */}
      <section className={styles.hero} aria-label="Room overview">
        <div className={styles.heroBgGlow} aria-hidden="true" />
        <div className={styles.heroInner}>
          <div className={styles.heroIdentity}>
            <div className={styles.heroThumbWrap}>
              {room.coverPhoto ? (
                <img
                  src={room.coverPhoto}
                  alt={room.roomTitle ? `${room.roomTitle} cover` : "Room cover"}
                  className={styles.heroThumb}
                />
              ) : (
                <div className={styles.heroThumbFallback} aria-hidden="true">
                  <IconPlayerPlayFilled size={26} />
                </div>
              )}
            </div>

            <div className={styles.heroMeta}>
              <div className={styles.heroPills}>
                <span className={styles.statusPill}>
                  <span className={`${styles.pulseDot} ${statusConfig.dotClass}`} />
                  <span>{statusConfig.label}</span>
                </span>
                <span className={styles.metaChip}>
                  {isPasscodeProtected ? <IconLock size={12} /> : <IconLockOpen size={12} />}
                  <span>{isPasscodeProtected ? "Private" : "Open"}</span>
                </span>
                <span className={styles.metaChip}>
                  <IconCalendar size={12} />
                  <span>Created {createdDateText}</span>
                </span>
                {room.isPermanent && (
                  <span className={styles.metaChipAccent}>
                    <IconInfinity size={12} />
                    <span>Permanent</span>
                  </span>
                )}
              </div>

              <h1 className={styles.heroTitle}>{room.roomTitle || "Watch Party Room"}</h1>

              {room.roomDescription && (
                <p className={styles.heroDescription}>{room.roomDescription}</p>
              )}
            </div>
          </div>

          <div className={styles.heroActions}>
            {isOpenable && (
              <Button
                size="sm"
                className={styles.primaryOpenBtn}
                loading={isStarting}
                disabled={isStarting}
                onClick={room.status === "inactive" ? handleStartSession : () => history.push(urlPath)}
                leftSection={<IconPlayerPlayFilled size={15} />}
              >
                {room.status === "inactive" ? "Start Session" : "Join Room"}
              </Button>
            )}
            <Button
              size="sm"
              variant="default"
              className={styles.secondaryActionBtn}
              disabled={isRoomEnded}
              onClick={() => setModalParam("invite")}
              leftSection={<IconUserPlus size={15} />}
            >
              Invite
            </Button>
            <Tooltip
              label="Cannot edit room details while session is active"
              disabled={room.status !== "active"}
              withArrow
            >
              <Button
                size="sm"
                variant="default"
                className={styles.secondaryActionBtn}
                disabled={room.status === "active"}
                onClick={() => setModalParam("edit")}
                leftSection={<IconSettings size={15} />}
              >
                Edit
              </Button>
            </Tooltip>
            <Tooltip
              label={
                refreshError
                  ? `Unable to refresh${lastUpdatedAt ? ` (last updated ${new Date(lastUpdatedAt).toLocaleTimeString()})` : ""}`
                  : "Refresh room details"
              }
              withArrow
            >
              <ActionIcon
                size="lg"
                variant="default"
                className={styles.secondaryIconBtn}
                color={refreshError ? "orange" : undefined}
                onClick={() => fetchRoomDetails(true)}
                loading={isRefreshing}
                aria-label={refreshError ? "Unable to refresh room details, click to retry" : "Refresh room details"}
              >
                <IconRefresh size={16} />
              </ActionIcon>
            </Tooltip>
          </div>
        </div>
      </section>

      {startError && (
        <Alert
          color="red"
          variant="light"
          mb="md"
          withCloseButton
          onClose={() => setStartError(null)}
          icon={<IconAlertTriangle size={16} />}
        >
          {startError}
        </Alert>
      )}

      {refreshError && (
        <Alert color="orange" variant="light" mb="md" icon={<IconAlertTriangle size={16} />}>
          {refreshError}
        </Alert>
      )}

      {/* MAIN 2:1 CONTENT GRID */}
      <div className={styles.roomContent}>
        {/* LEFT COLUMN (2fr): ROOM INFORMATION, SESSION & TIMELINE, RECENT ACTIVITY */}
        <div className={styles.primaryCol}>
          {/* 1. Room Information */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconInfoCircle size={17} />
                </div>
                <span>Room Information</span>
              </div>
              {room.status !== "active" && (
                <Button
                  size="xs"
                  variant="subtle"
                  color="violet"
                  onClick={() => setModalParam("edit")}
                >
                  Edit details
                </Button>
              )}
            </div>

            <div className={styles.infoWithQr}>
              <div className={styles.infoList}>
                <div className={styles.infoRow}>
                  <span className={styles.infoLabel}>Description</span>
                  <div className={styles.infoValue}>
                    {room.roomDescription ? (
                      <span className={styles.infoText}>{room.roomDescription}</span>
                    ) : (
                      <span className={styles.infoMuted}>No description added yet.</span>
                    )}
                  </div>
                </div>

                <div className={styles.infoRow}>
                  <span className={styles.infoLabel}>Room ID</span>
                  <div className={styles.infoValue}>
                    <span className={styles.codeBadge}>{room.roomId}</span>
                    <Tooltip label={copiedRoomId ? "Copied!" : "Copy room ID"} withArrow>
                      <ActionIcon
                        size="sm"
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
                  <div className={styles.infoRow}>
                    <span className={styles.infoLabel}>Room Code</span>
                    <div className={styles.infoValue}>
                      <span className={styles.codeBadge}>{formatJoiningCodeForDisplay(room.joiningId)}</span>
                      <Tooltip label={copiedJoiningCode ? "Copied!" : "Copy Joining Code"} withArrow>
                        <ActionIcon
                          size="sm"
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

                <div className={styles.infoRow}>
                  <span className={styles.infoLabel}>Room URL</span>
                  <div className={styles.infoValue}>
                    <Tooltip label={copiedUrl ? "Copied to clipboard!" : "Click to copy room link"} withArrow>
                      <button
                        type="button"
                        className={styles.inlineUrlBtn}
                        onClick={handleCopyUrl}
                        aria-label="Copy room invite link"
                      >
                        <span className={styles.inlineUrlText}>{shareUrl || `${window.location.origin}${urlPath}`}</span>
                        {copiedUrl ? <IconCheck size={14} color="var(--color-success)" /> : <IconCopy size={14} />}
                      </button>
                    </Tooltip>
                    <Tooltip label="Open room link" withArrow>
                      <ActionIcon
                        size="sm"
                        variant="subtle"
                        color="violet"
                        onClick={() => history.push(urlPath)}
                        aria-label="Open room link"
                      >
                        <IconExternalLink size={14} />
                      </ActionIcon>
                    </Tooltip>
                  </div>
                </div>

                <div className={styles.infoRow}>
                  <span className={styles.infoLabel}>Access & Passcode</span>
                  <div className={styles.infoValue}>
                    {isRoomEnded ? (
                      <Badge color="gray" variant="light" size="sm" radius="md">
                        Unavailable (Room Ended)
                      </Badge>
                    ) : isPasscodeProtected ? (
                      currentPasscode ? (
                        <Group gap={6} align="center">
                          <span
                            className={styles.passcodeText}
                            style={{
                              fontFamily: showPassword ? "inherit" : "monospace",
                              letterSpacing: showPassword ? "normal" : "2px",
                            }}
                          >
                            {showPassword ? currentPasscode : "••••••••"}
                          </span>
                          <Tooltip label={showPassword ? "Hide passcode" : "Show passcode"} withArrow>
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="gray"
                              onClick={() => setShowPassword(!showPassword)}
                              aria-label="Toggle password visibility"
                            >
                              {showPassword ? <IconEyeOff size={14} /> : <IconEye size={14} />}
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={copiedPassword ? "Copied!" : "Copy passcode"} withArrow>
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color={copiedPassword ? "green" : "gray"}
                              onClick={handleCopyPassword}
                              aria-label="Copy password"
                            >
                              {copiedPassword ? <IconCheck size={14} /> : <IconCopy size={14} />}
                            </ActionIcon>
                          </Tooltip>
                          <Badge color="violet" variant="light" size="sm" radius="md">
                            Private
                          </Badge>
                        </Group>
                      ) : (
                        <Badge color="violet" variant="light" size="sm" radius="md" leftSection={<IconLock size={12} />}>
                          Private (Passcode Protected)
                        </Badge>
                      )
                    ) : (
                      <Badge color="gray" variant="light" size="sm" radius="md" leftSection={<IconLockOpen size={12} />}>
                        Open Room (No Passcode)
                      </Badge>
                    )}
                  </div>
                </div>

                <div className={styles.infoRow}>
                  <span className={styles.infoLabel}>Controls & Chat</span>
                  <div className={styles.infoValue}>
                    <Badge
                      color={room.isChatDisabled ? "gray" : "green"}
                      variant="light"
                      size="sm"
                      radius="md"
                    >
                      Chat: {room.isChatDisabled ? "Off" : "On"}
                    </Badge>
                    <Badge
                      color="violet"
                      variant="light"
                      size="sm"
                      radius="md"
                      leftSection={<IconShieldCheck size={12} />}
                    >
                      Controls: Host Only
                    </Badge>
                    {room.isSubRoom && (
                      <Badge color="gray" variant="outline" size="sm" radius="md">
                        Sub-Room
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              <div className={styles.qrColumn}>
                <div className={styles.qrBox} ref={qrFrameRef}>
                  {shareUrl ? (
                    <QRCode
                      value={shareUrl}
                      size={140}
                      bgColor="#ffffff"
                      fgColor="#000000"
                      style={{ width: "100%", height: "auto", display: "block" }}
                    />
                  ) : (
                    <div className={styles.qrUnavailable} role="status">
                      QR unavailable
                    </div>
                  )}
                  <span className={styles.qrCaption}>Scan to join</span>
                </div>
                <div className={styles.qrActions}>
                  <Button
                    size="xs"
                    variant="light"
                    color="violet"
                    onClick={handleDownloadQr}
                    disabled={!shareUrl}
                    leftSection={<IconDownload size={13} />}
                  >
                    Download
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    className={styles.secondaryActionBtn}
                    onClick={handleShareRoom}
                    disabled={!shareUrl}
                    leftSection={copiedUrl ? <IconCheck size={13} color="var(--color-success)" /> : <IconShare size={13} />}
                  >
                    {copiedUrl ? "Copied" : "Share"}
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {/* 2. Session & Timeline */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconClock size={17} />
                </div>
                <span>Session & Timeline</span>
              </div>
              <Badge color={room.isPermanent ? "teal" : "blue"} variant="light" size="sm" radius="md">
                {room.isPermanent ? "Permanent Room" : "Temporary Room"}
              </Badge>
            </div>

            <div className={styles.stepper}>
              {sessionStages.map((stage, index) => (
                <div key={stage.key} className={styles.stepItem}>
                  {index < sessionStages.length - 1 && (
                    <div
                      className={`${styles.stepConnector} ${stage.state === "done" ? styles.stepConnectorDone : ""}`}
                      aria-hidden="true"
                    />
                  )}
                  <div
                    className={`${styles.stepDot} ${
                      stage.state === "done"
                        ? styles.stepDotDone
                        : stage.state === "active"
                          ? styles.stepDotActive
                          : styles.stepDotPending
                    }`}
                  >
                    {stage.state === "done" ? <IconCheck size={12} /> : <span className={styles.stepInnerDot} />}
                  </div>
                  <div className={styles.stepBody}>
                    <span className={styles.stepLabel}>{stage.label}</span>
                    <span className={styles.stepValue}>{stage.value}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 3. Recent Activity */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconMessage size={17} />
                </div>
                <span>Recent Activity</span>
              </div>
              <Badge color="gray" variant="light" size="sm" radius="md">
                {room.chatSummary ? `${room.chatSummary.messagesCount} messages` : "0 messages"}
              </Badge>
            </div>

            {room.isChatDisabled && (
              <Text size="xs" c="dimmed" mb="sm">
                Live chat is currently turned off; previous messages remain visible.
              </Text>
            )}

            {recentMessages.length > 0 ? (
              <div className={styles.activityList}>
                {recentMessages.map((msg, index) => (
                  <div key={msg.id || index} className={styles.activityRow}>
                    <div className={styles.activityAvatar}>
                      {msg.profile_picture ? (
                        <img src={msg.profile_picture} alt="" className={styles.activityAvatarImg} />
                      ) : (
                        <span className={styles.activityDot} />
                      )}
                    </div>
                    <div className={styles.activityContent}>
                      <span className={styles.activityAuthor}>{msg.profile_name || "Unknown"}:</span>{" "}
                      <span className={styles.activityText}>{msg.message}</span>
                    </div>
                    <span className={styles.activityTime}>
                      {new Date(msg.created_at).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                ))}
              </div>
            ) : recentLifecycle.length > 0 ? (
              <div className={styles.activityList}>
                {recentLifecycle.map((ev, index) => (
                  <div key={ev.id || index} className={styles.activityRow}>
                    <div className={styles.activityAvatar}>
                      <span className={styles.activityDot} />
                    </div>
                    <div className={styles.activityContent}>
                      <span className={styles.activityAuthor}>{ev.event}</span>
                      {(ev.reason || ev.newStatus) && (
                        <span className={styles.activityText}>
                          {" "}— {ev.reason || `Status: ${ev.newStatus}`}
                        </span>
                      )}
                    </div>
                    <span className={styles.activityTime}>
                      {new Date(ev.timestamp).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.emptyStateContainer}>
                <div className={styles.emptyStateIconWrap}>
                  <IconMessage size={20} color="var(--color-violet)" />
                </div>
                <Text fw={600} size="sm" c="var(--text-primary)">
                  No Activity Yet
                </Text>
                <Text size="xs" c="dimmed" ta="center" style={{ maxWidth: 260 }}>
                  Chat messages and session events in this room will appear here.
                </Text>
              </div>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN (1fr): ROOM STATUS, QUICK INFO, DANGER ZONE */}
        <aside className={styles.secondaryCol}>
          {/* 1. Room Status */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconActivity size={17} />
                </div>
                <span>Room Status</span>
              </div>
              <Badge color={statusConfig.badgeColor} variant="light" size="sm" radius="md">
                {statusConfig.label}
              </Badge>
            </div>

            <div
              className={`${styles.lifecycleBanner} ${
                room.isPermanent
                  ? styles.permanent
                  : room.status === "active"
                    ? styles.active
                    : isRoomEnded
                      ? styles.ended
                      : styles.inactive
              }`}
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

            {(room.status === "active" || room.status === "expiring") && (
              <div className={styles.countdownWrap}>
                <div className={styles.countdownBig}>
                  {room.isPermanent ? "∞" : expiresInText || "Active"}
                </div>
                <div className={styles.countdownLabel}>
                  {room.isPermanent ? "Permanent session" : "Time left until room closes"}
                </div>
              </div>
            )}
          </section>

          {/* 2. Quick Info */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                <div className={styles.cardTitleIconWrap}>
                  <IconUsers size={17} />
                </div>
                <span>Quick Info</span>
              </div>
            </div>

            <div className={styles.quickList}>
              <div className={styles.quickRow}>
                <span className={styles.quickLabel}>Session State</span>
                <span className={styles.quickValue}>{statusConfig.label}</span>
              </div>
              <div className={styles.quickRow}>
                <span className={styles.quickLabel}>Last Used</span>
                <span className={styles.quickValue}>{lastUsedText}</span>
              </div>
              <div className={styles.quickRow}>
                <span className={styles.quickLabel}>Session Start</span>
                <span className={styles.quickValue}>{startedAtText || "When host opens"}</span>
              </div>
              <div className={styles.quickRow}>
                <span className={styles.quickLabel}>Capacity</span>
                <span className={styles.quickValue}>
                  {room.max_participants ? `Up to ${room.max_participants} people` : "Default limit"}
                </span>
              </div>
              <div className={styles.quickRow}>
                <span className={styles.quickLabel}>Expiry</span>
                <span className={styles.quickValue}>
                  {room.isPermanent ? "Never expires" : expiresInText || "Temporary"}
                </span>
              </div>
            </div>
          </section>

          {/* 3. Danger Zone */}
          <section className={styles.dangerCard}>
            <div className={styles.dangerInfo}>
              <div className={styles.dangerTitle}>
                <IconAlertTriangle size={15} />
                <span>Danger Zone</span>
              </div>
              <div className={styles.dangerDesc}>
                Permanently delete this room, its messages, and its settings. This cannot be undone.
              </div>
            </div>
            <Button
              color="red"
              variant="light"
              size="sm"
              fullWidth
              onClick={() => setDeleteConfirm(true)}
              leftSection={<IconTrash size={15} />}
            >
              Delete Room
            </Button>
          </section>
        </aside>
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

      {modalParam === "invite" && !isRoomEnded && (
        <InviteModal
          roomId={room.roomId}
          joiningId={room.joiningId}
          passcode={isRoomEnded ? undefined : (room.currentPasscode || undefined)}
          closeInviteModal={() => setModalParam(null)}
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
        opened={modalParam === "edit" && room.status !== "active"}
        onClose={() => setModalParam(null)}
        onSuccess={() => fetchRoomDetails(true)}
      />
    </div>
  );
};
