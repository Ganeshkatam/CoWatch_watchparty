import React, { useContext, useState } from "react";
import { useHistory, Link } from "react-router-dom";
import {
  Container,
  Title,
  Text,
  Button,
  TextInput,
  Badge,
  Tabs,
  Accordion,
} from "@mantine/core";
import {
  IconCirclePlusFilled,
  IconUsers,
  IconArrowRight,
  IconScreenShare,
  IconBrandYoutubeFilled,
  IconBrowser,
  IconFile,
  IconMagnet,
  IconRefresh,
  IconMessageFilled,
  IconVideo,
  IconLock,
  IconCheck,
  IconX,
  IconDeviceDesktop,
  IconDeviceMobile,
  IconCompass,
  IconAlertCircle,
  IconFlame,
  IconInfoCircle,
  IconPlayerPlay,
  IconBolt,
  IconCloudOff,
  IconShieldCheck,
} from "@tabler/icons-react";
import styles from "./Home.module.css";
import { MetadataContext } from "../../MetadataContext";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";

import { parseRoomInput } from "../../utils/utils";
export { parseRoomInput };

export const Home: React.FC = () => {
  const history = useHistory();
  const { user } = useContext(MetadataContext);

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
          <div className={styles.heroBadge}>
            <span className={styles.statusDot} aria-hidden="true" />
            <span>The Social Watch Party Platform</span>
          </div>

          <h1 className={styles.heroHeadline}>
            Watch Together. <br />
            <span className={styles.gradientText}>Feel Like You're There.</span>
          </h1>

          <p className={styles.heroSubtitle}>
            Watch movies, shows, videos, and live streams together with friends — with built-in voice, video, chat,
            reactions, and flexible ways to bring your media in.
          </p>

          <div className={styles.actionDockWrapper}>
            <div className={styles.actionDock}>
              <Button
                size="lg"
                variant="gradient"
                gradient={{ from: "violet", to: "teal", deg: 135 }}
                leftSection={<IconCirclePlusFilled size={20} />}
                onClick={handleStartWatchParty}
                id="hero-start-party-btn"
                className={styles.startPartyButton}
              >
                Start a Watch Party
              </Button>

              <div className={styles.actionDockDivider} aria-hidden="true" />
              <div className={styles.mobileOrDivider} aria-hidden="true">
                <span>or join with code</span>
              </div>

              <form className={styles.quickJoinForm} onSubmit={handleQuickJoinSubmit}>
                <TextInput
                  size="md"
                  className={styles.quickJoinInput}
                  placeholder="Paste room link or code..."
                  value={quickJoinInput}
                  onChange={(e) => {
                    setQuickJoinInput(e.target.value);
                    if (quickJoinError) setQuickJoinError(null);
                  }}
                  aria-label="Room code or link"
                  leftSection={<IconCompass size={18} color="var(--text-muted)" />}
                />
                <Button
                  type="submit"
                  size="md"
                  variant="default"
                  rightSection={<IconArrowRight size={16} />}
                  id="hero-quick-join-btn"
                  className={styles.joinPartyButton}
                >
                  Join
                </Button>
              </form>
            </div>

            {quickJoinError && (
              <div className={styles.quickJoinError} role="alert">
                <IconAlertCircle size={14} style={{ verticalAlign: "middle", marginRight: 4 }} />
                {quickJoinError}
              </div>
            )}

            <div className={styles.heroTrustLine}>
              <span>Completely browser-based</span>
              <span className={styles.trustDot}>•</span>
              <span>Zero downloads or extensions</span>
              <span className={styles.trustDot}>•</span>
              <span>Free account to start</span>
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
                src="/screenshot_full.png"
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
                src="/cinema_theater_bg.jpg"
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

      {/* 3. Explore Media Sources (Tabs: What It Solves -> Key Capabilities -> Preview) */}
      <section className={styles.section} aria-labelledby="sources-heading">
        <Container size="xl">
          <div className={styles.sectionHeadingWrapper}>
            <div className={styles.sectionBadge}>Media Sources</div>
            <Title id="sources-heading" order={2} className={styles.sectionTitle}>
              Four ways to bring something to the party.
            </Title>
            <Text className={styles.sectionSubtitle}>
              Whether it is YouTube, a streaming service via cloud browser, a local video file, or your own screen, CoWatch makes it easy to share what you love.
            </Text>
          </div>

          <div className={styles.sourcesCard}>
            <Tabs defaultValue="youtube" color="violet" variant="outline">
              <Tabs.List grow>

                <Tabs.Tab value="youtube" leftSection={<IconBrandYoutubeFilled size={16} />}>
                  YouTube
                </Tabs.Tab>
                <Tabs.Tab value="screenshare" leftSection={<IconScreenShare size={16} />}>
                  Screen & Tab
                </Tabs.Tab>
                <Tabs.Tab value="videofile" leftSection={<IconFile size={16} />}>
                  Video Files & URLs
                </Tabs.Tab>
                <Tabs.Tab value="torrent" leftSection={<IconMagnet size={16} />}>
                  WebTorrent
                </Tabs.Tab>
              </Tabs.List>



              {/* Tab 2: YouTube */}
              <Tabs.Panel value="youtube">
                <div className={styles.sourceTabContent}>
                  <div className={styles.sourceDetails}>
                    <div className={styles.sourceTitle}>YouTube Watch Party</div>
                    <div className={styles.sourceWhatItSolves}>
                      Search, queue, and enjoy YouTube videos in high quality with shared playback controls.
                    </div>
                    <div className={styles.capabilityList}>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Integrated video search directly inside your watch party room</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Collaborative playlist queue for continuous viewing</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Independent local audio volume control for each listener</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourcePreviewVisual}>
                    <div className={styles.sourcePreviewBadge}>Native Player Integration</div>
                    <img
                      src="/previews/youtube.jpg"
                      alt="YouTube streaming interface"
                      className={styles.sourcePreviewImage}
                    />
                  </div>
                </div>
              </Tabs.Panel>

              {/* Tab 3: Screen & Tab */}
              <Tabs.Panel value="screenshare">
                <div className={styles.sourceTabContent}>
                  <div className={styles.sourceDetails}>
                    <div className={styles.sourceTitle}>Screen & Tab Sharing</div>
                    <div className={styles.sourceWhatItSolves}>
                      Share presentations, gameplay, design reviews, or browser tabs with room members.
                    </div>
                    <div className={styles.capabilityList}>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Share any active application window, desktop, or specific browser tab</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Integrated system audio forwarding directly to connected guests</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>No auxiliary drivers or virtual audio cables required</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourcePreviewVisual}>
                    <div className={styles.sourcePreviewBadge}>Browser Screen Capture</div>
                    <img
                      src="/previews/spring.jpg"
                      alt="Screen sharing showcase"
                      className={styles.sourcePreviewImage}
                    />
                  </div>
                </div>
              </Tabs.Panel>

              {/* Tab 4: Video Files & URLs */}
              <Tabs.Panel value="videofile">
                <div className={styles.sourceTabContent}>
                  <div className={styles.sourceDetails}>
                    <div className={styles.sourceTitle}>Video Files & Direct URLs</div>
                    <div className={styles.sourceWhatItSolves}>
                      Stream self-hosted videos, cloud files, or direct MP4/HLS links with synchronized seeking.
                    </div>
                    <div className={styles.capabilityList}>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Direct support for MP4, WebM, and HLS (.m3u8) video streams</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Drag and drop local video files directly into your room player</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Synchronized playback and timeline seeking across all viewers</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourcePreviewVisual}>
                    <div className={styles.sourcePreviewBadge}>Direct Stream Player</div>
                    <img
                      src="/previews/sintel.jpg"
                      alt="Direct video file playback"
                      className={styles.sourcePreviewImage}
                    />
                  </div>
                </div>
              </Tabs.Panel>

              {/* Tab 5: WebTorrent */}
              <Tabs.Panel value="torrent">
                <div className={styles.sourceTabContent}>
                  <div className={styles.sourceDetails}>
                    <div className={styles.sourceTitle}>WebTorrent Streams</div>
                    <div className={styles.sourceWhatItSolves}>
                      Stream video content directly from torrent magnet links using peer-to-peer web technology.
                    </div>
                    <div className={styles.capabilityList}>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Stream video on the fly without waiting for complete downloads</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Peer-to-peer mesh transfers directly inside modern web browsers</span>
                      </div>
                      <div className={styles.capabilityItem}>
                        <IconCheck size={18} className={styles.capabilityCheck} />
                        <span>Fully synchronized playback state across all connected room viewers</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.sourcePreviewVisual}>
                    <div className={styles.sourcePreviewBadge}>Peer-to-Peer Streaming</div>
                    <img
                      src="/previews/bunny.jpg"
                      alt="WebTorrent streaming player"
                      className={styles.sourcePreviewImage}
                    />
                  </div>
                </div>
              </Tabs.Panel>
            </Tabs>
          </div>
        </Container>
      </section>

      {/* 4. How It Works (Three Steps) */}
      <section className={styles.section} style={{ background: "var(--bg-elevated)" }} aria-labelledby="how-it-works-heading">
        <Container size="xl">
          <div className={styles.sectionHeadingWrapper}>
            <div className={styles.sectionBadge}>Frictionless Flow</div>
            <Title id="how-it-works-heading" order={2} className={styles.sectionTitle}>
              How CoWatch works in three steps.
            </Title>
            <Text className={styles.sectionSubtitle}>
              From creating a room to streaming together in seconds.
            </Text>
          </div>

          <div className={styles.stepsGrid}>
            <div className={styles.stepCard}>
              <div className={styles.stepNumber}>01</div>
              <div className={styles.stepTitle}>Create Your Room</div>
              <div className={styles.stepDescription}>
                Set your room title, configure optional passcodes for privacy, and choose between temporary or
                persistent rooms.
              </div>
            </div>

            <div className={styles.stepCard}>
              <div className={styles.stepNumber}>02</div>
              <div className={styles.stepTitle}>Share Link & Passcode</div>
              <div className={styles.stepDescription}>
                Send the room link and passcode directly to your friends via WhatsApp, Telegram, Discord, or quick
                copy.
              </div>
            </div>

            <div className={styles.stepCard}>
              <div className={styles.stepNumber}>03</div>
              <div className={styles.stepTitle}>Sign In & Watch Together</div>
              <div className={styles.stepDescription}>
                Sign in with your CoWatch account, enter the room passcode at the gateway, and start watching,
                talking, and reacting together.
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* 5. Platform Capabilities (Bento Grid) */}
      <section className={styles.section} aria-labelledby="capabilities-heading">
        <Container size="xl">
          <div className={styles.sectionHeadingWrapper}>
            <div className={styles.sectionBadge}>Party Features</div>
            <Title id="capabilities-heading" order={2} className={styles.sectionTitle}>
              Everything you need to hang out.
            </Title>
            <Text className={styles.sectionSubtitle}>
              Built from the ground up for watching together, talking together, and enjoying the moment.
            </Text>
          </div>

          <div className={styles.bentoGrid}>
            {/* Bento 1: Everything You Need for a Watch Party */}
            <div className={`${styles.bentoCard} ${styles.bentoLarge}`}>
              <div>
                <div className={styles.bentoIconWrapper}>
                  <IconVideo size={22} />
                </div>
                <div className={styles.bentoTitle} style={{ marginTop: 14 }}>
                  Everything You Need for a Watch Party
                </div>
                <div className={styles.bentoText}>
                  A unified shared theater combining video streaming, real-time voice and video, live text chat,
                  reactions, and collaborative controls in one seamless view.
                </div>
              </div>
              <div className={styles.partyDiagram} aria-hidden="true">
                <div className={styles.partyDiagramHeader}>
                  <span>Shared Room Experience</span>
                  <span style={{ color: "var(--color-success)", display: "flex", alignItems: "center", gap: 4 }}>
                    <IconCheck size={14} /> All-in-One Interface
                  </span>
                </div>
                <div className={styles.partyDiagramPills}>
                  <span className={styles.partyPill}>
                    <IconVideo size={14} color="var(--color-blue)" /> Video Chat
                  </span>
                  <span className={styles.partyPill}>
                    <IconMessageFilled size={14} color="var(--color-cyan)" /> Live Chat
                  </span>
                  <span className={styles.partyPill}>
                    <IconUsers size={14} color="var(--color-pink)" /> Friends Grid
                  </span>
                  <span className={styles.partyPill}>
                    <IconRefresh size={14} color="var(--color-violet)" /> Shared Playback
                  </span>
                </div>
              </div>
            </div>

            {/* Bento 2: Video & Voice Chat */}
            <div className={styles.bentoCard}>
              <div>
                <div className={styles.bentoIconWrapper}>
                  <IconMessageFilled size={22} />
                </div>
                <div className={styles.bentoTitle} style={{ marginTop: 14 }}>
                  Voice, Video & Live Reactions
                </div>
                <div className={styles.bentoText}>
                  Jump into voice or video chat with your friends right next to the stream. Real-time text messaging,
                  custom reactions, and presence keep everyone connected.
                </div>
              </div>
              <div className={styles.bentoImageWrapper}>
                <img
                  src="/reactions_preview.png"
                  alt="Real-time live reactions and chat preview"
                  className={styles.bentoPreviewImage}
                />
              </div>
            </div>

            {/* Bento 3: Host Permissions & Controls */}
            <div className={styles.bentoCard}>
              <div>
                <div className={styles.bentoIconWrapper}>
                  <IconLock size={22} />
                </div>
                <div className={styles.bentoTitle} style={{ marginTop: 14 }}>
                  Make the Room Yours
                </div>
                <div className={styles.bentoText}>
                  Flexible host controls, private room passcodes, collaborative playlists, and persistent rooms for
                  regular hangout nights.
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Badge size="sm" variant="light" color="teal">
                  Passcode Protected
                </Badge>
                <Badge size="sm" variant="light" color="violet">
                  Host Only
                </Badge>
              </div>
            </div>

            {/* Bento 4: Completely Browser-Based (Large) */}
            <div className={`${styles.bentoCard} ${styles.bentoLarge}`}>
              <div>
                <div className={styles.bentoIconWrapper}>
                  <IconBrowser size={22} />
                </div>
                <div className={styles.bentoTitle} style={{ marginTop: 14 }}>
                  Completely Browser-Based. Zero Installs.
                </div>
                <div className={styles.bentoText}>
                  CoWatch runs 100% inside your web browser. No desktop software, mobile app downloads, or browser extensions required. Friends just click the link on phone, tablet, or computer and join the party instantly.
                </div>
              </div>
              <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--text-secondary)" }}>
                  <IconCheck size={16} color="var(--color-success)" />
                  <span>Chrome, Safari, Firefox & Edge</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--text-secondary)" }}>
                  <IconCheck size={16} color="var(--color-success)" />
                  <span>Mobile & Desktop Web</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--text-secondary)" }}>
                  <IconCheck size={16} color="var(--color-success)" />
                  <span>No Extensions Needed</span>
                </div>
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* 6. Why CoWatch (Comparison Table) */}
      <section className={styles.section} aria-labelledby="comparison-heading">
        <Container size="xl">
          <div className={styles.sectionHeadingWrapper}>
            <div className={styles.sectionBadge}>Comparison</div>
            <Title id="comparison-heading" order={2} className={styles.sectionTitle}>
              Why friends choose CoWatch.
            </Title>
            <Text className={styles.sectionSubtitle}>
              A dedicated social watch room designed for hanging out together without the friction of screen-sharing tools or browser extensions.
            </Text>
          </div>

          <div className={styles.tableContainer}>
            <table className={styles.comparisonTable}>
              <thead>
                <tr>
                  <th>Capability</th>
                  <th className={styles.highlightColumn}>CoWatch</th>
                  <th>Discord Screen Share</th>
                  <th>Browser Extensions</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Completely Browser-Based (No Downloads)</td>
                  <td className={styles.highlightColumn}>
                    <IconCheck size={18} className={styles.checkIcon} /> 100% in browser
                  </td>
                  <td>
                    <IconX size={18} className={styles.crossIcon} /> App recommended
                  </td>
                  <td>
                    <IconX size={18} className={styles.crossIcon} /> Extension required
                  </td>
                </tr>
                <tr>
                  <td>Mobile Web Browser Support</td>
                  <td className={styles.highlightColumn}>
                    <IconCheck size={18} className={styles.checkIcon} /> Yes (Direct in browser)
                  </td>
                  <td>
                    <IconCheck size={18} className={styles.checkIcon} /> Requires mobile app
                  </td>
                  <td>
                    <IconX size={18} className={styles.crossIcon} /> Desktop only
                  </td>
                </tr>
                <tr>
                  <td>Shared Playback Across Clients</td>
                  <td className={styles.highlightColumn}>
                    <IconCheck size={18} className={styles.checkIcon} /> Shared room sync
                  </td>
                  <td>
                    <IconX size={18} className={styles.crossIcon} /> Stream broadcast only
                  </td>
                  <td>
                    <IconCheck size={18} className={styles.checkIcon} /> Variable
                  </td>
                </tr>
                <tr>
                  <td>Integrated Voice, Video & Chat in One Window</td>
                  <td className={styles.highlightColumn}>
                    <IconCheck size={18} className={styles.checkIcon} /> All-in-one
                  </td>
                  <td>
                    <IconX size={18} className={styles.crossIcon} /> Separate channel
                  </td>
                  <td>
                    <IconX size={18} className={styles.crossIcon} /> Chat only
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Container>
      </section>

      {/* 7. Frequently Asked Questions (FAQ Accordion) */}
      <section className={styles.section} aria-labelledby="faq-heading">
        <Container size="xl">
          <div className={styles.sectionHeadingWrapper}>
            <div className={styles.sectionBadge}>Frequently Asked Questions</div>
            <Title id="faq-heading" order={2} className={styles.sectionTitle}>
              Everything you need to know.
            </Title>
            <Text className={styles.sectionSubtitle}>
              Clear answers to common questions about CoWatch rooms, features, and security.
            </Text>
          </div>

          <div className={styles.faqWrapper}>
            <Accordion variant="separated" radius="md">
              <Accordion.Item value="account" className={styles.faqItem}>
                <Accordion.Control className={styles.faqControl}>
                  Is an account compulsory to join a watch party?
                </Accordion.Control>
                <Accordion.Panel className={styles.faqPanel}>
                  Yes. An account is compulsory for all participants to ensure verified identities,
                  room security, profile avatars, and a safe community experience. Sign up is fast and 100% free.
                </Accordion.Panel>
              </Accordion.Item>



              <Accordion.Item value="installs" className={styles.faqItem}>
                <Accordion.Control className={styles.faqControl}>
                  Do I or my guests need to install any app or browser extension?
                </Accordion.Control>
                <Accordion.Panel className={styles.faqPanel}>
                  No. CoWatch is completely browser-based. Neither hosts nor guests need to install software,
                  mobile apps, or browser extensions. Simply open the room link in any modern browser on your
                  phone, tablet, or computer.
                </Accordion.Panel>
              </Accordion.Item>

              <Accordion.Item value="mobile" className={styles.faqItem}>
                <Accordion.Control className={styles.faqControl}>
                  Can I use CoWatch on mobile devices?
                </Accordion.Control>
                <Accordion.Panel className={styles.faqPanel}>
                  Yes. CoWatch works directly in modern mobile browsers like Safari and Chrome with full playback,
                  voice, video, and chat. No mobile app download required.
                </Accordion.Panel>
              </Accordion.Item>

              <Accordion.Item value="pricing" className={styles.faqItem}>
                <Accordion.Control className={styles.faqControl}>
                  Is CoWatch free to use?
                </Accordion.Control>
                <Accordion.Panel className={styles.faqPanel}>
                  Yes, creating and joining rooms on CoWatch is free for community watch parties.
                </Accordion.Panel>
              </Accordion.Item>

              <Accordion.Item value="passcode" className={styles.faqItem}>
                <Accordion.Control className={styles.faqControl}>
                  How do room passcodes protect my session?
                </Accordion.Control>
                <Accordion.Panel className={styles.faqPanel}>
                  Protected rooms require members to enter the room passcode upon arrival at the gateway
                  before gaining access to the stream and chat.
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
          </div>
        </Container>
      </section>

      {/* 8. Use Cases & Security/Privacy Sections */}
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
              <svg viewBox="0 0 160 160" width="136" height="136" fill="none">
                <defs>
                  <linearGradient id="cw-shield-grad" x1="28" y1="20" x2="132" y2="144" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#A78BFA" />
                    <stop offset="55%" stopColor="#7C3AED" />
                    <stop offset="100%" stopColor="#4C1D95" />
                  </linearGradient>
                </defs>
                <ellipse
                  cx="80"
                  cy="84"
                  rx="68"
                  ry="24"
                  transform="rotate(-18 80 84)"
                  stroke="#8B5CF6"
                  strokeOpacity="0.45"
                  strokeWidth="2.5"
                />
                <path
                  d="M80 22L126 40V78C126 108 106.5 130.5 80 140C53.5 130.5 34 108 34 78V40L80 22Z"
                  fill="url(#cw-shield-grad)"
                  stroke="#DDD6FE"
                  strokeOpacity="0.45"
                  strokeWidth="2"
                />
                <rect x="61" y="72" width="38" height="30" rx="7" fill="#FFFFFF" />
                <path
                  d="M69 72V64C69 57.9 73.9 53 80 53C86.1 53 91 57.9 91 64V72"
                  stroke="#FFFFFF"
                  strokeWidth="6"
                  strokeLinecap="round"
                />
                <circle cx="80" cy="85" r="4" fill="#6D28D9" />
                <rect x="78.5" y="86" width="3" height="8" rx="1.5" fill="#6D28D9" />
              </svg>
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
