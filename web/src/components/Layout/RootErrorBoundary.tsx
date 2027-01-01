import React, { Component, ErrorInfo, ReactNode } from "react";
import { Container, Paper, Title, Text, Button, Group, Stack, Alert } from "@mantine/core";
import { IconAlertTriangle, IconRefresh, IconHome } from "@tabler/icons-react";
import { isChunkLoadError, hasChunkReloadAttempted, triggerChunkReload } from "../../utils/updatePolicy";

export function BrandLoader({
  message,
  fullScreen = true,
  exiting = false,
}: {
  message?: string;
  fullScreen?: boolean;
  exiting?: boolean;
}) {
  return (
    <div
      className={[
        "cw-brand-loader",
        fullScreen ? "" : "cw-brand-loader--inline",
        exiting ? "cw-brand-loader--exiting" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="status"
      aria-live="polite"
      aria-hidden={exiting || undefined}
      aria-label={message || "Loading CoWatch"}
    >
      <svg
        className="cw-brand-loader__waves"
        viewBox="0 0 1440 810"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="cw-wave-tl" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#4F46E5" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="cw-wave-br" x1="100%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#4F46E5" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M-60,210 C180,90 360,180 610,0 L-60,0 Z"
          fill="url(#cw-wave-tl)"
        />
        <path
          d="M-40,225 C170,115 350,190 590,-10"
          fill="none"
          stroke="var(--loader-wave-stroke)"
          strokeWidth="2.2"
        />
        <path
          d="M-40,145 C140,80 280,120 430,-10"
          fill="none"
          stroke="var(--loader-wave-stroke)"
          strokeWidth="1.2"
          opacity="0.55"
        />
        <path
          d="M1500,560 C1210,700 1010,610 720,810 L1500,810 Z"
          fill="url(#cw-wave-br)"
        />
        <path
          d="M1480,585 C1210,700 1005,615 735,820"
          fill="none"
          stroke="var(--loader-wave-stroke)"
          strokeWidth="2.2"
        />
        <path
          d="M1480,665 C1260,745 1100,695 920,820"
          fill="none"
          stroke="var(--loader-wave-stroke)"
          strokeWidth="1.2"
          opacity="0.55"
        />
      </svg>

      <div className="cw-brand-loader__content">
        <svg className="cw-brand-loader__mark" viewBox="0 0 80 80" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="cw-play-grad" x1="12" y1="8" x2="68" y2="72" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#F5F3FF" />
              <stop offset="35%" stopColor="#A78BFA" />
              <stop offset="100%" stopColor="#6D28D9" />
            </linearGradient>
          </defs>
          <path
            d="M20 15.5C20 10.6 25.4 7.6 29.6 10.2L64.8 32.7C68.6 35.1 68.6 40.9 64.8 43.3L29.6 65.8C25.4 68.4 20 65.4 20 60.5V15.5Z"
            stroke="url(#cw-play-grad)"
            strokeWidth="11"
            strokeLinejoin="round"
          />
        </svg>

        <h1 className="cw-brand-loader__wordmark">
          <span className="cw-brand-loader__co">Co</span>
          <span className="cw-brand-loader__watch">Watch</span>
        </h1>

        <div className="cw-brand-loader__tagline-row">
          <span className="cw-brand-loader__divider" aria-hidden="true" />
          <span className="cw-brand-loader__tagline">Watch Together</span>
          <span className="cw-brand-loader__divider cw-brand-loader__divider--right" aria-hidden="true" />
        </div>

        <svg className="cw-brand-loader__spinner" viewBox="0 0 50 50" aria-hidden="true">
          <defs>
            <linearGradient id="cw-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.1" />
              <stop offset="65%" stopColor="#A78BFA" />
              <stop offset="100%" stopColor="#FFFFFF" />
            </linearGradient>
          </defs>
          <circle cx="25" cy="25" r="20" fill="none" stroke="var(--loader-ring-track)" strokeWidth="4" />
          <circle
            cx="25"
            cy="25"
            r="20"
            fill="none"
            stroke="url(#cw-ring-grad)"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray="82 44"
          />
        </svg>

        {message ? <p className="cw-brand-loader__message">{message}</p> : null}
      </div>
    </div>
  );
}

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class RootErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught application error caught by RootErrorBoundary:", error, errorInfo);
    if (isChunkLoadError(error)) {
      triggerChunkReload();
    }
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    window.location.href = "/";
  };

  public render() {
    if (this.state.hasError) {
      const isChunk = isChunkLoadError(this.state.error);
      const alreadyAttempted = hasChunkReloadAttempted();

      // State A: Chunk error detected and automatic reload initiated
      if (isChunk && !alreadyAttempted) {
        return <BrandLoader message="Updating to the latest version of CoWatch..." />;
      }

      // State B: Chunk error detected, automatic reload already attempted
      if (isChunk && alreadyAttempted) {
        return (
          <div style={{ minHeight: "100vh", backgroundColor: "var(--bg-base)", display: "flex", alignItems: "center" }}>
            <Container size="sm" style={{ padding: "40px 20px" }}>
              <Paper
                radius="lg"
                p={36}
                withBorder
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-subtle)",
                  textAlign: "center",
                  boxShadow: "var(--shadow-lg)",
                }}
              >
                <Stack align="center" gap="md">
                  <div
                    style={{
                      width: "60px",
                      height: "60px",
                      borderRadius: "50%",
                      backgroundColor: "rgba(139, 92, 246, 0.12)",
                      display: "grid",
                      placeItems: "center",
                      color: "var(--color-violet, #8b5cf6)",
                    }}
                  >
                    <IconRefresh size={32} />
                  </div>

                  <Title order={2} fw={800} style={{ color: "var(--text-primary)" }}>
                    CoWatch couldn't load the latest version
                  </Title>

                  <Text c="var(--text-secondary)" size="sm" maw={440}>
                    A new version of CoWatch was recently published, but the latest assets could not be retrieved. Please check your internet connection and try again.
                  </Text>

                  <Group justify="center" gap="sm" mt="lg">
                    <Button
                      variant="default"
                      leftSection={<IconRefresh size={16} />}
                      onClick={this.handleReload}
                    >
                      Try Again
                    </Button>
                    <Button
                      leftSection={<IconHome size={16} />}
                      onClick={this.handleGoHome}
                      style={{
                        background: "linear-gradient(135deg, var(--color-violet), var(--color-pink))",
                        color: "#ffffff",
                      }}
                    >
                      Return Home
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            </Container>
          </div>
        );
      }

      // State C: Ordinary application error
      return (
        <div style={{ minHeight: "100vh", backgroundColor: "var(--bg-base)", display: "flex", alignItems: "center" }}>
          <Container size="sm" style={{ padding: "40px 20px" }}>
            <Paper
              radius="lg"
              p={36}
              withBorder
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-subtle)",
                textAlign: "center",
                boxShadow: "var(--shadow-lg)",
              }}
            >
              <Stack align="center" gap="md">
                <div
                  style={{
                    width: "60px",
                    height: "60px",
                    borderRadius: "50%",
                    backgroundColor: "rgba(239, 68, 68, 0.12)",
                    display: "grid",
                    placeItems: "center",
                    color: "#ef4444",
                  }}
                >
                  <IconAlertTriangle size={32} />
                </div>

                <Title order={2} fw={800} style={{ color: "var(--text-primary)" }}>
                  Something went wrong
                </Title>

                <Text c="var(--text-secondary)" size="sm" maw={440}>
                  An unexpected error occurred while rendering the page. We have logged this diagnostic event and our recovery system is active.
                </Text>

                {Boolean(import.meta.env?.DEV) && this.state.error?.message && (
                  <Alert
                    color="red"
                    variant="light"
                    radius="md"
                    maw={480}
                    w="100%"
                    title="Diagnostic Details (Dev Only)"
                    styles={{ title: { fontWeight: 700 } }}
                  >
                    <Text size="xs" style={{ wordBreak: "break-word", fontFamily: "monospace" }}>
                      {this.state.error.message}
                    </Text>
                  </Alert>
                )}

                <Group justify="center" gap="sm" mt="lg">
                  <Button
                    variant="default"
                    leftSection={<IconRefresh size={16} />}
                    onClick={this.handleReload}
                  >
                    Reload Page
                  </Button>
                  <Button
                    leftSection={<IconHome size={16} />}
                    onClick={this.handleGoHome}
                    style={{
                      background: "linear-gradient(135deg, var(--color-violet), var(--color-pink))",
                      color: "#ffffff",
                    }}
                  >
                    Return Home
                  </Button>
                </Group>
              </Stack>
            </Paper>
          </Container>
        </div>
      );
    }

    return this.props.children;
  }
}

import { useLocation, Link, useHistory } from "react-router-dom";
import { parseErrorParams, SafeErrorCode } from "../../utils/routeParams";
import { useDocumentMetadata } from "../../utils/useDocumentMetadata";

export const ErrorScreen: React.FC = () => {
  const location = useLocation();
  const history = useHistory();
  const { code } = parseErrorParams(location.search);

  const errorConfig: Record<
    SafeErrorCode,
    {
      title: string;
      message: string;
      primaryButtonText: string;
      primaryButtonLink: string;
    }
  > = {
    session_expired: {
      title: "Session Expired",
      message: "Your login session has expired. Please sign in again to continue enjoying CoWatch.",
      primaryButtonText: "Sign In",
      primaryButtonLink: "/login",
    },
    permission_denied: {
      title: "Access Denied",
      message: "You do not have permission to access this resource or perform this action.",
      primaryButtonText: "Return Home",
      primaryButtonLink: "/",
    },
    room_full: {
      title: "Room is Full",
      message: "This watch party has reached its maximum participant limit. Please try again later.",
      primaryButtonText: "Return Home",
      primaryButtonLink: "/",
    },
    room_not_found: {
      title: "Room Not Found",
      message: "The requested watch party room does not exist or has expired.",
      primaryButtonText: "Browse Rooms",
      primaryButtonLink: "/myrooms",
    },
    room_ended: {
      title: "Watch Party Ended",
      message: "This watch party session has concluded.",
      primaryButtonText: "Room Summary",
      primaryButtonLink: "/room-ended",
    },
    unauthorized: {
      title: "Authentication Required",
      message: "You must be signed in with a verified account to access this room.",
      primaryButtonText: "Sign In",
      primaryButtonLink: "/login",
    },
    server_unavailable: {
      title: "Something Went Wrong",
      message: "An unexpected error occurred or our servers are temporarily unavailable. Recovery systems are active.",
      primaryButtonText: "Return Home",
      primaryButtonLink: "/",
    },
  };

  const current = errorConfig[code] || errorConfig.server_unavailable;

  useDocumentMetadata({
    title: `${current.title} | CoWatch`,
    description: current.message,
    noIndex: true,
  });

  return (
    <div style={{ minHeight: "80vh", backgroundColor: "var(--bg-base)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Container size="sm" style={{ padding: "40px 20px", width: "100%" }}>
        <Paper
          radius="lg"
          p={36}
          withBorder
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            textAlign: "center",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          <Stack align="center" gap="md">
            <div
              style={{
                width: "60px",
                height: "60px",
                borderRadius: "50%",
                backgroundColor: "rgba(239, 68, 68, 0.12)",
                display: "grid",
                placeItems: "center",
                color: "#ef4444",
              }}
            >
              <IconAlertTriangle size={32} />
            </div>

            <Title order={2} fw={800} style={{ color: "var(--text-primary)" }}>
              {current.title}
            </Title>

            <Text c="var(--text-secondary)" size="sm" maw={460}>
              {current.message}
            </Text>

            <Group justify="center" gap="sm" mt="lg" wrap="wrap">
              <Button
                variant="default"
                leftSection={<IconRefresh size={16} />}
                onClick={() => window.location.reload()}
              >
                Reload Page
              </Button>
              <Button
                component={Link}
                to={current.primaryButtonLink}
                leftSection={<IconHome size={16} />}
                style={{
                  background: "linear-gradient(135deg, var(--color-violet), var(--color-pink))",
                  color: "#ffffff",
                }}
              >
                {current.primaryButtonText}
              </Button>
            </Group>
          </Stack>
        </Paper>
      </Container>
    </div>
  );
};
