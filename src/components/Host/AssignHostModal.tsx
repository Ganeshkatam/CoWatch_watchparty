import React, { useState, useEffect } from "react";
import { Modal, Button, Text, Radio, Loader } from "@mantine/core";
import { IconCrown, IconDoorExit } from "@tabler/icons-react";
import { useOperationState } from "../../hooks/useOperationState";
import { MODAL_SIZES } from "../../utils/designSystem";
import styles from "./AssignHostModal.module.css";

interface AssignHostModalProps {
  opened: boolean;
  onClose: () => void;
  participants: { id: string; [key: string]: any }[];
  nameMap: Record<string, string>;
  pictureMap: Record<string, string>;
  currentClientId: string;
  onAssignAndLeave: (targetClientId: string) => void;
  onLeaveDirectly: () => void;
  onEndSession?: () => void;
}

export const AssignHostModal: React.FC<AssignHostModalProps> = ({
  opened,
  onClose,
  participants,
  nameMap,
  pictureMap,
  currentClientId,
  onAssignAndLeave,
  onLeaveDirectly,
  onEndSession,
}) => {
  // Filter out the active host and screen share clients
  const candidates = participants.filter((p) => p.id !== currentClientId && !p.isScreenShare);
  const [selectedClientId, setSelectedClientId] = useState<string>("");
  const hostOp = useOperationState("host-authority", "transfer");

  // Select first available candidate whenever modal opens or candidates change
  useEffect(() => {
    if (opened) {
      if (candidates.length > 0) {
        setSelectedClientId((prev) => {
          const exists = candidates.some((c) => c.id === prev);
          return exists ? prev : candidates[0].id;
        });
      } else {
        setSelectedClientId("");
      }
    }
  }, [opened, participants, currentClientId]);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      centered
      title="Leave Room"
      radius="md"
      size={MODAL_SIZES.sm}
      className={styles.modalRoot}
      overlayProps={{
        backgroundOpacity: 0.55,
        blur: 4,
      }}
    >
      <Text className={styles.subtitle}>
        You are the host of this room. Choose a new host to manage the room before you exit, or leave directly.
      </Text>

      <div className={styles.participantList} role="radiogroup" aria-label="Select a new host">
        {candidates.length === 0 ? (
          <div className={styles.emptyState}>
            No other participants are currently in this room.
          </div>
        ) : (
          candidates.map((participant) => {
            const isSelected = selectedClientId === participant.id;
            const displayName = nameMap[participant.id] || participant.name || "Guest";
            const photoUrl = pictureMap[participant.id] || participant.picture;
            const initial = (displayName.charAt(0) || "U").toUpperCase();

            return (
              <div
                key={participant.id}
                role="radio"
                aria-checked={isSelected}
                tabIndex={0}
                className={`${styles.participantItem} ${
                  isSelected ? styles.participantItemSelected : ""
                }`}
                onClick={() => setSelectedClientId(participant.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedClientId(participant.id);
                  }
                }}
              >
                <div className={styles.participantInfo}>
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt={displayName}
                      className={styles.avatar}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  ) : (
                    <div className={styles.avatarFallback}>{initial}</div>
                  )}
                  <div className={styles.textGroup}>
                    <span className={styles.displayName} title={displayName}>
                      {displayName}
                    </span>
                  </div>
                </div>

                <Radio
                  checked={isSelected}
                  onChange={() => setSelectedClientId(participant.id)}
                  tabIndex={-1}
                  aria-hidden="true"
                  color="violet"
                  size="sm"
                />
              </div>
            );
          })
        )}
      </div>

      {candidates.length > 0 && !selectedClientId && (
        <Text size="xs" c="orange" mt="xs">
          Please choose someone to become the new host.
        </Text>
      )}

      <div className={styles.actionRow}>
        <Button variant="subtle" color="gray" size="sm" onClick={onClose} disabled={hostOp.isPending}>
          Cancel
        </Button>
        {onEndSession && (
          <Button
            variant="light"
            color="red"
            size="sm"
            onClick={() => {
              onClose();
              onEndSession();
            }}
            disabled={hostOp.isPending}
          >
            End Session
          </Button>
        )}
        {candidates.length === 0 && (
          <Button
            variant="light"
            color="red"
            size="sm"
            leftSection={<IconDoorExit size={15} />}
            onClick={onLeaveDirectly}
            disabled={hostOp.isPending}
          >
            Leave
          </Button>
        )}
        <Button
          variant="filled"
          color="violet"
          size="sm"
          leftSection={
            hostOp.showSpinner ? (
              <Loader size={15} color="white" />
            ) : (
              <IconCrown size={15} />
            )
          }
          disabled={!selectedClientId || hostOp.isPending}
          onClick={() => {
            if (selectedClientId && !hostOp.isPending) {
              onAssignAndLeave(selectedClientId);
            }
          }}
        >
          Assign & Leave
        </Button>
      </div>
    </Modal>
  );
};
