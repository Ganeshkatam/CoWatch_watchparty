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
import { getAccessToken } from "../../utils/supabaseClient";
import { authAwareFetch, isCustomAuthEnabled } from "../../utils/authClient";
import {
  ALLOWED_SOURCE_IMAGE_ACCEPT,
  MAX_SOURCE_IMAGE_BYTES,
  isAllowedSourceImageType,
  serverPath,
  uploadRoomCoverViaServer,
} from "../../utils/utils";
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
const FALLBACK_CAPACITY_MAX = 4;
const FALLBACK_DURATION_MAX = 4;

const COVER_PRESETS: CoverPreset[] = [
  {
    id: "cinema",
    name: "Movie Night",
    url: "/presets/cinema.webp",
  },
  {
    id: "cyberpunk",
    name: "Neon City",
    url: "/presets/cyberpunk.webp",
  },
  {
    id: "lofi",
    name: "Chill & Study",
    url: "/presets/lofi.webp",
  },
  {
    id: "cosmic",
    name: "Space Voyage",
    url: "/presets/cosmic.webp",
  },
];

export const Create = () => {
  const { user, platformSettings } = useContext(MetadataContext);
  const roomCreationPaused = platformSettings.maintenanceMode || !platformSettings.allowRoomCreation;
  const openRoomsAllowed = platformSettings.allowPublicRooms;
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
    const randomBytes = new Uint32Array(8);
    window.crypto.getRandomValues(randomBytes);
    let result = "";
    for (let i = 0; i < 8; i++) {
      result += chars.charAt(randomBytes[i] % chars.length);
    }
    return result;
  };
  const [passcode, setPasscode] = useState(generatePasscode());
  const [passcodeError, setPasscodeError] = useState("");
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
        const customAuth = isCustomAuthEnabled();
        const token = customAuth ? undefined : await getAccessToken();
        if (!customAuth && !token) throw new Error("No token available");
        const r = await authAwareFetch(`${serverPath}/roomEntitlements`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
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

  // Clamp form state when entitlement arrives or tightens.
  useEffect(() => {
    if (!entitlement) return;
    if (maxParticipants > entitlement.maxParticipantCapacity) {
      setMaxParticipants(entitlement.maxParticipantCapacity);
    }
    if (durationHours > entitlement.maxRoomDurationHours) {
      setDurationHours(entitlement.maxRoomDurationHours);
    }
    if (isPermanent && entitlement.usagePermanentRooms >= entitlement.maxPermanentRooms) {
      setIsPermanent(false);
    }
  }, [entitlement]);

  useEffect(() => {
    if (roomType === "open") {
      setPasscodeError("");
      return;
    }
    if (passcode.length !== 8) {
      setPasscodeError("Passcode must be strictly 8 characters long.");
      return;
    }
    setPasscodeError("");
  }, [passcode, roomType]);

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
    if (!isAllowedSourceImageType(file.type, file.name)) {
      setCoverError("Only JPG, PNG, WebP, BMP, and TIFF images are allowed.");
      return;
    }
    if (file.size > MAX_SOURCE_IMAGE_BYTES) {
      setCoverError("Room picture must be 10MB or smaller before conversion.");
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
    const isProtected = roomType === "private";
    if (isProtected) {
      if (passcode.length !== 8) {
        setPasscodeError("Passcode must be strictly 8 characters long.");
        return;
      }
      if (passcodeError) {
        setError(passcodeError);
        return;
      }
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
          accessPolicy: isProtected ? "passcode" : "open",
          ...(isProtected ? { passcode } : {}),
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
        const fileToUpload = coverPhotoFile;
        const userId = user.id;
        // Upload & attach the cover asynchronously after SPA navigation so room entry is instant.
        void (async () => {
          try {
            const publicUrl = await uploadRoomCoverViaServer(
              roomName,
              fileToUpload,
              fileToUpload.type,
            );
            if (!publicUrl) {
              console.error("Cover upload failed: missing publicUrl");
              return;
            }
            const token = await getAccessToken();
            await authAwareFetch(`${serverPath}/updateRoomCover`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                uid: userId,
                token,
                roomId: roomName,
                coverPhoto: publicUrl,
              }),
            });
          } catch (err) {
            console.error("Failed to update room cover", err);
          }
        })();
      }

      const finalRoomId = roomName.startsWith("/")
        ? roomName.substring(1)
        : roomName;
      history.push(`/watch/${finalRoomId}`);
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
              <div className={styles.heroCopyStack}>
                <div className={styles.heroEyebrow}>
                  <IconPlayerPlay size={13} />
                  <span>Create Room</span>
                </div>
                <h1 className={styles.pageHeading}>
                  Your room.
                  <span className={styles.pageHeadingAccent}>Your rules.</span>
                </h1>
              </div>

              {/* Cohesive Browser Player + Friends + Popcorn Illustration */}
              <div className={styles.heroIllustration} aria-hidden="true">
                <div className={styles.heroIllustrationGlow} />
                <svg
                  viewBox="0 0 210 172"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className={styles.heroSvg}
                >
                  <defs>
                    <linearGradient id="cwCreateFrame" x1="20" y1="24" x2="176" y2="146" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#ffffff" />
                      <stop offset="100%" stopColor="#ede9fe" />
                    </linearGradient>
                    <linearGradient id="cwCreateScreen" x1="28" y1="48" x2="164" y2="128" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#8b5cf6" />
                      <stop offset="100%" stopColor="#5b21b6" />
                    </linearGradient>
                    <linearGradient id="cwCreatePill" x1="112" y1="10" x2="196" y2="38" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#9333ea" />
                      <stop offset="100%" stopColor="#6366f1" />
                    </linearGradient>
                    <linearGradient id="cwBucket" x1="140" y1="98" x2="190" y2="156" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#ffffff" />
                      <stop offset="100%" stopColor="#ddd6fe" />
                    </linearGradient>
                  </defs>

                  {/* Sparkle lines top-left */}
                  <path d="M18 22L10 14M13 31L4 30M26 14L25 5" stroke="#7c3aed" strokeWidth="2.4" strokeLinecap="round" opacity="0.7" />

                  {/* Browser Window Frame */}
                  <rect x="20" y="24" width="156" height="118" rx="16" fill="url(#cwCreateFrame)" stroke="#c4b5fd" strokeWidth="1.5" />
                  <circle cx="34" cy="36" r="3" fill="#7c3aed" opacity="0.55" />
                  <circle cx="43" cy="36" r="3" fill="#7c3aed" opacity="0.4" />
                  <circle cx="52" cy="36" r="3" fill="#7c3aed" opacity="0.25" />

                  {/* Player Screen */}
                  <rect x="28" y="46" width="140" height="72" rx="10" fill="url(#cwCreateScreen)" />
                  <path
                    d="M90 69.5C90 67.3 92.4 66 94.3 67.1L112.5 78.1C114.3 79.2 114.3 81.8 112.5 82.9L94.3 93.9C92.4 95 90 93.7 90 91.5V69.5Z"
                    fill="#FFFFFF"
                  />

                  {/* Scrubber Bar */}
                  <rect x="34" y="128" width="114" height="5" rx="2.5" fill="#ddd6fe" />
                  <rect x="34" y="128" width="54" height="5" rx="2.5" fill="#7c3aed" />
                  <circle cx="88" cy="130.5" r="4.5" fill="#ffffff" stroke="#7c3aed" strokeWidth="2" />

                  {/* Floating Friends Pill */}
                  <rect x="114" y="10" width="82" height="28" rx="14" fill="url(#cwCreatePill)" />
                  <circle cx="136" cy="21" r="4.2" fill="#ffffff" />
                  <path d="M129 31C129 27.9 132.1 26 136 26C139.9 26 143 27.9 143 31" fill="#ffffff" opacity="0.92" />
                  <circle cx="155" cy="20" r="4.5" fill="#ffffff" />
                  <path d="M147.5 31C147.5 27.6 150.9 25.5 155 25.5C159.1 25.5 162.5 27.6 162.5 31" fill="#ffffff" />
                  <circle cx="174" cy="21" r="4.2" fill="#ffffff" />
                  <path d="M167 31C167 27.9 170.1 26 174 26C177.9 26 181 27.9 181 31" fill="#ffffff" opacity="0.92" />

                  {/* Popcorn Kernels */}
                  <circle cx="150" cy="94" r="7.5" fill="#FEF08A" />
                  <circle cx="162" cy="89" r="8.5" fill="#FDE047" />
                  <circle cx="174" cy="94" r="7.5" fill="#FEF08A" />
                  <circle cx="156" cy="100" r="6.5" fill="#FEF9C3" />
                  <circle cx="168" cy="101" r="6.5" fill="#FDE047" />

                  {/* Popcorn Bucket */}
                  <path
                    d="M142 103H182L175 151C174.5 154.4 171.6 157 168.1 157H155.9C152.4 157 149.5 154.4 149 151L142 103Z"
                    fill="url(#cwBucket)"
                    stroke="#8B5CF6"
                    strokeOpacity="0.3"
                    strokeWidth="1.5"
                  />
                  <path d="M151 103L154.5 157" stroke="#7C3AED" strokeWidth="5.5" strokeLinecap="round" opacity="0.82" />
                  <path d="M162 103V157" stroke="#8B5CF6" strokeWidth="5.5" strokeLinecap="round" opacity="0.58" />
                  <path d="M173 103L169.5 157" stroke="#7C3AED" strokeWidth="5.5" strokeLinecap="round" opacity="0.82" />
                </svg>
              </div>
            </div>

            <p className={styles.pageSubheading}>
              Set up a watch party in seconds, invite your friends, and watch together in sync.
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

                  {openRoomsAllowed && (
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
                          No passcode needed to join.
                        </span>
                      </div>
                    </button>
                  )}
                </div>
              </div>

              {/* 3. Passcode directly under Private */}
              {roomType === "private" ? (
                <div className={styles.passcodeBox}>
                  <div className={styles.passcodeRow}>
                    <div className={`${styles.passcodeField} ${styles.passcodeMonospaceInput}`}>
                      <PasswordInput
                        label="Room passcode"
                        description="8 characters required to join"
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
                  Anyone signed in with the room link can join without a passcode.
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

                    {/* Room Size (Free: 2..4, Premium: up to 25) */}
                    <div className={styles.capacityContainer}>
                      <div className={styles.capacityHeader}>
                        <div>
                          <div className={styles.settingTitleRow}>
                            <Text size="sm" fw={500} c="var(--text-primary)">
                              Room size
                            </Text>
                          </div>
                          <Text size="xs" c="dimmed">
                            How many people can join at once ({DOMAIN_CAPACITY_MIN} to {uiConstraints.capacityMax}).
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
                        disabled={entitlementLoading}
                        aria-label="Room size"
                      />
                      {uiConstraints.isFreePlan && (
                        <div className={styles.premiumGateNote}>
                          <span>
                            Free plan allows up to {uiConstraints.capacityMax} people. Higher limits (up to 25) are coming soon.
                          </span>
                          <Link to="/support" className={styles.upgradeLink}>
                            Request Access via Support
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
                              </div>
                              <span className={styles.settingDescription}>
                                How long this room stays open (1 to {uiConstraints.durationMax} hours).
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
                              disabled={entitlementLoading}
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
                                Free plan allows up to {uiConstraints.durationMax} hours. Higher limits (up to 24 hours) are coming soon.
                              </span>
                              <Link to="/support" className={styles.upgradeLink}>
                                Request Access via Support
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
                              accept={ALLOWED_SOURCE_IMAGE_ACCEPT}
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
              {roomCreationPaused && (
                <Alert color="orange" mb="sm" title={platformSettings.maintenanceMode ? "Maintenance in progress" : "Room creation paused"}>
                  {platformSettings.maintenanceMode
                    ? "New rooms cannot be created while maintenance is underway."
                    : "Room creation is temporarily paused. Please try again later."}
                </Alert>
              )}
              <Button
                type="submit"
                size="md"
                color="violet"
                disabled={loading || entitlement?.enabled === false || roomCreationPaused}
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

