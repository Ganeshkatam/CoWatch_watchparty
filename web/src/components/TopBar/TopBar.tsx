import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useHistory, useLocation } from "react-router-dom";
import { apiFetch } from "../../utils/utils";
import { supabase } from "../../utils/supabaseClient";
import { authClient, isCustomAuthEnabled } from "../../utils/authClient";
import { Avatar, Burger, Button, Drawer, Menu, Text, Tooltip } from "@mantine/core";
import type { User } from "@supabase/supabase-js";
import styles from "./TopBar.module.css";
import { MetadataContext } from "../../MetadataContext";
import {
  IconCirclePlusFilled,
  IconDeviceTv,
  IconLogin,
  IconLogout,
  IconX,
  IconSettings,
  IconCheck,
  IconDeviceDesktop,
  IconSun,
  IconMoon,
  IconUsers,
  IconHome,
  IconHelpCircle,
  IconInfoCircle,
  IconUser,
  IconSquarePlus,
} from "@tabler/icons-react";
import { useAppearance } from "../../theme/ThemeProvider";
import { TopBarSearch } from "./TopBarSearch";
import { NotificationBell } from "../Notifications/NotificationBell";

let hasPlayedLogoReveal = false;
const SCROLL_TOP_THRESHOLD = 12;

export const ThemeMenuItems = () => {
  const { appearance, setAppearance } = useAppearance();

  return (
    <>
      <Menu.Label>Theme</Menu.Label>
      <Menu.Item
        onClick={() => setAppearance("system")}
        leftSection={<IconDeviceDesktop size={16} stroke={1.5} />}
        rightSection={
          appearance === "system" ? (
            <IconCheck size={14} stroke={2.5} color="var(--color-violet)" />
          ) : null
        }
      >
        System
      </Menu.Item>
      <Menu.Item
        onClick={() => setAppearance("light")}
        leftSection={<IconSun size={16} stroke={1.5} />}
        rightSection={
          appearance === "light" ? (
            <IconCheck size={14} stroke={2.5} color="var(--color-violet)" />
          ) : null
        }
      >
        Light
      </Menu.Item>
      <Menu.Item
        onClick={() => setAppearance("mantine")}
        leftSection={<IconMoon size={16} stroke={1.5} />}
        rightSection={
          appearance === "mantine" ? (
            <IconCheck size={14} stroke={2.5} color="var(--color-violet)" />
          ) : null
        }
      >
        Dark
      </Menu.Item>
    </>
  );
};

export const ThemeToggleQuickButton = () => {
  const { resolvedColorScheme, setAppearance } = useAppearance();
  const isDark = resolvedColorScheme === "dark";

  const handleToggle = () => {
    setAppearance(isDark ? "light" : "mantine");
  };

  return (
    <Tooltip
      label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      withArrow
    >
      <button
        type="button"
        className={styles.themeToggleBtn}
        onClick={handleToggle}
        aria-label="Toggle theme"
      >
        {isDark ? (
          <IconSun size={18} stroke={1.5} />
        ) : (
          <IconMoon size={18} stroke={1.5} />
        )}
      </button>
    </Tooltip>
  );
};

export interface CreateRoomResponse {
  roomId: string;
  joiningId?: string;
  name?: string;
  accessPolicy?: "open" | "passcode";
}

export async function createRoom(
  user: User | null | undefined,
  openNewTab: boolean | undefined,
  video: string = "",
  options: {
    roomTitle: string;
    roomDescription?: string;
    coverPhoto?: string;
    accessPolicy?: "open" | "passcode";
    passcode?: string;
    isPermanent?: boolean;
    durationHours?: number;
    isChatDisabled?: boolean;
    lock?: boolean;
    noRedirect?: boolean;
    maxParticipants?: number;
  }
) {
  let data: CreateRoomResponse;
  const sanitizedOptions =
    options.accessPolicy === "open"
      ? { ...options, passcode: undefined }
      : options;
  try {
    data = await apiFetch<CreateRoomResponse>("/createRoom", {
      method: "POST",
      requireAuth: true,
      body: {
        video,
        ...sanitizedOptions,
      },
    });
  } catch (err: any) {
    const errorObj = err.error || err;
    let message = err.message || "Failed to create room.";
    let code: string | undefined = err.code;

    if (typeof errorObj === "string") {
      message = errorObj;
    } else if (errorObj && typeof errorObj === "object") {
      message = errorObj.message || errorObj.code || message;
      code = errorObj.code;
    }

    const formattedErr: any = new Error(message);
    formattedErr.code = code;
    formattedErr.status = err.status;
    formattedErr.error = errorObj;
    throw formattedErr;
  }
  const targetId = data.roomId || data.name || "";

  if (options?.noRedirect) {
    return targetId;
  }

  const safeTarget = targetId.startsWith("/") ? targetId.substring(1) : targetId;
  if (openNewTab) {
    window.open(`/watch/${safeTarget}`);
  } else {
    window.location.assign(`/watch/${safeTarget}`);
  }
}

export const NewRoomButton = (props: {
  size?: string;
  openNewTab?: boolean;
}) => {
  const history = useHistory();
  const onClick = useCallback(async () => {
    history.push("/create");
  }, [history]);
  return (
    <Button
      size={props.size}
      variant="gradient"
      onClick={onClick}
      leftSection={<IconCirclePlusFilled />}
    >
      New Room
    </Button>
  );
};

export const JoinRoomButton = (props: { size?: string }) => {
  return (
    <Button
      component={Link}
      to="/join"
      size={props.size || "sm"}
      variant="default"
      leftSection={<IconUsers size={16} />}
    >
      Join
    </Button>
  );
};

export class SignInButton extends React.Component<{}> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;
  public state = { isLoginOpen: false };

  render() {
    if (this.context.user) {
      return (
        <Tooltip label="Settings" withArrow>
          <Link
            to="/account/profile"
            className={styles.avatarButton}
            aria-label="Settings"
          >
            <Avatar
              src={this.context.avatarUrl}
              size={34}
              radius="xl"
            />
          </Link>
        </Tooltip>
      );
    }
    return (
      <Button
        component={Link}
        to="/login"
        variant="light"
        color="violet"
        className={styles.signInButton}
        leftSection={<IconLogin size={16} />}
      >
        Sign in
      </Button>
    );
  }
}

export const ListRoomsButton = () => {
  const context = useContext(MetadataContext);
  if (!context.user) return null;
  return (
    <Button
      component={Link}
      to="/myrooms"
      variant="light"
      color="violet"
      leftSection={<IconDeviceTv size={16} />}
    >
      My rooms
    </Button>
  );
};

export const GetStartedButton = (props: { size?: string }) => {
  const context = useContext(MetadataContext);
  const target = context.user ? "/create" : "/signup";
  return (
    <Button
      component={Link}
      to={target}
      size={props.size || "sm"}
      variant="gradient"
      style={{ fontWeight: 600 }}
    >
      Get Started
    </Button>
  );
};

const NavigationMenuContent: React.FC<{
  user: User | null | undefined;
  avatarUrl?: string | null;
  displayName?: string | null;
  appearance: "system" | "light" | "mantine";
  setAppearance: (theme: "system" | "light" | "mantine") => void;
  onClose: () => void;
  showExit?: boolean;
  onOpenSettings?: () => void;
}> = ({
  user,
  avatarUrl,
  displayName,
  appearance,
  setAppearance,
  onClose,
  showExit,
  onOpenSettings,
}) => {
    return (
      <div className={styles.menuContentWrapper}>
        {/* User Card or Guest Welcome */}
        {user ? (
          <div className={styles.userCard}>
            <Avatar src={avatarUrl} size={42} radius="xl" />
            <div className={styles.userCardInfo}>
              <div className={styles.userCardName}>
                {displayName || "Account"}
              </div>
              <div className={styles.userCardEmail}>{user.email}</div>
            </div>
          </div>
        ) : (
          <div className={styles.guestBanner}>
            <div className={styles.guestTitle}>Welcome to CoWatch</div>
            <div className={styles.guestSubtitle}>
              If you do not have an account, kindly create an account to start hosting watch parties.
            </div>
            <div className={styles.guestCtaGroup}>
              <Button
                component={Link}
                to="/signup"
                variant="gradient"
                fullWidth
                size="xs"
                onClick={onClose}
              >
                Create account
              </Button>
              <Button
                component={Link}
                to="/login"
                variant="light"
                color="violet"
                fullWidth
                size="xs"
                onClick={onClose}
              >
                Sign in
              </Button>
            </div>
          </div>
        )}

        {/* Navigation Section */}
        <div className={styles.navSection}>
          <div className={styles.navSectionTitle}>Navigation</div>
          <Link to="/" className={styles.drawerNavLink} onClick={onClose}>
            <IconHome size={18} stroke={1.5} />
            <span>Home</span>
          </Link>
          <Link to="/join" className={styles.drawerNavLink} onClick={onClose}>
            <IconUsers size={18} stroke={1.5} />
            <span>Join a room</span>
          </Link>
          {user && (
            <>
              <Link
                to="/create"
                className={styles.drawerNavLink}
                onClick={onClose}
              >
                <IconCirclePlusFilled size={18} stroke={1.5} />
                <span>Create room</span>
              </Link>
              <Link
                to="/myrooms"
                className={styles.drawerNavLink}
                onClick={onClose}
              >
                <IconDeviceTv size={18} stroke={1.5} />
                <span>My rooms</span>
              </Link>
              <Link
                to="/account/profile"
                className={styles.drawerNavLink}
                onClick={onClose}
              >
                <IconSettings size={18} stroke={1.5} />
                <span>Preferences</span>
              </Link>
            </>
          )}
          <Link to="/support" className={styles.drawerNavLink} onClick={onClose}>
            <IconHelpCircle size={18} stroke={1.5} />
            <span>Support &amp; Help</span>
          </Link>
          {!user && (
            <>
              <Link to="/about" className={styles.drawerNavLink} onClick={onClose}>
                <IconInfoCircle size={18} stroke={1.5} />
                <span>About</span>
              </Link>
              <Link to="/creator" className={styles.drawerNavLink} onClick={onClose}>
                <IconUser size={18} stroke={1.5} />
                <span>Creator</span>
              </Link>
            </>
          )}
        </div>

        {/* In-room actions if applicable */}
        {(showExit || onOpenSettings) && (
          <div className={styles.navSection}>
            <div className={styles.navSectionTitle}>Room Controls</div>
            {onOpenSettings && (
              <button
                type="button"
                className={styles.drawerNavLink}
                style={{
                  background: "none",
                  border: "none",
                  width: "100%",
                  textAlign: "left",
                  cursor: "pointer",
                }}
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
              >
                <IconSettings size={18} stroke={1.5} />
                <span>Room Settings</span>
              </button>
            )}
            {showExit && (
              <button
                type="button"
                className={styles.drawerNavLink}
                style={{
                  background: "none",
                  border: "none",
                  width: "100%",
                  textAlign: "left",
                  cursor: "pointer",
                  color: "var(--color-danger, #ef4444)",
                }}
                onClick={() => {
                  window.location.assign("/");
                }}
              >
                <IconX size={18} stroke={1.5} />
                <span>Exit Room</span>
              </button>
            )}
          </div>
        )}

        {/* Theme Appearance Section */}
        <div className={styles.navSection}>
          <div className={styles.navSectionTitle}>Appearance</div>
          <div className={styles.themeOptionRow}>
            <button
              type="button"
              className={`${styles.themeOptionBtn} ${appearance === "system" ? styles.themeOptionBtnActive : ""
                }`}
              onClick={() => setAppearance("system")}
            >
              <IconDeviceDesktop size={18} stroke={1.5} />
              <span>System</span>
            </button>
            <button
              type="button"
              className={`${styles.themeOptionBtn} ${appearance === "light" ? styles.themeOptionBtnActive : ""
                }`}
              onClick={() => setAppearance("light")}
            >
              <IconSun size={18} stroke={1.5} />
              <span>Light</span>
            </button>
            <button
              type="button"
              className={`${styles.themeOptionBtn} ${appearance === "mantine" ? styles.themeOptionBtnActive : ""
                }`}
              onClick={() => setAppearance("mantine")}
            >
              <IconMoon size={18} stroke={1.5} />
              <span>Dark</span>
            </button>
          </div>
        </div>

        {/* Sign Out (Authenticated) */}
        {user && (
          <div style={{ marginTop: "auto", paddingTop: "8px" }}>
            <Button
              variant="subtle"
              color="red"
              fullWidth
              leftSection={<IconLogout size={16} stroke={1.5} />}
              onClick={async () => {
                onClose();
                if (isCustomAuthEnabled()) {
                  await authClient.logout();
                  window.location.href = "/";
                } else {
                  await supabase.auth.signOut();
                }
              }}
            >
              Sign out
            </Button>
          </div>
        )}
      </div>
    );
  };

export const TopBar = (props: {
  hideNewRoom?: boolean;
  hideSignin?: boolean;
  hideMyRooms?: boolean;
  hideJoinRoom?: boolean;
  hideGetStarted?: boolean;
  showExit?: boolean;
  onOpenSettings?: () => void;
  roomTitle?: string;
  roomDescription?: string;
}) => {
  const context = useContext(MetadataContext);
  const [drawerOpened, setDrawerOpened] = useState(false);
  const [dropdownOpened, setDropdownOpened] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 768 : false
  );
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const middleNavRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const { appearance, setAppearance } = useAppearance();

  // 1. Initial application-entry logo reveal (runs once, never on route changes)
  const [showLogoReveal, setShowLogoReveal] = useState(() => !hasPlayedLogoReveal);
  useEffect(() => {
    if (!showLogoReveal) return;
    const timer = window.setTimeout(() => {
      hasPlayedLogoReveal = true;
      setShowLogoReveal(false);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [showLogoReveal]);

  // 2. Top-of-page transparency controller (transparent only at page top; glass background when scrolled)
  const [isAtTop, setIsAtTop] = useState<boolean>(() =>
    typeof window !== "undefined" ? (window.scrollY || window.pageYOffset || 0) <= SCROLL_TOP_THRESHOLD : true
  );
  const isAtTopRef = useRef<boolean>(isAtTop);

  useEffect(() => {
    const updateScrollState = () => {
      const nextAtTop = (window.scrollY || window.pageYOffset || 0) <= SCROLL_TOP_THRESHOLD;
      if (nextAtTop !== isAtTopRef.current) {
        isAtTopRef.current = nextAtTop;
        setIsAtTop(nextAtTop);
      }
    };

    updateScrollState();
    window.addEventListener("scroll", updateScrollState, { passive: true });
    return () => window.removeEventListener("scroll", updateScrollState);
  }, []);

  // 3. Authoritative route-driven sliding active navigation indicator
  const [navIndicator, setNavIndicator] = useState<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });

  const syncNavIndicator = useCallback(() => {
    const navEl = middleNavRef.current;
    if (!navEl) {
      setNavIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const activeEl = navEl.querySelector<HTMLElement>('[aria-current="page"]');
    if (!activeEl) {
      setNavIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const left = activeEl.offsetLeft;
    const width = activeEl.offsetWidth;
    setNavIndicator((prev) =>
      prev.left === left && prev.width === width && prev.visible
        ? prev
        : { left, width, visible: true }
    );
  }, []);

  useLayoutEffect(() => {
    syncNavIndicator();
  }, [syncNavIndicator, location.pathname, context.user, props.roomTitle, props.roomDescription, isAtTop]);

  useEffect(() => {
    const navEl = middleNavRef.current;
    if (!navEl || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", syncNavIndicator);
      return () => window.removeEventListener("resize", syncNavIndicator);
    }
    const observer = new ResizeObserver(syncNavIndicator);
    observer.observe(navEl);
    window.addEventListener("resize", syncNavIndicator);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncNavIndicator);
    };
  }, [syncNavIndicator]);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      if (!mobile) {
        setDrawerOpened(false);
      } else {
        setDropdownOpened(false);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    setDrawerOpened(false);
    setDropdownOpened(false);
  }, [location.pathname]);

  // Pure CSS dropdown listeners: click-outside, escape key, and page scroll
  useEffect(() => {
    if (!dropdownOpened) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setDropdownOpened(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDropdownOpened(false);
        burgerRef.current?.focus();
      }
    };

    const handleScroll = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        typeof target.closest === "function" &&
        target.closest(`.${styles.desktopMenuDropdown}`)
      ) {
        return;
      }
      setDropdownOpened(false);
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, { passive: true, capture: true });
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, { capture: true });
    };
  }, [dropdownOpened]);

  const isHeroOverlayRoute =
    !props.roomTitle &&
    !props.roomDescription &&
    (location.pathname === "/" || location.pathname === "/join");

  const isOverDarkHero = isHeroOverlayRoute && location.pathname === "/" && isAtTop;

  const topBarClasses = [
    styles.topBar,
    isHeroOverlayRoute ? styles.topBarOverlay : "",
    isAtTop ? styles.topBarTop : styles.topBarGlass,
    isOverDarkHero ? styles.topBarHeroLightText : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <header className={topBarClasses}>
      <Link
        to="/"
        className={`${styles.brandGroup} ${showLogoReveal ? styles.brandGroupReveal : ""}`}
      >
        <img
          className={`cowatch-brand-logo ${styles.logo}`}
          src="/logo192.png"
          alt="CoWatch"
        />
        {!props.roomTitle && !props.roomDescription && (
          <div className={styles.brandName}>CoWatch</div>
        )}
      </Link>
      {props.roomTitle || props.roomDescription ? (
        <div className={styles.topBarRoomTitleWrapper}>
          <div className={styles.topBarRoomTitleText}>
            {props.roomTitle?.toUpperCase()}
          </div>
          {props.roomDescription && (
            <Text size="sm" c="dimmed" className={styles.topBarRoomDescText}>
              {props.roomDescription}
            </Text>
          )}
        </div>
      ) : null}

      {/* Middle Navigation */}
      {!props.roomTitle && !props.roomDescription && (
        <nav ref={middleNavRef} className={styles.middleNav} aria-label="Main navigation">
          <span
            className={styles.navActiveIndicator}
            aria-hidden="true"
            style={{
              width: `${navIndicator.width}px`,
              transform: `translateX(${navIndicator.left}px)`,
              opacity: navIndicator.visible ? 1 : 0,
            }}
          />
          <Link
            to="/"
            aria-current={location.pathname === "/" ? "page" : undefined}
            className={`${styles.middleNavLink} ${location.pathname === "/" ? styles.middleNavLinkActive : ""
              }`}
          >
            <IconHome size={16} stroke={2} aria-hidden="true" />
            <span>Home</span>
          </Link>
          {!props.hideMyRooms && context.user && (
            <Link
              to="/myrooms"
              aria-current={location.pathname === "/myrooms" ? "page" : undefined}
              className={`${styles.middleNavLink} ${location.pathname === "/myrooms" ? styles.middleNavLinkActive : ""
                }`}
            >
              <IconDeviceTv size={16} stroke={2} aria-hidden="true" />
              <span>My rooms</span>
            </Link>
          )}
          {!props.hideNewRoom && (
            <Link
              to="/create"
              aria-current={location.pathname === "/create" ? "page" : undefined}
              className={`${styles.middleNavLink} ${location.pathname === "/create" ? styles.middleNavLinkActive : ""
                }`}
            >
              <IconSquarePlus size={16} stroke={2} aria-hidden="true" />
              <span>Create</span>
            </Link>
          )}
          {!props.hideJoinRoom && (
            <Link
              to="/join"
              aria-current={location.pathname.startsWith("/join") ? "page" : undefined}
              className={`${styles.middleNavLink} ${location.pathname.startsWith("/join")
                ? styles.middleNavLinkActive
                : ""
                }`}
            >
              <IconUsers size={16} stroke={2} aria-hidden="true" />
              <span>Join</span>
            </Link>
          )}
          {!context.user && (
            <>
              <Link
                to="/about"
                aria-current={location.pathname === "/about" ? "page" : undefined}
                className={`${styles.middleNavLink} ${location.pathname === "/about"
                  ? styles.middleNavLinkActive
                  : ""
                  }`}
              >
                <IconInfoCircle size={16} stroke={2} aria-hidden="true" />
                <span>About</span>
              </Link>
              <Link
                to="/creator"
                aria-current={location.pathname === "/creator" || location.pathname === "/developer" ? "page" : undefined}
                className={`${styles.middleNavLink} ${location.pathname === "/creator" || location.pathname === "/developer"
                  ? styles.middleNavLinkActive
                  : ""
                  }`}
              >
                <IconUser size={16} stroke={2} aria-hidden="true" />
                <span>Creator</span>
              </Link>
            </>
          )}
        </nav>
      )}

      {/* Actions Group */}
      <div className={styles.actionsGroup}>
        {/* Quick Search */}
        <TopBarSearch />

        {props.showExit && (
          <Button
            className={styles.desktopOnlyAction}
            color="red"
            variant="light"
            onClick={() => {
              window.location.assign("/");
            }}
            leftSection={<IconX size={16} />}
          >
            Exit
          </Button>
        )}
        {props.onOpenSettings && (
          <Button
            className={styles.desktopOnlyAction}
            color="violet"
            variant="light"
            onClick={props.onOpenSettings}
            leftSection={<IconSettings size={16} />}
          >
            Room Settings
          </Button>
        )}
        {!props.hideGetStarted && !context.user && (
          <div className={styles.desktopOnlyAction}>
            <GetStartedButton />
          </div>
        )}
        {/* Notification center bell for authenticated users */}
        {context.user && <NotificationBell />}

        {/* User Avatar linking to Settings or Sign in button */}
        {!props.hideSignin && (
          <div className={!context.user ? styles.mobileHideSignIn : undefined}>
            <SignInButton />
          </div>
        )}

        {/* Desktop / Laptop Dropdown vs Mobile Drawer */}
        {!isMobile ? (
          <div className={styles.menuContainer} ref={menuContainerRef}>
            <Tooltip label="Menu" withArrow>
              <Burger
                ref={burgerRef}
                opened={dropdownOpened}
                onClick={() => setDropdownOpened((o) => !o)}
                size="sm"
                color={isOverDarkHero ? "#ffffff" : "var(--text-primary)"}
                aria-label="Toggle navigation menu"
                aria-expanded={dropdownOpened}
                aria-haspopup="menu"
                className={styles.hamburger}
              />
            </Tooltip>
            {dropdownOpened && (
              <div className={styles.desktopMenuDropdown} role="menu">
                <NavigationMenuContent
                  user={context.user}
                  avatarUrl={context.avatarUrl}
                  displayName={context.displayName}
                  appearance={appearance}
                  setAppearance={setAppearance}
                  onClose={() => setDropdownOpened(false)}
                  showExit={props.showExit}
                  onOpenSettings={props.onOpenSettings}
                />
              </div>
            )}
          </div>
        ) : (
          <Tooltip label="Menu" withArrow>
            <Burger
              opened={drawerOpened}
              onClick={() => setDrawerOpened((o) => !o)}
              size="sm"
              color={isOverDarkHero ? "#ffffff" : "var(--text-primary)"}
              aria-label="Toggle navigation menu"
              className={styles.hamburger}
            />
          </Tooltip>
        )}
      </div>

      {/* Mobile Navigation Drawer */}
      {isMobile && (
        <Drawer
          opened={drawerOpened}
          onClose={() => setDrawerOpened(false)}
          position="right"
          size="min(360px, 88dvw)"
          title={
            <div className={styles.drawerBrand}>
              <img src="/logo192.png" alt="CoWatch" className={styles.drawerLogo} />
              <span className={styles.drawerBrandText}>CoWatch</span>
            </div>
          }
          classNames={{
            content: styles.drawerContent,
            header: styles.drawerHeader,
            body: styles.drawerBody,
          }}
        >
          <NavigationMenuContent
            user={context.user}
            avatarUrl={context.avatarUrl}
            displayName={context.displayName}
            appearance={appearance}
            setAppearance={setAppearance}
            onClose={() => setDrawerOpened(false)}
            showExit={props.showExit}
            onOpenSettings={props.onOpenSettings}
          />
        </Drawer>
      )}
    </header>
  );
};
