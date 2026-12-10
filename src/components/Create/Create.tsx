import React, { useContext, useState, useEffect, useMemo } from "react";
import { useHistory, Link } from "react-router-dom";
import {
  TextInput,
  PasswordInput,
  Button,
  Switch,
  Alert,
  Loader,
  FileButton,
  Text,
  ActionIcon,
  Tooltip,
  Textarea,
  NumberInput,
  Slider,
} from "@mantine/core";
import {
  IconCirclePlusFilled,
  IconArrowLeft,
  IconRefresh,
  IconPhoto,
  IconCopy,
  IconCheck,
  IconShieldCheck,
  IconSettings,
  IconPlus,
  IconClock,
  IconUsers,
  IconLock,
  IconChevronDown,
  IconWorld,
  IconPlayerPlay,
} from "@tabler/icons-react";
import { createRoom } from "../TopBar/TopBar";
import { supabase, getAccessToken } from "../../utils/supabaseClient";
import { serverPath } from "../../utils/utils";
import { MetadataContext } from "../../MetadataContext";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";
import styles from "./Create.module.css";

interface CoverPreset {
  id: string;
  name: string;
  url: string;
}

interface RoomEntitlement {
  planId: string;
  planDisplayName: string;
  enabled: boolean;
  maxTotalRooms: number;
  maxWatchRooms: number;
  maxPermanentRooms: number;
  // DOMAIN PLATFORM MAX = 500 | FREE PLAN MAX = 10 | CURRENT USER = this field
  maxParticipantCapacity: number;
  // Arbitrary integer 1–720; no discrete set at any layer
  maxRoomDurationHours: number;
  hasOverrides: boolean;
  usageTotalRooms: number;
  usageWatchRooms: number;
  usagePermanentRooms: number;
}

// Conservative UI fallbacks when the entitlement fetch fails.
// These match the free plan ceiling so the form remains usable.
// The server enforces the real limits independently.
const DOMAIN_CAPACITY_MIN = 2;
const FALLBACK_CAPACITY_MAX = 25;
const FALLBACK_DURATION_MAX = 24;

const COVER_PRESETS: CoverPreset[] = [
  {
    id: "cinema",
    name: "Movie Night",
    url: "/presets/cinema.jpg",
  },
  {
    id: "cyberpunk",
    name: "Neon City",
    url: "/presets/cyberpunk.jpg",
  },
  {
    id: "lofi",
    name: "Chill & Study",
    url: "/presets/lofi.jpg",
  },
  {
    id: "cosmic",
    name: "Space Voyage",
    url: "/presets/cosmic.jpg",
  },
];

export const Create = () => {
  const { user } = useContext(MetadataContext);
  const history = useHistory();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useDocumentMetadata({
    title: "Create a Room",
    description:
      "Create a new watch party room to stream movies, YouTube videos, and browse together.",
  });

  // Form states
  const [roomTitle, setRoomTitle] = useState("My Watch Party");
  const [roomDescription, setRoomDescription] = useState("");
  const [showDescription, setShowDescription] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState<number>(FALLBACK_CAPACITY_MAX);

  // Entitlement state — three-state model:
  //   loading=true, data=null     => fetching
  //   loading=false, data={...}   => success
  //   loading=false, data=null, error=true => fetch failed, show warning
  const [entitlement, setEntitlement] = useState<RoomEntitlement | null>(null);
  const [entitlementLoading, setEntitlementLoading] = useState(true);
  const [entitlementError, setEntitlementError] = useState(false);

  const generatePasscode = () => {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let result = "";
    for (let i = 0; i < 8; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  };
  const [passcode, setPasscode] = useState(generatePasscode());
  const [passcodeError, setPasscodeError] = useState("");
  const [, setCheckingPasscode] = useState(false);
  const [showPasscode, setShowPasscode] = useState(true);
  const [copiedPasscode, setCopiedPasscode] = useState(false);

  const [isChatDisabled, setIsChatDisabled] = useState(false);
  const [lock, setLock] = useState(false);
  const [isPermanent, setIsPermanent] = useState(false);
  const [roomType, setRoomType] = useState<"private" | "open">("private");
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(false);
  // Duration is a plain integer (1..maxRoomDurationHours).
  // No discrete option set — the domain accepts any integer in that range.
  const [durationHours, setDurationHours] = useState<number>(FALLBACK_DURATION_MAX);

  // Cover picture states
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const [coverPhotoFile, setCoverPhotoFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string>("");
  const [titleError, setTitleError] = useState<string>("");

  useEffect(() => {
    if (!coverPhotoFile) {
      setCoverPreview(null);
      return;
    }
    const objectUrl = URL.createObjectURL(coverPhotoFile);
    setCoverPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [coverPhotoFile]);

  // Fetch entitlement for the current user on mount and user change.
  // Uses existing getAccessToken + serverPath transport — no direct Supabase client access.
  useEffect(() => {
    if (!user) {
      setEntitlementLoading(false);
      return;
    }
    setEntitlementLoading(true);
    setEntitlementError(false);

    let cancelled = false;
    (async () => {
      try {
        const token = await getAccessToken();
        if (!token) throw new Error("No token available");
        const r = await fetch(`${serverPath}/roomEntitlements`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = (await r.json()) as RoomEntitlement;
        if (!cancelled) setEntitlement(data);
      } catch {
        if (!cancelled) setEntitlementError(true);
      } finally {
        if (!cancelled) setEntitlementLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  // All UI constraints derived from a single memo — no scattered fallback literals.
  // When entitlement === null (loading or failed), totalAvailable is true so the
  // form does not block creation during the fetch. Server remains authoritative.
  const uiConstraints = useMemo(() => {
    const capacityMax = entitlement?.maxParticipantCapacity ?? FALLBACK_CAPACITY_MAX;
    const durationMax = entitlement?.maxRoomDurationHours ?? FALLBACK_DURATION_MAX;

    const totalAvailable =
      entitlement === null ||
      entitlement.usageTotalRooms < entitlement.maxTotalRooms;

    const watchAvailable =
      totalAvailable &&
      (entitlement === null || entitlement.usageWatchRooms < entitlement.maxWatchRooms);

    const permanentAvailable =
      totalAvailable &&
      entitlement !== null &&
      entitlement.usagePermanentRooms < entitlement.maxPermanentRooms;

    const planLabel = entitlement?.planDisplayName
      ? `${entitlement.planDisplayName} plan`
      : "";

    const isFreePlan =
      !entitlementLoading &&
      (entitlement === null || (entitlement.planId === "free" && !entitlement.hasOverrides));

    return {
      capacityMax,
      durationMax,
      totalAvailable,
      watchAvailable,
      permanentAvailable,
      planLabel,
      isFreePlan,
    };
  }, [entitlement, entitlementLoading]);

  // Apply plan limits when entitlement arrives.
  // Free users receive fixed plan limits; Premium users can customize up to their ceiling.
  useEffect(() => {
    if (!entitlement) return;
    if (entitlement.planId === "free" && !entitlement.hasOverrides) {
      setMaxParticipants(entitlement.maxParticipantCapacity);
      setDurationHours(entitlement.maxRoomDurationHours);
    } else {
      if (maxParticipants > entitlement.maxParticipantCapacity) {
        setMaxParticipants(entitlement.maxParticipantCapacity);
      }
      if (durationHours > entitlement.maxRoomDurationHours) {
        setDurationHours(entitlement.maxRoomDurationHours);
      }
    }
    if (isPermanent && entitlement.usagePermanentRooms >= entitlement.maxPermanentRooms) {
      setIsPermanent(false);
    }
  }, [entitlement]);

  useEffect(() => {

    if (passcode.length !== 8) {
      setPasscodeError("Passcode must be strictly 8 characters long.");
      return;
    }
    setPasscodeError("");
    let isCancelled = false;
    const timer = setTimeout(async () => {
      setCheckingPasscode(true);
      try {
        const resp = await fetch(`${serverPath}/checkPasscodeAvailability`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passcode }),
        });
        if (isCancelled) return;
        const data = await resp.json();
        if (data.available === false) {
          setPasscodeError("This passcode is already taken. Each room passcode must be unique.");
        } else {
          setPasscodeError("");
        }
      } catch {
        // network or offline
      } finally {
        if (!isCancelled) setCheckingPasscode(false);
      }
    }, 200);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [passcode]);

  const handleSelectPreset = (presetId: string) => {
    if (selectedPreset === presetId) {
      setSelectedPreset(null);
    } else {
      setSelectedPreset(presetId);
      setCoverPhotoFile(null);
      setCoverPreview(null);
      setCoverError("");
    }
  };

  const handleCoverPhotoChange = (file: File | null) => {
    if (!file) {
      setCoverPhotoFile(null);
      setCoverPreview(null);
      setCoverError("");
      return;
    }
    if (file.size >= 1 * 1024 * 1024) {
      setCoverError("Room picture must be less than 1MB.");
      return;
    }
    setCoverError("");
    setSelectedPreset(null);
    setCoverPhotoFile(file);
  };

  const handleClearAvatar = () => {
    setCoverPhotoFile(null);
    setCoverPreview(null);
    setSelectedPreset(null);
    setCoverError("");
  };

  const handleRegeneratePasscode = () => {
    setPasscode(generatePasscode());
    setPasscodeError("");
  };

  const handleCopyPasscode = () => {
    if (!passcode) return;
    navigator.clipboard.writeText(passcode);
    setCopiedPasscode(true);
    setTimeout(() => setCopiedPasscode(false), 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setError("An account is required to create a room. If you do not have an account, kindly create an account to get started.");
      return;
    }
    if (!roomTitle.trim()) {
      setTitleError("Room title is required.");
      return;
    }
    if (passcode.length !== 8) {
      setPasscodeError("Passcode must be strictly 8 characters long.");
      return;
    }
    if (passcodeError) {
      setError(passcodeError);
      return;
    }
    setLoading(true);
    setError("");

    try {
      const selectedPresetUrl =
        !coverPhotoFile && selectedPreset
          ? COVER_PRESETS.find((p) => p.id === selectedPreset)?.url
          : undefined;

      const roomName = await createRoom(
        user,
        false,
        new URLSearchParams(window.location.search).get("video") ?? "",
        {
          roomTitle: roomTitle.trim(),
          roomDescription: roomDescription || undefined,
          coverPhoto: selectedPresetUrl,
          passcode: passcode || undefined,
          isPermanent,
          durationHours: isPermanent ? undefined : durationHours,
          isChatDisabled,
          lock,
          maxParticipants,
          noRedirect: true,
        }
      );

      if (!roomName) {
        throw new Error("Room creation did not return a valid room name.");
      }

      if (coverPhotoFile && user) {
        if (coverPhotoFile.size >= 1 * 1024 * 1024) {
          setError("Room picture must be less than 1MB.");
          setLoading(false);
          return;
        } else {
          const fileExt = coverPhotoFile.name.split(".").pop();
          const safeRoomId = roomName.startsWith("/")
            ? roomName.substring(1)
            : roomName;
          const filePath = `${user.id}/${safeRoomId}/cover.${fileExt}`;
          const { error: uploadError } = await supabase.storage
            .from("room_covers")
            .upload(filePath, coverPhotoFile);

          if (!uploadError) {
            const { data: publicUrlData } = supabase.storage
              .from("room_covers")
              .getPublicUrl(filePath);
            const token = await getAccessToken();
            await fetch(`${serverPath}/updateRoomCover`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                uid: user.id,
                token,
                roomId: roomName,
                coverPhoto: publicUrlData.publicUrl,
              }),
            }).catch((err) =>
              console.error("Failed to update room cover", err)
            );
          } else {
            console.error("Cover upload failed", uploadError);
          }
        }
      }

      const finalRoomId = roomName.startsWith("/")
        ? roomName.substring(1)
        : roomName;
      window.location.assign(`/watch/${finalRoomId}`);
    } catch (err: any) {
      console.error("Room creation error:", err);
      let msg = "Failed to create room.";
      if (typeof err === "string") {
        msg = err;
      } else if (typeof err?.message === "string" && err.message !== "[object Object]") {
        msg = err.message;
      } else if (err?.error) {
        if (typeof err.error === "string") {
          msg = err.error;
        } else if (typeof err.error === "object") {
          msg = err.error.message || err.error.code || JSON.stringify(err.error);
        }
      }
      setError(msg);
      if (msg.toLowerCase().includes("passcode") || msg.toLowerCase().includes("taken")) {
        setPasscodeError(msg);
      }
      setLoading(false);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        {/* Breadcrumb navigation */}
        <nav className={styles.breadcrumb} aria-label="Breadcrumb">
          <Link to="/" className={styles.breadcrumbLink}>
            <IconArrowLeft size={14} />
            <span>Home</span>
          </Link>
          <span className={styles.breadcrumbSeparator}>/</span>
          <span className={styles.breadcrumbCurrent}>Create Room</span>
        </nav>

        {!user && (
          <Alert
            color="violet"
            mb="sm"
            title="Account Required"
            styles={{
              root: {
                border: "1px solid var(--border-subtle)",
                background: "var(--color-violet-light, rgba(139, 92, 246, 0.08))",
              },
            }}
          >
            <Text size="sm">
              An account is required to create and host watch party rooms. If you do not have an account, kindly create an account to get started.
            </Text>
            <div style={{ marginTop: "12px", display: "flex", gap: "10px", flexWrap: "wrap" }}>
              <Button
                component={Link}
                to="/signup?redirect=%2Fcreate"
                size="xs"
                variant="filled"
                color="violet"
              >
                Create an account
              </Button>
              <Button
                component={Link}
                to="/login?redirect=%2Fcreate"
                size="xs"
                variant="light"
                color="violet"
              >
                Sign in
              </Button>
            </div>
          </Alert>
        )}

        {error && (
          <Alert color="red" mb="sm" title="Unable to create room">
            <div>{error}</div>
            {error.includes("create an account") && (
              <div style={{ marginTop: "10px" }}>
                <Button
                  component={Link}
                  to="/signup?redirect=%2Fcreate"
                  size="xs"
                  variant="filled"
                  color="violet"
                >
                  Create an account
                </Button>
              </div>
            )}
            {(error.toLowerCase().includes("limit") || error.toLowerCase().includes("permanent")) && (
              <div style={{ marginTop: "10px", display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                <Button
                  component={Link}
                  to="/myrooms"
                  size="xs"
                  variant="filled"
                  color="violet"
                >
                  Manage My Rooms
                </Button>
                {isPermanent && (
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      setIsPermanent(false);
                      setError("");
                    }}
                  >
                    Switch to Temporary Room
                  </Button>
                )}
              </div>
            )}
          </Alert>
        )}

        {entitlement?.enabled === false && (
          <Alert color="red" variant="light" mb="sm" id="entitlement-plan-disabled-alert">
            Room creation is not available on your current plan.
          </Alert>
        )}

        {entitlementError && (
          <Alert color="yellow" variant="light" mb="sm" id="entitlement-fetch-error-alert">
            Plan limits could not be loaded. Showing default limits. The server will enforce your actual plan limits.
          </Alert>
        )}

        {/* Split Two-Column Layout: Left Intro + Right Configuration Card */}
        <div className={styles.splitLayout}>
          {/* Left Column: Open Cinematic Hero */}
          <aside className={styles.introColumn} aria-label="Create room overview">
            <div className={styles.heroHeaderRow}>
              <h1 className={styles.pageHeading}>
                Create a
                <span className={styles.pageHeadingAccent}>Watch Party</span>
              </h1>

              {/* Cohesive Play + Popcorn Illustration */}
              <div className={styles.heroIllustration} aria-hidden="true">
                <div className={styles.heroIllustrationGlow} />
                <svg
                  viewBox="0 0 180 156"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className={styles.heroSvg}
                >
                  <defs>
                    <linearGradient id="cwPlayBack" x1="20" y1="16" x2="120" y2="112" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#c4b5fd" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.18" />
                    </linearGradient>
                    <linearGradient id="cwPlayFront" x1="36" y1="20" x2="136" y2="108" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#a78bfa" />
                      <stop offset="55%" stopColor="#7c3aed" />
                      <stop offset="100%" stopColor="#5b21b6" />
                    </linearGradient>
                    <linearGradient id="cwBucket" x1="108" y1="86" x2="162" y2="144" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#f5f3ff" />
                      <stop offset="100%" stopColor="#ddd6fe" />
                    </linearGradient>
                  </defs>

                  {/* Layered translucent play backdrop */}
                  <rect
                    x="18"
                    y="14"
                    width="96"
                    height="92"
                    rx="24"
                    transform="rotate(-10 66 60)"
                    fill="url(#cwPlayBack)"
                  />

                  {/* Main floating purple play card */}
                  <rect
                    x="38"
                    y="20"
                    width="92"
                    height="88"
                    rx="22"
                    transform="rotate(-4 84 64)"
                    fill="url(#cwPlayFront)"
                  />
                  <path
                    d="M76 50.5C76 48.2 78.5 46.8 80.5 48L102 60.5C104 61.7 104 64.6 102 65.8L80.5 78.3C78.5 79.5 76 78.1 76 75.8V50.5Z"
                    fill="#FFFFFF"
                  />

                  {/* Popcorn kernels */}
                  <circle cx="123" cy="83" r="8" fill="#FEF08A" />
                  <circle cx="134" cy="79" r="9" fill="#FDE047" />
                  <circle cx="145" cy="84" r="8" fill="#FEF08A" />
                  <circle cx="129" cy="89" r="7" fill="#FEF9C3" />
                  <circle cx="140" cy="90" r="7" fill="#FDE047" />
                  <circle cx="155" cy="64" r="4" fill="#FDE047" opacity="0.85" />
                  <circle cx="164" cy="74" r="3" fill="#FEF08A" opacity="0.75" />

                  {/* Popcorn bucket */}
                  <path
                    d="M112 91H156L149 139C148.5 142.4 145.6 145 142.1 145H125.9C122.4 145 119.5 142.4 119 139L112 91Z"
                    fill="url(#cwBucket)"
                    stroke="#8B5CF6"
                    strokeOpacity="0.25"
                    strokeWidth="1.5"
                  />
                  <path d="M121 91L125 145" stroke="#7C3AED" strokeWidth="6" strokeLinecap="round" opacity="0.78" />
                  <path d="M134 91V145" stroke="#8B5CF6" strokeWidth="6" strokeLinecap="round" opacity="0.55" />
                  <path d="M147 91L143 145" stroke="#7C3AED" strokeWidth="6" strokeLinecap="round" opacity="0.78" />
                </svg>
              </div>
            </div>

            <p className={styles.pageSubheading}>
              Start a room in seconds, invite your friends, and watch together in sync.
            </p>

            <div className={styles.highlightsList}>
              <div className={styles.highlightItem}>
                <div className={`${styles.highlightIcon} ${styles.highlightIconLime}`} aria-hidden="true">
                  <IconPlayerPlay size={17} />
                </div>
                <div className={styles.highlightText}>
                  <span className={styles.highlightTitle}>Watch in Sync</span>
                  <span className={styles.highlightDesc}>
                    Everyone&apos;s video stays on the same moment automatically.
                  </span>
                </div>
              </div>

              <div className={styles.highlightItem}>
                <div className={styles.highlightIcon} aria-hidden="true">
                  <IconShieldCheck size={17} />
                </div>
                <div className={styles.highlightText}>
                  <span className={styles.highlightTitle}>Private or Open</span>
                  <span className={styles.highlightDesc}>
                    Protect your room with a passcode or keep entry simple.
                  </span>
                </div>
              </div>

              <div className={styles.highlightItem}>
                <div className={styles.highlightIcon} aria-hidden="true">
                  <IconUsers size={17} />
                </div>
                <div className={styles.highlightText}>
                  <span className={styles.highlightTitle}>Chat &amp; Controls</span>
                  <span className={styles.highlightDesc}>
                    Choose who can join, chat, or control the video.
                  </span>
                </div>
              </div>
            </div>
          </aside>

          {/* Right Column: Room Setup Card */}
          <form onSubmit={handleSubmit} id="create-room-form" className={styles.formCard}>
            <div className={styles.cardHeader}>
              <div className={styles.cardIconBadge}>
                <IconSettings size={18} />
              </div>
              <div className={styles.cardHeaderMeta}>
                <span className={styles.cardTitle}>Room Setup</span>
                <span className={styles.cardSubtitle}>
                  Name your room, pick who can join, and adjust extra settings.
                </span>
              </div>
            </div>

            <div className={styles.fieldsStack}>
              {/* 1. Room Name */}
              <TextInput
                label="Room name"
                required
                withAsterisk
                placeholder="e.g. Friday Movie Night"
                value={roomTitle}
                error={titleError || undefined}
                onChange={(e) => {
                  setRoomTitle(e.target.value);
                  if (titleError) setTitleError("");
                }}
                maxLength={50}
                size="md"
              />

              {/* 2. Room Type: Private / Open */}
              <div className={styles.roomTypeGroup}>
                <span id="room-type-label" className={styles.fieldLabel}>
                  Room type
                </span>
                <div
                  className={styles.roomTypeToggle}
                  role="radiogroup"
                  aria-labelledby="room-type-label"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={roomType === "private"}
                    className={`${styles.roomTypeOption} ${
                      roomType === "private" ? styles.roomTypeOptionActive : ""
                    }`}
                    onClick={() => setRoomType("private")}
                  >
                    <IconLock size={17} className={styles.roomTypeIcon} aria-hidden="true" />
                    <div className={styles.roomTypeMeta}>
                      <span className={styles.roomTypeTitle}>Private</span>
                      <span className={styles.roomTypeDesc}>
                        Require an 8-character passcode to join.
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={roomType === "open"}
                    className={`${styles.roomTypeOption} ${
                      roomType === "open" ? styles.roomTypeOptionActive : ""
                    }`}
                    onClick={() => setRoomType("open")}
                  >
                    <IconWorld size={17} className={styles.roomTypeIcon} aria-hidden="true" />
                    <div className={styles.roomTypeMeta}>
                      <span className={styles.roomTypeTitle}>Open</span>
                      <span className={styles.roomTypeDesc}>
                        Skip setting up a passcode for now.
                      </span>
                    </div>
                  </button>
                </div>
              </div>

              {/* 3. Passcode directly under Private */}
              {roomType === "private" ? (
                <div className={styles.passcodeBox}>
                  <div className={styles.passcodeRow}>
                    <div className={`${styles.passcodeField} ${styles.passcodeMonospaceInput}`}>
                      <PasswordInput
                        label="Room passcode"
                        description="8 characters, unique for your room"
                        placeholder="8-character passcode"
                        value={passcode}
                        required
                        withAsterisk
                        minLength={8}
                        maxLength={8}
                        error={passcodeError || undefined}
                        onChange={(e) => {
                          setPasscode(e.target.value.slice(0, 8));
                          if (error) setError("");
                        }}
                        size="md"
                        visible={showPasscode}
                        onVisibilityChange={setShowPasscode}
                      />
                    </div>
                    <div className={styles.passcodeControls}>
                      <Tooltip label={copiedPasscode ? "Copied!" : "Copy passcode"}>
                        <ActionIcon
                          size={38}
                          variant="default"
                          onClick={handleCopyPasscode}
                          aria-label="Copy passcode"
                        >
                          {copiedPasscode ? (
                            <IconCheck size={16} color="var(--mantine-color-teal-5)" />
                          ) : (
                            <IconCopy size={16} />
                          )}
                        </ActionIcon>
                      </Tooltip>
                      <Button
                        type="button"
                        variant="default"
                        onClick={handleRegeneratePasscode}
                        leftSection={<IconRefresh size={15} />}
                        className={styles.regenerateButton}
                        title="Make a new random passcode"
                      >
                        New passcode
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className={styles.openRoomHint}>
                  Passcode setup is hidden. A passcode is still created automatically and can be viewed in My Rooms.
                </div>
              )}

              {/* 4. More Options (Existing optional settings) */}
              <div className={styles.moreOptionsSection}>
                <button
                  type="button"
                  className={styles.moreOptionsTrigger}
                  aria-expanded={moreOptionsOpen}
                  aria-controls="create-more-options-panel"
                  onClick={() => setMoreOptionsOpen((prev) => !prev)}
                >
                  <span className={styles.moreOptionsTriggerLeft}>
                    <IconSettings size={16} aria-hidden="true" />
                    <span>More Options</span>
                  </span>
                  <IconChevronDown
                    size={16}
                    className={`${styles.moreOptionsChevron} ${
                      moreOptionsOpen ? styles.moreOptionsChevronOpen : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {moreOptionsOpen && (
                  <div id="create-more-options-panel" className={styles.moreOptionsBody}>
                    {!showDescription && !roomDescription ? (
                      <div className={styles.addDescriptionRow}>
                        <button
                          type="button"
                          className={styles.addDescriptionBtn}
                          onClick={() => setShowDescription(true)}
                        >
                          <IconPlus size={14} />
                          <span>Add room description (optional)</span>
                        </button>
                      </div>
                    ) : (
                      <div className={styles.descriptionContainer}>
                        <div className={styles.descriptionHeader}>
                          <Text size="sm" fw={500} c="var(--text-primary)">
                            Description
                          </Text>
                          <button
                            type="button"
                            className={styles.removeDescriptionBtn}
                            onClick={() => {
                              setRoomDescription("");
                              setShowDescription(false);
                            }}
                          >
                            Remove
                          </button>
                        </div>
                        <Textarea
                          placeholder="e.g. Watching movies, videos, and music together"
                          value={roomDescription}
                          onChange={(e) => setRoomDescription(e.target.value)}
                          maxLength={500}
                          size="md"
                          minRows={2}
                          maxRows={4}
                          autosize
                          autoFocus
                        />
                      </div>
                    )}

                    {/* Room Size (Premium-gated for Free plan) */}
                    <div className={styles.capacityContainer}>
                      <div className={styles.capacityHeader}>
                        <div>
                          <div className={styles.settingTitleRow}>
                            <Text size="sm" fw={500} c="var(--text-primary)">
                              Room size
                            </Text>
                            {uiConstraints.isFreePlan && (
                              <span className={styles.proBadge}>
                                <IconLock size={11} aria-hidden="true" />
                                <span>PRO</span>
                              </span>
                            )}
                          </div>
                          <Text size="xs" c="dimmed">
                            {uiConstraints.isFreePlan
                              ? `Free plan includes up to ${uiConstraints.capacityMax} people.`
                              : `How many people can join at once (${DOMAIN_CAPACITY_MIN} to ${uiConstraints.capacityMax}).`}
                          </Text>
                        </div>
                        <span className={styles.capacityValueBadge}>
                          {maxParticipants} {maxParticipants === 1 ? "person" : "people"}
                        </span>
                      </div>
                      <Slider
                        value={maxParticipants}
                        onChange={setMaxParticipants}
                        min={DOMAIN_CAPACITY_MIN}
                        max={uiConstraints.capacityMax}
                        step={1}
                        marks={[
                          { value: DOMAIN_CAPACITY_MIN, label: String(DOMAIN_CAPACITY_MIN) },
                          ...(uiConstraints.capacityMax > 5
                            ? [{ value: Math.round(uiConstraints.capacityMax / 2), label: String(Math.round(uiConstraints.capacityMax / 2)) }]
                            : []),
                          { value: uiConstraints.capacityMax, label: `${uiConstraints.capacityMax} (Max)` },
                        ]}
                        color="violet"
                        size="md"
                        mb="xs"
                        disabled={entitlementLoading || uiConstraints.isFreePlan}
                        aria-label="Room size"
                      />
                      {uiConstraints.isFreePlan && (
                        <div className={styles.premiumGateNote}>
                          <span>
                            Free plan limit: fixed at {uiConstraints.capacityMax} people. Premium unlocks larger rooms up to 100.
                          </span>
                          <Link to="/support" className={styles.upgradeLink}>
                            Upgrade to Premium
                          </Link>
                        </div>
                      )}
                    </div>

                    <div className={styles.togglesList}>
                      <div className={styles.settingCard}>
                        <div className={styles.settingMeta}>
                          <span className={styles.settingLabel}>Keep room permanent</span>
                          <span className={styles.settingDescription}>
                            Keep this room open without a time limit.
                          </span>
                        </div>
                        <Tooltip
                          label="Your plan has no remaining permanent room slots."
                          disabled={uiConstraints.permanentAvailable}
                        >
                          <Switch
                            checked={isPermanent}
                            onChange={(e) => {
                              setIsPermanent(e.currentTarget.checked);
                              if (error.toLowerCase().includes("permanent")) {
                                setError("");
                              }
                            }}
                            disabled={!uiConstraints.permanentAvailable}
                            size="md"
                            color="violet"
                            withThumbIndicator={false}
                            aria-label="Keep room permanent"
                          />
                        </Tooltip>
                      </div>

                      {!isPermanent && (
                        <div className={styles.settingCardColumn}>
                          <div className={styles.settingCardTop}>
                            <div className={styles.settingMeta}>
                              <div className={styles.settingTitleRow}>
                                <span className={styles.settingLabel}>Room duration</span>
                                {uiConstraints.isFreePlan && (
                                  <span className={styles.proBadge}>
                                    <IconLock size={11} aria-hidden="true" />
                                    <span>PRO</span>
                                  </span>
                                )}
                              </div>
                              <span className={styles.settingDescription}>
                                {uiConstraints.isFreePlan
                                  ? `Free plan rooms stay open for ${uiConstraints.durationMax} hours.`
                                  : `How long this room stays open (1 to ${uiConstraints.durationMax} hours).`}
                              </span>
                            </div>
                            <NumberInput
                              value={durationHours}
                              onChange={(val) => setDurationHours(typeof val === "number" && val >= 1 ? val : 1)}
                              min={1}
                              max={uiConstraints.durationMax}
                              allowDecimal={false}
                              clampBehavior="strict"
                              leftSection={<IconClock size={16} />}
                              suffix=" hours"
                              size="sm"
                              disabled={entitlementLoading || uiConstraints.isFreePlan}
                              styles={{
                                root: { minWidth: 160, maxWidth: 200 },
                                input: { fontWeight: 500 },
                              }}
                              aria-label="Room duration in hours"
                            />
                          </div>
                          {uiConstraints.isFreePlan && (
                            <div className={styles.premiumGateNote}>
                              <span>
                                Free plan limit: fixed {uiConstraints.durationMax}-hour duration. Premium unlocks custom durations up to 72 hours.
                              </span>
                              <Link to="/support" className={styles.upgradeLink}>
                                Upgrade to Premium
                              </Link>
                            </div>
                          )}
                        </div>
                      )}

                      <div className={styles.settingCard}>
                        <div className={styles.settingMeta}>
                          <span className={styles.settingLabel}>Only host can control video</span>
                          <span className={styles.settingDescription}>
                            Only you can play, pause, skip, or change the video.
                          </span>
                        </div>
                        <Switch
                          checked={lock}
                          onChange={(e) => setLock(e.currentTarget.checked)}
                          size="md"
                          color="violet"
                          withThumbIndicator={false}
                          aria-label="Lock video controls"
                        />
                      </div>

                      <div className={styles.settingCard}>
                        <div className={styles.settingMeta}>
                          <span className={styles.settingLabel}>Turn off chat</span>
                          <span className={styles.settingDescription}>
                            Hide the chat box for everyone in the room.
                          </span>
                        </div>
                        <Switch
                          checked={isChatDisabled}
                          onChange={(e) => setIsChatDisabled(e.currentTarget.checked)}
                          size="md"
                          color="violet"
                          withThumbIndicator={false}
                          aria-label="Turn off chat"
                        />
                      </div>
                    </div>

                    {/* Cover Presets & Custom Upload */}
                    <div>
                      <Text size="sm" fw={500} mb={8} c="var(--text-primary)">
                        Cover Presets
                      </Text>
                      <div className={styles.presetsGrid}>
                        {COVER_PRESETS.map((preset) => {
                          const isSelected = selectedPreset === preset.id && !coverPhotoFile;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => handleSelectPreset(preset.id)}
                              className={`${styles.presetTile} ${
                                isSelected ? styles.presetTileActive : ""
                              }`}
                              aria-label={`Select ${preset.name} cover preset`}
                            >
                              <div
                                className={styles.presetBanner}
                                style={{ backgroundImage: `url(${preset.url})` }}
                              />
                              <div className={styles.presetLabelRow}>
                                <span>{preset.name}</span>
                                {isSelected && (
                                  <IconCheck size={14} color="var(--color-violet, #8b5cf6)" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className={styles.coverContainer}>
                      <Text size="sm" fw={500} c="var(--text-primary)">
                        Custom Picture (optional)
                      </Text>
                      <div className={styles.coverHeaderRow}>
                        <div className={styles.coverPreview}>
                          {coverPreview ? (
                            <img
                              src={coverPreview}
                              alt="Cover preview"
                              className={styles.coverImg}
                            />
                          ) : (
                            <div className={styles.coverPlaceholder}>
                              <IconPhoto size={20} />
                              <span>Custom file</span>
                            </div>
                          )}
                        </div>
                        <div className={styles.coverMeta}>
                          <div className={styles.coverButtonRow}>
                            <FileButton
                              onChange={handleCoverPhotoChange}
                              accept="image/jpeg,image/png,image/webp"
                            >
                              {(props) => (
                                <Button
                                  {...props}
                                  variant="default"
                                  size="sm"
                                  leftSection={<IconPhoto size={16} />}
                                  className={styles.uploadBtn}
                                >
                                  {coverPhotoFile ? "Change picture" : "Upload picture"}
                                </Button>
                              )}
                            </FileButton>
                            {(coverPhotoFile || selectedPreset) && (
                              <Button
                                variant="subtle"
                                color="red"
                                size="sm"
                                onClick={handleClearAvatar}
                                className={styles.removeCoverBtn}
                              >
                                Clear
                              </Button>
                            )}
                          </div>
                          {coverError ? (
                            <Text size="xs" c="red" fw={500}>
                              {coverError}
                            </Text>
                          ) : (
                            <Text size="xs" c="dimmed">
                              {coverPhotoFile
                                ? coverPhotoFile.name
                                : "Recommended: JPG, PNG, or WebP (less than 1MB)"}
                            </Text>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Primary Create Room Action */}
            <div className={styles.cardFooter}>
              <Button
                type="button"
                variant="default"
                size="md"
                onClick={() => history.goBack()}
                disabled={loading}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="md"
                color="violet"
                disabled={loading || entitlement?.enabled === false}
                loading={loading}
                leftSection={
                  loading ? (
                    <Loader size={18} color="white" />
                  ) : (
                    <IconCirclePlusFilled size={18} />
                  )
                }
                className={styles.submitButton}
              >
                Create Room
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

