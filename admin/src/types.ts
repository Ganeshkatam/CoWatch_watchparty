export type AdminRole = "super_admin" | "moderator" | "support" | "analyst";

export type AdminPermission =
  | "overview:read"
  | "users:read"
  | "users:write"
  | "rooms:read"
  | "rooms:moderate"
  | "moderation:read"
  | "moderation:write"
  | "subscriptions:read"
  | "subscriptions:write"
  | "announcements:read"
  | "announcements:write"
  | "emails:read"
  | "emails:write"
  | "system:read"
  | "audit:read"
  | "access:manage";

export interface AdminPrincipal {
  userId: string;
  email: string;
  displayName: string | null;
  role: AdminRole;
  permissions: AdminPermission[];
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  pagination: Pagination;
}

export interface KpiTrendMetric {
  current: number;
  previous: number;
  changePct: number | null;
}

export interface OverviewData {
  generatedAt: string;
  users: { total: number; verified: number; unverified: number; disabled_rooms: number };
  rooms: {
    total: number;
    active: number;
    inactive: number;
    permanent: number;
    expired: number;
    ended: number;
    activeCapacity?: number;
    liveInMemory: number;
    liveParticipants: number;
  };
  trends?: {
    windowDays: number;
    users: KpiTrendMetric;
    rooms: KpiTrendMetric;
    reports: KpiTrendMetric;
    emailsFailed: KpiTrendMetric;
  };
  moderation: {
    reports: { total: number; pending: number; investigating: number };
    feedback: { total: number; new_count: number };
  };
  emails: { pending: number; processing: number; sent: number; failed: number; suppressions: number };
  announcements: { total: number; active: number };
  services: {
    database: string;
    redisCore: string;
    redisEdge: string;
    redisMetrics: string;
    redisSecurity?: string;
    redisShared?: {
      metricsSharesEdge?: boolean;
      securitySharesCore?: boolean;
    };
    emailServiceConfigured: boolean;
    turnMode: string;
  };
  recentAudit: Array<{
    id: string;
    actor_label: string;
    actor_role: string;
    action: string;
    target_type: string;
    target_id: string | null;
    created_at: string;
  }>;
}

export interface AdminUserRow {
  id: string;
  email: string;
  email_confirmed_at: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  banned_until: string | null;
  suspended?: boolean;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  plan_id: string | null;
  rooms_enabled: boolean;
  total_rooms: number;
  permanent_rooms: number;
  admin_role: AdminRole | null;
}

export interface AdminRoomRow {
  roomId: string;
  joining_id: string | null;
  roomTitle: string | null;
  status: string;
  isPermanent: boolean;
  access_policy: string;
  isChatDisabled: boolean;
  participants_locked: boolean;
  max_participants: number;
  owner_id: string;
  owner_username: string | null;
  owner_display_name: string | null;
  creationTime: string;
  lastUpdateTime: string | null;
  expiresAt: string | null;
  endedAt: string | null;
  liveInMemory: boolean;
  liveParticipants: number;
}

export interface AbuseReportRow {
  id: string;
  reporter_user_id: string;
  reporter_username: string | null;
  reporter_display_name?: string | null;
  target_user_id: string | null;
  target_username: string | null;
  target_display_name?: string | null;
  target_rooms_enabled?: boolean | null;
  target_room_id: string | null;
  target_room_title?: string | null;
  target_room_status?: string | null;
  target_room_policy?: string | null;
  target_room_joining_id?: string | null;
  target_room_live_participants?: number;
  target_room_is_live?: boolean;
  category: string;
  priority?: "high" | "medium" | "low";
  reason: string;
  context: Record<string, unknown> | null;
  status: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

export interface ModerationSummary {
  openReports: number;
  openToday: number;
  inReview: number;
  resolved7d: number;
  resolvedPrev7d: number;
  resolvedChangePct: number | null;
  activeRestrictions: number;
  bansCount: number;
  restrictedUsers: number;
  totalReports: number;
  feedbackCount: number;
}

export interface FeedbackRow {
  id: string;
  user_id: string | null;
  type: string;
  rating: number | null;
  message: string;
  context: string;
  app_version: string | null;
  platform: string | null;
  status: string;
  reviewer_id: string | null;
  review_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface RoomBanRow {
  id: string;
  roomId: string;
  roomTitle: string | null;
  user_id: string | null;
  username: string | null;
  client_identity: string;
  banned_by: string | null;
  reason: string | null;
  created_at: string;
}

export interface SubscriptionPlanRow {
  id: string;
  display_name: string;
  description: string | null;
  is_default: boolean;
  is_active: boolean;
  max_total_rooms: number;
  max_watch_rooms: number;
  max_permanent_rooms: number;
  max_participant_capacity: number;
  max_room_duration_hours: number;
  account_count: number;
}

export interface AccountEntitlementRow {
  account_id: string;
  email: string | null;
  username: string | null;
  display_name: string | null;
  plan_id: string;
  plan_display_name: string | null;
  enabled: boolean;
  override_total_rooms: number | null;
  override_watch_rooms: number | null;
  override_permanent_rooms: number | null;
  override_participant_capacity: number | null;
  override_room_duration_hours: number | null;
  usage_total_rooms: number;
  usage_watch_rooms: number;
  usage_permanent_rooms: number;
  updated_at: string;
}

export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  level: string;
  action_label: string | null;
  action_url: string | null;
  is_active: boolean;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailOutboxRow {
  id: string;
  notification_id: string | null;
  user_id: string | null;
  template_key: string;
  delivery_profile: string | null;
  category?: string;
  recipient_hint?: string | null;
  status: string;
  attempt_count: number;
  last_error_code: string | null;
  provider: string | null;
  provider_message_id: string | null;
  provider_delivery_status: string | null;
  dispatch_started_at?: string | null;
  last_attempt_at?: string | null;
  sent_at: string | null;
  delivered_at?: string | null;
  bounced_at?: string | null;
  complained_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface EmailSummaryData {
  windowDays: number;
  byStatus: Array<{ status: string; count: number }>;
  byProfile: Array<{ profile: string; status: string; count: number }>;
  suppressionsCount: number;
  metrics: {
    total: number;
    sent: number;
    delivered: number;
    bounced: number;
    complaints: number;
    failed: number;
    pending: number;
    processing: number;
    sent_today: number;
  };
  dailyTrend: Array<{ day: string; sent: number; delivered: number; failed: number }>;
  byCategory: Array<{ category: string; count: number }>;
  templates: Array<{
    templateKey: string;
    category: string;
    count: number;
    sentCount: number;
    failedCount: number;
  }>;
  notificationTypes: Array<{
    type: string;
    description: string | null;
    category: string | null;
    email_eligible: boolean;
    in_app_eligible: boolean;
  }>;
  serviceHealth: {
    status: string;
    latencyMs: number | null;
    checkedAt: string;
  };
}

export interface SubscriptionsSummaryData {
  windowDays: number;
  plans: { total: number; active: number; inactive: number };
  accounts: {
    total: number;
    enabled: number;
    disabled: number;
    withOverrides: number;
    roomsUsed: number;
    permanentRoomsUsed: number;
  };
  distribution: Array<{
    planId: string;
    displayName: string;
    isActive: boolean;
    isDefault: boolean;
    accountCount: number;
    enabledCount: number;
    roomsUsed: number;
    permanentUsed: number;
  }>;
  recentAssignments: Array<{
    account_id: string;
    email: string | null;
    username: string | null;
    display_name: string | null;
    plan_id: string;
    plan_display_name: string | null;
    enabled: boolean;
    updated_at: string;
    usage_total_rooms: number;
  }>;
  dailySignups: Array<{ day: string; count: number }>;
}

export interface EmailSuppressionRow {
  email_hash: string;
  reason: string;
  source: string | null;
  created_at: string;
}

export interface AuditLogRow {
  id: string;
  actor_id: string | null;
  actor_label: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  reason: string | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface AdminMemberRow {
  user_id: string;
  email: string | null;
  username: string | null;
  display_name: string | null;
  role: AdminRole;
  granted_by: string | null;
  granted_at: string;
  revoked_at: string | null;
  notes: string | null;
  mfa_enabled?: boolean;
  active_sessions?: number;
  last_seen_at?: string | null;
}

export interface AccessSessionRow {
  id: string;
  user_id: string;
  email: string | null;
  display_name: string | null;
  username: string | null;
  role: AdminRole;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string | null;
  idle_expires_at: string;
}

export interface AccessActivityRow {
  id: string;
  kind: string;
  title: string;
  actor: string;
  detail: string | null;
  created_at: string;
}

export interface AccessPolicyConfig {
  require_reason_for_sensitive_actions: boolean;
  max_admin_concurrent_sessions: number;
  admin_ip_allowlist: string[];
}

export interface PlatformSettingsConfig extends AccessPolicyConfig {
  platform_name: string;
  platform_tagline: string;
  support_email: string;
  default_language: "en" | "hi" | "es" | "fr" | "de";
  timezone: string;
  maintenance_mode: boolean;
  allow_new_registrations: boolean;
  allow_room_creation: boolean;
  allow_public_rooms: boolean;
  max_upload_size_mb: number;
  allow_youtube: boolean;
  allow_direct_links: boolean;
  allow_file_uploads: boolean;
  enable_room_chat: boolean;
  enable_reactions: boolean;
  updated_at: string | null;
}

export interface AccessOverviewPayload {
  roles: AdminRole[];
  rolePermissions: Record<string, AdminPermission[]>;
  members: AdminMemberRow[];
  sessions?: AccessSessionRow[];
  recentActivity?: AccessActivityRow[];
  summary?: {
    totalAdmins: number;
    activeAdmins: number;
    revokedAdmins: number;
    rolesCount: number;
    permissionsCount: number;
    activeSessions: number;
    mfaEnabledCount: number;
    compliancePct: number;
  };
  policyConfig?: AccessPolicyConfig;
  policies?: Array<{ id: string; label: string; description: string; enforced: boolean }>;
}

export interface AccountSettingsPayload {
  security: {
    mfaEnrolled: boolean;
    mfaCount: number;
    activeSessionsCount: number;
    yourSessions: Array<{
      id: string;
      ip_address: string | null;
      user_agent: string | null;
      created_at: string;
      last_seen_at: string | null;
      idle_expires_at: string;
    }>;
  };
}

export interface PlatformSettingsPayload {
  config?: PlatformSettingsConfig;
  platform: {
    name: string;
    tagline: string;
    appUrl: string;
    supportEmail?: string;
    defaultLanguage: string;
    timezone: string;
  };
  defaults: {
    planId: string;
    planName: string;
    maxTotalRooms: number;
    maxWatchRooms: number;
    maxPermanentRooms: number;
    maxParticipants: number;
    maxDurationHours: number;
  } | null;
  status: {
    emailServiceConfigured: boolean;
    videoRelayConfigured: boolean;
    activeAnnouncements: number;
  };
  stats: {
    totalUsers: number;
    totalRooms: number;
    totalAuditEvents: number;
    notificationTypesCount: number;
  };
  notificationTypes: Array<{
    type: string;
    description: string | null;
    category: string | null;
    email_eligible: boolean;
    in_app_eligible: boolean;
  }>;
}

export interface SystemHealthData {
  checkedAt: string;
  api: { status: string; uptimeSeconds: number; nodeVersion: string };
  memory: { rss: number; heapUsed: number; heapTotal: number; heapLimit?: number };
  system?: {
    cpuCount: number;
    effectiveCpuCores?: number;
    processCpuPct?: number;
    loadAvg1m: number;
    loadAvg5m: number;
    totalMemBytes: number;
    freeMemBytes: number;
    usedMemBytes?: number;
    usedMemPct: number;
    containerScoped?: boolean;
  };
  realtime?: {
    liveRooms: number;
    liveParticipants: number;
    screenShares: number;
    activeSessions: number;
    activeUsers24h: number;
  };
  apiMetrics?: {
    totalRequests: number;
    totalErrors: number;
    requests24h: number;
    errors24h: number;
    errorRatePct: number;
    p95Ms: number | null;
    persistent?: boolean;
    activeHours?: number;
    series: Array<{ hourKey: string; label: string; requests: number; errors: number; p95Ms: number | null }>;
  };
  recentEvents?: Array<{
    id: string;
    source: string;
    event: string;
    detail: string | null;
    status: string;
    created_at: string;
  }>;
  turn: { status: string; configured: boolean };
  roomsInMemory: number;
  database: {
    status: string;
    latencyMs?: number;
    version?: string;
    sizeBytes?: number;
    connections?: number;
    tableCount?: number;
    cronJobs?: Array<{ jobid: number; jobname: string; schedule: string; active: boolean }>;
    error?: string;
  };
  redis: {
    core: string;
    edge: string;
    metrics: string;
    security?: string;
    latencies?: {
      core: number | null;
      edge: number | null;
      metrics: number | null;
      security: number | null;
    };
    shared?: {
      metricsSharesEdge?: boolean;
      securitySharesCore?: boolean;
    };
    snapshot?: Record<string, unknown>;
  };
  emailService: {
    status: string;
    httpStatus?: number;
    latencyMs?: number;
    details?: Record<string, unknown>;
    error?: string;
  };
}
