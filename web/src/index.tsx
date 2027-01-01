import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "./index.css";

import React, { lazy, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Redirect, Switch, useLocation } from "react-router-dom";

import type { User } from "@supabase/supabase-js";
import {
  supabase,
  hasCachedSupabaseToken,
  getCachedSupabaseUser,
  safeGetSession,
} from "./utils/supabaseClient";
import { isCustomAuthEnabled, subscribeAuthSync } from "./utils/authClient";
import { serverPath, resolveProfile, autoCreateUsername, uploadAvatarViaServer } from "./utils/utils";
import { TopBar } from "./components/TopBar/TopBar";
import { Footer } from "./components/Footer/Footer";
import { RequireGuest } from "./components/Auth/RequireGuest";
import { RequireVerifiedEmail } from "./components/Auth/RequireVerifiedEmail";
import config from "./config";
import { DEFAULT_STATE, MetadataContext } from "./MetadataContext";
import { AuthContext } from "./context/AuthContext";
import { fetchUserProfile, updateUserProfile } from "./api/profile";
import { AppShell } from "./components/Layout/AppShell";
import { RootErrorBoundary, BrandLoader, ErrorScreen } from "./components/Layout/RootErrorBoundary";
import { createTheme, MantineProvider, Loader, Center } from "@mantine/core";
import { Notifications, notifications } from "@mantine/notifications";
import { ThemeProvider, useAppearance } from "./theme/ThemeProvider";
import type { AppearanceMode } from "./theme/types";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { Analytics } from "@vercel/analytics/react";
import { lazyWithChunkRetry, triggerChunkReload, clearChunkReload } from "./utils/updatePolicy";

// Catch low-level Vite chunk preload failures and trigger deterministic auto-reload
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    const handled = triggerChunkReload();
    if (handled) {
      event.preventDefault();
    }
  });
}

// Route-level code splitting with deployment-update resilience
const Home = lazyWithChunkRetry(() => import("./components/Home/Home").then((m) => ({ default: m.Home })));
const App = lazyWithChunkRetry(() => import("./components/App/App").then((m) => ({ default: m.App })));
const AuthLayout = lazyWithChunkRetry(() => import("./components/Auth/AuthLayout").then((m) => ({ default: m.AuthLayout })));
const Create = lazyWithChunkRetry(() => import("./components/Create/Create").then((m) => ({ default: m.Create })));
const Profile = lazyWithChunkRetry(() => import("./components/Profile/Profile").then((m) => ({ default: m.Profile })));
const MyRooms = lazyWithChunkRetry(() => import("./components/MyRooms/MyRooms").then((m) => ({ default: m.MyRooms })));
const RoomDetails = lazyWithChunkRetry(() => import("./components/MyRooms/RoomDetails").then((m) => ({ default: m.RoomDetails })));
const Terms = lazyWithChunkRetry(() => import("./components/Pages/Pages").then((m) => ({ default: m.Terms })));
const Privacy = lazyWithChunkRetry(() => import("./components/Pages/Pages").then((m) => ({ default: m.Privacy })));
const FAQ = lazyWithChunkRetry(() => import("./components/Pages/Pages").then((m) => ({ default: m.FAQ })));
const CommunityGuidelines = lazyWithChunkRetry(() => import("./components/Pages/CommunityGuidelines").then((m) => ({ default: m.CommunityGuidelines })));
const Support = lazyWithChunkRetry(() => import("./components/Support/Support").then((m) => ({ default: m.Support })));
const About = lazyWithChunkRetry(() => import("./components/About/About").then((m) => ({ default: m.About })));
const Creator = lazyWithChunkRetry(() => import("./components/Creator/Creator").then((m) => ({ default: m.Creator })));
const NotFound = lazyWithChunkRetry(() => import("./components/Pages/NotFound").then((m) => ({ default: m.NotFound })));
const Login = lazyWithChunkRetry(() => import("./components/Auth/Login").then((m) => ({ default: m.Login })));
const Signup = lazyWithChunkRetry(() => import("./components/Auth/Signup").then((m) => ({ default: m.Signup })));
const ForgotPassword = lazyWithChunkRetry(() => import("./components/Auth/ForgotPassword").then((m) => ({ default: m.ForgotPassword })));
const ResetPassword = lazyWithChunkRetry(() => import("./components/Auth/ResetPassword").then((m) => ({ default: m.ResetPassword })));
const VerifyEmail = lazyWithChunkRetry(() => import("./components/Auth/VerifyEmail").then((m) => ({ default: m.VerifyEmail })));
const Join = lazyWithChunkRetry(() => import("./components/Join/Join").then((m) => ({ default: m.Join })));
const PostRoom = lazyWithChunkRetry(() => import("./components/PostRoom/PostRoom").then((m) => ({ default: m.PostRoom })));
const MediaPreflight = lazyWithChunkRetry(() => import("./components/Preflight/MediaPreflight").then((m) => ({ default: m.MediaPreflight })));

const ChunkRecoveryWatcher: React.FC = () => {
  const location = useLocation();

  useEffect(() => {
    // When a route renders operational content without error, clear any recovery marker
    clearChunkReload();
  }, [location.pathname]);

  return null;
};

const RouteFallback = () => <BrandLoader />;

const theme = createTheme({
  /** Your theme override here */
  fontFamily: "Inter, sans-serif",
  primaryColor: "violet",
  defaultGradient: {
    from: "#8B5CF6",
    to: "#EC4899",
    deg: 135,
  },
  colors: {
    dark: [
      "#F5F3FF", // 0 text
      "#D1CEDB", // 1
      "#A7A3B8", // 2 muted text
      "#7E7896", // 3
      "#544D73", // 4 border
      "#2A2447", // 5
      "#171B2A", // 6 elevated surface
      "#111522", // 7 surface
      "#0A0D14", // 8 background
      "#05070B", // 9
    ],
  },
  headings: {
    fontFamily: "Inter, sans-serif",
    sizes: {
      h1: { fontSize: "32px", fontWeight: "700" },
      h2: { fontSize: "20px", fontWeight: "600" },
      h3: { fontSize: "18px", fontWeight: "600" },
    },
  },
  components: {
    Button: {
      defaultProps: {
        radius: "md",
      },
      styles: (theme: any, params: any) => {
        if (params.variant === "default") {
          return {
            root: {
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-primary)",
            },
          };
        }
        return {};
      },
    },
    TextInput: {
      defaultProps: {
        radius: "md",
      },
      styles: {
        input: {
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        },
      },
    },
    PasswordInput: {
      defaultProps: {
        radius: "md",
      },
      styles: {
        input: {
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        },
      },
    },
  },
});

const Debug = lazyWithChunkRetry(() => import("./components/Debug/Debug"));

const supabaseUrl = config.VITE_SUPABASE_URL;

// Redirect old-style URLs or forward OAuth error parameters
if (typeof window !== "undefined" && window.location.pathname === "/") {
  const hash = window.location.hash || "";
  const search = window.location.search || "";
  if (hash.startsWith("#error=") || search.includes("error=")) {
    try {
      if (window.sessionStorage) {
        window.sessionStorage.removeItem("cowatch_pending_oauth");
      }
      const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.substring(1) : "");
      const searchParams = new URLSearchParams(search);
      const errorParam = hashParams.get("error") || searchParams.get("error") || "oauth_error";
      const errorDesc = hashParams.get("error_description") || searchParams.get("error_description") || "";
      if (errorDesc.includes("Email provider is not supported") || errorDesc.includes("Database error saving new user")) {
        window.location.href = "/login?error=unsupported_email";
      } else {
        window.location.href = `/login?error=${encodeURIComponent(errorParam)}&error_description=${encodeURIComponent(errorDesc)}`;
      }
    } catch (e) { }
  } else if (hash && !hash.startsWith("#access_token=")) {
    const hashRoomId = hash.substring(1).replace(/^\//, "");
    window.location.href = "/join/" + hashRoomId;
  }
}

const ThemeConsumer = ({ children }: { children: (resolvedColorScheme: "light" | "dark") => React.ReactNode }) => {
  const { resolvedColorScheme } = useAppearance();
  return <>{children(resolvedColorScheme)}</>;
};

const cachedUser = getCachedSupabaseUser();
let cachedProfileData: { displayName?: string; avatarUrl?: string | null; pref_appearance_mode?: AppearanceMode } = {};
try {
  const raw = typeof window !== "undefined" ? window.localStorage.getItem("cowatch-cached-profile") : null;
  if (raw) {
    cachedProfileData = JSON.parse(raw);
  }
} catch (e) { }

const initialResolved = cachedUser ? resolveProfile(null, cachedUser) : null;
const initialDisplayName = cachedProfileData.displayName || initialResolved?.displayName || "Guest";
const initialAvatarUrl = cachedProfileData.avatarUrl !== undefined ? cachedProfileData.avatarUrl : (initialResolved?.avatarUrl || null);

const getInitialAppearance = (): AppearanceMode => {
  if (typeof window !== "undefined") {
    const local = window.localStorage.getItem("cowatch-appearance");
    if (local === "light" || local === "mantine" || local === "system") {
      return local as AppearanceMode;
    }
  }
  return (cachedProfileData.pref_appearance_mode || "light") as AppearanceMode;
};

const initialAppearance = getInitialAppearance();

class CoWatch extends React.Component {
  public state = {
    ...DEFAULT_STATE,
    user: (cachedUser ?? (hasCachedSupabaseToken() ? undefined : null)) as User | null | undefined,
    displayName: initialDisplayName,
    avatarUrl: initialAvatarUrl,
    userAppearance: initialAppearance,
    splashFadingOut: false,
    splashDismissed: false,
    setMetadata: (data: any) => {
      this.setState(data);
    },
  };

  handleAppearanceChange = async (appearance: AppearanceMode) => {
    this.setState({ userAppearance: appearance });
    try {
      window.localStorage.setItem("cowatch-appearance", appearance);
      const cached = window.localStorage.getItem("cowatch-cached-profile");
      const parsed = cached ? JSON.parse(cached) : {};
      parsed.pref_appearance_mode = appearance;
      window.localStorage.setItem("cowatch-cached-profile", JSON.stringify(parsed));
    } catch (e) { }

    const { user } = this.state;
    if (user) {
      try {
        await updateUserProfile({ pref_appearance_mode: appearance });
      } catch (err) {
        console.warn("Failed to persist appearance preference to backend:", err);
      }
    }
  };

  private authSubscription: { unsubscribe: () => void } | null = null;
  private authTimeout: any = null;
  private lastSessionToken: string | null | undefined = undefined;
  private profileChannel: any = null;
  private networkOrBFCacheHandler: ((e?: any) => void) | null = null;
  private splashTimer: ReturnType<typeof setTimeout> | null = null;
  private splashFadeTimer: ReturnType<typeof setTimeout> | null = null;

  componentWillUnmount() {
    if (this.splashTimer) {
      clearTimeout(this.splashTimer);
      this.splashTimer = null;
    }
    if (this.splashFadeTimer) {
      clearTimeout(this.splashFadeTimer);
      this.splashFadeTimer = null;
    }
    if (this.authTimeout) {
      clearTimeout(this.authTimeout);
    }
    this.authSubscription?.unsubscribe();
    if (this.profileChannel) {
      supabase.removeChannel(this.profileChannel);
    }
    if (this.networkOrBFCacheHandler) {
      window.removeEventListener("pageshow", this.networkOrBFCacheHandler);
      window.removeEventListener("online", this.networkOrBFCacheHandler);
      this.networkOrBFCacheHandler = null;
    }
  }

  async componentDidMount() {
    // Keep the brand loading screen visible for at least 2 seconds, then fade out smoothly
    const startSplashFadeOut = () => {
      this.setState({ splashFadingOut: true });
      this.splashFadeTimer = setTimeout(() => {
        this.splashFadeTimer = null;
        this.setState({ splashDismissed: true });
      }, 450);
    };
    const elapsedMs = typeof performance !== "undefined" ? performance.now() : 0;
    const remainingSplashMs = Math.max(0, Math.min(2000, Math.ceil(2000 - elapsedMs)));
    if (remainingSplashMs === 0) {
      startSplashFadeOut();
    } else {
      this.splashTimer = setTimeout(() => {
        this.splashTimer = null;
        startSplashFadeOut();
      }, remainingSplashMs);
    }

    // Purge legacy profile keys from users' browsers
    window.localStorage.removeItem("cowatch-username");
    window.localStorage.removeItem("cowatch-avatar");

    if (isCustomAuthEnabled() || (supabaseUrl && config.VITE_SUPABASE_PUBLISHABLE_KEY)) {
      const customAuth = isCustomAuthEnabled();
      const handleSession = async (session: any) => {
        const user = session?.user;
        const token = session?.access_token;
        const sessionKey = customAuth ? (user?.id ?? null) : token;

        if (this.lastSessionToken === sessionKey && user && this.state.user) {
          return;
        }
        this.lastSessionToken = sessionKey;

        if (this.authTimeout) {
          clearTimeout(this.authTimeout);
          this.authTimeout = null;
        }

        try {
          if (user) {
            // Eagerly set user so auth guards immediately resolve
            this.setState({ user });

            const fetchMetadataPromise = window
              .fetch(serverPath + "/metadata", {
                headers: token ? { Authorization: `Bearer ${token}` } : {},
                signal: AbortSignal.timeout(1500),
              })
              .then((res) => (res.ok ? res.json() : {}))
              .catch((err) => {
                console.warn("Backend server unreachable or timed out, skipping metadata:", err);
                return {};
              });

            const fetchProfilePromise = (async () => {
              try {
                return await fetchUserProfile();
              } catch (err) {
                console.warn("Profile fetch error:", err);
                return null;
              }
            })();

            const [metadataResult, profileResult] = await Promise.allSettled([
              fetchMetadataPromise,
              fetchProfilePromise,
            ]);

            const metadata: any = metadataResult.status === "fulfilled" ? metadataResult.value : {};
            let profile: any = profileResult.status === "fulfilled" ? profileResult.value : null;

            const resolved = resolveProfile(profile, user);
            const displayName = resolved.displayName;
            const avatarUrl = resolved.avatarUrl;
            if (profile) {
              window.localStorage.setItem("cowatch-showchatcolumn", profile.pref_show_chat_column ? "1" : "0");
              window.localStorage.setItem("cowatch-showpeoplecolumn", profile.pref_show_people_column ? "1" : "0");

              const settingsStr = window.localStorage.getItem("cowatch-setting") || "{}";
              try {
                const settings = JSON.parse(settingsStr);
                settings.disableChatSound = profile.pref_disable_chat_sound;
                window.localStorage.setItem("cowatch-setting", JSON.stringify(settings));
              } catch (e) { }
            }

            // Sync pending signup custom avatar if present
            try {
              const pendingAvatarData = window.localStorage.getItem("cowatch-pending-avatar");
              const pendingAvatarType = window.localStorage.getItem("cowatch-pending-avatar-type") || "image/jpeg";
              if (pendingAvatarData && user) {
                const mimeType = pendingAvatarType;

                fetch(pendingAvatarData)
                  .then((res) => res.blob())
                  .then(async (blob) => {
                    const { publicUrl } = await uploadAvatarViaServer(blob, mimeType);
                    if (publicUrl) {
                      await updateUserProfile({ avatar_url: publicUrl });
                      window.localStorage.removeItem("cowatch-pending-avatar");
                      window.localStorage.removeItem("cowatch-pending-avatar-type");
                      this.setState({ avatarUrl: publicUrl });
                    }
                  })
                  .catch((err) => {
                    console.warn("Pending avatar upload warning:", err);
                  });
              }
            } catch (e) { }

            const activeAppearance = (() => {
              if (profile?.pref_appearance_mode) {
                return profile.pref_appearance_mode as AppearanceMode;
              }
              if (typeof window !== "undefined") {
                const local = window.localStorage.getItem("cowatch-appearance");
                if (local === "light" || local === "mantine" || local === "system") {
                  return local as AppearanceMode;
                }
              }
              return "light";
            })();

            try {
              window.localStorage.setItem(
                "cowatch-cached-profile",
                JSON.stringify({
                  displayName,
                  avatarUrl,
                  pref_appearance_mode: activeAppearance,
                })
              );
              window.localStorage.setItem("cowatch-appearance", activeAppearance);
            } catch (e) { }

            if (profile && user && activeAppearance && profile.pref_appearance_mode !== activeAppearance) {
              updateUserProfile({ pref_appearance_mode: activeAppearance }).catch((e: any) =>
                console.warn("Could not sync appearance to backend:", e)
              );
            }

            this.setState({
              user,
              profile,
              displayName,
              avatarUrl,
              streamPath: metadata?.streamPath,
              convertPath: metadata?.convertPath,
              beta: metadata?.beta,
              capabilities: metadata?.capabilities || DEFAULT_STATE.capabilities,
              userAppearance: activeAppearance,
            });

            // Set up realtime sync for cross-device preferences (Supabase Auth mode only)
            if (!customAuth) {
              if (this.profileChannel) {
                supabase.removeChannel(this.profileChannel);
              }
              this.profileChannel = supabase
                .channel(`public:profiles:${user.id}`)
                .on(
                  "postgres_changes",
                  { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${user.id}` },
                  (payload) => {
                    const newMode = payload.new.pref_appearance_mode;
                    if (newMode && newMode !== this.state.userAppearance) {
                      this.setState({ userAppearance: newMode });
                      try {
                        window.localStorage.setItem("cowatch-appearance", newMode);
                        const cached = window.localStorage.getItem("cowatch-cached-profile");
                        if (cached) {
                          const parsed = JSON.parse(cached);
                          parsed.pref_appearance_mode = newMode;
                          window.localStorage.setItem("cowatch-cached-profile", JSON.stringify(parsed));
                        }
                      } catch (e) {}
                    }
                  }
                )
                .subscribe();
            }

            // Notify user and sync terms agreement upon returning from an external OAuth sign-in flow
            try {
              const pendingOAuth = typeof window !== "undefined" ? window.sessionStorage?.getItem("cowatch_pending_oauth") : null;
              if (pendingOAuth) {
                window.sessionStorage?.removeItem("cowatch_pending_oauth");
                const providerName = pendingOAuth === "google" ? "Google" : "OAuth";

                // Sync terms agreement to user metadata if accepted prior to OAuth redirect
                const termsAgreed = window.sessionStorage?.getItem("cowatch_signup_terms_agreed") === "true";
                if (!customAuth && termsAgreed && user && !user.user_metadata?.terms_agreed) {
                  supabase.auth.updateUser({
                    data: {
                      terms_agreed: true,
                      terms_agreed_at: new Date().toISOString(),
                    },
                  }).catch((err: unknown) => console.warn("Could not sync OAuth terms agreement to metadata:", err));
                }
                window.sessionStorage?.removeItem("cowatch_signup_terms_agreed");
                window.sessionStorage?.removeItem("cowatch_signup_age_eligible_expires_at");

                setTimeout(() => {
                  notifications.show({
                    title: "Welcome to CoWatch",
                    message: `Signed in successfully with ${providerName}.`,
                    color: "teal",
                    autoClose: 2500,
                  });
                }, 250);
              }
            } catch (e) { }
          } else {
            try {
              window.localStorage.removeItem("cowatch-cached-profile");
            } catch (e) { }
            this.setState({ user: null, profile: null, displayName: "Guest", avatarUrl: null });
            window
              .fetch(serverPath + "/metadata", {
                signal: AbortSignal.timeout(1500),
              })
              .then((res) => (res.ok ? res.json() : {}))
              .then((guestMeta: any) => {
                if (guestMeta?.capabilities) {
                  this.setState({ capabilities: guestMeta.capabilities });
                }
              })
              .catch(() => { });
          }
        } catch (fatalErr) {
          console.error("Critical error in handleSession:", fatalErr);
          this.setState({ user: null, profile: null, displayName: "Guest", avatarUrl: null });
        }
      };

      // Failsafe timeout: if auth takes longer than 4s, fall back safely without hanging
      this.authTimeout = setTimeout(() => {
        if (this.state.user === undefined) {
          if (hasCachedSupabaseToken() && cachedUser) {
            this.setState({ user: cachedUser });
          } else {
            console.warn("Auth initialization timed out, falling back to unauthenticated guest mode.");
            this.setState({ user: null, profile: null, displayName: "Guest", avatarUrl: null });
          }
        }
      }, 4000);

      // Listen for auth state changes (cross-tab BroadcastChannel in custom mode; GoTrue in supabase mode).
      if (customAuth) {
        const unsubscribe = subscribeAuthSync((type) => {
          if (type === "logout") {
            setTimeout(() => {
              handleSession(null);
            }, 0);
          } else {
            safeGetSession(4000)
              .then(({ data }: any) => {
                setTimeout(() => {
                  handleSession(data?.session ?? null);
                }, 0);
              })
              .catch(() => {});
          }
        });
        this.authSubscription = { unsubscribe };
      } else {
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
          if (event === "SIGNED_OUT") {
            setTimeout(() => {
              handleSession(null);
            }, 0);
            return;
          }
          setTimeout(() => {
            handleSession(session);
          }, 0);
        });
        this.authSubscription = subscription;
      }

      // Fetch initial session with safe fallback that preserves cached session on refresh
      safeGetSession(4000)
        .then(({ data, error }: any) => {
          if (error) {
            console.warn("Initial session check warning:", error);
            // Do not clear user if an authenticated token is present in localStorage
            if (hasCachedSupabaseToken() && this.state.user) {
              return;
            }
          }
          if (data?.session) {
            setTimeout(() => {
              handleSession(data.session);
            }, 0);
          } else {
            setTimeout(() => {
              handleSession(null);
            }, 0);
          }
        })
        .catch(err => {
          console.warn("Failed to get initial session:", err);
          if (!hasCachedSupabaseToken() && this.state.user === undefined) {
            this.setState({ user: null, profile: null, displayName: "Guest", avatarUrl: null });
          }
        });

      // Reconnect and reconcile session upon returning from BFCache or regaining network connection
      const handleNetworkOrBFCache = (e?: any) => {
        if (e && e.type === "pageshow" && !e.persisted) {
          return;
        }
        if (hasCachedSupabaseToken()) {
          safeGetSession(3000)
            .then(({ data }: any) => {
              if (data?.session) {
                setTimeout(() => {
                  handleSession(data.session);
                }, 0);
              }
            })
            .catch(() => {});
        }
      };

      this.networkOrBFCacheHandler = handleNetworkOrBFCache;
      window.addEventListener("pageshow", handleNetworkOrBFCache);
      window.addEventListener("online", handleNetworkOrBFCache);
    } else {
      // Authentication is optional; allow the app to render guest routes without it.
      this.setState({ user: null, profile: null, displayName: "Guest", avatarUrl: null });
    }
  }

  render() {
    return (
      // <React.StrictMode>
      <ThemeProvider
        userAppearance={this.state.userAppearance}
        onAppearanceChange={this.handleAppearanceChange}
      >
        <ThemeConsumer>
          {(resolvedColorScheme) => (
            <>
            <MantineProvider theme={theme} defaultColorScheme="light" forceColorScheme={resolvedColorScheme}>
              <Notifications position="top-right" limit={5} />
              <MetadataContext.Provider value={this.state}>
                <AuthContext.Provider
                  value={{
                    user: this.state.user,
                    isAuthenticated: Boolean(this.state.user),
                    isLoading: this.state.user === undefined,
                  }}
                >
                  <BrowserRouter>
                    <ChunkRecoveryWatcher />
                    <RootErrorBoundary>
                      <AppShell>
                        <SpeedInsights />
                        <Analytics />
                        <Suspense fallback={<RouteFallback />}>
                          <Switch>
                            <Route
                              path="/"
                              exact
                              render={(props) => {
                                return (
                                  <React.Fragment>
                                    <TopBar />
                                    <Home />
                                    <Footer />
                                  </React.Fragment>
                                );
                              }}
                            />
                            <Route path={["/login", "/signup", "/forgot-password", "/reset-password"]}>
                              <RequireGuest>
                                <AuthLayout>
                                  <Route path="/login" exact component={Login} />
                                  <Route path="/signup" exact component={Signup} />
                                  <Route path="/forgot-password" exact component={ForgotPassword} />
                                  <Route path="/reset-password" exact component={ResetPassword} />
                                </AuthLayout>
                              </RequireGuest>
                            </Route>
                            <Route path="/verify-email" exact component={VerifyEmail} />
                            <Route path="/confirm-google-signup" exact>
                              <Redirect to="/login" />
                            </Route>
                            <Route
                              path={["/join", "/join/:roomId", "/invite", "/invite/:token"]}
                              exact
                              render={() => (
                                <React.Fragment>
                                  <TopBar />
                                  <Join />
                                  <Footer />
                                </React.Fragment>
                              )}
                            />
                            <Route
                              path="/preflight/:roomId"
                              exact
                              render={(props) => {
                                return (
                                  <RequireVerifiedEmail>
                                    <MediaPreflight roomId={props.match.params.roomId} location={props.location} />
                                  </RequireVerifiedEmail>
                                );
                              }}
                            />
                            <Route
                              path="/create"
                              exact
                              render={() => {
                                return (
                                  <RequireVerifiedEmail>
                                    <TopBar />
                                    <Create />
                                  </RequireVerifiedEmail>
                                );
                              }}
                            />
                            <Route
                              path="/watch/:roomId"
                              exact
                              render={(props) => {
                                return <RequireVerifiedEmail><App urlRoomId={props.match.params.roomId} location={props.location} history={props.history} /></RequireVerifiedEmail>;
                              }}
                            />

                            <Route
                              path="/room-ended"
                              exact
                              render={(props) => {
                                return (
                                  <React.Fragment>
                                    <TopBar />
                                    <PostRoom location={props.location} history={props.history} />
                                    <Footer />
                                  </React.Fragment>
                                );
                              }}
                            />
                            <Route path={["/creator", "/developer"]} exact>
                              <>
                                <TopBar />
                                <Creator />
                                <Footer />
                              </>
                            </Route>
                            <Route path="/about" exact>
                              <>
                                <TopBar />
                                <About />
                                <Footer />
                              </>
                            </Route>
                            <Route path="/support" exact>
                              <>
                                <TopBar />
                                <Support />
                                <Footer />
                              </>
                            </Route>
                            <Route path="/community-guidelines" exact>
                              <>
                                <TopBar />
                                <CommunityGuidelines />
                                <Footer />
                              </>
                            </Route>
                            <Route path="/terms" exact>
                              <>
                                <TopBar />
                                <Terms />
                                <Footer />
                              </>
                            </Route>
                            <Route path="/privacy" exact>
                              <>
                                <TopBar />
                                <Privacy />
                                <Footer />
                              </>
                            </Route>
                            <Route path="/faq" exact>
                              <>
                                <TopBar />
                                <FAQ />
                                <Footer />
                              </>
                            </Route>
                            <Route path={["/account", "/account/:tab*"]}>
                              <RequireVerifiedEmail>
                                <TopBar />
                                <Profile />
                              </RequireVerifiedEmail>
                            </Route>
                            <Route path="/profile" exact>
                              <Redirect to="/account/profile" />
                            </Route>
                            <Route path="/myrooms" exact>
                              <RequireVerifiedEmail>
                                <TopBar />
                                <MyRooms />
                              </RequireVerifiedEmail>
                            </Route>
                            <Route path="/myrooms/:roomId">
                              <RequireVerifiedEmail>
                                <TopBar />
                                <RoomDetails />
                              </RequireVerifiedEmail>
                            </Route>
                            <Route path="/debug" exact>
                              <>
                                <TopBar />
                                <Debug />
                              </>
                            </Route>
                            <Route path="/error" exact>
                              <>
                                <TopBar />
                                <ErrorScreen />
                                <Footer />
                              </>
                            </Route>
                            <Route path="/not-found" exact>
                              <>
                                <TopBar />
                                <NotFound />
                                <Footer />
                              </>
                            </Route>
                            {/* Terminal Authoritative Catch-All 404 Route */}
                            <Route>
                              <>
                                <TopBar />
                                <NotFound />
                                <Footer />
                              </>
                            </Route>
                          </Switch>
                        </Suspense>
                      </AppShell>
                    </RootErrorBoundary>
                  </BrowserRouter>
                </AuthContext.Provider>
              </MetadataContext.Provider>
            </MantineProvider>
            {!this.state.splashDismissed && (
              <BrandLoader exiting={this.state.splashFadingOut} />
            )}
            </>
          )}
        </ThemeConsumer>
      </ThemeProvider>
      // </React.StrictMode>
    );
  }
}
const container = document.getElementById("root");
const root = createRoot(container!);
root.render(<CoWatch />);
