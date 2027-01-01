import React from "react";
import { Container, Paper, Title, Text, Accordion, List, Anchor, Button } from "@mantine/core";
import { useHistory, useLocation, Link } from "react-router-dom";
import { IconArrowLeft } from "@tabler/icons-react";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";
import { parseFaqParams, getFaqUrl, type FaqTopic } from "../../utils/routeParams";
import styles from "./Pages.module.css";

const BackButton = () => {
  const history = useHistory();
  return (
    <Button 
      variant="subtle" 
      color="gray" 
      onClick={() => {
        if (window.history.length > 1) {
          history.goBack();
        } else {
          history.push("/");
        }
      }} 
      leftSection={<IconArrowLeft size={16} />}
      mb="lg"
      px="xs"
      style={{
        color: "var(--text-secondary)",
        borderRadius: "var(--radius-sm)",
      }}
    >
      Go back
    </Button>
  );
};

export const Privacy = () => {
  useDocumentMetadata({
    title: "Privacy Policy | CoWatch",
    description: "Read the privacy policy for CoWatch. Learn how we handle rooms, data, transactional notifications, and user privacy.",
  });

  return (
    <div className={styles.pageContainer}>
      <BackButton />
      <div className={styles.contentCard}>
        <h1 className={styles.pageTitle}>Privacy Policy</h1>

        <h2 className={styles.sectionTitle}>Rooms & Viewing History</h2>
        <List className={styles.list} spacing="sm">
          <List.Item>By default, rooms are temporary and expire after inactivity.</List.Item>
          <List.Item>Room owners have the option to make rooms permanent, which can be changed at any time.</List.Item>
          <List.Item>We do not track, profile, or retain logs of the media content you watch in rooms.</List.Item>
        </List>

        <h2 className={styles.sectionTitle}>Account Information</h2>
        <List className={styles.list} spacing="sm">
          <List.Item>An account is required to host rooms or save preferences. Your username, display name, and avatar are displayed to participants in rooms you join.</List.Item>
          <List.Item>We never sell your personal information or email address to third parties.</List.Item>
          <List.Item>
            You can delete your account and associated profile data at any time from your Account Settings, or by contacting <Anchor href="mailto:support@cowatch.grkone.in" c="var(--color-violet)">support@cowatch.grkone.in</Anchor>.
          </List.Item>
          <List.Item>
            For security incidents, account compromise, or vulnerability disclosures, contact <Anchor href="mailto:security@cowatch.grkone.in" c="var(--color-violet)">security@cowatch.grkone.in</Anchor>. For business, billing, or administrative enquiries, contact <Anchor href="mailto:accounts@cowatch.grkone.in" c="var(--color-violet)">accounts@cowatch.grkone.in</Anchor>.
          </List.Item>
        </List>

        <h2 className={styles.sectionTitle}>Transactional Notifications & Email</h2>
        <List className={styles.list} spacing="sm">
          <List.Item>Automated authentication and non-interactive account notices are sent from <strong>noreply@cowatch.grkone.in</strong>, room invitations and updates from <strong>rooms@cowatch.grkone.in</strong>, and security alerts from <strong>security@cowatch.grkone.in</strong>.</List.Item>
          <List.Item>You can customize or disable email notification categories at any time in your Account Preferences.</List.Item>
          <List.Item>To protect your privacy, invalid or unsubscribed email addresses are protected using one-way cryptographic hashes rather than storing plaintext suppression records.</List.Item>
        </List>

        <h2 className={styles.sectionTitle}>Live Audio, Video & WebRTC</h2>
        <List className={styles.list} spacing="sm">
          <List.Item>Real-time voice, webcam, and screen sharing are delivered via encrypted WebRTC connections.</List.Item>
          <List.Item>Direct peer-to-peer media streaming inherently exchanges network addresses (IP addresses) between participants in the room to route audio and video.</List.Item>
        </List>



        <h2 className={styles.sectionTitle}>Third-Party Services</h2>
        <List className={styles.list} spacing="sm">
          <List.Item>
            Searching and streaming YouTube videos within CoWatch utilizes the YouTube API Services. Your interaction with YouTube content is governed by the <Anchor href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer" c="var(--color-violet)">Google Privacy Policy</Anchor>.
          </List.Item>
        </List>
      </div>
    </div>
  );
};

export const Terms = () => {
  useDocumentMetadata({
    title: "Terms of Service | CoWatch",
    description: "Read the terms of service for using CoWatch watch party platform.",
  });

  return (
    <div className={styles.pageContainer}>
      <BackButton />
      <div className={styles.contentCard}>
        <h1 className={styles.pageTitle}>Terms of Service</h1>
        
        <Text mb="md" c="var(--text-primary)" fw={500}>By using CoWatch, you agree to the following terms:</Text>
        <List className={styles.list} spacing="sm">
          <List.Item><strong>Age Requirement:</strong> You must be at least 18 years of age to register an account or use the service.</List.Item>
          <List.Item><strong>User Content & Rights:</strong> You warrant that you have all necessary rights, licenses, or permissions for any media content, URLs, files, or streams you share or broadcast in rooms.</List.Item>
          <List.Item><strong>Prohibited Conduct:</strong> You may not use the service to transmit illegal, infringing, defamatory, harassing, abusive, or sexually explicit material. Violating content will result in immediate termination.</List.Item>
          <List.Item><strong>Infrastructure Acceptable Use:</strong> Shared resources must be used solely for standard interactive browsing and media playback. Automated vulnerability scanning, cryptocurrency mining, denial-of-service attacks, and network probing are strictly prohibited.</List.Item>
          <List.Item><strong>Room Management & Moderation:</strong> Room hosts have authority over their rooms, including setting passcodes, participant locks, and kicking or banning users who disrupt the session. Users must respect room rules and host moderation actions.</List.Item>
          <List.Item><strong>Service Availability:</strong> CoWatch is provided on an "as is" and "as available" basis without warranties of uninterrupted uptime or error-free operation.</List.Item>
          <List.Item><strong>Account Suspension & Termination:</strong> We reserve the right to suspend or terminate accounts that violate these Terms, our Community Guidelines, or applicable laws.</List.Item>
        </List>

        <h2 className={styles.sectionTitle}>YouTube Content</h2>
        <Text mb="sm" c="var(--text-secondary)" style={{ fontSize: "14.5px", lineHeight: 1.65 }}>
          When playing YouTube videos through CoWatch, you are accessing YouTube content directly and agree to be bound by the <Anchor href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer" c="var(--color-violet)">YouTube Terms of Service</Anchor>.
        </Text>
      </div>
    </div>
  );
};

export const FAQ = () => {
  useDocumentMetadata({
    title: "Frequently Asked Questions | CoWatch",
    description: "Frequently asked questions about CoWatch, screensharing, and watch party features.",
  });

  const history = useHistory();
  const location = useLocation();
  const { topic } = parseFaqParams(location.search);

  return (
    <div className={styles.pageContainer}>
      <BackButton />
      <Title order={1} mb="xl" style={{ color: "var(--color-violet)", textAlign: "center", fontWeight: 800, fontSize: "clamp(24px, 4vw, 32px)" }}>
        Frequently Asked Questions
      </Title>
      
      <Accordion
        variant="separated"
        value={topic}
        onChange={(next) => history.replace(getFaqUrl((next as FaqTopic | null) ?? null))}
        styles={{
        item: {
          backgroundColor: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "14px",
          boxShadow: "var(--shadow-sm)",
          transition: "all 0.2s ease",
          marginBottom: "12px",
          overflow: "hidden",
        },
        control: {
          padding: "16px 20px",
          borderRadius: "14px",
          '&:hover': {
            backgroundColor: "var(--surface-hover)",
          },
        },
        label: {
          color: "var(--text-primary)",
        },
        content: {
          color: "var(--text-secondary)",
          lineHeight: 1.7,
          fontSize: "14.5px",
          padding: "0 20px 20px 20px",
        },
        chevron: {
          color: "var(--text-muted)",
        },
      }}>
        <Accordion.Item value="account">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              Is an account compulsory to join a watch party?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            Yes. An account is compulsory for all participants to ensure verified identities, room security, profile avatars, and a safe community experience. Sign up is fast and 100% free.
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="installs">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              Do I or my guests need to install any app or browser extension?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            No. CoWatch is completely browser-based. Neither hosts nor guests need to install software, mobile apps, or browser extensions. Simply open the room link in any modern browser on your phone, tablet, or computer.
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="mobile">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              Can I use CoWatch on mobile devices?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            Yes. CoWatch works directly in modern mobile browsers like Safari and Chrome with full playback, voice, video, and chat. No mobile app download required.
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="pricing">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              Is CoWatch free to use?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            Yes, creating and joining rooms on CoWatch is free for community watch parties.
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="passcode">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              How do room passcodes protect my session?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            Protected rooms require members to enter the room passcode upon arrival at the gateway before gaining access to the stream and chat.
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="audio-screensharing">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              How do I share audio when screensharing?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            To share system or media audio, use a Chromium-based browser (Google Chrome, Microsoft Edge, Brave) and select "Share tab audio" or "Share system audio" when prompted by your operating system.
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="room-limit">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              Is there a limit to how many people can be in a room?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            CoWatch rooms have an authoritative maximum limit of 10 participants per room. This ceiling ensures high-fidelity playback synchronization, low-latency peer-to-peer WebRTC video/audio chat, and stable streaming performance for all attendees.
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="cowatch-link">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              I own a website and I'd like to have a link that generates a CoWatch room with a specific video already set. How do I do this?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            You can link to <Anchor href={`${typeof window !== "undefined" ? window.location.origin : ""}/create?video=URL_HERE`} target="_blank" rel="noopener noreferrer" c="var(--color-violet)">{`${typeof window !== "undefined" ? window.location.origin : ""}/create?video=URL_HERE`}</Anchor> to do this!
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="about-cowatch">
          <Accordion.Control>
            <Text fw={600} size="md" c="var(--text-primary)">
              Where can I learn more about CoWatch's architecture, philosophy, and story?
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            Read our complete product philosophy, engineering tenets, privacy practices, and roadmap on the{" "}
            <Anchor component={Link} to="/about" c="var(--color-violet)" fw={600}>
              About CoWatch page
            </Anchor>.
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </div>
  );
};
