/// <reference types="vite/client" />

interface AppBuildInfo {
  buildId: string;
  commit: string;
  appVersion: string;
  protocolVersion: number;
  deploymentTime: string;
}

declare const __APP_BUILD_INFO__: AppBuildInfo;
