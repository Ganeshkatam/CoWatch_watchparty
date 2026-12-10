import React from "react";
import { Modal, Button, Text, Stack, Card, Group, Badge } from "@mantine/core";
import { IconScreenShare } from "@tabler/icons-react";
import { MODAL_SIZES } from "../../utils/designSystem";

export const ScreenShareModal = ({
  closeModal,
  startScreenShare,
}: {
  closeModal: () => void;
  startScreenShare: (useMediaSoup: boolean) => void;
}) => {
  return (
    <Modal
      opened={true}
      onClose={closeModal}
      title="Share Your Screen"
      centered
      size={MODAL_SIZES.md}
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          Share your screen or a browser tab with everyone in the room. Audio sharing is supported when sharing a browser tab or entire screen.
        </Text>

        <Card
          withBorder
          padding="sm"
          radius="md"
          style={{
            background: "rgba(51, 154, 240, 0.1)",
            borderColor: "var(--mantine-color-blue-filled)",
          }}
        >
          <Stack gap="xs">
            <Group justify="space-between">
              <Group gap="xs">
                <IconScreenShare size={18} color="var(--mantine-color-blue-filled)" />
                <Text size="sm" fw={600}>Direct Share</Text>
              </Group>
              <Badge color="blue" variant="light">Direct P2P</Badge>
            </Group>
            <Text size="xs" c="dimmed">
              Shares directly with friends in the room via peer-to-peer WebRTC connection.
            </Text>
          </Stack>
        </Card>

        <Group justify="flex-end" gap="xs" mt="sm">
          <Button variant="default" onClick={closeModal}>
            Cancel
          </Button>
          <Button
            color="blue"
            leftSection={<IconScreenShare size={16} />}
            onClick={() => {
              startScreenShare(false);
              closeModal();
            }}
          >
            Share Screen
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};
