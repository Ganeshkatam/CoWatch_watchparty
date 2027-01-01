export default {
  VITE_SERVER_HOST:
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_SERVER_HOST) || "",
  VITE_OAUTH_REDIRECT_HOSTNAME:
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_OAUTH_REDIRECT_HOSTNAME) ||
    (typeof window !== "undefined" && window.location?.origin ? window.location.origin : ""),
  VITE_AUTH_SIGNIN_METHODS:
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_AUTH_SIGNIN_METHODS) ?? "google,email",
  VITE_AUTH_ENGINE: "custom" as const,
  NODE_ENV:
    (typeof import.meta !== "undefined" && import.meta.env?.DEV) ? "development" : "production",
  VITE_ICE_SERVERS:
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_ICE_SERVERS) || "",
};
