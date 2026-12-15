import React, { useContext, useEffect, useMemo, useState, useRef, useCallback } from "react";
import { useHistory, useParams, Link, useLocation } from "react-router-dom";
import {
  Button,
  Text,
  TextInput,
  PasswordInput,
  Badge,
  Avatar,
  Loader,
  Center,
  ActionIcon,
  Tooltip,
} from "@mantine/core";
import {
  IconArrowRight,
  IconUsers,
  IconLink,
  IconAlertCircle,
  IconLock,
  IconVideo,
  IconPlayerPlay,
  IconLogin,
  IconUser,
  IconMail,
  IconClipboard,
  IconX,
  IconClock,
  IconHash,
  IconMessageCircle,
  IconRefresh,
  IconPlus,
} from "@tabler/icons-react";
import { MetadataContext } from "../../MetadataContext";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";
import { safeGetSession, getCachedSupabaseToken } from "../../utils/supabaseClient";
import { serverPath, getOrCreateSessionId, apiFetch } from "../../utils/utils";
import type { RoomSummary, ListRoomsResult } from "../MyRooms/MyRooms";
import { parseJoinRoute, normalizeRoomId } from "../../utils/notificationAction";
import { WaitingForHost } from "../App/WaitingForHost";
import { MediaPreflight, type PreflightPreferences } from "../Preflight/MediaPreflight";
import { saveAdmissionSession, fingerprintToken, restoreAdmissionSession } from "../../utils/roomAdmissionSession";
import styles from "./Join.module.css";

interface JoinRouteParams {
  roomId?: string;
  token?: string;
}

interface RoomInfo {
  id?: string;
  joiningId?: string;
  roomId: string;
  roomTitle: string;
  roomDescription?: string;
  coverPhoto?: string | null;
  status: "active" | "inactive" | "expired" | string;
  accessPolicy?: "open" | "passcode";
  requiresPasscode: boolean;
  participantsLocked?: boolean;
  maxParticipants?: number;
  isOwner: boolean;
  isHost: boolean;
  isHostPresent?: boolean;
  hostName?: string;
}

type AdmissionStage =
  | "validating"
  | "invitation_preview"
  | "passcode"
  | "preflight"
  | "waiting"
  | "ready"
  | "error";

export const Join: React.FC = () => {
  const history = useHistory();
  const location = useLocation();
  const { roomId: routeRoomId, token: routeToken } = useParams<JoinRouteParams>();
  const { user } = useContext(MetadataContext);

  const [resolvedRoomId, setResolvedRoomId] = useState("");
  const queryInvitationId = useMemo(() => {
    return new URLSearchParams(location.search).get("invitationId")?.trim() || "";
  }, [location.search]);

  const cleanRouteRoomId = useMemo(
    () => (routeRoomId ? normalizeRoomId(routeRoomId) : ""),
    [routeRoomId]
  );

  const effectiveRoomId = resolvedRoomId || cleanRouteRoomId;

  // Generic room ID input for /join without route params
  const [inputRoomId, setInputRoomId] = useState("");
  const [activeTab, setActiveTab] = useState<"code" | "invite">("code");
  const [heroImgError, setHeroImgError] = useState(false);
  const [recentRooms, setRecentRooms] = useState<RoomSummary[]>([]);
  const codeTabRef = useRef<HTMLButtonElement | null>(null);
  const inviteTabRef = useRef<HTMLButtonElement | null>(null);

  // Manual passcode state for /join/:roomId admission (explicit form entry only)
  const [passcode, setPasscode] = useState("");

  const [stage, setStage] = useState<AdmissionStage>("validating");
  const [roomInfo, setRoomInfo] = useState<RoomInfo | null>(null);
  const [roomError, setRoomError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [formError, setFormError] = useState("");

  // Stable client session ID across admission lifecycle
  const sessionIdRef = useRef<string>(getOrCreateSessionId());
  // Server-issued admission token
  const admissionTokenRef = useRef<string>("");
  // Media device preferences captured from preflight
  const preferencesRef = useRef<PreflightPreferences | null>(null);
  // Single-flight guard against concurrent transitions
  const transitioningRef = useRef<boolean>(false);

  useDocumentMetadata({
    title: roomInfo?.roomTitle
      ? `Join ${roomInfo.roomTitle} | CoWatch`
      : "Join a Watch Party | CoWatch",
    description: "Join a CoWatch synchronized watch party.",
  });

  const navigateToWatch = useCallback((targetRoomIdOverride?: string) => {
    if (transitioningRef.current && stage === "ready") return;
    const targetRoomId = targetRoomIdOverride || roomInfo?.id || resolvedRoomId || cleanRouteRoomId;
    if (!targetRoomId) return;

    transitioningRef.current = true;
    setStage("ready");

    const prefs = preferencesRef.current;
    const navFp = fingerprintToken(admissionTokenRef.current);
    console.log(
      `[ADMISSION_TRACE:C] Navigating to watch: room=${targetRoomId} hasHistoryToken=${Boolean(admissionTokenRef.current)} session=${sessionIdRef.current} tokenFp=${navFp}`
    );
    history.push(`/watch/${encodeURIComponent(targetRoomId)}`, {
      admissionToken: admissionTokenRef.current,
      sessionId: sessionIdRef.current,
      initialCameraOn: prefs?.initialCameraOn ?? false,
      initialMicOn: prefs?.initialMicOn ?? false,
      cameraDeviceId: prefs?.cameraDeviceId,
      micDeviceId: prefs?.micDeviceId,
      speakerDeviceId: prefs?.speakerDeviceId,
    });
  }, [cleanRouteRoomId, resolvedRoomId, roomInfo?.id, history, stage]);

  const completeAdmission = useCallback(
    (targetRoomIdOverride?: string, statusOverride?: string) => {
      const effectiveStatus = statusOverride ?? roomInfo?.status;
      if (effectiveStatus === "active") {
        navigateToWatch(targetRoomIdOverride);
      } else {
        setStage("waiting");
      }
    },
    [roomInfo?.status, navigateToWatch]
  );

  // Invitation admission flow: /invite/:token
  // Preview must NEVER consume the invitation.
  useEffect(() => {
    if (!routeToken) return;

    let isCancelled = false;
    setStage("validating");
    setRoomError("");
    setFormError("");
    transitioningRef.current = false;

    const resolvePreview = async () => {
      try {
        const previewRes = await fetch(
          `${serverPath}/api/invitations/${encodeURIComponent(routeToken)}`
        );
        if (isCancelled) return;

        if (!previewRes.ok) {
          const previewErr = await previewRes.json().catch(() => ({}));
          setRoomError(
            previewErr.error ||
              "This invitation is invalid, expired, or has been revoked."
          );
          setStage("error");
          return;
        }

        const previewData = await previewRes.json();
        if (isCancelled) return;

        setResolvedRoomId(previewData.roomId);
        setRoomInfo({
          roomId: previewData.roomId,
          roomTitle: previewData.roomTitle,
          status: previewData.status,
          requiresPasscode: false,
          isOwner: false,
          isHost: false,
          hostName: previewData.inviterName,
        });
        setStage("invitation_preview");
      } catch {
        if (!isCancelled) {
          setRoomError("Network error while loading invitation.");
          setStage("error");
        }
      }
    };

    resolvePreview();

    return () => {
      isCancelled = true;
    };
  }, [routeToken]);

  // Targeted notification admission flow: /invite?invitationId=...
  // Preview must NEVER consume the invitation.
  useEffect(() => {
    if (routeToken || !queryInvitationId) return;

    let isCancelled = false;
    setStage("validating");
    setRoomError("");
    setFormError("");
    transitioningRef.current = false;

    const resolvePreviewTarget = async () => {
      try {
        const session = await safeGetSession(1000);
        const token = session?.data?.session?.access_token;
        const uid = session?.data?.session?.user?.id;

        const headers: Record<string, string> = {};
        if (token) headers["Authorization"] = `Bearer ${token}`;

        const previewRes = await fetch(
          `${serverPath}/api/invitations/by-id/${encodeURIComponent(queryInvitationId)}`,
          { headers }
        );
        if (isCancelled) return;

        if (!previewRes.ok) {
          const previewErr = await previewRes.json().catch(() => ({}));
          setRoomError(previewErr.error || "Invitation not found or has expired.");
          setStage("error");
          return;
        }

        const previewData = await previewRes.json();
        if (isCancelled) return;

        setResolvedRoomId(previewData.roomId);
        setRoomInfo({
          roomId: previewData.roomId,
          roomTitle: previewData.roomTitle,
          status: previewData.status,
          requiresPasscode: false,
          isOwner: false,
          isHost: false,
          hostName: previewData.inviterName,
        });
        setStage("invitation_preview");
      } catch {
        if (!isCancelled) {
          setRoomError("Network error while loading invitation.");
          setStage("error");
        }
      }
    };

    resolvePreviewTarget();

    return () => {
      isCancelled = true;
    };
  }, [routeToken, queryInvitationId]);

  // Handle explicit user acceptance of invitation
  const handleAcceptInvitation = async () => {
    setFormError("");
    const currentPath = `${location.pathname}${location.search}`;

    if (user === undefined) return;
    if (!user) {
      history.push(`/login?redirect=${encodeURIComponent(currentPath)}`);
      return;
    }
    if (user.email_confirmed_at == null) {
      history.push(`/verify-email?next=${encodeURIComponent(currentPath)}`);
      return;
    }

    setVerifying(true);
    try {
      const session = await safeGetSession(1000);
      const token = session?.data?.session?.access_token;
      const uid = session?.data?.session?.user?.id;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      let acceptRes: Response;
      if (routeToken) {
        acceptRes = await fetch(
          `${serverPath}/api/invitations/${encodeURIComponent(routeToken)}/accept`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              sessionId: sessionIdRef.current,
            }),
          }
        );
      } else if (queryInvitationId) {
        acceptRes = await fetch(
          `${serverPath}/api/invitations/accept-target`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              invitationId: queryInvitationId,
              sessionId: sessionIdRef.current,
            }),
          }
        );
      } else {
        setVerifying(false);
        return;
      }

      const acceptData = await acceptRes.json().catch(() => ({}));
      setVerifying(false);

      if (acceptRes.ok && acceptData.valid && acceptData.admissionToken) {
        admissionTokenRef.current = acceptData.admissionToken;
        const aFp = fingerprintToken(acceptData.admissionToken);
        console.log(
          `[ADMISSION_TRACE:A] Issued via invite: room=${effectiveRoomId} session=${sessionIdRef.current} tokenFp=${aFp}`
        );
        if (effectiveRoomId) {
          const targetRoomId = roomInfo?.id || resolvedRoomId || effectiveRoomId;
          const aliases: string[] = [];
          if (effectiveRoomId && effectiveRoomId !== targetRoomId) aliases.push(effectiveRoomId);
          if (roomInfo?.joiningId) aliases.push(roomInfo.joiningId);
          if (roomInfo?.roomId && roomInfo.roomId !== targetRoomId) aliases.push(roomInfo.roomId);
          saveAdmissionSession(targetRoomId, acceptData.admissionToken, sessionIdRef.current, aliases);
          const rawCheck = typeof window !== "undefined" && window.sessionStorage ? window.sessionStorage.getItem(`cowatch_admission_${encodeURIComponent(targetRoomId.toLowerCase())}`) : null;
          const parsedCheck = rawCheck ? JSON.parse(rawCheck) : null;
          const bFp = fingerprintToken(parsedCheck?.admissionToken);
          console.log(
            `[ADMISSION_TRACE:B] Storage write verified (invite): room=${targetRoomId} stored=${Boolean(rawCheck)} session=${parsedCheck?.sessionId} tokenFp=${bFp}`
          );
        }
        completeAdmission(roomInfo?.id || resolvedRoomId || effectiveRoomId, roomInfo?.status);
      } else {
        setFormError(acceptData.error || "Unable to enter room with this invitation.");
      }
    } catch {
      setVerifying(false);
      setFormError("Network error while accepting invitation.");
    }
  };

  // Fetch room metadata and start admission state machine (Normal /join/:roomId flow)
  useEffect(() => {
    if (!cleanRouteRoomId || routeToken || queryInvitationId) {
      if (!routeToken && !queryInvitationId) {
        setRoomInfo(null);
        setStage("validating");
        setRoomError("");
      }
      return;
    }

    let isCancelled = false;
    setStage("validating");
    setRoomError("");
    setFormError("");
    transitioningRef.current = false;

    const fetchRoom = async () => {
      try {
        const session = await safeGetSession(1000);
        const token = session?.data?.session?.access_token;
        const uid = session?.data?.session?.user?.id;

        const headers: Record<string, string> = {};
        if (token) headers["Authorization"] = `Bearer ${token}`;

        const res = await fetch(
          `${serverPath}/roomInfo/${encodeURIComponent(cleanRouteRoomId)}`,
          { headers }
        );

        if (isCancelled) return;

        if (res.status === 404) {
          setRoomError("This room does not exist or has expired.");
          setStage("error");
          return;
        }

        if (!res.ok) {
          setRoomError("Unable to retrieve room information.");
          setStage("error");
          return;
        }

        const data: RoomInfo = await res.json();
        if (isCancelled) return;

        setRoomInfo(data);

        // Host / Owner admission bypass:
        // Host has authority over room and does not require participant passcode/admission token.
        if (data.isHost) {
          if (data.status === "active") {
            history.replace(`/watch/${encodeURIComponent(data.id || cleanRouteRoomId)}`);
            return;
          }
          // Inactive room: Host sees waiting/start session screen
          setStage("waiting");
          return;
        }

        // Participant admission checks:
        if (user === undefined) {
          // Wait for auth context to settle
          return;
        }

        const joinPath = `/join/${encodeURIComponent(cleanRouteRoomId)}`;
        if (!user) {
          history.push(`/login?redirect=${encodeURIComponent(joinPath)}`);
          return;
        }

        if (user.email_confirmed_at == null) {
          history.push(`/verify-email?next=${encodeURIComponent(joinPath)}`);
          return;
        }

        if (data.status === "expired") {
          setRoomError("This room session has expired.");
          setStage("error");
          return;
        }

        // Phase 6 Invariant: Check if returning authenticated user already has an active durable admission
        if (token && uid) {
          try {
            const restoreResult = await restoreAdmissionSession(cleanRouteRoomId, serverPath, token, uid);
            if (isCancelled) return;
            if (restoreResult.valid && restoreResult.admissionToken && restoreResult.sessionId) {
              admissionTokenRef.current = restoreResult.admissionToken;
              sessionIdRef.current = restoreResult.sessionId;
              completeAdmission(data.id || cleanRouteRoomId, data.status);
              return;
            }
          } catch (restoreErr) {
            console.warn("[ADMISSION] Durable admission pre-check error in Join gateway:", restoreErr);
          }
        }

        if (data.participantsLocked) {
          setRoomError("This room is currently locked to new participants by the host.");
          setStage("error");
          return;
        }

        // Admission control paths:
        const needsPasscode = data.accessPolicy
          ? data.accessPolicy === "passcode"
          : Boolean(data.requiresPasscode);
        if (needsPasscode) {
          setStage("passcode");
        } else {
          // Participant (No-passcode): obtain server-issued admission token directly
          try {
            const verifyResp = await fetch(`${serverPath}/verifyPasscode`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                roomId: cleanRouteRoomId,
                sessionId: sessionIdRef.current,
              }),
            });

            if (isCancelled) return;
            const verifyData = await verifyResp.json().catch(() => ({}));

            if (verifyResp.ok && verifyData.valid && verifyData.admissionToken) {
              admissionTokenRef.current = verifyData.admissionToken;
              const aFp = fingerprintToken(verifyData.admissionToken);
              console.log(
                `[ADMISSION_TRACE:A] Issued via no-passcode: room=${cleanRouteRoomId} session=${sessionIdRef.current} tokenFp=${aFp}`
              );
              if (effectiveRoomId) {
                const targetRoomId = data.id || effectiveRoomId;
                const aliases: string[] = [];
                if (effectiveRoomId && effectiveRoomId !== targetRoomId) aliases.push(effectiveRoomId);
                if (data.joiningId) aliases.push(data.joiningId);
                if (data.roomId && data.roomId !== targetRoomId) aliases.push(data.roomId);
                saveAdmissionSession(targetRoomId, verifyData.admissionToken, sessionIdRef.current, aliases);
                const rawCheck = typeof window !== "undefined" && window.sessionStorage ? window.sessionStorage.getItem(`cowatch_admission_${encodeURIComponent(targetRoomId.toLowerCase())}`) : null;
                const parsedCheck = rawCheck ? JSON.parse(rawCheck) : null;
                const bFp = fingerprintToken(parsedCheck?.admissionToken);
                console.log(
                  `[ADMISSION_TRACE:B] Storage write verified (no-passcode): room=${targetRoomId} stored=${Boolean(rawCheck)} session=${parsedCheck?.sessionId} tokenFp=${bFp}`
                );
              }
              completeAdmission(data.id || cleanRouteRoomId, data.status);
            } else {
              setRoomError(verifyData.error || "Room admission authorization failed.");
              setStage("error");
            }
          } catch {
            if (!isCancelled) {
              setRoomError("Network error during room authorization.");
              setStage("error");
            }
          }
        }
      } catch {
        if (!isCancelled) {
          setRoomError("Network error while connecting to room gateway.");
          setStage("error");
        }
      }
    };

    fetchRoom();

    return () => {
      isCancelled = true;
    };
  }, [cleanRouteRoomId, user, history]);

  // HTTP Polling while in Waiting stage:
  // Invariant: ZERO Socket.IO connections are ever created during waiting.
  // Polling checks room.status === "active", and transitions once active with single-flight guard.
  useEffect(() => {
    if (stage !== "waiting" || !cleanRouteRoomId) return;

    let isCancelled = false;
    const interval = window.setInterval(async () => {
      try {
        const session = await safeGetSession(1000);
        const token = session?.data?.session?.access_token;
        const uid = session?.data?.session?.user?.id;

        const headers: Record<string, string> = {};
        if (token) headers["Authorization"] = `Bearer ${token}`;

        const res = await fetch(
          `${serverPath}/roomInfo/${encodeURIComponent(cleanRouteRoomId)}`,
          { headers }
        );
        if (!res.ok || isCancelled) return;
        const freshData: RoomInfo = await res.json();
        if (isCancelled) return;

        if (freshData.status === "active") {
          setRoomInfo(freshData);
          if (!transitioningRef.current) {
            transitioningRef.current = true;
            if (freshData.isHost) {
              history.replace(`/watch/${encodeURIComponent(freshData.id || roomInfo?.id || cleanRouteRoomId)}`);
            } else {
              navigateToWatch();
            }
          }
        }
      } catch {
        // Silent poll
      }
    }, 3000);

    return () => {
      isCancelled = true;
      window.clearInterval(interval);
    };
  }, [stage, cleanRouteRoomId, roomInfo?.id, history, navigateToWatch]);

  const handleStartRoom = async () => {
    if (!cleanRouteRoomId) return;
    try {
      const session = await safeGetSession(1000);
      const token = session?.data?.session?.access_token || getCachedSupabaseToken();
      if (!token) {
        setFormError("Authentication required to start session.");
        return;
      }
      const resp = await fetch(`${serverPath}/startRoom`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ roomId: cleanRouteRoomId }),
      });
      const resData = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setFormError(resData?.error?.message || "Failed to start room session.");
        return;
      }
      history.replace(`/watch/${encodeURIComponent(roomInfo?.id || cleanRouteRoomId)}`);
    } catch {
      setFormError("Network error while starting room session.");
    }
  };

  const handleStatusCheck = async () => {
    if (!cleanRouteRoomId) return;
    try {
      const session = await safeGetSession(1000);
      const token = session?.data?.session?.access_token;
      const uid = session?.data?.session?.user?.id;
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await fetch(
        `${serverPath}/roomInfo/${encodeURIComponent(cleanRouteRoomId)}`,
        { headers }
      );
      if (res.ok) {
        const fresh = await res.json();
        setRoomInfo(fresh);
        if (fresh.status === "active" && !transitioningRef.current) {
          transitioningRef.current = true;
          if (fresh.isHost) {
            history.replace(`/watch/${encodeURIComponent(fresh.id || roomInfo?.id || cleanRouteRoomId)}`);
          } else {
            navigateToWatch();
          }
        }
      }
    } catch { }
  };

  // Handle submit for generic /join page (user enters room code / link)
  const handleGenericSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError("");

    const parsed = parseJoinRoute(inputRoomId);
    if (!parsed.path || !parsed.identifier) {
      setFormError("Enter a room ID or invite link to continue.");
      return;
    }

    if (parsed.identifier.length > 200) {
      setFormError("That room ID or invite token is too long.");
      return;
    }

    history.push(parsed.path);
  };

  // Handle participant passcode verification
  const handlePasscodeSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError("");

    if (!cleanRouteRoomId) return;

    const joinPath = `/join/${encodeURIComponent(cleanRouteRoomId)}`;
    if (user === undefined) return;

    if (!user) {
      history.push(`/login?redirect=${encodeURIComponent(joinPath)}`);
      return;
    }

    if (user.email_confirmed_at == null) {
      history.push(`/verify-email?next=${encodeURIComponent(joinPath)}`);
      return;
    }

    if (roomInfo?.status === "expired") {
      setFormError("This room session has expired.");
      return;
    }

    if (roomInfo?.participantsLocked) {
      setFormError("This room is currently locked to new participants by the host.");
      return;
    }

    const cleanPass = passcode.trim();
    if (!cleanPass) {
      setFormError("Passcode is required to enter this room.");
      return;
    }

    if (cleanPass.length !== 8) {
      setFormError("Passcode must be strictly 8 characters.");
      return;
    }

    setVerifying(true);

    try {
      const session = await safeGetSession(1000);
      const token = session?.data?.session?.access_token;
      const uid = session?.data?.session?.user?.id;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const resp = await fetch(`${serverPath}/verifyPasscode`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          roomId: cleanRouteRoomId,
          passcode: cleanPass,
          sessionId: sessionIdRef.current,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      setVerifying(false);

      if (resp.status === 429) {
        setFormError(
          data.error ||
          "Too many passcode attempts. Please wait a few minutes before trying again."
        );
        return;
      }

      if (resp.status === 401 || !resp.ok || !data.valid) {
        setFormError(data.error || "Incorrect room passcode. Please try again.");
        return;
      }

      // Success: store cryptographically signed admission token and complete admission directly
      admissionTokenRef.current = data.admissionToken;
      const aFp = fingerprintToken(data.admissionToken);
      console.log(
        `[ADMISSION_TRACE:A] Issued via passcode: room=${cleanRouteRoomId} session=${sessionIdRef.current} tokenFp=${aFp}`
      );
      if (effectiveRoomId) {
        saveAdmissionSession(effectiveRoomId, data.admissionToken, sessionIdRef.current);
        const rawCheck = typeof window !== "undefined" && window.sessionStorage ? window.sessionStorage.getItem(`cowatch_admission_${encodeURIComponent(effectiveRoomId.toLowerCase())}`) : null;
        const parsedCheck = rawCheck ? JSON.parse(rawCheck) : null;
        const bFp = fingerprintToken(parsedCheck?.admissionToken);
        console.log(
          `[ADMISSION_TRACE:B] Storage write verified (passcode): room=${effectiveRoomId} stored=${Boolean(rawCheck)} session=${parsedCheck?.sessionId} tokenFp=${bFp}`
        );
      }
      completeAdmission(roomInfo?.id || resolvedRoomId || cleanRouteRoomId, roomInfo?.status);
    } catch {
      setVerifying(false);
      setFormError("Network error verifying passcode. Please try again.");
    }
  };

  const handlePreflightComplete = useCallback(
    (prefs: PreflightPreferences) => {
      preferencesRef.current = prefs;
      if (roomInfo?.status === "active") {
        navigateToWatch();
      } else {
        setStage("waiting");
      }
    },
    [roomInfo?.status, navigateToWatch]
  );

  const displayName =
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    user?.email?.split("@")[0] ||
    "Participant";

  // Fetch recent active/inactive rooms for authenticated & verified users (Continue Watching / Rejoin)
  useEffect(() => {
    if (!user || user.email_confirmed_at == null) {
      setRecentRooms([]);
      return;
    }

    let isCancelled = false;
    const loadRecentRooms = async () => {
      try {
        const data = await apiFetch<ListRoomsResult>("/listRooms?page=1&limit=6&sort=newest", {
          requireAuth: true,
        });
        if (isCancelled) return;

        const list = Array.isArray(data)
          ? data
          : Array.isArray(data?.rooms)
            ? data.rooms
            : [];

        const rejoinable = list
          .filter((room) => room.status !== "expired" && room.status !== "ended")
          .slice(0, 3);
        setRecentRooms(rejoinable);
      } catch {
        if (!isCancelled) {
          setRecentRooms([]);
        }
      }
    };

    loadRecentRooms();
    return () => {
      isCancelled = true;
    };
  }, [user]);

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, current: "code" | "invite") => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next: "code" | "invite" =
        event.key === "Home"
          ? "code"
          : event.key === "End"
            ? "invite"
            : current === "code"
              ? "invite"
              : "code";
      setActiveTab(next);
      setFormError("");
      const targetRef = next === "code" ? codeTabRef : inviteTabRef;
      targetRef.current?.focus();
    }
  };

  const hasRouteTarget = Boolean(cleanRouteRoomId || routeToken || queryInvitationId);

  if (stage === "preflight" && hasRouteTarget) {
    return (
      <div className={styles.page}>
        <main className={styles.main}>
          <div className={styles.preflightWrapper}>
            <MediaPreflight
              roomId={effectiveRoomId}
              isInline={true}
              onComplete={handlePreflightComplete}
            />
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <div className={styles.hubContainer}>
          {/* Zone 2 & 3: Cinematic Hero + Join / Admission Panel */}
          <section className={styles.joinHero} aria-label="Join a Watch Party">
            <div className={styles.heroBackdrop} aria-hidden="true">
              {!heroImgError && (
                <img
                  src="/cinema_theater_bg.jpg"
                  alt=""
                  width={1280}
                  height={720}
                  decoding="async"
                  fetchPriority="high"
                  className={styles.heroArtwork}
                  onError={() => setHeroImgError(true)}
                />
              )}
              <div className={styles.heroScrim} />
            </div>

            <div className={styles.heroCopy}>
              <div className={styles.heroEyebrow}>
                <IconUsers size={13} stroke={2.4} aria-hidden="true" />
                <span>Join a Room</span>
              </div>

              <h1 className={styles.heroTitle}>
                Watch Together,
                <span className={styles.heroTitleAccent}>From Anywhere</span>
              </h1>

              <p className={styles.heroSubtitle}>
                Join an existing watch party using a room code or an invitation link and enjoy synced playback, live chat, and real-time interaction with friends.
              </p>

              <div className={styles.heroHighlights}>
                <div className={styles.highlightItem}>
                  <span className={styles.highlightItemIcon} aria-hidden="true">
                    <IconPlayerPlay size={16} stroke={2} />
                  </span>
                  <div className={styles.highlightItemText}>
                    <span className={styles.highlightItemTitle}>Watch Together</span>
                    <span className={styles.highlightItemSub}>Synced playback</span>
                  </div>
                </div>
                <div className={styles.highlightItem}>
                  <span className={styles.highlightItemIcon} aria-hidden="true">
                    <IconMessageCircle size={16} stroke={2} />
                  </span>
                  <div className={styles.highlightItemText}>
                    <span className={styles.highlightItemTitle}>Live Chat</span>
                    <span className={styles.highlightItemSub}>Talk in real time</span>
                  </div>
                </div>
                <div className={styles.highlightItem}>
                  <span className={styles.highlightItemIcon} aria-hidden="true">
                    <IconUsers size={16} stroke={2} />
                  </span>
                  <div className={styles.highlightItemText}>
                    <span className={styles.highlightItemTitle}>Stay in Sync</span>
                    <span className={styles.highlightItemSub}>Same moment, together</span>
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.joinPanel}>
              {hasRouteTarget ? (
                stage === "validating" ? (
                  <div className={styles.loadingCard} role="status" aria-live="polite">
                    <div className={styles.loadingArtwork} aria-hidden="true" />
                    <div className={styles.loadingBody}>
                      <Loader color="violet" size="sm" />
                      <Text size="sm" c="dimmed" fw={500}>
                        Verifying room admission...
                      </Text>
                    </div>
                  </div>
                ) : stage === "error" ? (
                  <div className={styles.errorCard} role="alert">
                    <div className={styles.errorIconWrap} aria-hidden="true">
                      <IconAlertCircle size={26} stroke={1.8} />
                    </div>
                    <h2 className={styles.errorTitle}>Room Unavailable</h2>
                    <p className={styles.errorDesc}>{roomError}</p>
                    <div className={styles.errorActions}>
                      <Button component={Link} to="/join" variant="default" size="sm">
                        Try Another Room
                      </Button>
                      <Button component={Link} to="/" variant="subtle" color="gray" size="sm">
                        Go Home
                      </Button>
                    </div>
                  </div>
                ) : stage === "waiting" ? (
                  <WaitingForHost
                    isInline={true}
                    roomId={effectiveRoomId}
                    roomTitle={roomInfo?.roomTitle || effectiveRoomId}
                    hostName={roomInfo?.hostName}
                    isOwner={Boolean(roomInfo?.isHost)}
                    onCheckStatus={handleStatusCheck}
                    onStartSession={roomInfo?.isHost ? handleStartRoom : undefined}
                  />
                ) : stage === "ready" ? (
                  <div className={styles.loadingCard} role="status" aria-live="polite">
                    <div className={styles.loadingBody}>
                      <Loader color="violet" size="md" />
                      <Text size="sm" c="dimmed" fw={500}>
                        Entering watch party...
                      </Text>
                    </div>
                  </div>
                ) : stage === "invitation_preview" ? (
                  <div className={styles.studioShell}>
                    {/* A. Room Identity Section */}
                    <section className={styles.roomIdentitySection} aria-label="Room details">
                      <div className={styles.roomHeroMedia}>
                        {roomInfo?.coverPhoto ? (
                          <img
                            src={roomInfo.coverPhoto}
                            alt={roomInfo.roomTitle || "Watch Party"}
                            className={styles.roomCover}
                          />
                        ) : (
                          <div className={styles.roomCoverFallback} aria-hidden="true">
                            <IconVideo size={34} stroke={1.5} />
                          </div>
                        )}
                        <div className={styles.roomHeroScrim} aria-hidden="true" />
                        <div className={styles.roomHeroOverlay}>
                          <span className={`${styles.statusPill} ${styles.statusInvite}`}>
                            <IconMail size={13} stroke={2} aria-hidden="true" />
                            <span>Invitation</span>
                          </span>
                        </div>
                      </div>
                      <div className={styles.roomIdentityBody}>
                        <h2 className={styles.roomTitle}>
                          {roomInfo?.roomTitle || "Watch Party"}
                        </h2>
                        {roomInfo?.hostName && (
                          <p className={styles.hostMeta}>
                            Invited by <strong>{roomInfo.hostName}</strong>
                          </p>
                        )}
                        {roomInfo?.roomDescription && (
                          <p className={styles.roomDescription}>{roomInfo.roomDescription}</p>
                        )}
                      </div>
                    </section>

                    {/* B. Admission Section */}
                    <section className={styles.admissionSection} aria-label="Admission">
                      <div className={styles.identityPreview}>
                        <Avatar
                          src={user?.user_metadata?.avatar_url}
                          radius="xl"
                          size="sm"
                          color={user ? "violet" : "gray"}
                        >
                          {user ? displayName.charAt(0).toUpperCase() : <IconUser size={15} />}
                        </Avatar>
                        <div className={styles.identityTextGroup}>
                          <span className={styles.identityLabel}>
                            {user ? "Joining As" : "Account"}
                          </span>
                          <span className={styles.identityName}>
                            {user
                              ? `${displayName}${user.email ? ` (${user.email})` : ""}`
                              : "Guest · Sign in required to join"}
                          </span>
                        </div>
                      </div>

                      {formError && (
                        <div className={styles.inlineError} role="alert">
                          <IconAlertCircle size={15} stroke={1.8} />
                          <span>{formError}</span>
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={verifying}
                        onClick={handleAcceptInvitation}
                        className={styles.primaryCta}
                      >
                        {verifying ? (
                          <Loader color="white" size="xs" />
                        ) : !user ? (
                          <IconLogin size={18} aria-hidden="true" />
                        ) : user.email_confirmed_at == null ? (
                          <IconMail size={18} aria-hidden="true" />
                        ) : (
                          <IconArrowRight size={18} aria-hidden="true" />
                        )}
                        <span>
                          {!user
                            ? "Sign in to Join"
                            : user.email_confirmed_at == null
                              ? "Verify Email to Join"
                              : "Join Watch Party"}
                        </span>
                      </button>
                    </section>

                    {/* C. Secondary Actions */}
                    <div className={styles.secondaryActions}>
                      <Link to="/join" className={styles.secondaryLink}>
                        Try another room
                      </Link>
                      <span className={styles.secondaryDot} aria-hidden="true">·</span>
                      <Link to="/" className={styles.secondaryLink}>
                        Back to Home
                      </Link>
                    </div>
                  </div>
                ) : (
                  /* Passcode Stage */
                  <div className={styles.studioShell}>
                    {roomInfo && (
                      <section className={styles.roomIdentitySection} aria-label="Room details">
                        <div className={styles.roomHeroMedia}>
                          {roomInfo.coverPhoto ? (
                            <img
                              src={roomInfo.coverPhoto}
                              alt={roomInfo.roomTitle}
                              className={styles.roomCover}
                            />
                          ) : (
                            <div className={styles.roomCoverFallback} aria-hidden="true">
                              <IconVideo size={34} stroke={1.5} />
                            </div>
                          )}
                          <div className={styles.roomHeroScrim} aria-hidden="true" />
                          <div className={styles.roomHeroOverlay}>
                            <span
                              className={`${styles.statusPill} ${
                                roomInfo.participantsLocked
                                  ? styles.statusLocked
                                  : roomInfo.status === "active"
                                    ? styles.statusActive
                                    : roomInfo.status === "expired"
                                      ? styles.statusExpired
                                      : styles.statusWaiting
                              }`}
                            >
                              {roomInfo.participantsLocked ? (
                                <>
                                  <IconLock size={13} stroke={2} aria-hidden="true" />
                                  <span>Locked</span>
                                </>
                              ) : roomInfo.status === "active" ? (
                                <>
                                  <IconPlayerPlay size={13} stroke={2} aria-hidden="true" />
                                  <span>Live now</span>
                                </>
                              ) : roomInfo.status === "expired" ? (
                                <>
                                  <IconAlertCircle size={13} stroke={2} aria-hidden="true" />
                                  <span>Expired</span>
                                </>
                              ) : (
                                <>
                                  <IconClock size={13} stroke={2} aria-hidden="true" />
                                  <span>Waiting to start</span>
                                </>
                              )}
                            </span>
                          </div>
                        </div>

                        <div className={styles.roomIdentityBody}>
                          <h2 className={styles.roomTitle}>{roomInfo.roomTitle}</h2>
                          {roomInfo.hostName && (
                            <p className={styles.hostMeta}>
                              Hosted by <strong>{roomInfo.hostName}</strong>
                            </p>
                          )}
                          {roomInfo.roomDescription && (
                            <p className={styles.roomDescription}>{roomInfo.roomDescription}</p>
                          )}
                        </div>
                      </section>
                    )}

                    <section className={styles.admissionSection} aria-label="Admission">
                      <div className={styles.identityPreview}>
                        <Avatar
                          src={user?.user_metadata?.avatar_url}
                          radius="xl"
                          size="sm"
                          color={user ? "violet" : "gray"}
                        >
                          {user ? displayName.charAt(0).toUpperCase() : <IconUser size={15} />}
                        </Avatar>
                        <div className={styles.identityTextGroup}>
                          <span className={styles.identityLabel}>
                            {user ? "Joining As" : "Account"}
                          </span>
                          <span className={styles.identityName}>
                            {user ? displayName : "Guest · Sign in required to enter"}
                          </span>
                        </div>
                      </div>

                      <form
                        onSubmit={handlePasscodeSubmit}
                        className={styles.form}
                        noValidate
                      >
                        <div className={styles.inputWrapper}>
                          {roomInfo?.participantsLocked && (
                            <div className={styles.restrictionBanner} role="alert">
                              <IconLock size={16} stroke={1.8} />
                              <span>This room is currently locked to new participants by the host.</span>
                            </div>
                          )}
                          {roomInfo?.status === "expired" && (
                            <div className={styles.restrictionBanner} role="alert">
                              <IconAlertCircle size={16} stroke={1.8} />
                              <span>This watch party has ended and can no longer be joined.</span>
                            </div>
                          )}
                          <div className={styles.passcodeHeader}>
                            <span className={styles.passcodeTitle}>Room Passcode</span>
                            <span className={styles.passcodeSubtitle}>
                              {user
                                ? "Enter the 8-character passcode shared by the host."
                                : "Enter the room passcode to continue."}
                            </span>
                          </div>
                          <PasswordInput
                            placeholder="Enter 8-character passcode"
                            value={passcode}
                            minLength={8}
                            maxLength={8}
                            onChange={(event) => {
                              setPasscode(event.currentTarget.value.slice(0, 8));
                              if (formError) setFormError("");
                            }}
                            disabled={roomInfo?.participantsLocked || roomInfo?.status === "expired" || verifying}
                            required
                            size="md"
                            leftSection={<IconLock size={18} stroke={1.5} />}
                            aria-invalid={Boolean(formError)}
                            aria-describedby={
                              formError ? "join-error-message" : undefined
                            }
                          />
                          {formError && (
                            <div
                              id="join-error-message"
                              className={styles.inlineError}
                              role="alert"
                            >
                              <IconAlertCircle size={15} stroke={1.8} />
                              <span>{formError}</span>
                            </div>
                          )}
                        </div>

                        <button
                          type="submit"
                          disabled={
                            verifying ||
                            roomInfo?.status === "expired" ||
                            Boolean(roomInfo?.participantsLocked)
                          }
                          className={styles.primaryCta}
                        >
                          {verifying ? (
                            <Loader color="white" size="xs" />
                          ) : (
                            <span>
                              {roomInfo?.status === "expired"
                                ? "Room Expired"
                                : roomInfo?.participantsLocked
                                  ? "Room Locked"
                                  : !user
                                    ? "Sign in to Join"
                                    : user.email_confirmed_at == null
                                      ? "Verify Email to Join"
                                      : "Join Room"}
                            </span>
                          )}
                          {!verifying && (
                            roomInfo?.isHost ? (
                              <IconPlayerPlay size={18} aria-hidden="true" />
                            ) : !user ? (
                              <IconLogin size={18} aria-hidden="true" />
                            ) : user.email_confirmed_at == null ? (
                              <IconMail size={18} aria-hidden="true" />
                            ) : (
                              <IconArrowRight size={18} aria-hidden="true" />
                            )
                          )}
                        </button>
                      </form>
                    </section>

                    <div className={styles.secondaryActions}>
                      <Link to="/join" className={styles.secondaryLink}>
                        Try another room
                      </Link>
                      <span className={styles.secondaryDot} aria-hidden="true">·</span>
                      <Link to={user ? "/myrooms" : "/"} className={styles.secondaryLink}>
                        {user ? "My Rooms" : "Back to Home"}
                      </Link>
                    </div>
                  </div>
                )
              ) : (
                /* Generic /join screen: Tabbed Room Code & Invite Link entry */
                <>
                  <div
                    className={styles.panelTabs}
                    role="tablist"
                    aria-label="Join options"
                  >
                    <button
                      ref={codeTabRef}
                      type="button"
                      id="tab-join-code"
                      role="tab"
                      aria-selected={activeTab === "code"}
                      tabIndex={activeTab === "code" ? 0 : -1}
                      className={styles.panelTab}
                      onClick={() => {
                        setActiveTab("code");
                        setFormError("");
                      }}
                      onKeyDown={(e) => handleTabKeyDown(e, "code")}
                    >
                      <IconHash size={16} stroke={2} aria-hidden="true" />
                      <span>Join Room</span>
                    </button>
                    <button
                      ref={inviteTabRef}
                      type="button"
                      id="tab-join-invite"
                      role="tab"
                      aria-selected={activeTab === "invite"}
                      tabIndex={activeTab === "invite" ? 0 : -1}
                      className={styles.panelTab}
                      onClick={() => {
                        setActiveTab("invite");
                        setFormError("");
                      }}
                      onKeyDown={(e) => handleTabKeyDown(e, "invite")}
                    >
                      <IconLink size={16} stroke={2} aria-hidden="true" />
                      <span>From Invite</span>
                    </button>
                  </div>

                  <div
                    role="tabpanel"
                    aria-labelledby="tab-join-code"
                    hidden={activeTab !== "code"}
                  >
                    <form
                      onSubmit={handleGenericSubmit}
                      className={styles.panelBody}
                      noValidate
                    >
                      <div className={styles.inputGroup}>
                        <label htmlFor="join-room-code-input" className={styles.inputLabel}>
                          Enter Room Code
                        </label>
                        <p className={styles.inputHint}>
                          Type the room code shared by the host.
                        </p>
                        <div
                          className={`${styles.codeInputWrap} ${
                            formError ? styles.codeInputWrapError : ""
                          }`}
                        >
                          <span className={styles.codeInputIcon} aria-hidden="true">
                            <IconHash size={18} stroke={1.8} />
                          </span>
                          <input
                            id="join-room-code-input"
                            type="text"
                            className={styles.codeInput}
                            placeholder="e.g. A7F3K9 or room-alpha-123"
                            value={inputRoomId}
                            onChange={(event) => {
                              setInputRoomId(event.currentTarget.value);
                              if (formError) setFormError("");
                            }}
                            maxLength={300}
                            autoComplete="off"
                            aria-invalid={Boolean(formError)}
                            aria-describedby={formError ? "generic-error-message" : undefined}
                          />
                          {inputRoomId ? (
                            <Tooltip label="Clear" withArrow>
                              <button
                                type="button"
                                className={styles.codeInputAction}
                                aria-label="Clear room input"
                                onClick={() => {
                                  setInputRoomId("");
                                  if (formError) setFormError("");
                                }}
                              >
                                <IconX size={16} />
                              </button>
                            </Tooltip>
                          ) : typeof navigator !== "undefined" && navigator.clipboard ? (
                            <Tooltip label="Paste code" withArrow>
                              <button
                                type="button"
                                className={styles.codeInputAction}
                                aria-label="Paste room code"
                                onClick={async () => {
                                  try {
                                    const text = await navigator.clipboard.readText();
                                    if (text) {
                                      setInputRoomId(text.trim().slice(0, 300));
                                      if (formError) setFormError("");
                                    }
                                  } catch {
                                    // Clipboard permission denied
                                  }
                                }}
                              >
                                <IconClipboard size={16} />
                              </button>
                            </Tooltip>
                          ) : null}
                        </div>
                        {formError && activeTab === "code" && (
                          <div
                            id="generic-error-message"
                            className={styles.inlineError}
                            role="alert"
                          >
                            <IconAlertCircle size={15} stroke={1.8} />
                            <span>{formError}</span>
                          </div>
                        )}
                      </div>

                      <button type="submit" className={styles.primaryCta}>
                        <span>Join Room</span>
                        <IconArrowRight size={18} aria-hidden="true" />
                      </button>

                      <div className={styles.joinHints}>
                        <span>Supports 10-digit room codes and /join links</span>
                      </div>
                    </form>
                  </div>

                  <div
                    role="tabpanel"
                    aria-labelledby="tab-join-invite"
                    hidden={activeTab !== "invite"}
                  >
                    <form
                      onSubmit={handleGenericSubmit}
                      className={styles.panelBody}
                      noValidate
                    >
                      <div className={styles.inputGroup}>
                        <label htmlFor="join-invite-link-input" className={styles.inputLabel}>
                          Paste Invitation Link or Token
                        </label>
                        <p className={styles.inputHint}>
                          Paste the invite link or token shared by the host.
                        </p>
                        <div
                          className={`${styles.codeInputWrap} ${
                            formError ? styles.codeInputWrapError : ""
                          }`}
                        >
                          <span className={styles.codeInputIcon} aria-hidden="true">
                            <IconLink size={18} stroke={1.8} />
                          </span>
                          <input
                            id="join-invite-link-input"
                            type="text"
                            className={styles.codeInput}
                            placeholder="https://cowatch.grkone.in/invite/..."
                            value={inputRoomId}
                            onChange={(event) => {
                              setInputRoomId(event.currentTarget.value);
                              if (formError) setFormError("");
                            }}
                            maxLength={300}
                            autoComplete="off"
                            aria-invalid={Boolean(formError)}
                            aria-describedby={formError ? "invite-error-message" : undefined}
                          />
                          {inputRoomId ? (
                            <Tooltip label="Clear" withArrow>
                              <button
                                type="button"
                                className={styles.codeInputAction}
                                aria-label="Clear invite link"
                                onClick={() => {
                                  setInputRoomId("");
                                  if (formError) setFormError("");
                                }}
                              >
                                <IconX size={16} />
                              </button>
                            </Tooltip>
                          ) : typeof navigator !== "undefined" && navigator.clipboard ? (
                            <Tooltip label="Paste invite link" withArrow>
                              <button
                                type="button"
                                className={styles.codeInputAction}
                                aria-label="Paste invite link"
                                onClick={async () => {
                                  try {
                                    const text = await navigator.clipboard.readText();
                                    if (text) {
                                      setInputRoomId(text.trim().slice(0, 300));
                                      if (formError) setFormError("");
                                    }
                                  } catch {
                                    // Clipboard permission denied
                                  }
                                }}
                              >
                                <IconClipboard size={16} />
                              </button>
                            </Tooltip>
                          ) : null}
                        </div>
                        {formError && activeTab === "invite" && (
                          <div
                            id="invite-error-message"
                            className={styles.inlineError}
                            role="alert"
                          >
                            <IconAlertCircle size={15} stroke={1.8} />
                            <span>{formError}</span>
                          </div>
                        )}
                      </div>

                      <button type="submit" className={styles.primaryCta}>
                        <span>Continue with Invite</span>
                        <IconArrowRight size={18} aria-hidden="true" />
                      </button>

                      <div className={styles.joinHints}>
                        <span>Supports /invite links and invitation URLs</span>
                      </div>
                    </form>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Zone 4: Recent Rooms (only when authoritative recent rooms exist) */}
          {recentRooms.length > 0 && (
            <section className={styles.recentSection} aria-label="Recent Rooms">
              <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleWrap}>
                  <span className={styles.sectionTitleIcon} aria-hidden="true">
                    <IconClock size={20} stroke={2} />
                  </span>
                  <div className={styles.sectionTitleGroup}>
                    <h2 className={styles.sectionTitle}>Recent Rooms</h2>
                    <p className={styles.sectionSubtitle}>Rejoin rooms you&apos;ve recently visited.</p>
                  </div>
                </div>
                <Link to="/myrooms" className={styles.viewAllLink}>
                  <span>View All</span>
                  <IconArrowRight size={15} aria-hidden="true" />
                </Link>
              </div>

              <div className={styles.recentGrid}>
                {recentRooms.map((room) => {
                  const targetCode = room.joiningId || room.roomId;
                  const isLive = room.status === "active";
                  return (
                    <Link
                      key={room.roomId}
                      to={`/join/${encodeURIComponent(targetCode)}`}
                      className={styles.recentCard}
                    >
                      <div className={styles.recentThumbWrap}>
                        {room.coverPhoto ? (
                          <img
                            src={room.coverPhoto}
                            alt={room.roomTitle || "Watch Party"}
                            loading="lazy"
                            width={112}
                            height={70}
                            className={styles.recentThumb}
                          />
                        ) : (
                          <div className={styles.recentThumbFallback} aria-hidden="true">
                            <IconVideo size={22} stroke={1.6} />
                          </div>
                        )}
                      </div>

                      <div className={styles.recentInfo}>
                        <h3 className={styles.recentTitle}>
                          {room.roomTitle || `Room ${targetCode}`}
                        </h3>
                        <div className={styles.recentMeta}>
                          <span
                            className={`${styles.recentStatusBadge} ${
                              isLive ? styles.recentStatusLive : ""
                            }`}
                          >
                            {isLive ? "Live now" : "Ready to start"}
                          </span>
                          {room.isPasscodeProtected && (
                            <span aria-label="Passcode protected">· Passcode</span>
                          )}
                        </div>
                      </div>

                      <span className={styles.recentPlayBtn} aria-hidden="true">
                        <IconPlayerPlay size={14} stroke={2.2} />
                        <span>Rejoin</span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* Zone 5: Create Room Promotional Banner */}
          <section className={styles.createBanner} aria-label="Create your own watch party">
            <div className={styles.createBannerContent}>
              <div className={styles.createBannerIcon} aria-hidden="true">
                <IconVideo size={26} stroke={1.8} />
              </div>
              <div className={styles.createBannerText}>
                <h2 className={styles.createBannerTitle}>Want to host a watch party?</h2>
                <p className={styles.createBannerSubtitle}>
                  Create a room, share the link, and watch together with your friends.
                </p>
              </div>
            </div>

            <Link to="/create" className={styles.createBannerCta}>
              <IconPlus size={18} stroke={2.4} aria-hidden="true" />
              <span>Create a Room</span>
            </Link>
          </section>
        </div>
      </main>
    </div>
  );
};
