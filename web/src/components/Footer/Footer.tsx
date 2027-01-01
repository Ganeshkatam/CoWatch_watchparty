import { Link } from "react-router-dom";
import { Container, Button } from "@mantine/core";
import { IconUsers, IconArrowRight } from "@tabler/icons-react";
import styles from "./Footer.module.css";

const FOOTER_COLUMNS = [
  {
    title: "Product",
    links: [
      { to: "/", label: "Home" },
      { to: "/create", label: "Create Room" },
      { to: "/join", label: "Join Room" },
      { to: "/myrooms", label: "My Rooms" },
    ],
  },
  {
    title: "Resources",
    links: [
      { to: "/faq", label: "FAQ" },
      { to: "/support", label: "Support" },
      { to: "/community-guidelines", label: "Guidelines" },
    ],
  },
  {
    title: "Company",
    links: [
      { to: "/about", label: "About" },
      { to: "/creator", label: "Creator" },
      { to: "/privacy", label: "Privacy Policy" },
      { to: "/terms", label: "Terms of Service" },
    ],
  },
] as const;

export const Footer = () => (
  <footer className={styles.footer}>
    <Container size="xl" className={styles.container}>
      <div className={styles.footerCard}>
        <div className={styles.topGrid}>
        {/* Brand Column */}
        <div className={styles.brandBlock}>
          <Link to="/" className={styles.brandLink} aria-label="CoWatch Home">
            <img src="/logo192.png" alt="CoWatch" className={styles.brandLogo} />
            <span className={styles.brandName}>CoWatch</span>
          </Link>
          <p className={styles.tagline}>Watch together. Wherever you are.</p>
          <p className={styles.description}>
            A social watch-party platform to stream, watch, and hang out with your friends and family.
          </p>
        </div>

        {/* Navigation Columns */}
        <nav className={styles.columnsNav} aria-label="Footer navigation">
          {FOOTER_COLUMNS.map((col) => (
            <div key={col.title} className={styles.navColumn}>
              <h3 className={styles.columnTitle}>{col.title}</h3>
              <ul className={styles.columnList}>
                {col.links.map((item) => (
                  <li key={item.to}>
                    <Link to={item.to} className={styles.link}>
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        {/* Right CTA Card */}
        <div className={styles.ctaCard}>
          <div className={styles.ctaIcon}>
            <IconUsers size={20} />
          </div>
          <h3 className={styles.ctaTitle}>Start a watch party</h3>
          <p className={styles.ctaDescription}>
            Create a room and watch together with your friends.
          </p>
          <Button
            component={Link}
            to="/create"
            radius="xl"
            size="sm"
            rightSection={<IconArrowRight size={15} />}
            className={styles.ctaButton}
          >
            Create Room
          </Button>
        </div>
      </div>

      <div className={styles.bottomBar}>
        <span className={styles.copyright}>
          © {new Date().getFullYear()} CoWatch. All rights reserved.
        </span>
        <div className={styles.attribution}>
          <span>Designed and Developed by</span>
          <Link to="/creator" className={styles.creatorLink}>
            Ganesh Reddy Katam
          </Link>
        </div>
      </div>
      </div>
    </Container>
  </footer>
);
