import React, { useState, useEffect, useContext, useRef, useCallback } from "react";
import {
  Button,
  Modal,
  Switch,
  Text,
  Stack,
  Divider,
  Select,
  Progress,
  Group,
} from "@mantine/core";
import { getCurrentSettings, updateSettings } from "./LocalSettings";
import { Socket } from "socket.io-client";
import { MetadataContext } from "../../MetadataContext";
import { updateUserProfile } from "../../api/profile";
import { pipManager } from "../../utils/pipManager";
import { sanitizeServerErrorMessage } from "../../utils/userMessages";
import { operationCoordinator } from "../../utils/operationState";
import { useOperationState } from "../../hooks/useOperationState";
import { MODAL_SIZES } from "../../utils/designSystem";
import {
  enumerateMediaDevices,
  subscribeMediaDeviceChanges,
  isSpeakerSelectionSupported,
  playSpeakerTestSound,
  createMicVolumeMonitor,
  stopMediaStream,
  type MediaDeviceInfoGroup,
} from "../../utils/mediaPreflight";

interface SettingsModalProps {
  modalOpen: boolean;
  setModalOpen: (open: boolean) => void;
  roomLock: string;
  setRoomLock: (lock: boolean) => Promise<void>;
  socket: Socket;
  roomId: string;
  owner: string | undefined;
  setOwner?: (owner: string) => void;
  inviteLink?: string;
  passcode?: string | undefined;
  setPasscode?: (passcode: string) => void;
  isChatDisabled?: boolean;
  setIsChatDisabled?: (disabled: boolean) => void;
  clearChat?: () => void;
  roomTitle?: string;
  setRoomTitle?: (title: string) => void;
  roomDescription?: string | undefined;
  setRoomDescription?: (desc: string) => void;
  mediaPath?: string | undefined;
  setMediaPath?: (path: string) => void;
  maxParticipants?: number;
  isHost?: boolean;
  isOwner?: boolean;
  cameraDeviceId?: string;
  micDeviceId?: string;
  speakerDeviceId?: string;
  onDevicePreferencesChange?: (prefs: {
    cameraDeviceId?: string;
    micDeviceId?: string;
    speakerDeviceId?: string;
  }) => void;
}

export const SettingsModal = ({
  modalOpen,
  setModalOpen,
  roomLock,
  setRoomLock,
  owner,
  maxParticipants = 10,
  isHost,
  isOwner: propIsOwner,
  cameraDeviceId,
  micDeviceId,
  speakerDeviceId,
  onDevicePreferencesChange,
}: SettingsModalProps) => {
  const { user, profile } = useContext(MetadataContext);
  const settingsOp = useOperationState("settings", "save-room-settings");

  const isOwner = Boolean(propIsOwner || (owner && user && owner === user.id));
  const canManageRoom = Boolean(isHost || isOwner);

  // -- DRAFT STATE --
  const [draftLock, setDraftLock] = useState(Boolean(roomLock));
  
  // Local settings draft
  const [draftNotif, setDraftNotif] = useState(!getCurrentSettings().disableChatSound);
  const [draftCamera, setDraftCamera] = useState(profile?.pref_camera_on ?? false);
  const [draftMic, setDraftMic] = useState(profile?.pref_mic_on ?? false);
  const [draftSmartPiP, setDraftSmartPiP] = useState(pipManager.isSmartPiPEnabled());
  const [draftCameraDevice, setDraftCameraDevice] = useState<string>(cameraDeviceId || "");
  const [draftMicDevice, setDraftMicDevice] = useState<string>(micDeviceId || "");
  const [draftSpeakerDevice, setDraftSpeakerDevice] = useState<string>(speakerDeviceId || "");
  const [devices, setDevices] = useState<MediaDeviceInfoGroup>({
    audioInputs: [],
    videoInputs: [],
    audioOutputs: [],
  });
  const [deviceWarning, setDeviceWarning] = useState("");
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const micMonitorStopRef = useRef<(() => void) | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  const [error, setError] = useState("");

  const stopMicTest = useCallback(() => {
    if (micMonitorStopRef.current) {
      try {
        micMonitorStopRef.current();
      } catch {
        // ignore cleanup error
      }
      micMonitorStopRef.current = null;
    }
    if (micStreamRef.current) {
      stopMediaStream(micStreamRef.current);
      micStreamRef.current = null;
    }
    setMicTesting(false);
    setMicLevel(0);
  }, []);

  const refreshDevices = useCallback(async () => {
    const grouped = await enumerateMediaDevices();
    setDevices(grouped);
  }, []);

  useEffect(() => {
    if (!modalOpen) {
      stopMicTest();
      return;
    }
    void refreshDevices();
    const unsubscribe = subscribeMediaDeviceChanges(() => {
      void refreshDevices();
    });
    return () => {
      unsubscribe();
      stopMicTest();
    };
  }, [modalOpen, refreshDevices, stopMicTest]);

  // Sync draft from props when modal opens
  useEffect(() => {
    if (modalOpen) {
      setDraftLock(Boolean(roomLock));
      setDraftNotif(!getCurrentSettings().disableChatSound);
      setDraftCamera(profile?.pref_camera_on ?? false);
      setDraftMic(profile?.pref_mic_on ?? false);
      setDraftSmartPiP(pipManager.isSmartPiPEnabled());
      setDraftCameraDevice(cameraDeviceId || "");
      setDraftMicDevice(micDeviceId || "");
      setDraftSpeakerDevice(speakerDeviceId || "");
      setDeviceWarning("");
      setError("");
    }
  }, [modalOpen, roomLock, profile, cameraDeviceId, micDeviceId, speakerDeviceId]);

  const handleToggleMicTest = async () => {
    if (micTesting) {
      stopMicTest();
      return;
    }
    setDeviceWarning("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: draftMicDevice ? { deviceId: { exact: draftMicDevice } } : true,
        video: false,
      });
      micStreamRef.current = stream;
      micMonitorStopRef.current = createMicVolumeMonitor(stream, (lvl) => setMicLevel(lvl));
      setMicTesting(true);
      await refreshDevices();
    } catch {
      stopMicTest();
      setDeviceWarning("Microphone permission was denied or the selected device is unavailable.");
    }
  };

  const handleSave = async () => {
    if (settingsOp.isPending) return;
    const opId = operationCoordinator.startOperation("settings", "save-room-settings");
    setError("");

    try {
      if (!user) throw new Error("Not logged in");

      // 1. Live Runtime Lock (in-memory control for active playback) - restricted to room managers
      if (canManageRoom && draftLock !== Boolean(roomLock)) {
        await setRoomLock(draftLock);
      }

      // 2. Save Local Settings
      updateSettings(
        JSON.stringify({
          ...getCurrentSettings(),
          disableChatSound: !draftNotif,
        })
      );
      pipManager.setSmartPiPEnabled(draftSmartPiP);
      onDevicePreferencesChange?.({
        cameraDeviceId: draftCameraDevice || undefined,
        micDeviceId: draftMicDevice || undefined,
        speakerDeviceId: draftSpeakerDevice || undefined,
      });

      await updateUserProfile({
        pref_camera_on: draftCamera,
        pref_mic_on: draftMic,
      });

      operationCoordinator.resolveOperation(opId);
      setModalOpen(false);
    } catch (err: any) {
      const sanitized = sanitizeServerErrorMessage(err);
      operationCoordinator.rejectOperation(opId, sanitized);
      setError(sanitized);
    }
  };

  return (
    <Modal
      opened={modalOpen}
      onClose={() => setModalOpen(false)}
      centered
      title={canManageRoom ? "Room Settings" : "Preferences"}
      radius="md"
      size={MODAL_SIZES.md}
      styles={{
        content: {
          background: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
          color: "var(--text-primary)",
          boxShadow: "var(--shadow-md)",
        },
        header: {
          background: "var(--bg-surface)",
          color: "var(--text-primary)",
          borderBottom: "1px solid var(--border-subtle)",
          padding: "18px 22px",
        },
        body: { padding: "0" },
        title: {
          fontWeight: 700,
          fontSize: "20px",
        }
      }}
    >
      <div style={{ padding: "20px 22px" }}>
        <Text size="sm" c="dimmed" mb="lg">
          {canManageRoom
            ? "Manage playback permissions and your personal watch preferences."
            : "Manage your personal watch preferences."}
        </Text>

        {error && (
          <Text color="red" size="sm" mb="md" fw={500}>
            {error}
          </Text>
        )}

        <Stack gap="xl">
          {/* ROOM PLAYBACK CONTROLS - Strictly excluded for non-hosts/non-owners */}
          {canManageRoom && (
            <>
              <div>
                <Text fw={700} size="xs" mb="sm" c="dimmed" style={{ letterSpacing: "0.08em" }}>
                  ROOM CONTROLS
                </Text>
                <Stack gap="md">
                  <Switch
                    label="Lock Playback Controls"
                    description={
                      isOwner
                        ? "Only you (the room host) can play, pause, seek, and change media."
                        : "Only the room host can modify playback lock permissions."
                    }
                    checked={draftLock}
                    onChange={(e) => setDraftLock(e.currentTarget.checked)}
                    size="md"
                  />
                  <div
                    style={{
                      padding: "12px 14px",
                      borderRadius: "8px",
                      background: "var(--bg-elevated)",
                      border: "1px solid var(--border-subtle)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <div>
                      <Text size="sm" fw={600} c="var(--text-primary)">
                        Participant Capacity
                      </Text>
                      <Text size="xs" c="dimmed">
                        Capacity is fixed for temporary rooms.
                      </Text>
                    </div>
                    <Text size="sm" fw={700} c="violet">
                      {maxParticipants} participants
                    </Text>
                  </div>
                </Stack>
              </div>

              <Divider />
            </>
          )}

          {/* LOCAL PREFERENCES */}
          <div>
            <Text fw={700} size="xs" mb="sm" c="dimmed" style={{ letterSpacing: "0.08em" }}>
              LOCAL PREFERENCES
            </Text>
            <Stack gap="md">
              <Switch
                label="Chat Notifications"
                description="Play an audible sound when new chat messages arrive."
                checked={draftNotif}
                onChange={(e) => setDraftNotif(e.currentTarget.checked)}
                size="md"
              />
              <Switch
                label="Camera Default"
                description="Automatically join rooms with your camera enabled."
                checked={draftCamera}
                onChange={(e) => setDraftCamera(e.currentTarget.checked)}
                size="md"
              />
              <Switch
                label="Microphone Default"
                description="Automatically join rooms with your microphone enabled."
                checked={draftMic}
                onChange={(e) => setDraftMic(e.currentTarget.checked)}
                size="md"
              />
              <Switch
                label="Smart Picture-in-Picture"
                description="Automatically float video in Picture-in-Picture when switching tabs or screens."
                checked={draftSmartPiP}
                onChange={(e) => setDraftSmartPiP(e.currentTarget.checked)}
                size="md"
              />
            </Stack>
          </div>

          <Divider />

          {/* AUDIO & VIDEO DEVICES */}
          <div>
            <Text fw={700} size="xs" mb="sm" c="dimmed" style={{ letterSpacing: "0.08em" }}>
              AUDIO &amp; VIDEO DEVICES
            </Text>
            <Stack gap="sm">
              <Select
                label="Camera"
                placeholder="System default"
                clearable
                value={draftCameraDevice || null}
                onChange={(val) => setDraftCameraDevice(val || "")}
                data={devices.videoInputs.map((d, idx) => ({
                  value: d.deviceId,
                  label: d.label || `Camera ${idx + 1}`,
                }))}
              />
              <Select
                label="Microphone"
                placeholder="System default"
                clearable
                value={draftMicDevice || null}
                onChange={(val) => setDraftMicDevice(val || "")}
                data={devices.audioInputs.map((d, idx) => ({
                  value: d.deviceId,
                  label: d.label || `Microphone ${idx + 1}`,
                }))}
              />
              <Select
                label="Speaker / Output"
                placeholder={isSpeakerSelectionSupported() ? "System default" : "Browser default (output routing unsupported)"}
                disabled={!isSpeakerSelectionSupported()}
                clearable
                value={draftSpeakerDevice || null}
                onChange={(val) => setDraftSpeakerDevice(val || "")}
                data={devices.audioOutputs.map((d, idx) => ({
                  value: d.deviceId,
                  label: d.label || `Speaker ${idx + 1}`,
                }))}
              />
              <Group gap="xs" mt={4}>
                <Button
                  size="xs"
                  variant="light"
                  color={micTesting ? "red" : "violet"}
                  onClick={() => void handleToggleMicTest()}
                >
                  {micTesting ? "Stop Mic Test" : "Test Microphone"}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    const ok = playSpeakerTestSound();
                    if (!ok) setDeviceWarning("Unable to play test tone on this device.");
                  }}
                >
                  Test Speaker
                </Button>
              </Group>
              {micTesting && (
                <Progress value={Math.min(100, micLevel)} color="violet" size="sm" aria-label="Microphone input level" />
              )}
              {deviceWarning && (
                <Text size="xs" c="orange">
                  {deviceWarning}
                </Text>
              )}
            </Stack>
          </div>
        </Stack>
      </div>
      
      {/* FOOTER */}
      <div style={{
        padding: "14px 22px",
        borderTop: "1px solid var(--border-subtle)",
        background: "var(--bg-elevated)",
        display: "flex",
        justifyContent: "flex-end",
        gap: "10px",
        borderBottomLeftRadius: "8px",
        borderBottomRightRadius: "8px"
      }}>
        <Button variant="default" onClick={() => setModalOpen(false)} disabled={settingsOp.isPending}>
          Cancel
        </Button>
        <Button color="violet" onClick={handleSave} loading={settingsOp.showSpinner} disabled={settingsOp.isPending}>
          Save Changes
        </Button>
      </div>
    </Modal>
  );
};
