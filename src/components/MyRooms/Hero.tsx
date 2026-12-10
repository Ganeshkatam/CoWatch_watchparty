import React from "react";
import { useHistory } from "react-router-dom";
import { Title, Text, Button } from "@mantine/core";
import { IconCirclePlusFilled } from "@tabler/icons-react";
import styles from "./MyRooms.module.css";

export const Hero: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const history = useHistory();

  return (
    <header className={styles.hero}>
      <div className={styles.heroContent}>
        <div className={styles.heroHeader}>
          <div className={styles.heroTitleBox}>
            <Title order={1} className={styles.heroTitle}>My Rooms</Title>
            <Text className={styles.heroSubtitle}>
              Manage your watch parties, monitor active rooms, and jump back in.
            </Text>
          </div>

          <Button
            size="sm"
            variant="gradient"
            gradient={{ from: "violet", to: "indigo", deg: 135 }}
            leftSection={<IconCirclePlusFilled size={16} />}
            onClick={() => history.push("/create")}
            className={styles.heroNewRoomBtn}
          >
            New Room
          </Button>
        </div>

        <div className={styles.heroMetrics}>
          {children}
        </div>
      </div>
    </header>
  );
};
