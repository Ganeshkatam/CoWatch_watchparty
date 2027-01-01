import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Badge, Button, Group, Modal, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconDownload, IconRefresh } from "@tabler/icons-react";
import { updateDetector } from "../../utils/updateDetector";
import {
  formatUpdateCountdown,
  getRemainingAutoRefreshMs,
  shouldAutoRefresh,
  shouldPromptUser,
} from "../../utils/updatePolicy";
import type { UpdateCheckResult } from "../../utils/appVersion";

const UPDATE_NOTIFICATION_ID = "cowatch-update-notification";

export const UpdatePrompt: React.FC = () => {
  const location = useLocation();
  const isWatchRoom = Boolean(location.pathname && location.pathname.startsWith("/watch/"));
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckResult>(() => updateDetector.getStatus());
  const [now, setNow] = useState<number>(() => Date.now());
  const shownBuildIdRef = useRef<string | null>(null);

  // 1. Subscribe to update detector results
  useEffect(() => {
    const unsubscribe = updateDetector.subscribe((result) => {
      setUpdateStatus(result);
    });
    return unsubscribe;
  }, []);

  // 2. Start background lifecycle triggers (startup delay, 5m timer, visibility, online)
  useEffect(() => {
    const stopDetector = updateDetector.start(() => {
      return Boolean(window.location.pathname && window.location.pathname.startsWith("/watch/"));
    });
    return stopDetector;
  }, []);

  // 3. React to route changes: re-evaluate active room context
  useEffect(() => {
    updateDetector.checkForUpdate(isWatchRoom);
  }, [location.pathname, isWatchRoom]);

  // 3b. Countdown tick + auto-refresh when recommended grace period expires outside watch rooms
  useEffect(() => {
    const latestBuildId = updateStatus.latest?.buildId;
    if (updateStatus.state !== "recommended" || isWatchRoom || !latestBuildId) {
      return;
    }
    const tick = () => {
      const currentNow = Date.now();
      setNow(currentNow);
      const firstDetectedAt = updateDetector.getFirstDetectedAt(latestBuildId);
      if (
        shouldAutoRefresh(
          updateStatus.state,
          updateStatus.current.buildId,
          latestBuildId,
          firstDetectedAt,
          updateDetector.getAutoRefreshedBuildId(),
          isWatchRoom,
          currentNow,
        )
      ) {
        updateDetector.markAutoRefreshed(latestBuildId);
        window.location.reload();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [updateStatus, isWatchRoom]);

  // 4. Manage notification display based on state and room context
  useEffect(() => {
    const latestBuildId = updateStatus.latest?.buildId;
    const dismissedBuildId = updateDetector.getDismissedBuildId();

    if (isWatchRoom) {
      // Defer prompt in active watch room to guarantee uninterrupted viewing
      notifications.hide(UPDATE_NOTIFICATION_ID);
      return;
    }

    if (shouldPromptUser(updateStatus.state, dismissedBuildId, latestBuildId)) {
      if (updateStatus.state === "recommended") {
        const remainingMs = getRemainingAutoRefreshMs(
          updateStatus.state,
          updateStatus.current.buildId,
          updateDetector.getFirstDetectedAt(latestBuildId),
          now,
        );
        const countdownLabel =
          remainingMs !== null ? `Auto-refreshing in ${formatUpdateCountdown(remainingMs)}` : null;

        const payload = {
          id: UPDATE_NOTIFICATION_ID,
          title: (
            <Group gap={10} wrap="nowrap">
              <img
                src="/update_rocket.webp"
                alt=""
                width={44}
                height={44}
                style={{
                  borderRadius: 10,
                  background: "linear-gradient(135deg, #24124d 0%, #4c1d95 100%)",
                  padding: 4,
                  flexShrink: 0,
                  objectFit: "contain",
                }}
              />
              <Stack gap={2}>
                <Badge size="xs" variant="light" color="violet" w="fit-content">
                  New Update
                </Badge>
                <Text fw={700} size="sm" lh={1.2}>
                  A New Version Is Available
                </Text>
              </Stack>
            </Group>
          ),
          message: (
            <Stack gap={10} mt={6}>
              <Text size="xs" c="dimmed">
                Get the latest features, performance improvements, and fixes.
                {countdownLabel ? ` ${countdownLabel}.` : ""}
              </Text>
              <Group justify="flex-end" gap={8}>
                <Button
                  variant="default"
                  size="compact-xs"
                  onClick={() => {
                    if (latestBuildId) {
                      updateDetector.dismissUpdate(latestBuildId);
                    }
                    notifications.hide(UPDATE_NOTIFICATION_ID);
                  }}
                >
                  Later
                </Button>
                <Button
                  variant="filled"
                  color="violet"
                  size="compact-xs"
                  leftSection={<IconDownload size={12} />}
                  onClick={() => {
                    window.location.reload();
                  }}
                >
                  Update Now
                </Button>
              </Group>
            </Stack>
          ),
          autoClose: false,
          withCloseButton: true,
        };
        if (shownBuildIdRef.current === latestBuildId) {
          notifications.update(payload);
        } else {
          shownBuildIdRef.current = latestBuildId ?? null;
          notifications.show(payload);
        }
      }
    } else {
      shownBuildIdRef.current = null;
      if (updateStatus.state !== "required") {
        notifications.hide(UPDATE_NOTIFICATION_ID);
      }
    }
  }, [updateStatus, isWatchRoom, now]);

  // If update is strictly required (incompatible protocol), show persistent non-dismissible modal
  if (updateStatus.state === "required") {
    return (
      <Modal
        opened={true}
        onClose={() => {}}
        withCloseButton={false}
        closeOnClickOutside={false}
        closeOnEscape={false}
        centered
        radius="md"
        title={
          <Group gap={8}>
            <IconAlertTriangle size={20} color="var(--color-warning, #f59e0b)" />
            <Text fw={600} size="md">
              Update Required
            </Text>
          </Group>
        }
      >
        <Stack gap={14}>
          <Text size="sm">
            CoWatch has been updated with critical protocol improvements. Please refresh your browser to continue using the application.
          </Text>
          <Group justify="flex-end" mt={6}>
            <Button
              color="violet"
              size="sm"
              leftSection={<IconRefresh size={14} />}
              onClick={() => {
                window.location.reload();
              }}
            >
              Update Now
            </Button>
          </Group>
        </Stack>
      </Modal>
    );
  }

  return null;
};
