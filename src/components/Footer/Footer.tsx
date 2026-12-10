import { Link } from "react-router-dom";
import { Container } from "@mantine/core";
import styles from "./Footer.module.css";

const FOOTER_LINKS = [
  { to: "/about", label: "About" },
  { to: "/faq", label: "FAQ" },
  { to: "/terms", label: "Terms" },
  { to: "/privacy", label: "Privacy" },
  { to: "/support", label: "Support" },
  { to: "/community-guidelines", label: "Guidelines" },
] as const;

export const Footer = () => (
  <footer className={styles.footer}>
    <Container size="xl" py="lg">
      <div className={styles.inner}>
        <div className={styles.brandBlock}>
          <div className={styles.brandRow}>
            <span className={styles.brandName}>CoWatch</span>
            <span className={styles.copyright}>© {new Date().getFullYear()} CoWatch</span>
          </div>
          <div className={styles.attribution}>
            <span>Designed and Developed by</span>
            <Link to="/creator" className={styles.creatorLink}>
              Ganesh Reddy Katam
            </Link>
          </div>
        </div>

        <nav className={styles.links} aria-label="Footer navigation">
          {FOOTER_LINKS.map((item) => (
            <Link key={item.to} to={item.to} className={styles.link}>
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </Container>
  </footer>
);
