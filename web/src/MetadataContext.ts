import type { User } from "./utils/supabaseClient";
import React from "react";

import type { AppearanceMode } from "./theme/types";

export interface PublicPlatformSettings {
  platformName: string;
  platformTagline: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowRoomCreation: boolean;
  allowPublicRooms: boolean;
  allowYouTube: boolean;
  allowDirectLinks: boolean;
  allowFileUploads: boolean;
  enableRoomChat: boolean;
  enableReactions: boolean;
}

export const DEFAULT_PLATFORM_SETTINGS: PublicPlatformSettings = {
  platformName: "CoWatch",
  platformTagline: "Watch Together, Anywhere",
  maintenanceMode: false,
  allowNewRegistrations: true,
  allowRoomCreation: true,
  allowPublicRooms: true,
  allowYouTube: true,
  allowDirectLinks: true,
  allowFileUploads: true,
  enableRoomChat: true,
  enableReactions: true,
};

export const DEFAULT_STATE = {
  user: undefined as User | null | undefined,
  profile: undefined as any | null | undefined,
  displayName: "Guest",
  avatarUrl: null as string | null,
  streamPath: undefined as string | undefined,
  convertPath: undefined as string | undefined,
  beta: false,
  userAppearance: "light" as AppearanceMode,
  capabilities: {},
  platformSettings: DEFAULT_PLATFORM_SETTINGS,
  setMetadata: (data: any) => {},
};

export const MetadataContext = React.createContext(DEFAULT_STATE);
