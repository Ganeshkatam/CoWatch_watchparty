import React from "react";
import { useHistory } from "react-router-dom";
import { Title, Text, Button } from "@mantine/core";
import { IconCirclePlusFilled, IconLogin } from "@tabler/icons-react";
import styles from "./MyRooms.module.css";

export const Hero: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const history = useHistory();

  return (
    <section className={styles.hero} aria-label="My Rooms Overview">
      <div className={styles.heroArtworkWrap} aria-hidden="true">
        <img
          src="/hero_bg.png"
          alt=""
          width={1200}
          height={540}
          decoding="async"
          fetchPriority="high"
          className={styles.heroArtwork}
        />
        <div className={styles.heroArtworkScrim} />
      </div>

      <div className={styles.heroContent}>
        <div className={styles.heroHeader}>
          <div className={styles.heroTitleBox}>
            <span className={styles.heroEyebrow}>Your Watch Parties</span>
            <Title order={1} className={styles.heroTitle}>
              My <span className={styles.heroTitleAccent}>Rooms</span>
            </Title>
            <Text className={styles.heroSubtitle}>
              Create, manage, and relive your watch parties — all in one place.
            </Text>

            <div className={styles.heroActions}>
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
              <Button
                size="sm"
                variant="default"
                leftSection={<IconLogin size={16} />}
                onClick={() => history.push("/join")}
                className={styles.heroJoinBtn}
              >
                Join with Code
              </Button>
            </div>
          </div>
        </div>

        <div className={styles.heroMetrics}>
          {children}
        </div>
      </div>
    </section>
  );
};
