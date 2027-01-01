import React from "react";
import { useHistory } from "react-router-dom";
import { Title, Text, Button } from "@mantine/core";
import {
  IconCirclePlusFilled,
  IconLogin,
  IconVideo,
} from "@tabler/icons-react";
import styles from "./MyRooms.module.css";

export const Hero: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const history = useHistory();

  return (
    <section className={styles.hero} aria-label="My Rooms Overview">
      <svg
        className={styles.heroWaves}
        viewBox="0 0 1440 280"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          className={styles.heroWavePrimary}
          d="M0,190 C220,120 420,250 720,175 C980,110 1210,45 1440,120 L1440,280 L0,280 Z"
        />
        <path
          className={styles.heroWaveSecondary}
          d="M0,235 C280,165 540,270 840,205 C1090,150 1270,115 1440,168 L1440,280 L0,280 Z"
        />
        <path
          className={styles.heroWaveHighlight}
          d="M-20,90 C180,35 350,155 620,105 C880,55 1120,0 1460,65 L1460,0 L-20,0 Z"
        />
      </svg>

      <div className={styles.heroInner}>
        <div className={styles.heroContent}>
          <div className={styles.heroTitleBox}>
            <div className={styles.heroTitleRow}>
              <Title order={1} className={styles.heroTitle}>
                My <span className={styles.heroTitleAccent}>Rooms</span>
              </Title>
              <span className={styles.heroTitleBadge} aria-hidden="true">
                <IconVideo size={22} stroke={2} />
              </span>
            </div>
            <Text className={styles.heroSubtitle}>
              Create, manage, and relive your watch parties.
            </Text>
          </div>

          <div className={styles.heroActions}>
            <Button
              size="md"
              variant="filled"
              leftSection={<IconCirclePlusFilled size={18} />}
              onClick={() => history.push("/create")}
              className={styles.heroNewRoomBtn}
            >
              New Room
            </Button>
            <Button
              size="md"
              variant="default"
              leftSection={<IconLogin size={18} />}
              onClick={() => history.push("/join")}
              className={styles.heroJoinBtn}
            >
              Join with Code
            </Button>
          </div>

          {children && (
            <div className={styles.heroMetrics}>
              {children}
            </div>
          )}
        </div>

        <div className={styles.heroIllustrationWrap} aria-hidden="true">
          <div className={styles.heroIllustrationGlow} />
          <img
            src="/my_rooms_hero.webp"
            alt=""
            width={1200}
            height={601}
            decoding="async"
            fetchPriority="high"
            className={styles.heroIllustration}
          />
        </div>
      </div>
    </section>
  );
};
