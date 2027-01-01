import React, { useContext, useState } from "react";
import { useHistory, Link } from "react-router-dom";
import {
  Container,
  Title,
  Text,
  Button,
  TextInput,
} from "@mantine/core";
import {
  IconCirclePlusFilled,
  IconUsers,
  IconArrowRight,
  IconScreenShare,
  IconBrandYoutubeFilled,
  IconFile,
  IconMagnet,
  IconRefresh,
  IconMessageFilled,
  IconVideo,
  IconLock,
  IconCheck,
  IconX,
  IconMinus,
  IconCompass,
  IconAlertCircle,
  IconFlame,
  IconPlayerPlay,
  IconBolt,
  IconCloudOff,
  IconShieldCheck,
  IconSearch,
  IconBrowser,
  IconList,
  IconVolume,
  IconScale,
  IconDeviceMobile,
  IconBrandDiscord,
  IconPuzzle,
  IconSparkles,
} from "@tabler/icons-react";
import styles from "./Home.module.css";
import { MetadataContext } from "../../MetadataContext";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";

import { parseRoomInput } from "../../utils/utils";
export { parseRoomInput };

export const Home: React.FC = () => {
  const history = useHistory();
  const { user } = useContext(MetadataContext);

  const [activeSource, setActiveSource] = useState<"youtube" | "screenshare" | "videofile" | "torrent">("youtube");
  const [quickJoinInput, setQuickJoinInput] = useState("");
  const [quickJoinError, setQuickJoinError] = useState<string | null>(null);

  useDocumentMetadata({
    title: "CoWatch - Watch Together with Friends",
    description:
      "A shared place to watch movies, shows, and streams with friends. Built-in voice, video, chat, reactions, and flexible ways to bring your media in.",
    canonicalUrl: "https://cowatch.grkone.in/",
    url: "https://cowatch.grkone.in/",
  });

  const handleStartWatchParty = () => {
    if (user) {
      history.push("/create");
    } else {
      history.push("/login?redirect=%2Fcreate");
    }
  };

  const handleQuickJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQuickJoinError(null);

    const roomId = parseRoomInput(quickJoinInput);
    if (roomId) {
      history.push(`/join/${roomId}`);
    } else {
      setQuickJoinError("Please enter a valid room code (e.g. rebel-structure-balance) or room link.");
    }
  };

  const handleScrollToHowItWorks = () => {
    const el = document.getElementById("how-it-works-heading");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className={styles.container}>
      {/* 1. Hero Section */}
      <section className={styles.hero} aria-label="Introduction">
        <div className={styles.heroBackdrop} aria-hidden="true">
          <div className={styles.heroDots} />
          <svg
            className={styles.heroArcs}
            viewBox="0 0 1440 820"
            preserveAspectRatio="xMidYMid slice"
          >
            <defs>
              <linearGradient id="cw-home-arc-tl" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.48" />
                <stop offset="60%" stopColor="#3b82f6" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="cw-home-arc-tl-stroke" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.1" />
              </linearGradient>
              <linearGradient id="cw-home-arc-br" x1="100%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
                <stop offset="55%" stopColor="#a78bfa" stopOpacity="0.14" />
                <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="cw-home-arc-br-stroke" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#e0e7ff" stopOpacity="0.15" />
                <stop offset="50%" stopColor="#ffffff" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#c4b5fd" stopOpacity="0.12" />
              </linearGradient>
            </defs>
            {/* Top-left layered glass arcs */}
            <path
              d="M-60,-40 L330,-40 C265,115 135,205 -60,245 Z"
              fill="url(#cw-home-arc-tl)"
              stroke="url(#cw-home-arc-tl-stroke)"
              strokeWidth="1.5"
            />
            <path
              d="M-60,-40 L455,-40 C355,105 180,185 -60,205 Z"
              fill="url(#cw-home-arc-tl)"
              fillOpacity="0.45"
            />
            {/* Bottom-right sweeping glass arcs */}
            <path
              d="M920,840 C1060,645 1230,540 1500,485 L1500,840 Z"
              fill="url(#cw-home-arc-br)"
              stroke="url(#cw-home-arc-br-stroke)"
              strokeWidth="1.4"
            />
            <path
              d="M1120,840 C1210,695 1335,605 1500,565 L1500,840 Z"
              fill="url(#cw-home-arc-br)"
              fillOpacity="0.55"
              stroke="url(#cw-home-arc-br-stroke)"
              strokeWidth="1"
            />
          </svg>
        </div>

        <div className={styles.heroGrid}>
        <div className={styles.heroContent}>
          <h1 className={styles.heroHeadline}>
            Watch Together. <br />
            <span className={styles.gradientText}>Feel Like You're There.</span>
          </h1>

          <p className={styles.heroSubtitle}>
            Watch movies, shows, videos, and live streams together with friends — with built-in voice, video, chat,
            reactions, and flexible ways to bring your media in.
          </p>

          <div className={styles.heroJoinBarWrapper}>
            <form className={styles.heroJoinBar} onSubmit={handleQuickJoinSubmit}>
              <TextInput
                size="md"
                className={styles.quickJoinInput}
                placeholder="Enter room code or paste room link..."
                value={quickJoinInput}
                onChange={(e) => {
                  setQuickJoinInput(e.target.value);
                  if (quickJoinError) setQuickJoinError(null);
                }}
                aria-label="Room code or link"
                leftSection={<IconSearch size={18} className={styles.heroJoinSearchIcon} />}
              />
              <Button
                type="submit"
                size="md"
                rightSection={<IconArrowRight size={16} />}
                id="hero-quick-join-btn"
                className={styles.joinPartyButton}
              >
                Join
              </Button>
            </form>

            {quickJoinError && (
              <div className={styles.quickJoinError} role="alert">
                <IconAlertCircle size={14} style={{ verticalAlign: "middle", marginRight: 4 }} />
                {quickJoinError}
              </div>
            )}
          </div>

          <div className={styles.heroCtaRow}>
            <Button
              size="lg"
              leftSection={<IconCirclePlusFilled size={20} />}
              onClick={handleStartWatchParty}
              id="hero-start-party-btn"
              className={styles.startPartyButton}
            >
              Start a Watch Party
            </Button>

            <Button
              size="lg"
              variant="default"
              leftSection={<IconPlayerPlay size={18} />}
              onClick={handleScrollToHowItWorks}
              className={styles.howItWorksButton}
            >
              How It Works
            </Button>
          </div>

          <div className={styles.heroTrustCards}>
            <div className={styles.heroTrustCard}>
              <div className={styles.heroTrustIcon}>
                <IconBrowser size={18} />
              </div>
              <div className={styles.heroTrustMeta}>
                <span className={styles.heroTrustTitle}>Browser-Based</span>
                <span className={styles.heroTrustDesc}>No installation</span>
              </div>
            </div>

            <div className={styles.heroTrustCard}>
              <div className={styles.heroTrustIcon}>
                <IconBolt size={18} />
              </div>
              <div className={styles.heroTrustMeta}>
                <span className={styles.heroTrustTitle}>Zero Downloads</span>
                <span className={styles.heroTrustDesc}>Just a link to join</span>
              </div>
            </div>

            <div className={styles.heroTrustCard}>
              <div className={styles.heroTrustIcon}>
                <IconShieldCheck size={18} />
              </div>
              <div className={styles.heroTrustMeta}>
                <span className={styles.heroTrustTitle}>Free to Start</span>
                <span className={styles.heroTrustDesc}>Create and join instantly</span>
              </div>
            </div>
          </div>
        </div>

        {/* Browser-style CoWatch Interface Showcase */}
        <div className={styles.showcaseWrapper} aria-label="CoWatch interface preview">
          <div className={styles.showcaseGlow} aria-hidden="true" />

          {/* Floating Experience Badges */}
          <div className={`${styles.floatingBadge} ${styles.floatingTopRight}`} aria-hidden="true">
            <IconFlame size={16} color="var(--color-warning, #f59e0b)" />
            <span>Reactions +24</span>
          </div>

          <div className={`${styles.floatingBadge} ${styles.floatingBottomLeft}`} aria-hidden="true">
            <IconVideo size={16} color="var(--color-teal, #14b8a6)" />
            <span>Voice & Video</span>
          </div>

          <div className={styles.studioFrame}>
            <div className={styles.studioTopBar}>
              <div className={styles.browserDots} aria-hidden="true">
                <span className={`${styles.browserDot} ${styles.browserDotClose}`} />
                <span className={`${styles.browserDot} ${styles.browserDotMin}`} />
                <span className={`${styles.browserDot} ${styles.browserDotMax}`} />
              </div>

              <div className={styles.browserUrlPill}>
                <IconLock size={12} color="var(--text-muted)" />
                <span>/join/movie-night</span>
              </div>

              <div className={styles.studioStatusPill}>
                <IconUsers size={14} color="var(--text-muted)" />
                <span>6 watching</span>
              </div>
            </div>

            <div className={styles.studioImageContainer}>
              <img
                src="/screenshot_full.webp"
                alt="CoWatch watch party live room with synchronized video playback, active friends, and live reactions"
                className={styles.studioScreenshot}
              />
            </div>
          </div>
        </div>
        </div>
      </section>

      {/* 2. A Shared Viewing Experience (Editorial Split) */}
      <section className={styles.quietSection} aria-labelledby="shared-experience-heading">
        <Container size="xl">
          <div className={styles.sharedGrid}>
            <div className={styles.sharedCopy}>
              <div className={styles.sharedAccentBar} aria-hidden="true" />
              <div>
                <Title id="shared-experience-heading" order={2} className={styles.sharedTitle}>
                  A Shared
                  <span className={styles.sharedTitleAccent}> Viewing Experience</span>
                </Title>
                <Text className={styles.sharedSubtitle}>
                  Create a room, bring your media, and watch together in perfect sync — with voice, video, and real-time chat.
                </Text>
              </div>
            </div>

            <div className={styles.sharedMediaFrame}>
              <img
                src="/cinema_theater_bg.webp"
                alt="Friends watching together in a CoWatch cinema room"
                loading="lazy"
                className={styles.sharedMediaImg}
              />
              <div className={styles.sharedPlayOverlay} aria-hidden="true">
                <IconPlayerPlay size={28} stroke={2.2} />
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* 3. How It Works (3-Step Sequence) */}
      <section className={styles.quietSection} aria-labelledby="how-it-works-heading">
        <Container size="xl">
          <div className={styles.howHeadingRow}>
            <span className={styles.howHeadingRule} aria-hidden="true" />
            <Title id="how-it-works-heading" order={2} className={styles.howHeading}>
              How It Works
            </Title>
            <span className={styles.howHeadingRule} aria-hidden="true" />
          </div>

          <div className={styles.howStepsGrid}>
            <div className={styles.howStep}>
              <div className={styles.howStepIconWrap}>
                <span className={styles.howStepNum}>1</span>
                <IconCirclePlusFilled size={24} />
              </div>
              <div className={styles.howStepBody}>
                <h3 className={styles.howStepTitle}>Create a Room</h3>
                <p className={styles.howStepText}>
                  Start a public or private room (with passcode).
                </p>
              </div>
            </div>

            <div className={styles.howStepConnector} aria-hidden="true" />

            <div className={styles.howStep}>
              <div className={styles.howStepIconWrap}>
                <span className={styles.howStepNum}>2</span>
                <IconPlayerPlay size={24} />
              </div>
              <div className={styles.howStepBody}>
                <h3 className={styles.howStepTitle}>Bring Your Media</h3>
                <p className={styles.howStepText}>
                  Use YouTube, a local video, screen share, or supported link.
                </p>
              </div>
            </div>

            <div className={styles.howStepConnector} aria-hidden="true" />

            <div className={styles.howStep}>
              <div className={styles.howStepIconWrap}>
                <span className={styles.howStepNum}>3</span>
                <IconUsers size={24} />
              </div>
              <div className={styles.howStepBody}>
                <h3 className={styles.howStepTitle}>Watch Together</h3>
                <p className={styles.howStepText}>
                  Join, chat, talk, react, and stay in sync.
                </p>
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* 4. Everything You Need to Watch Together */}
      <section className={styles.quietSection} aria-labelledby="capabilities-heading">
        <Container size="xl">
          <div className={styles.capabilitiesLayout}>
            <div className={styles.capabilitiesLead}>
              <Title id="capabilities-heading" order={2} className={styles.capabilitiesTitle}>
                Everything You Need to Watch Together
              </Title>
              <span className={styles.capabilitiesUnderline} aria-hidden="true" />
            </div>

            <div className={styles.capabilitiesGrid}>
              <div className={styles.capabilityRow}>
                <span className={styles.capabilityIcon}>
                  <IconRefresh size={19} stroke={2} />
                </span>
                <div>
                  <h3 className={styles.capabilityHeading}>Synchronized Playback</h3>
                  <p className={styles.capabilityDesc}>Everyone watches the same moment, in real time.</p>
                </div>
              </div>

              <div className={styles.capabilityRow}>
                <span className={styles.capabilityIcon}>
                  <IconVideo size={19} stroke={2} />
                </span>
                <div>
                  <h3 className={styles.capabilityHeading}>Voice &amp; Video</h3>
                  <p className={styles.capabilityDesc}>Talk and see each other while you watch.</p>
                </div>
              </div>

              <div className={styles.capabilityRow}>
                <span className={styles.capabilityIcon}>
                  <IconMessageFilled size={19} stroke={2} />
                </span>
                <div>
                  <h3 className={styles.capabilityHeading}>Real-Time Chat</h3>
                  <p className={styles.capabilityDesc}>Share thoughts, reactions, and stay connected.</p>
                </div>
              </div>

              <div className={styles.capabilityRow}>
                <span className={styles.capabilityIcon}>
                  <IconScreenShare size={19} stroke={2} />
                </span>
                <div>
                  <h3 className={styles.capabilityHeading}>Flexible Media</h3>
                  <p className={styles.capabilityDesc}>Use YouTube, local files, screen share, or WebTorrent.</p>
                </div>
              </div>

              <div className={styles.capabilityRow}>
                <span className={styles.capabilityIcon}>
                  <IconLock size={19} stroke={2} />
                </span>
                <div>
                  <h3 className={styles.capabilityHeading}>Private Rooms</h3>
                  <p className={styles.capabilityDesc}>Keep rooms open or protected with a passcode.</p>
                </div>
              </div>

              <div className={styles.capabilityRow}>
                <span className={styles.capabilityIcon}>
                  <IconBolt size={19} stroke={2} />
                </span>
                <div>
                  <h3 className={styles.capabilityHeading}>Lightweight &amp; Fast</h3>
                  <p className={styles.capabilityDesc}>Built for a smooth, browser-based watch party.</p>
                </div>
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* 3. Explore Media Sources */}
      <section className={styles.section} aria-labelledby="sources-heading">
        <Container size="xl">
          <div className={styles.sectionHeadingWrapper}>
            <div className={styles.sectionBadge}>
              <IconPlayerPlay size={13} />
              <span>Media Sources</span>
            </div>
            <Title id="sources-heading" order={2} className={styles.sectionTitle}>
              Four ways to bring something <span className={styles.sectionAccent}>to the party.</span>
            </Title>
            <Text className={styles.sectionSubtitle}>
              CoWatch brings together YouTube, screen and tab sharing, local video files or direct URLs, and WebTorrent streams.
            </Text>
          </div>

          <div className={styles.sourcesCard}>
            <div className={styles.sourcesLayout}>
              <div className={styles.sourceTabsList} role="tablist" aria-label="Media source options">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSource === "youtube"}
                  className={`${styles.sourceTabButton} ${activeSource === "youtube" ? styles.sourceTabButtonActive : ""}`}
                  onClick={() => setActiveSource("youtube")}
                >
                  <span className={`${styles.sourceTabIcon} ${styles.sourceIconYoutube}`}>
                    <IconBrandYoutubeFilled size={18} />
                  </span>
                  <span>YouTube</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSource === "screenshare"}
                  className={`${styles.sourceTabButton} ${activeSource === "screenshare" ? styles.sourceTabButtonActive : ""}`}
                  onClick={() => setActiveSource("screenshare")}
                >
                  <span className={styles.sourceTabIcon}>
                    <IconScreenShare size={18} />
                  </span>
                  <span>Screen &amp; Tab</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSource === "videofile"}
                  className={`${styles.sourceTabButton} ${activeSource === "videofile" ? styles.sourceTabButtonActive : ""}`}
                  onClick={() => setActiveSource("videofile")}
                >
                  <span className={styles.sourceTabIcon}>
                    <IconFile size={18} />
                  </span>
                  <span>Video Files &amp; URLs</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSource === "torrent"}
                  className={`${styles.sourceTabButton} ${activeSource === "torrent" ? styles.sourceTabButtonActive : ""}`}
                  onClick={() => setActiveSource("torrent")}
                >
                  <span className={styles.sourceTabIcon}>
                    <IconMagnet size={18} />
                  </span>
                  <span>WebTorrent</span>
                </button>
              </div>

              {activeSource === "youtube" && (
                <>
                  <div className={styles.sourceDetails} role="tabpanel">
                    <h3 className={styles.sourceTitle}>YouTube</h3>
                    <p className={styles.sourceWhatItSolves}>
                      Watch YouTube videos together with integrated search, a collaborative playlist queue, and independent local volume.
                    </p>
                    <div className={styles.sourceFeatureChips}>
                      <div className={styles.sourceFeatureChip}>
                        <IconSearch size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Search &amp; Play</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconList size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Shared Queue</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconVolume size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Local Volume</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourceBrowserFrame}>
                    <div className={styles.sourceBrowserBar} aria-hidden="true">
                      <span className={`${styles.browserDot} ${styles.browserDotClose}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMin}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMax}`} />
                    </div>
                    <div className={styles.sourceBrowserBody}>
                      <div className={styles.sourcePreviewVisual}>
                        <img
                          src="/previews/youtube.webp"
                          alt="YouTube streaming interface"
                          className={styles.sourcePreviewImage}
                        />
                      </div>
                      <div className={styles.sourcePlaylistRail} aria-hidden="true">
                        <div className={`${styles.sourcePlaylistItem} ${styles.sourcePlaylistItemActive}`}>
                          <span className={styles.sourcePlaylistThumb}><IconPlayerPlay size={12} /></span>
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {activeSource === "screenshare" && (
                <>
                  <div className={styles.sourceDetails} role="tabpanel">
                    <h3 className={styles.sourceTitle}>Screen &amp; Tab</h3>
                    <p className={styles.sourceWhatItSolves}>
                      Share presentations, gameplay, design reviews, or browser tabs with system audio directly to connected guests.
                    </p>
                    <div className={styles.sourceFeatureChips}>
                      <div className={styles.sourceFeatureChip}>
                        <IconBrowser size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Window or Tab</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconVolume size={18} className={styles.sourceFeatureChipIcon} />
                        <span>System Audio</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconBolt size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Zero Drivers</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourceBrowserFrame}>
                    <div className={styles.sourceBrowserBar} aria-hidden="true">
                      <span className={`${styles.browserDot} ${styles.browserDotClose}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMin}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMax}`} />
                    </div>
                    <div className={styles.sourceBrowserBody}>
                      <div className={styles.sourcePreviewVisual}>
                        <img
                          src="/previews/spring.webp"
                          alt="Screen sharing showcase"
                          className={styles.sourcePreviewImage}
                        />
                      </div>
                      <div className={styles.sourcePlaylistRail} aria-hidden="true">
                        <div className={`${styles.sourcePlaylistItem} ${styles.sourcePlaylistItemActive}`}>
                          <span className={styles.sourcePlaylistThumb}><IconScreenShare size={12} /></span>
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {activeSource === "videofile" && (
                <>
                  <div className={styles.sourceDetails} role="tabpanel">
                    <h3 className={styles.sourceTitle}>Video Files &amp; URLs</h3>
                    <p className={styles.sourceWhatItSolves}>
                      Stream self-hosted videos, local MP4/WebM files, or direct HLS (.m3u8) links with synchronized timeline seeking.
                    </p>
                    <div className={styles.sourceFeatureChips}>
                      <div className={styles.sourceFeatureChip}>
                        <IconFile size={18} className={styles.sourceFeatureChipIcon} />
                        <span>MP4 &amp; HLS</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconPlayerPlay size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Drag &amp; Drop</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconRefresh size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Synced Seek</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourceBrowserFrame}>
                    <div className={styles.sourceBrowserBar} aria-hidden="true">
                      <span className={`${styles.browserDot} ${styles.browserDotClose}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMin}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMax}`} />
                    </div>
                    <div className={styles.sourceBrowserBody}>
                      <div className={styles.sourcePreviewVisual}>
                        <img
                          src="/previews/sintel.webp"
                          alt="Direct video file playback"
                          className={styles.sourcePreviewImage}
                        />
                      </div>
                      <div className={styles.sourcePlaylistRail} aria-hidden="true">
                        <div className={`${styles.sourcePlaylistItem} ${styles.sourcePlaylistItemActive}`}>
                          <span className={styles.sourcePlaylistThumb}><IconFile size={12} /></span>
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {activeSource === "torrent" && (
                <>
                  <div className={styles.sourceDetails} role="tabpanel">
                    <h3 className={styles.sourceTitle}>WebTorrent</h3>
                    <p className={styles.sourceWhatItSolves}>
                      Stream video content directly from magnet links using peer-to-peer web technology without waiting for full downloads.
                    </p>
                    <div className={styles.sourceFeatureChips}>
                      <div className={styles.sourceFeatureChip}>
                        <IconBolt size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Instant Stream</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconMagnet size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Peer-to-Peer</span>
                      </div>
                      <div className={styles.sourceFeatureChip}>
                        <IconRefresh size={18} className={styles.sourceFeatureChipIcon} />
                        <span>Synced State</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourceBrowserFrame}>
                    <div className={styles.sourceBrowserBar} aria-hidden="true">
                      <span className={`${styles.browserDot} ${styles.browserDotClose}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMin}`} />
                      <span className={`${styles.browserDot} ${styles.browserDotMax}`} />
                    </div>
                    <div className={styles.sourceBrowserBody}>
                      <div className={styles.sourcePreviewVisual}>
                        <img
                          src="/previews/bunny.webp"
                          alt="WebTorrent streaming player"
                          className={styles.sourcePreviewImage}
                        />
                      </div>
                      <div className={styles.sourcePlaylistRail} aria-hidden="true">
                        <div className={`${styles.sourcePlaylistItem} ${styles.sourcePlaylistItemActive}`}>
                          <span className={styles.sourcePlaylistThumb}><IconMagnet size={12} /></span>
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                        <div className={styles.sourcePlaylistItem}>
                          <span className={styles.sourcePlaylistThumb} />
                          <span className={styles.sourcePlaylistLine} />
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </Container>
      </section>

      {/* 4. Why CoWatch (Comparison Table) */}
      <section className={styles.section} aria-labelledby="comparison-heading">
        <Container size="xl">
          <div className={styles.sectionHeadingWrapper}>
            <div className={styles.sectionBadge}>
              <IconScale size={13} />
              <span>Why CoWatch</span>
            </div>
            <Title id="comparison-heading" order={2} className={styles.sectionTitle}>
              Why friends choose <span className={styles.sectionAccent}>CoWatch.</span>
            </Title>
            <Text className={styles.sectionSubtitle}>
              Dedicated social watch rooms without the friction of screen-sharing tools or browser extensions.
            </Text>
          </div>

          <div className={styles.tableContainer}>
            <table className={styles.comparisonTable}>
              <thead>
                <tr>
                  <th>Capability</th>
                  <th className={styles.cowatchHeader}>
                    <span className={styles.tableColHeading}>
                      <IconSparkles size={16} />
                      <span>CoWatch</span>
                    </span>
                  </th>
                  <th>
                    <span className={styles.tableColHeading}>
                      <IconBrandDiscord size={17} />
                      <span>Discord Screen Share</span>
                    </span>
                  </th>
                  <th>
                    <span className={styles.tableColHeading}>
                      <IconPuzzle size={17} />
                      <span>Browser Extensions</span>
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <span className={styles.capabilityCell}>
                      <IconBrowser size={17} className={styles.capabilityCellIcon} />
                      <span>Browser-based, no downloads</span>
                    </span>
                  </td>
                  <td className={styles.cowatchCell}>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusSuccess}`}>
                        <IconCheck size={13} stroke={3} />
                      </span>
                      <span>100% in browser</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusWarn}`}>
                        <IconMinus size={13} stroke={3} />
                      </span>
                      <span>App recommended</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusWarn}`}>
                        <IconMinus size={13} stroke={3} />
                      </span>
                      <span>Extension required</span>
                    </span>
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className={styles.capabilityCell}>
                      <IconDeviceMobile size={17} className={styles.capabilityCellIcon} />
                      <span>Mobile web support</span>
                    </span>
                  </td>
                  <td className={styles.cowatchCell}>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusSuccess}`}>
                        <IconCheck size={13} stroke={3} />
                      </span>
                      <span>Direct in browser</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusWarn}`}>
                        <IconMinus size={13} stroke={3} />
                      </span>
                      <span>Requires mobile app</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusDanger}`}>
                        <IconX size={13} stroke={3} />
                      </span>
                      <span>Desktop only</span>
                    </span>
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className={styles.capabilityCell}>
                      <IconRefresh size={17} className={styles.capabilityCellIcon} />
                      <span>Shared playback</span>
                    </span>
                  </td>
                  <td className={styles.cowatchCell}>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusSuccess}`}>
                        <IconCheck size={13} stroke={3} />
                      </span>
                      <span>Shared room sync</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusWarn}`}>
                        <IconMinus size={13} stroke={3} />
                      </span>
                      <span>Stream broadcast only</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusWarn}`}>
                        <IconMinus size={13} stroke={3} />
                      </span>
                      <span>Variable</span>
                    </span>
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className={styles.capabilityCell}>
                      <IconUsers size={17} className={styles.capabilityCellIcon} />
                      <span>Voice, video &amp; chat</span>
                    </span>
                  </td>
                  <td className={`${styles.cowatchCell} ${styles.cowatchCellLast}`}>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusSuccess}`}>
                        <IconCheck size={13} stroke={3} />
                      </span>
                      <span>All-in-one</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusWarn}`}>
                        <IconMinus size={13} stroke={3} />
                      </span>
                      <span>Separate channel</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDotIcon} ${styles.statusWarn}`}>
                        <IconMinus size={13} stroke={3} />
                      </span>
                      <span>Chat only</span>
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Container>
      </section>

      {/* 7. Use Cases & Security/Privacy Sections */}
      <section className={styles.quietSection} aria-labelledby="use-cases-heading">
        <Container size="xl">
          <div className={styles.useCasesLayout}>
            <div className={styles.useCasesLead}>
              <span className={styles.eyebrowLabel}>USE CASES</span>
              <Title id="use-cases-heading" order={2} className={styles.useCasesTitle}>
                Watch Together in{" "}
                <span className={styles.sharedTitleAccent}>Your Own Way</span>
              </Title>
              <span className={styles.capabilitiesUnderline} aria-hidden="true" />
              <Text className={styles.useCasesSubtitle}>
                Different moments, same shared experience. CoWatch fits the way you watch.
              </Text>
            </div>

            <div className={styles.useCasesGrid}>
              <div className={`${styles.useCaseCard} ${styles.useCaseViolet}`}>
                <div className={styles.useCaseArt} aria-hidden="true">
                  <svg viewBox="0 0 80 72" width="68" height="60" fill="none">
                    <ellipse cx="40" cy="20" rx="18" ry="10" fill="#FEF08A" />
                    <circle cx="30" cy="18" r="7" fill="#FDE047" />
                    <circle cx="40" cy="14" r="8" fill="#FEF9C3" />
                    <circle cx="50" cy="18" r="7" fill="#FDE047" />
                    <path d="M22 24H58L52 62C51.6 64.5 49.5 66 47 66H33C30.5 66 28.4 64.5 28 62L22 24Z" fill="#EF4444" />
                    <path d="M30 24H37L36 66H33L30 24Z" fill="#FFFBEB" />
                    <path d="M43 24H50L47 66H44L43 24Z" fill="#FFFBEB" />
                  </svg>
                </div>
                <h3 className={styles.useCaseTitle}>Movie Nights</h3>
                <p className={styles.useCaseText}>
                  Watch your favorite movies together with friends.
                </p>
              </div>

              <div className={`${styles.useCaseCard} ${styles.useCaseTeal}`}>
                <div className={styles.useCaseArt} aria-hidden="true">
                  <svg viewBox="0 0 80 72" width="68" height="60" fill="none">
                    <g transform="rotate(-10 24 22)">
                      <rect x="16" y="14" width="48" height="11" rx="3" fill="#334155" />
                      <path d="M22 14L27 25M34 14L39 25M46 14L51 25" stroke="#E2E8F0" strokeWidth="3.5" />
                    </g>
                    <rect x="16" y="25" width="48" height="36" rx="7" fill="#1E293B" />
                    <path d="M35 36.5L47 43L35 49.5V36.5Z" fill="#F8FAFC" />
                  </svg>
                </div>
                <h3 className={styles.useCaseTitle}>Binge Shows</h3>
                <p className={styles.useCaseText}>
                  Catch up on series, episodes, or entire seasons.
                </p>
              </div>

              <div className={`${styles.useCaseCard} ${styles.useCaseAmber}`}>
                <div className={styles.useCaseArt} aria-hidden="true">
                  <svg viewBox="0 0 80 72" width="68" height="60" fill="none">
                    <circle cx="22" cy="30" r="8" fill="#FDBA74" />
                    <path d="M11 54C11 46.8 15.9 42 22 42C28.1 42 33 46.8 33 54H11Z" fill="#FB923C" />
                    <circle cx="58" cy="30" r="8" fill="#FDBA74" />
                    <path d="M47 54C47 46.8 51.9 42 58 42C64.1 42 69 46.8 69 54H47Z" fill="#FB923C" />
                    <circle cx="40" cy="26" r="10" fill="#8B5CF6" />
                    <path d="M25 56C25 46.6 31.7 40 40 40C48.3 40 55 46.6 55 56H25Z" fill="#6D28D9" />
                    <path d="M34 11L32 6M40 10V4M46 11L48 6" stroke="#F97316" strokeWidth="2.4" strokeLinecap="round" />
                  </svg>
                </div>
                <h3 className={styles.useCaseTitle}>Remote Friends</h3>
                <p className={styles.useCaseText}>
                  Stay connected and watch together, no matter the distance.
                </p>
              </div>
            </div>
          </div>

          <div className={styles.sectionHairline} aria-hidden="true" />

          <div className={styles.securityLayout} aria-labelledby="security-heading">
            <div className={styles.securityArtWrap} aria-hidden="true">
              <img
                src="/security_shield.webp"
                alt=""
                width={150}
                height={150}
                loading="lazy"
                className={styles.securityArtImg}
              />
            </div>

            <div className={styles.securityContent}>
              <span className={styles.eyebrowLabel}>SECURITY &amp; PRIVACY</span>
              <Title id="security-heading" order={2} className={styles.securityTitle}>
                Your Watch Parties, Your Control
              </Title>
              <Text className={styles.securitySubtitle}>
                A private, secure, and flexible space to watch together.
              </Text>

              <div className={styles.securityGrid}>
                <div className={styles.securityItem}>
                  <span className={styles.securityItemIcon}>
                    <IconLock size={19} stroke={2} />
                  </span>
                  <h3 className={styles.securityItemTitle}>Private Rooms</h3>
                  <p className={styles.securityItemText}>
                    Create invite-only rooms with a passcode.
                  </p>
                </div>

                <div className={styles.securityItem}>
                  <span className={styles.securityItemIcon}>
                    <IconUsers size={19} stroke={2} />
                  </span>
                  <h3 className={styles.securityItemTitle}>Room Controls</h3>
                  <p className={styles.securityItemText}>
                    Manage who can join, watch, and interact.
                  </p>
                </div>

                <div className={styles.securityItem}>
                  <span className={styles.securityItemIcon}>
                    <IconCloudOff size={19} stroke={2} />
                  </span>
                  <h3 className={styles.securityItemTitle}>No Media Storage</h3>
                  <p className={styles.securityItemText}>
                    Your media stays with you, not on our servers.
                  </p>
                </div>

                <div className={styles.securityItem}>
                  <span className={styles.securityItemIcon}>
                    <IconShieldCheck size={19} stroke={2} />
                  </span>
                  <h3 className={styles.securityItemTitle}>Privacy First</h3>
                  <p className={styles.securityItemText}>
                    Designed to keep your watching private.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* 9. Bottom Final Call to Action */}
      <section className={styles.finalCtaSection} aria-label="Call to action">
        <div className={styles.finalCtaBanner}>
          <div className={styles.finalCtaLeft}>
            <div className={styles.finalCtaMark} aria-hidden="true">
              <IconPlayerPlay size={26} stroke={2.2} />
            </div>
            <div className={styles.finalCtaText}>
              <h2 className={styles.finalCtaTitle}>Ready to Start?</h2>
              <p className={styles.finalCtaSubtitle}>
                Create a room, invite your friends, and enjoy together.
              </p>
            </div>
          </div>

          <div className={styles.finalCtaButtons}>
            <Button
              size="lg"
              onClick={handleStartWatchParty}
              id="footer-start-party-btn"
              leftSection={<IconPlayerPlay size={18} />}
              className={styles.finalCtaPrimaryBtn}
            >
              Start a Watch Party
            </Button>
            <Button
              component={Link}
              to="/join"
              size="lg"
              variant="default"
              leftSection={<IconCompass size={18} />}
              id="footer-join-party-btn"
              className={styles.finalCtaSecondaryBtn}
            >
              Join Existing Room
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
};
