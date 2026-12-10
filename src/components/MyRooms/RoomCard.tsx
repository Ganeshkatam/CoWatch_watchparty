import React, { useState, useRef, useEffect } from "react";
import { useHistory } from "react-router-dom";
import {
  Badge,
  Button,
  ActionIcon,
  Menu,
  Modal,
  TextInput,
  Textarea,
  Switch,
  PasswordInput,
  Divider,
  Group,
  Stack,
  Text,
  Box,
  FileButton,
  Tooltip,
  Alert,
  Loader,
  Center,
} from "@mantine/core";
import editModalStyles from "./EditRoomModal.module.css";
import {
  IconTrash,
  IconCopy,
  IconPlayerPlayFilled,
  IconSettings,
  IconLock,
  IconLockOpen,
  IconMessage,
  IconPhotoPlus,
  IconDots,
  IconPlayerStop,
  IconHourglassHigh,
  IconEye,
  IconEyeOff,
  IconCheck,
  IconAlertTriangle,
  IconKey,
  IconInfoCircle,
  IconUserPlus,
  IconCalendar,
  IconInfinity,
  IconClock,
} from "@tabler/icons-react";
import { MODAL_SIZES } from "../../utils/designSystem";
import { InviteModal } from "../Modal/InviteModal";
import { type RoomSummary } from "./MyRooms";
import { type RoomDetailsData } from "./RoomDetails";
import {
  getRoomUrl,
  serverPath,
  isTerminalRoom,
  apiFetch,
} from "../../utils/utils";
import { sanitizeServerErrorMessage, USER_MESSAGES } from "../../utils/userMessages";
import { showUserMessage } from "../../utils/toast";
import { supabase, getAccessToken } from "../../utils/supabaseClient";
import styles from "./MyRooms.module.css";

// --- Pure Helpers ---

const getComputedState = (room: RoomSummary) => {
  const isPermanent = Boolean(room.isPermanent);
  if (isTerminalRoom(room)) {
    return room.status === 'expired' ? 'Expired' : 'Ended';
  }
  if (isPermanent) {
    return room.status === 'active' ? 'Permanent' : 'Inactive';
  }
  if (room.status === 'active') return 'Active';
  if (room.status === 'expiring') return 'Expiring';
  return 'Inactive';
};

const RoomStatusBadge = ({ status, isPermanent }: { status: RoomSummary["status"], isPermanent: boolean }) => {
  const badgeStyle = { fontWeight: 700, letterSpacing: '0.04em', backdropFilter: 'blur(8px)' };
  if (isPermanent) {
    if (status === "active") {
      return <Badge color="green" variant="filled" size="sm" radius="xl" style={badgeStyle}>● PERMANENT</Badge>;
    }
    return <Badge color="yellow" variant="filled" size="sm" radius="xl" style={badgeStyle}>● INACTIVE</Badge>;
  }
  if (status === "active") return <Badge color="green" variant="filled" size="sm" radius="xl" style={badgeStyle}>● ACTIVE</Badge>;
  if (status === "expiring") return <Badge color="orange" variant="filled" size="sm" radius="xl" style={badgeStyle}>● EXPIRING SOON</Badge>;
  if (status === "expired" || status === "ended") return <Badge color="gray" variant="filled" size="sm" radius="xl" style={badgeStyle}>● ENDED</Badge>;
  if (status === "scheduled") return <Badge color="blue" variant="filled" size="sm" radius="xl" style={badgeStyle}>● SCHEDULED</Badge>;
  return <Badge color="yellow" variant="filled" size="sm" radius="xl" style={badgeStyle}>● INACTIVE</Badge>;
};

const formatTimeLeft = (expiresAt: string | null, status: string, isPermanent: boolean) => {
  if (status === "expired" || status === "ended") return <div className={styles.lifecycleText}>Room is no longer active</div>;
  if (isPermanent) return <div className={styles.lifecycleText}>Permanent</div>;
  if (status !== "active" && status !== "expiring") return <div className={styles.lifecycleText}>Reactivates when someone joins</div>;

  if (!expiresAt) return null;

  const now = Date.now();
  const diff = new Date(expiresAt).getTime() - now;

  if (diff <= 0) return <div className={styles.lifecycleText}>Expired</div>;

  const hours = Math.floor(diff / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

  if (status === "expiring") {
    return (
      <div className={styles.expiringText}>
        <IconHourglassHigh size={14} />
        {minutes}m remaining
      </div>
    );
  }

  return (
    <div className={styles.lifecycleText}>
      Expires in {hours > 0 ? `${hours}h ` : ''}{minutes}m
    </div>
  );
};

// --- Shared Edit Modal ---
export const EditRoomModal = ({
  room,
  opened,
  onClose,
  onSuccess,
}: {
  room: RoomSummary;
  opened: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) => {
  const primaryId = room.roomId || "";
  const cleanId = primaryId.startsWith("/") ? primaryId.substring(1) : primaryId;
  const initialPasscode = room.currentPasscode || "";

  const [title, setTitle] = useState(room.roomTitle || "");
  const [description, setDescription] = useState(room.roomDescription || "");
  const [showDescription, setShowDescription] = useState(Boolean(room.roomDescription));
  const [isPermanent, setIsPermanent] = useState(Boolean(room.isPermanent));
  const [isChatDisabled, setIsChatDisabled] = useState(room.isChatDisabled || false);

  // Password management
  const [currentPassword, setCurrentPassword] = useState(initialPasscode);
  const [showCurrentPassword, setShowCurrentPassword] = useState(true);
  const [copiedCurrentPassword, setCopiedCurrentPassword] = useState(false);
  const [removeProtection, setRemoveProtection] = useState(false);

  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(room.coverPhoto || null);
  const [removeCover, setRemoveCover] = useState(false);

  const [isLoadingDetails, setIsLoadingDetails] = useState(false);

  useEffect(() => {
    if (opened) {
      const saved = room.currentPasscode || "";
      setCurrentPassword(saved);
      setShowCurrentPassword(true);
      setCopiedCurrentPassword(false);
      setRemoveProtection(false);
      setPassword("");
      setPasswordConfirm("");
      setError("");
      setTitle(room.roomTitle || "");
      setDescription(room.roomDescription || "");
      setIsPermanent(Boolean(room.isPermanent));
      setIsChatDisabled(room.isChatDisabled || false);
      setCoverPreview(room.coverPhoto || null);
      setCoverFile(null);
      setRemoveCover(false);

      if (room.isPasscodeProtected && !room.currentPasscode) {
        setIsLoadingDetails(true);
        (async () => {
          try {
            const freshData = await apiFetch<RoomDetailsData>(`/roomDetails?roomId=${encodeURIComponent(primaryId)}`, {
              requireAuth: true,
            });
            if (freshData) {
              if (freshData.currentPasscode) {
                setCurrentPassword(freshData.currentPasscode);
              }
              if (freshData.roomTitle) setTitle(freshData.roomTitle);
              if (freshData.roomDescription !== undefined) setDescription(freshData.roomDescription || "");
              if (freshData.isPermanent !== undefined) setIsPermanent(Boolean(freshData.isPermanent));
              if (freshData.isChatDisabled !== undefined) setIsChatDisabled(Boolean(freshData.isChatDisabled));
              if (freshData.coverPhoto !== undefined) setCoverPreview(freshData.coverPhoto || null);
            }
          } catch (e) {
            console.warn("Could not fetch latest room details:", e);
          } finally {
            setIsLoadingDetails(false);
          }
        })();
      }
    }
  }, [opened, room, cleanId]);

  const handleCopyCurrentPassword = () => {
    if (!currentPassword) return;
    navigator.clipboard.writeText(currentPassword);
    setCopiedCurrentPassword(true);
    setTimeout(() => setCopiedCurrentPassword(false), 2000);
  };

  const handleFileChange = (payload: File | null) => {
    if (payload) {
      if (payload.size >= 1 * 1024 * 1024) {
        setError("Cover photo must be less than 1MB.");
        return;
      }
      setRemoveCover(false);
      setCoverFile(payload);
      setCoverPreview(URL.createObjectURL(payload));
    }
  };

  const isRoomActive = room.status === "active";

  const handleSave = async () => {
    setError("");
    if (isRoomActive) {
      setError("Cannot modify room details while the room is active. Please end the watch session or wait until all participants leave.");
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Room title is required.");
      return;
    }
    if (trimmedTitle.length > 50) {
      setError("Room title must be under 50 characters.");
      return;
    }
    if (description.length > 500) {
      setError("Description must be under 500 characters.");
      return;
    }
    if (!removeProtection && password) {
      if (password.length !== 8) {
        setError("Passcode must be strictly 8 characters long.");
        return;
      }
      if (password !== passwordConfirm) {
        setError("Passwords do not match.");
        return;
      }
    }

    setIsSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const token = await getAccessToken();
      if (!user) throw new Error("Not logged in");

      let finalCoverUrl = room.coverPhoto;

      if (coverFile) {
        const fileExt = coverFile.name.split('.').pop();
        const safeRoomId = cleanId;
        const filePath = `${user.id}/${safeRoomId}/cover.${fileExt}`;

        const { error: uploadError } = await supabase.storage
          .from('room_covers')
          .upload(filePath, coverFile, { upsert: true });

        if (uploadError) {
          throw uploadError;
        }

        const { data: publicUrlData } = supabase.storage.from('room_covers').getPublicUrl(filePath);
        finalCoverUrl = `${publicUrlData.publicUrl}?t=${Date.now()}`;
      }

      const payloadPassword = removeProtection ? "" : (password ? password.trim() : undefined);
      const nextAccessPolicy = removeProtection
        ? "open"
        : payloadPassword
          ? "passcode"
          : room.accessPolicy ?? (room.isPasscodeProtected ? "passcode" : "open");

      await apiFetch('/updateRoomSettings', {
        method: 'POST',
        requireAuth: true,
        body: {
          uid: user.id,
          roomId: primaryId,
          roomTitle: trimmedTitle,
          roomDescription: description,
          isPermanent,
          isChatDisabled,
          accessPolicy: nextAccessPolicy,
          removePassword: removeProtection,
          password: payloadPassword,
        },
      });

      if (removeProtection) {
        setCurrentPassword("");
      } else if (password) {
        setCurrentPassword(password.trim());
      }

      if (removeCover) {
        await apiFetch('/updateRoomCover', {
          method: 'POST',
          requireAuth: true,
          body: { uid: user.id, roomId: primaryId, coverPhoto: null },
        });
      } else if (coverFile && finalCoverUrl && finalCoverUrl !== room.coverPhoto) {
        await apiFetch('/updateRoomCover', {
          method: 'POST',
          requireAuth: true,
          body: { uid: user.id, roomId: primaryId, coverPhoto: finalCoverUrl },
        });
      }

      onSuccess();
      onClose();
    } catch (e: any) {
      setError(sanitizeServerErrorMessage(e));
    } finally {
      setIsSaving(false);
    }
  };

  const displayCover = removeCover ? null : coverPreview;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      centered
      size={MODAL_SIZES.lg}
      className={editModalStyles.modalRoot}
      title={
        <div className={editModalStyles.modalHeader}>
          <div className={editModalStyles.headerIconBadge}>
            <IconSettings size={22} stroke={1.8} />
          </div>
          <div className={editModalStyles.headerMeta}>
            <span className={editModalStyles.headerTitle}>Edit Room</span>
            <span className={editModalStyles.headerSubtitle}>
              Update room identity, cover photo, behavior, and security
            </span>
          </div>
        </div>
      }
    >
      <div className={editModalStyles.modalBodyContent}>
        {isLoadingDetails ? (
          <Center style={{ minHeight: "220px", flexDirection: "column", gap: 12 }}>
            <Loader size="md" color="violet" />
            <Text size="sm" c="dimmed">Loading room settings...</Text>
          </Center>
        ) : (
          <>
            {isRoomActive && (
              <Alert
                color="yellow"
                variant="light"
                icon={<IconAlertTriangle size={18} />}
                title="Room is Currently Active"
              >
                Room details (title, description, cover photo, behavior, and passcode) cannot be changed while a watch session is actively running. Please end the session or wait until all participants leave before editing.
              </Alert>
            )}

            {error && (
              <Alert color="red" variant="light" title="Unable to save changes">
                {error}
              </Alert>
            )}

            {/* SECTION 1: IDENTITY */}
            <div className={editModalStyles.section}>
              <div className={editModalStyles.sectionHeader}>
                <span className={editModalStyles.sectionTitle}>Room Identity</span>
              </div>
              <Stack gap="md">
                <TextInput
                  label="Room Title"
                  value={title}
                  onChange={(e) => setTitle(e.currentTarget.value)}
                  maxLength={50}
                  required
                  disabled={isRoomActive || isSaving}
                  description={`${title.length}/50 characters`}
                />
                {showDescription ? (
                  <div>
                    <Textarea
                      label="Description"
                      value={description}
                      onChange={(e) => setDescription(e.currentTarget.value)}
                      maxLength={500}
                      autosize
                      minRows={2}
                      disabled={isRoomActive || isSaving}
                      description={`${description.length}/500 characters`}
                    />
                    {!isRoomActive && (
                      <Text
                        size="xs"
                        c="dimmed"
                        mt={4}
                        style={{ cursor: "pointer" }}
                        onClick={() => {
                          setDescription("");
                          setShowDescription(false);
                        }}
                      >
                        Remove description
                      </Text>
                    )}
                  </div>
                ) : (
                  <Text
                    size="sm"
                    c="violet"
                    style={{ cursor: isRoomActive ? "default" : "pointer", opacity: isRoomActive ? 0.5 : 1 }}
                    onClick={() => {
                      if (!isRoomActive) setShowDescription(true);
                    }}
                  >
                    + Add description
                  </Text>
                )}

                <div>
                  <Text size="sm" fw={500} mb={6}>Cover Photo</Text>
                  <div className={editModalStyles.coverContainer}>
                    <div className={editModalStyles.coverPreview}>
                      {displayCover ? (
                        <img src={displayCover} className={editModalStyles.coverImg} alt="Cover Preview" />
                      ) : (
                        <span className={editModalStyles.coverPlaceholder}>No cover</span>
                      )}
                    </div>
                    <div className={editModalStyles.coverActions}>
                      <Group gap="xs">
                        <FileButton onChange={handleFileChange} accept="image/png,image/jpeg,image/webp" disabled={isRoomActive || isSaving}>
                          {(props) => (
                            <Button variant="default" size="xs" disabled={isRoomActive || isSaving} {...props}>
                              Change cover
                            </Button>
                          )}
                        </FileButton>
                        {displayCover && (
                          <Button
                            variant="subtle"
                            color="red"
                            size="xs"
                            disabled={isRoomActive || isSaving}
                            onClick={() => {
                              setCoverFile(null);
                              setCoverPreview(null);
                              setRemoveCover(true);
                            }}
                          >
                            Remove
                          </Button>
                        )}
                      </Group>
                      <Text size="xs" c="dimmed">
                        JPG, PNG, or WEBP (less than 1MB). 16:9 recommended.
                      </Text>
                    </div>
                  </div>
                </div>
              </Stack>
            </div>

            <Divider />

            {/* SECTION 2: BEHAVIOR */}
            <div className={editModalStyles.section}>
              <div className={editModalStyles.sectionHeader}>
                <span className={editModalStyles.sectionTitle}>Room Behavior</span>
              </div>
              <Stack gap="sm">
                <div className={editModalStyles.settingCard}>
                  <div className={editModalStyles.settingMeta}>
                    <span className={editModalStyles.settingLabel}>Permanent Room</span>
                    <span className={editModalStyles.settingDescription}>
                      Keep this room active indefinitely without automatic expiration.
                    </span>
                  </div>
                  <Switch
                    checked={isPermanent}
                    onChange={(e) => setIsPermanent(e.currentTarget.checked)}
                    color="violet"
                    size="md"
                    disabled={isRoomActive || isSaving}
                  />
                </div>

                <div className={editModalStyles.settingCard}>
                  <div className={editModalStyles.settingMeta}>
                    <span className={editModalStyles.settingLabel}>Chat Enabled</span>
                    <span className={editModalStyles.settingDescription}>
                      Allow room participants to exchange real-time messages and reactions.
                    </span>
                  </div>
                  <Switch
                    checked={!isChatDisabled}
                    onChange={(e) => setIsChatDisabled(!e.currentTarget.checked)}
                    color="violet"
                    size="md"
                    disabled={isRoomActive || isSaving}
                  />
                </div>
              </Stack>
            </div>

            {room.isPermanent && (
              <>
                <Divider />

                {/* SECTION 3: ACCESS & SECURITY */}
                <div className={editModalStyles.section}>
                  <div className={editModalStyles.sectionHeader}>
                    <span className={editModalStyles.sectionTitle}>Access & Security</span>
                    {room.isPasscodeProtected && !removeProtection ? (
                      <Badge color="violet" variant="light" leftSection={<IconLock size={12} />}>
                        Protected
                      </Badge>
                    ) : removeProtection ? (
                      <Badge color="red" variant="light" leftSection={<IconLockOpen size={12} />}>
                        Will Be Removed
                      </Badge>
                    ) : (
                      <Badge color="gray" variant="light" leftSection={<IconLockOpen size={12} />}>
                        Unprotected
                      </Badge>
                    )}
                  </div>

                  <Stack gap="md">
                    {room.isPasscodeProtected && (
                      <div className={editModalStyles.passwordBox}>
                        {currentPassword ? (
                          <Stack gap="xs">
                            <Group justify="space-between" align="center">
                              <Text size="xs" fw={600} c="dimmed" tt="uppercase">
                                Current Passcode
                              </Text>
                              <Button
                                variant="subtle"
                                color={removeProtection ? "violet" : "red"}
                                size="xs"
                                disabled={isRoomActive || isSaving}
                                onClick={() => {
                                  setRemoveProtection(!removeProtection);
                                  if (!removeProtection) {
                                    setPassword("");
                                    setPasswordConfirm("");
                                  }
                                }}
                              >
                                {removeProtection ? "Keep Password Protection" : "Remove Password"}
                              </Button>
                            </Group>
                            <TextInput
                              readOnly
                              type={showCurrentPassword ? "text" : "password"}
                              value={currentPassword}
                              rightSection={
                                <Group gap={4} pr={6}>
                                  <Tooltip label={showCurrentPassword ? "Hide passcode" : "Show passcode"} withArrow>
                                    <ActionIcon
                                      variant="subtle"
                                      color="gray"
                                      size="sm"
                                      onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                                      aria-label="Toggle password visibility"
                                    >
                                      {showCurrentPassword ? <IconEyeOff size={16} /> : <IconEye size={16} />}
                                    </ActionIcon>
                                  </Tooltip>
                                  <Tooltip label={copiedCurrentPassword ? "Copied!" : "Copy passcode"} withArrow>
                                    <ActionIcon
                                      variant="subtle"
                                      color={copiedCurrentPassword ? "green" : "gray"}
                                      size="sm"
                                      onClick={handleCopyCurrentPassword}
                                      aria-label="Copy current password"
                                    >
                                      {copiedCurrentPassword ? <IconCheck size={16} /> : <IconCopy size={16} />}
                                    </ActionIcon>
                                  </Tooltip>
                                </Group>
                              }
                              styles={{
                                input: {
                                  fontFamily: showCurrentPassword ? "inherit" : "monospace",
                                  letterSpacing: showCurrentPassword ? "normal" : "2px",
                                },
                              }}
                            />
                          </Stack>
                        ) : (
                          <Stack gap="xs">
                            <Group justify="space-between" align="center">
                              <Group gap={6}>
                                <IconLock size={16} color="var(--mantine-color-violet-6)" />
                                <Text size="sm" fw={500}>Room is passcode protected</Text>
                              </Group>
                              <Button
                                variant="subtle"
                                color={removeProtection ? "violet" : "red"}
                                size="xs"
                                disabled={isRoomActive || isSaving}
                                onClick={() => {
                                  setRemoveProtection(!removeProtection);
                                  if (!removeProtection) {
                                    setPassword("");
                                    setPasswordConfirm("");
                                  }
                                }}
                              >
                                {removeProtection ? "Keep Protection" : "Remove Password"}
                              </Button>
                            </Group>
                            <Text size="xs" c="dimmed">
                              {removeProtection
                                ? "Password protection will be removed when you save changes."
                                : "Passcode is securely encrypted. Enter a new password below to update and view it, or click Remove Password to disable protection."}
                            </Text>
                          </Stack>
                        )}
                      </div>
                    )}

                    {removeProtection ? (
                      <Text size="sm" c="red" fw={500}>
                        Password protection will be removed when you click Save Changes.
                      </Text>
                    ) : (
                      <Stack gap="sm">
                        <Text size="xs" c="dimmed">
                          {room.isPasscodeProtected
                            ? "Enter a new password to change or update protection. Leave blank to keep current settings."
                            : "Enter a password to require guests to enter a passcode before joining. Leave blank for an open room."}
                        </Text>
                        <PasswordInput
                          label={room.isPasscodeProtected ? "New passcode" : "Set passcode"}
                          placeholder={room.isPasscodeProtected ? "Leave blank to keep current" : "Enter 8-character passcode"}
                          value={password}
                          minLength={8}
                          maxLength={8}
                          onChange={(e) => setPassword(e.currentTarget.value.slice(0, 8))}
                          disabled={isRoomActive || isSaving}
                        />
                        {password.length > 0 && (
                          <PasswordInput
                            label="Confirm passcode"
                            placeholder="Confirm 8-character passcode"
                            value={passwordConfirm}
                            minLength={8}
                            maxLength={8}
                            onChange={(e) => setPasswordConfirm(e.currentTarget.value.slice(0, 8))}
                            disabled={isRoomActive || isSaving}
                          />
                        )}
                      </Stack>
                    )}
                  </Stack>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* FIXED STICKY FOOTER */}
      <div className={editModalStyles.modalFooter}>
        <Button variant="default" onClick={onClose} disabled={isSaving}>
          {isRoomActive ? "Close" : "Cancel"}
        </Button>
        <Button color="violet" onClick={handleSave} loading={isSaving} disabled={isSaving || isRoomActive || isLoadingDetails}>
          Save Changes
        </Button>
      </div>
    </Modal>
  );
};

// --- Delete Confirmation Modal ---
interface DeleteConfirmModalProps {
  room: RoomSummary;
  opened: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  isDeleting: boolean;
}

const DeleteConfirmModal = ({
  room,
  opened,
  onClose,
  onConfirm,
  isDeleting,
}: DeleteConfirmModalProps) => {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconAlertTriangle size={18} color="var(--mantine-color-red-6)" />
          <Text fw={600} size="md">Delete Room</Text>
        </Group>
      }
      centered
      radius="md"
      size={MODAL_SIZES.sm}
    >
      <Stack gap="md">
        <Text size="sm">
          Are you sure you want to delete <Text span fw={600}>"{room.roomTitle || room.roomId}"</Text>?
        </Text>
        <Text size="xs" c="dimmed">
          This will permanently delete the room and its settings. This action cannot be undone.
        </Text>
        <Group justify="flex-end" mt="md" gap="sm">
          <Button variant="default" onClick={onClose} disabled={isDeleting} size="sm">
            Cancel
          </Button>
          <Button
            color="red"
            onClick={onConfirm}
            loading={isDeleting}
            size="sm"
            leftSection={<IconTrash size={15} />}
          >
            Delete Room
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};

// --- Shared Action Hook ---
const useRoomActions = (room: RoomSummary, onDelete: (id: string) => void, onRefresh?: () => void, onUpdateCover?: (id: string, url: string) => void) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [editModalOpened, setEditModalOpened] = useState(false);
  const [deleteModalOpened, setDeleteModalOpened] = useState(false);
  const [inviteModalOpened, setInviteModalOpened] = useState(false);
  const [stopModalOpened, setStopModalOpened] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const [infoModalAction, setInfoModalAction] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedPasscode, setCopiedPasscode] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const history = useHistory();
  const computedState = getComputedState(room);
  const isEnded = isTerminalRoom(room);
  const primaryId = room.roomId || "";
  const cleanPrimaryId = primaryId.startsWith("/") ? primaryId.substring(1) : primaryId;

  const handleCopyUrl = () => {
    const target = room.joiningId || primaryId;
    navigator.clipboard.writeText(getRoomUrl(target)).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    }).catch(console.error);
  };

  const handleCopyPasscode = () => {
    if (!room.currentPasscode || isEnded) return;
    navigator.clipboard.writeText(room.currentPasscode).then(() => {
      setCopiedPasscode(true);
      setTimeout(() => setCopiedPasscode(false), 2000);
    }).catch(console.error);
  };

  const handleCopy = handleCopyUrl;

  const handleConfirmDelete = async () => {
    setIsDeleting(true);
    try {
      await onDelete(primaryId);
      setDeleteModalOpened(false);
    } catch (e) {
      console.error("Failed to delete room:", e);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleStopSession = async () => {
    setStopError(null);
    setIsStopping(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not logged in");

      await apiFetch('/endRoom', {
        method: "POST",
        requireAuth: true,
        body: {
          uid: user.id,
          roomId: primaryId,
        },
      });

      setStopModalOpened(false);
      if (onRefresh) {
        onRefresh();
      } else {
        window.location.reload();
      }
    } catch (e: unknown) {
      console.error("Error stopping room session:", e);
      const raw = e instanceof Error ? e.message : "Failed to stop room session";
      setStopError(sanitizeServerErrorMessage(raw));
    } finally {
      setIsStopping(false);
    }
  };

  const handlePlaceholder = (action: string) => {
    setInfoModalAction(action);
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !onUpdateCover) return;

    if (file.size >= 1 * 1024 * 1024) {
      showUserMessage({ ...USER_MESSAGES.GENERIC_ACTION_FAILED, message: "Cover photo must be less than 1MB." });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setIsUploading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not logged in");

      const fileExt = file.name.split('.').pop();
      const safeRoomId = cleanPrimaryId;
      const filePath = `${user.id}/${safeRoomId}/cover.${fileExt}`;

      const { error: uploadError } = await supabase.storage.from('room_covers').upload(filePath, file, { upsert: true });
      if (uploadError) throw uploadError;

      const { data: publicUrlData } = supabase.storage.from('room_covers').getPublicUrl(filePath);
      onUpdateCover(primaryId, `${publicUrlData.publicUrl}?t=${Date.now()}`);
    } catch (e: unknown) {
      console.error("Failed to upload cover", e);
      const raw = e instanceof Error ? e.message : "Failed to upload cover photo";
      const sanitized = sanitizeServerErrorMessage(raw);
      showUserMessage({ ...USER_MESSAGES.GENERIC_ACTION_FAILED, message: sanitized });
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const isPermanent = Boolean(room.isPermanent);
  const urlPath = `/watch/${encodeURIComponent(cleanPrimaryId)}`;
  const detailsPath = `/myrooms/${encodeURIComponent(cleanPrimaryId)}`;

  const handleStartSession = async () => {
    if (isStarting || !cleanPrimaryId) return;
    setIsStarting(true);
    try {
      await apiFetch("/startRoom", {
        method: "POST",
        requireAuth: true,
        body: JSON.stringify({ roomId: cleanPrimaryId }),
      });
      history.push(urlPath);
    } catch (e: unknown) {
      const raw = e instanceof Error ? e.message : "Failed to start room session.";
      const sanitized = sanitizeServerErrorMessage(raw);
      showUserMessage({ ...USER_MESSAGES.GENERIC_ACTION_FAILED, message: sanitized });
      setIsStarting(false);
    }
  };

  const renderPrimary = () => {
    if (isEnded) {
      return (
        <Button
          size="xs"
          className={styles.secondaryBtn}
          onClick={() => history.push(detailsPath)}
        >
          Details
        </Button>
      );
    }
    if (computedState === 'Inactive') {
      return (
        <Button
          size="xs"
          className={styles.primaryBtn}
          loading={isStarting}
          disabled={isStarting}
          onClick={handleStartSession}
          leftSection={<IconPlayerPlayFilled size={12} />}
        >
          Start Session
        </Button>
      );
    }
    return (
      <Button
        size="xs"
        className={styles.primaryBtn}
        onClick={() => history.push(urlPath)}
        leftSection={<IconPlayerPlayFilled size={12} />}
      >
        Open Room
      </Button>
    );
  };

  const renderSecondary = () => {
    if (isEnded) return null;
    return (
      <Button
        size="xs"
        className={styles.secondaryBtn}
        onClick={() => history.push(detailsPath)}
      >
        Details
      </Button>
    );
  };

  const renderMenuItems = () => {
    const items = [];

    if (room.currentPasscode && !isEnded) {
      items.push(
        <Menu.Item
          key="copyPasscode"
          leftSection={<IconKey size={14} />}
          onClick={handleCopyPasscode}
        >
          Copy Passcode ({room.currentPasscode})
        </Menu.Item>
      );
    }

    items.push(
      <Menu.Item
        key="details"
        leftSection={<IconInfoCircle size={14} />}
        onClick={() => history.push(detailsPath)}
      >
        Room Details
      </Menu.Item>
    );

    if (!isEnded) {
      if (room.currentPasscode) {
        items.push(<Menu.Divider key="div1" />);
      }
      items.push(
        <Tooltip
          key="settings"
          label="Cannot edit room details while session is active"
          disabled={room.status !== "active"}
          withArrow
        >
          <Menu.Item
            leftSection={<IconSettings size={14} />}
            disabled={room.status === "active"}
            onClick={() => setEditModalOpened(true)}
          >
            {room.status === "active" ? "Edit Room (Active)" : "Edit Room"}
          </Menu.Item>
        </Tooltip>
      );
      items.push(
        <Tooltip
          key="end"
          label={room.status === "active" ? "Stop current watch session" : "No active session to stop"}
          disabled={room.status === "active"}
          withArrow
        >
          <Menu.Item
            leftSection={<IconPlayerStop size={14} />}
            disabled={room.status !== "active"}
            onClick={() => setStopModalOpened(true)}
          >
            {room.status === "active" ? "Stop Session" : "Stop Session (Inactive)"}
          </Menu.Item>
        </Tooltip>
      );
    }

    items.push(<Menu.Divider key="div2" />);
    items.push(
      <Tooltip
        key="delete"
        label="Active rooms cannot be deleted. Stop the session first."
        disabled={room.status !== "active"}
        withArrow
      >
        <Menu.Item
          color={room.status === "active" ? undefined : "red"}
          leftSection={<IconTrash size={14} />}
          disabled={room.status === "active"}
          onClick={() => setDeleteModalOpened(true)}
        >
          {room.status === "active" ? "Delete Room (Active)" : "Delete Room"}
        </Menu.Item>
      </Tooltip>
    );
    return items;
  };

  return {
    isUploading,
    isDeleting,
    isStopping,
    fileInputRef,
    handleFileUpload,
    renderPrimary,
    renderSecondary,
    renderMenuItems,
    editModalOpened,
    setEditModalOpened,
    deleteModalOpened,
    setDeleteModalOpened,
    inviteModalOpened,
    setInviteModalOpened,
    stopModalOpened,
    setStopModalOpened,
    stopError,
    setStopError,
    handleConfirmDelete,
    handleStopSession,
    copiedUrl,
    handleCopyUrl,
    copiedPasscode,
    handleCopyPasscode,
    infoModalAction,
    setInfoModalAction,
    handlePlaceholder,
    computedState,
    isEnded,
    isPermanent,
    detailsPath,
    urlPath,
  };
};

const StopRoomConfirmModal = ({
  room,
  opened,
  onClose,
  onConfirm,
  isStopping,
  stopError,
}: {
  room: RoomSummary;
  opened: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  isStopping: boolean;
  stopError?: string | null;
}) => {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconPlayerStop size={18} color="var(--mantine-color-orange-6)" />
          <Text fw={600} size="md">Stop Watch Session</Text>
        </Group>
      }
      centered
      radius="md"
      size={MODAL_SIZES.sm}
    >
      <Stack gap="md">
        {stopError && (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
            {stopError}
          </Alert>
        )}
        <Text size="sm">
          Are you sure you want to stop the current watch session for <Text span fw={600}>"{room.roomTitle || room.roomId}"</Text>?
        </Text>
        <Text size="xs" c="dimmed">
          This will stop the running session and disconnect active viewers. The room will remain saved and will be set to Inactive, so you can start a new session whenever you or your friends join again.
        </Text>
        <Group justify="flex-end" mt="md" gap="sm">
          <Button variant="default" onClick={onClose} disabled={isStopping} size="sm">
            Cancel
          </Button>
          <Button
            color="orange"
            onClick={onConfirm}
            loading={isStopping}
            size="sm"
            leftSection={<IconPlayerStop size={15} />}
          >
            Stop Session
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};


const InfoActionModal = ({
  action,
  detailsPath,
  onClose,
}: {
  action: string | null;
  detailsPath: string;
  onClose: () => void;
}) => {
  const history = useHistory();
  return (
    <Modal
      opened={Boolean(action)}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconInfoCircle size={18} color="var(--mantine-color-violet-6)" />
          <Text fw={600} size="md">{action}</Text>
        </Group>
      }
      centered
      radius="md"
      size={MODAL_SIZES.sm}
    >
      <Stack gap="md">
        <Text size="sm">
          {action} is available from the Room Details page.
        </Text>
        <Group justify="flex-end" gap="sm">
          <Button variant="default" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            color="violet"
            size="sm"
            onClick={() => {
              onClose();
              history.push(detailsPath);
            }}
          >
            Go to Details
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};


// --- View Components ---

const GridRoomCard = ({
  room,
  onDelete,
  onUpdateCover,
  onRefresh,
}: {
  room: RoomSummary;
  onDelete: (id: string) => void;
  onUpdateCover?: (id: string, url: string) => void;
  onRefresh?: () => void;
}) => {
  const actions = useRoomActions(room, onDelete, onRefresh, onUpdateCover);
  const isPermanent = Boolean(room.isPermanent);
  const creationDate = new Date(room.creationTime).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const history = useHistory();

  return (
    <div className={styles.gridCard}>
      <div className={styles.gridCardCover}>
        {room.coverPhoto ? (
          <img src={room.coverPhoto} alt="Room Cover" className={styles.cover} />
        ) : (
          <div className={styles.coverPlaceholder}>WATCH PARTY</div>
        )}
        <div className={styles.coverOverlay} />

        <div className={styles.statusBadgeContainer}>
          <RoomStatusBadge status={room.status} isPermanent={isPermanent} />
        </div>

        <div className={styles.coverTopRight}>
          {onUpdateCover && (
            <>
              <ActionIcon
                variant="filled" color="dark" size="sm" radius="xl" loading={actions.isUploading}
                className={styles.updateCoverBtn}
                onClick={(e) => { e.stopPropagation(); actions.fileInputRef.current?.click(); }}
                aria-label="Update cover image"
              >
                <IconPhotoPlus size={14} color="white" />
              </ActionIcon>
              <input type="file" accept="image/*" ref={actions.fileInputRef} style={{ display: 'none' }} onChange={actions.handleFileUpload} />
            </>
          )}
          <Menu shadow="md" width={220} position="bottom-end">
            <Menu.Target>
              <ActionIcon className={styles.coverMoreBtn} size="sm" radius="xl" aria-label="Room options">
                <IconDots size={15} color="white" />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {actions.renderMenuItems()}
            </Menu.Dropdown>
          </Menu>
        </div>
      </div>

      <div className={styles.gridCardBody}>
        <h3
          className={styles.roomTitle}
          title={room.roomTitle || "Watch Party Room"}
          onClick={() => history.push(actions.detailsPath)}
          style={{ cursor: 'pointer' }}
        >
          {room.roomTitle || "Watch Party Room"}
        </h3>
        <div className={styles.roomDescription}>
          {room.roomDescription || "No description provided."}
        </div>

        <div className={styles.roomMetadata}>
          <div className={styles.metaChip}>
            {actions.isEnded ? (
              <>
                <IconLock size={12} />
                <span>Ended</span>
              </>
            ) : (room.accessPolicy ? room.accessPolicy === "passcode" : room.isPasscodeProtected) ? (
              <>
                <IconLock size={12} />
                <span>Protected</span>
              </>
            ) : (
              <>
                <IconLockOpen size={12} />
                <span>Open</span>
              </>
            )}
          </div>
          <div className={styles.metaChip}>
            <IconMessage size={12} />
            <span>{room.isChatDisabled ? 'Chat off' : 'Chat'}</span>
          </div>
          <div className={styles.metaChip}>
            <IconCalendar size={12} />
            <span>{creationDate}</span>
          </div>
          <div className={`${styles.metaChip} ${room.status === "expiring" ? styles.metaChipWarn : ""}`}>
            {isPermanent ? <IconInfinity size={13} /> : <IconClock size={12} />}
            <span>{formatTimeLeft(room.expiresAt, room.status, isPermanent)}</span>
          </div>
        </div>
      </div>

      <div className={styles.roomActionsBar}>
        <div className={styles.primaryActionWrap}>
          {actions.renderPrimary()}
        </div>
        <div className={styles.cardActionsRow}>
          {actions.renderSecondary()}
          <Tooltip label="Invite Friends" withArrow>
            <ActionIcon
              className={styles.actionIconBtn}
              size="sm"
              radius="xl"
              onClick={() => actions.setInviteModalOpened(true)}
              aria-label="Invite Friends"
            >
              <IconUserPlus size={16} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>

      <EditRoomModal
        room={room}
        opened={actions.editModalOpened}
        onClose={() => actions.setEditModalOpened(false)}
        onSuccess={() => {
          if (onRefresh) {
            onRefresh();
          } else {
            window.location.reload();
          }
        }}
      />

      <DeleteConfirmModal
        room={room}
        opened={actions.deleteModalOpened}
        onClose={() => actions.setDeleteModalOpened(false)}
        onConfirm={actions.handleConfirmDelete}
        isDeleting={actions.isDeleting}
      />

      <StopRoomConfirmModal
        room={room}
        opened={actions.stopModalOpened}
        onClose={() => {
          actions.setStopModalOpened(false);
          actions.setStopError(null);
        }}
        onConfirm={actions.handleStopSession}
        isStopping={actions.isStopping}
        stopError={actions.stopError}
      />

      <InfoActionModal
        action={actions.infoModalAction}
        detailsPath={actions.detailsPath}
        onClose={() => actions.setInfoModalAction(null)}
      />

      {actions.inviteModalOpened && (
        <InviteModal
          roomId={room.roomId}
          joiningId={room.joiningId}
          passcode={actions.isEnded ? undefined : (room.currentPasscode || undefined)}
          isHost={true}
          isOwner={true}
          closeInviteModal={() => actions.setInviteModalOpened(false)}
        />
      )}
    </div>
  );

};

const StackRoomCard = ({
  room,
  onDelete,
  onUpdateCover,
  onRefresh,
}: {
  room: RoomSummary;
  onDelete: (id: string) => void;
  onUpdateCover?: (id: string, url: string) => void;
  onRefresh?: () => void;
}) => {
  const actions = useRoomActions(room, onDelete, onRefresh, onUpdateCover);
  const isPermanent = Boolean(room.isPermanent);
  const creationDate = new Date(room.creationTime).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const isRoomActive = room.status === "active";

  return (
    <div className={styles.stackCard}>
      <div className={styles.stackCardCover}>
        {room.coverPhoto ? (
          <img src={room.coverPhoto} alt="Room Cover" className={styles.cover} />
        ) : (
          <div className={styles.coverPlaceholder}>WATCH PARTY</div>
        )}
        <div className={styles.coverOverlay} />

        {onUpdateCover && (
          <>
            <ActionIcon
              variant="filled" color="dark" size="sm" radius="xl" loading={actions.isUploading}
              style={{ position: 'absolute', top: 10, right: 10, zIndex: 10, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(6px)' }}
              onClick={(e) => { e.stopPropagation(); actions.fileInputRef.current?.click(); }}
              aria-label="Update cover image"
            >
              <IconPhotoPlus size={14} color="white" />
            </ActionIcon>
            <input type="file" accept="image/*" ref={actions.fileInputRef} style={{ display: 'none' }} onChange={actions.handleFileUpload} />
          </>
        )}
      </div>

      <div className={styles.stackCardContent}>
        <div className={styles.stackCardHeader}>
          <div className={styles.stackCardTitleBox}>
            <h3 className={styles.stackRoomTitle} title={room.roomTitle || "Watch Party Room"}>
              {room.roomTitle || "Watch Party Room"}
            </h3>
            <div className={styles.stackRoomDescription}>
              {room.roomDescription || "No description provided."}
            </div>
          </div>

          <div className={styles.stackCardLifecycleBox}>
            <RoomStatusBadge status={room.status} isPermanent={isPermanent} />
            {formatTimeLeft(room.expiresAt, room.status, isPermanent)}
          </div>
        </div>

        <div className={styles.stackCardBottom}>
          <div className={styles.stackMetadata}>
            {actions.isEnded ? (
              <div className={styles.metaItemValue}>
                <IconLock size={14} /> Ended
              </div>
            ) : room.isPasscodeProtected ? (
              <Tooltip
                label={
                  actions.copiedPasscode
                    ? "Passcode Copied!"
                    : room.currentPasscode
                      ? `Click to copy passcode (${room.currentPasscode})`
                      : "Passcode protected"
                }
                withArrow
              >
                <div
                  className={`${styles.metaItemValue} ${room.currentPasscode ? styles.metaItemClickable : ""}`}
                  onClick={room.currentPasscode ? actions.handleCopyPasscode : undefined}
                >
                  <IconLock size={14} />
                  {room.currentPasscode ? (
                    <span>
                      Passcode: <strong style={{ letterSpacing: '0.5px' }}>{room.currentPasscode}</strong>
                    </span>
                  ) : (
                    "Protected"
                  )}
                  {room.currentPasscode && (
                    actions.copiedPasscode ? (
                      <IconCheck size={13} color="var(--mantine-color-teal-5)" />
                    ) : (
                      <IconCopy size={13} style={{ opacity: 0.7 }} />
                    )
                  )}
                </div>
              </Tooltip>
            ) : (
              <div className={styles.metaItemValue}>
                <IconLockOpen size={14} /> Open
              </div>
            )}
            <div className={styles.metaItemValue}>
              <IconMessage size={14} /> {room.isChatDisabled ? 'Chat disabled' : 'Chat enabled'}
            </div>
            <div className={styles.metaItemValue}>
              Created {creationDate}
            </div>
          </div>

          <div className={styles.actionButtons}>
            {actions.renderPrimary()}
            {actions.renderSecondary()}

            <Tooltip
              label="Cannot edit room details while session is active"
              disabled={!isRoomActive}
              withArrow
            >
              <Button
                size="xs"
                className={styles.secondaryBtn}
                leftSection={<IconSettings size={14} />}
                disabled={isRoomActive}
                onClick={() => actions.setEditModalOpened(true)}
              >
                Edit
              </Button>
            </Tooltip>

            <Tooltip label="Invite Friends" withArrow>
              <ActionIcon
                className={styles.actionIconBtn}
                size="sm"
                radius="xl"
                onClick={() => actions.setInviteModalOpened(true)}
                aria-label="Invite Friends"
              >
                <IconUserPlus size={15} />
              </ActionIcon>
            </Tooltip>

            {room.currentPasscode && !actions.isEnded && (
              <Tooltip
                label={actions.copiedPasscode ? "Passcode Copied!" : `Copy Passcode (${room.currentPasscode})`}
                withArrow
              >
                <ActionIcon
                  className={styles.actionIconBtn}
                  size="sm"
                  radius="xl"
                  onClick={actions.handleCopyPasscode}
                  aria-label="Copy Passcode"
                >
                  {actions.copiedPasscode ? (
                    <IconCheck size={15} color="var(--mantine-color-teal-5)" />
                  ) : (
                    <IconKey size={15} />
                  )}
                </ActionIcon>
              </Tooltip>
            )}

            {room.status !== "expired" && room.status !== "ended" && (
              <Tooltip
                label={
                  isRoomActive
                    ? "Stop current session (room remains saved as Inactive)"
                    : "No active session running (room is Inactive)"
                }
                withArrow
              >
                <ActionIcon
                  className={styles.actionIconBtn}
                  size="sm"
                  radius="xl"
                  disabled={!isRoomActive}
                  onClick={() => actions.setStopModalOpened(true)}
                  aria-label="Stop Session"
                >
                  <IconPlayerStop size={15} />
                </ActionIcon>
              </Tooltip>
            )}

            <Tooltip
              label={isRoomActive ? "Active rooms cannot be deleted. Stop the session first." : "Delete Room"}
              withArrow
            >
              <ActionIcon
                className={isRoomActive ? styles.actionIconBtn : styles.deleteActionIconBtn}
                size="sm"
                radius="xl"
                disabled={isRoomActive}
                onClick={() => actions.setDeleteModalOpened(true)}
                aria-label="Delete Room"
              >
                <IconTrash size={15} />
              </ActionIcon>
            </Tooltip>
          </div>
        </div>
      </div>

      <EditRoomModal
        room={room}
        opened={actions.editModalOpened}
        onClose={() => actions.setEditModalOpened(false)}
        onSuccess={() => {
          if (onRefresh) {
            onRefresh();
          } else {
            window.location.reload();
          }
        }}
      />

      <DeleteConfirmModal
        room={room}
        opened={actions.deleteModalOpened}
        onClose={() => actions.setDeleteModalOpened(false)}
        onConfirm={actions.handleConfirmDelete}
        isDeleting={actions.isDeleting}
      />

      <StopRoomConfirmModal
        room={room}
        opened={actions.stopModalOpened}
        onClose={() => {
          actions.setStopModalOpened(false);
          actions.setStopError(null);
        }}
        onConfirm={actions.handleStopSession}
        isStopping={actions.isStopping}
        stopError={actions.stopError}
      />

      <InfoActionModal
        action={actions.infoModalAction}
        detailsPath={actions.detailsPath}
        onClose={() => actions.setInfoModalAction(null)}
      />

      {actions.inviteModalOpened && (
        <InviteModal
          roomId={room.roomId}
          joiningId={room.joiningId}
          passcode={actions.isEnded ? undefined : (room.currentPasscode || undefined)}
          isHost={true}
          isOwner={true}
          closeInviteModal={() => actions.setInviteModalOpened(false)}
        />
      )}
    </div>
  );

};

// --- Main Wrapper ---

export const RoomCard = ({
  room,
  onDelete,
  onUpdateCover,
  viewMode,
  onRefresh,
}: {
  room: RoomSummary;
  onDelete: (id: string) => void;
  onUpdateCover?: (id: string, url: string) => void;
  viewMode: 'grid' | 'stack';
  onRefresh?: () => void;
}) => {
  if (viewMode === 'stack') {
    return (
      <StackRoomCard
        room={room}
        onDelete={onDelete}
        onUpdateCover={onUpdateCover}
        onRefresh={onRefresh}
      />
    );
  }
  return (
    <GridRoomCard
      room={room}
      onDelete={onDelete}
      onUpdateCover={onUpdateCover}
      onRefresh={onRefresh}
    />
  );
};
