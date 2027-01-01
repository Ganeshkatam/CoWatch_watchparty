import config from "./config.ts"; // force reload
import fs from "node:fs";
import express, { type Request, type Response, type NextFunction } from "express";
import bodyParser from "body-parser";
import compression from "compression";
import cors from "cors";
import https from "node:https";
import http from "node:http";
import { Server } from "socket.io";
import { Room } from "./room.ts";
import {
  coreRedis,
  metricsRedis,
  edgeRedis,
  securityRedis,
  metricsBuffer,
  startCacheInvalidationSubscriber,
  stopCacheInvalidationSubscriber,
} from "./utils/redis.ts";
import {
  supabaseAdmin,
  validateToken,
  extractCustomerSocketToken,
  requireCustomCookieCsrfMiddleware,
} from "./utils/supabase.ts";
import { verifyAdmissionToken } from "./utils/admissionToken.ts";

import { postgres } from "./utils/postgres.ts";
import axios, { isAxiosError } from "axios";
import crypto from "node:crypto";
import { resolveShard } from "./utils/resolveShard.ts";
import { RoomReconstructor } from "./lifecycle/roomReconstruction.ts";
import { RoomLifecycleManager, createRoomAllocator } from "./lifecycle/roomManager.ts";
import { registerBackgroundMaintenance } from "./lifecycle/backgroundMaintenance.ts";
import { sanitizeRoomId } from "./strip_slashes.ts";
import { profileRouter } from "./routes/profile.ts";
import { createStorageRouter } from "./routes/storageRouter.ts";
import { createFeedbackRouter } from "./routes/feedbackRouter.ts";
import { createOperatorRouter } from "./routes/operatorRouter.ts";
import { apiMetricsMiddleware, createAdminRouter, flushApiMetrics, registerAdminRealtimeNamespace } from "./routes/adminRouter.ts";
import { createMediaMetadataRouter } from "./routes/mediaMetadataRouter.ts";
import { createRoomLifecycleRouter } from "./routes/roomLifecycleRouter.ts";
import { createRoomConfigRouter } from "./routes/roomConfigRouter.ts";
import { createRoomAdmissionRouter } from "./routes/roomAdmissionRouter.ts";
import { createRoomDiscoveryRouter } from "./routes/roomDiscoveryRouter.ts";
import { createRoomOwnerInspectionRouter } from "./routes/roomOwnerInspectionRouter.ts";
import { createPublicUtilityRouter } from "./routes/publicUtilityRouter.ts";
import { createInternalOperationsRouter } from "./routes/internalOperationsRouter.ts";
import { createMediaProxyRouter } from "./routes/mediaProxyRouter.ts";
import { createAuthAccountRouter } from "./routes/authAccountRouter.ts";
import { createAuthRouter } from "./auth/router.ts";
import { createAccountTeardownRouter } from "./routes/accountTeardownRouter.ts";
import { createIceServersRouter } from "./routes/iceServersRouter.ts";
import { registerNotificationNamespace } from "./notifications/notificationSocketNamespace.ts";
import { createNotificationRouter } from "./notifications/notificationRouter.ts";
import { createInvitationRouter } from "./invitations/invitationRouter.ts";
import { notificationService } from "./notifications/notificationService.ts";
import { assertPasscodeEncryptionConfigured } from "./utils/roomPasscode.ts";


export class ServerLifecycleManager {
  private intervals: NodeJS.Timeout[] = [];
  private isShuttingDown = false;

  public registerInterval(fn: () => void | Promise<void>, intervalMs: number): NodeJS.Timeout {
    const timer = setInterval(() => {
      if (this.isShuttingDown) return;
      try {
        const result = fn();
        if (result && typeof (result as Promise<void>).catch === "function") {
          (result as Promise<void>).catch((err) => {
            console.error("[LIFECYCLE] Interval async error:", err);
          });
        }
      } catch (err) {
        console.error("[LIFECYCLE] Interval sync error:", err);
      }
    }, intervalMs);
    this.intervals.push(timer);
    return timer;
  }

  public clearAll(): void {
    for (const timer of this.intervals) {
      clearInterval(timer);
    }
    this.intervals = [];
  }

  public markShuttingDown(): void {
    this.isShuttingDown = true;
    this.clearAll();
  }

  public get activeIntervalsCount(): number {
    return this.intervals.length;
  }

  public get isShuttingDownState(): boolean {
    return this.isShuttingDown;
  }
}

export const serverLifecycle = new ServerLifecycleManager();

let isShuttingDown = false;

export async function handleFatalError(
  type: "uncaughtException" | "unhandledRejection" | "SIGTERM" | "SIGINT",
  error?: unknown
): Promise<void> {
  const isSignal = type === "SIGTERM" || type === "SIGINT";
  if (error) {
    const errorMessage = error instanceof Error ? error.stack || error.message : String(error);
    console.error(`[FATAL] ${type} encountered:`, errorMessage);
  } else {
    console.log(`[LIFECYCLE] ${type} signal received; starting graceful shutdown`);
  }

  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  // Immediately cancel all background intervals and background workers
  serverLifecycle.markShuttingDown();
  // Bounded failsafe timer: guarantee process termination within 4 seconds
  const failsafeTimer = setTimeout(() => {
    console.error("[LIFECYCLE] Graceful drain timed out; forcing exit");
    process.exit(isSignal ? 0 : 1);
  }, 4000);
  failsafeTimer.unref();

  try {
    // 1. Stop HTTP listener from taking new connections
    if (server && typeof server.close === "function") {
      server.close(() => {
        console.log("[LIFECYCLE] HTTP server stopped accepting connections");
      });
    }

    // 2. Close Socket.IO server
    if (io) {
      io.close();
    }

    // 3. Concurrently drain PostgreSQL pool and Redis connections with bounded timeout
    const drainTimeout = new Promise<void>((resolve) => setTimeout(resolve, 2500));
    const drainActions = Promise.allSettled([
      metricsBuffer
        .flush()
        .catch((err: unknown) => console.error("[LIFECYCLE] Error flushing metrics buffer:", err)),
      flushApiMetrics()
        .catch((err: unknown) => console.error("[LIFECYCLE] Error flushing API metrics:", err)),
      stopCacheInvalidationSubscriber()
        .catch((err: unknown) => console.error("[LIFECYCLE] Error stopping invalidation subscriber:", err)),
      postgres && typeof postgres.end === "function"
        ? postgres.end().catch((err: unknown) => console.error("[LIFECYCLE] Error closing PostgreSQL pool:", err))
        : Promise.resolve(),
    ]).then(() =>
      Promise.allSettled([
        coreRedis?.client
          ? Promise.resolve(coreRedis.client.disconnect()).catch((err: unknown) => console.error("[LIFECYCLE] Error disconnecting core Redis:", err))
          : Promise.resolve(),
        edgeRedis?.client
          ? Promise.resolve(edgeRedis.client.disconnect()).catch((err: unknown) => console.error("[LIFECYCLE] Error disconnecting edge Redis:", err))
          : Promise.resolve(),
        metricsRedis?.client
          ? Promise.resolve(metricsRedis.client.disconnect()).catch((err: unknown) => console.error("[LIFECYCLE] Error disconnecting metrics Redis:", err))
          : Promise.resolve(),
        securityRedis?.client
          ? Promise.resolve(securityRedis.client.disconnect()).catch((err: unknown) => console.error("[LIFECYCLE] Error disconnecting security Redis:", err))
          : Promise.resolve(),
      ]),
    );
    await Promise.race([drainActions, drainTimeout]);

    console.log(`[LIFECYCLE] Clean shutdown complete for ${type}`);
  } catch (err: unknown) {
    console.error("[LIFECYCLE] Error during shutdown drain:", err);
  } finally {
    process.exit(isSignal ? 0 : 1);
  }
}

process.on("uncaughtException", (err) => {
  void handleFatalError("uncaughtException", err);
});
process.on("unhandledRejection", (reason) => {
  void handleFatalError("unhandledRejection", reason);
});
process.on("SIGTERM", () => {
  void handleFatalError("SIGTERM");
});
process.on("SIGINT", () => {
  void handleFatalError("SIGINT");
});



if ((process.env.NODE_ENV?.trim() || config.NODE_ENV || "production") === "development") {
  axios.interceptors.request.use(
    (config) => {
      // console.log(config);
      return config;
    },
    (error) => {
      console.error(error);
    },
  );
}

const app = express();
app.set("trust proxy", (process.env.NODE_ENV?.trim() || config.NODE_ENV || "production") === "production" ? 1 : false);
let server = null as https.Server | http.Server | null;
if (config.SSL_KEY_FILE && config.SSL_CRT_FILE) {
  const key = fs.readFileSync(config.SSL_KEY_FILE);
  const cert = fs.readFileSync(config.SSL_CRT_FILE);
  server = https.createServer({ key: key, cert: cert }, app);
} else {
  server = new http.Server(app);
}
assertPasscodeEncryptionConfigured();

const listenPort = Number(process.env.PORT || config.PORT || 8080);
const listenHost = config.HOST || "0.0.0.0";
server?.listen(listenPort, listenHost, () => {
  console.log(`Server listening on ${listenHost}:${listenPort}`);
});
const getCorsOptions = (): cors.CorsOptions => {
  if ((process.env.NODE_ENV?.trim() || config.NODE_ENV || "production") !== "production") {
    return {
      origin: true,
      credentials: true,
    };
  }

  const allowedOrigins = new Set<string>(config.ALLOWED_ORIGINS);

  if (config.APP_URL) {
    try {
      allowedOrigins.add(new URL(config.APP_URL).origin);
    } catch {
      console.warn("[CORS] Ignoring malformed APP_URL");
    }
  }

  return {
    origin: (origin, callback) => {
      // Server-to-server requests and health checks.
      if (!origin) {
        callback(null, true);
        return;
      }

      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      console.warn(`[CORS] Rejected origin: ${origin}`);
      callback(new Error("CORS_ORIGIN_NOT_ALLOWED"));
    },
    credentials: true,
  };
};

const corsOptions = getCorsOptions();

const io = new Server(server, {
  cors: corsOptions,

  // Allow Socket.IO to negotiate the best available transport.
  transports: ["polling", "websocket"],

  // Upgrade polling → websocket when possible.
  allowUpgrades: true,
});
registerNotificationNamespace(io);
registerAdminRealtimeNamespace(io, { postgres, supabaseAdmin });
void startCacheInvalidationSubscriber();
notificationService.setIo(io);
const rooms = new Map<string, Room>();
const roomReconstructor = new RoomReconstructor(postgres ?? null);
const roomLifecycleManager = new RoomLifecycleManager(postgres ?? null, rooms);

const MAX_RESIDENT_ROOMS = Math.max(50, Number(process.env.MAX_RESIDENT_ROOMS) || 1000);

const roomAllocator = createRoomAllocator({
  rooms,
  postgres,
  sanitizeRoomId,
  shouldHandleRoom: (cleanId) => {
    const shard = resolveShard(cleanId);
    return !config.SHARD || shard === Number(config.SHARD);
  },
  reconstructRoom: (persistedRoom) => roomReconstructor.reconstructRoom(persistedRoom, io),
  maxResidentRooms: MAX_RESIDENT_ROOMS,
});

export async function getOrCreateRoom(rawRoomId: string): Promise<Room | null> {
  return roomAllocator.getOrCreateRoom(rawRoomId);
}

// Sanitize Engine.IO roomId query param without unauthenticated room hydration
io.engine.use((req: any, _res: Response, next: () => void) => {
  const rawRoomId = req._query?.roomId;
  if (rawRoomId) {
    req._query.roomId = sanitizeRoomId(rawRoomId);
  }
  next();
});

// Helper to cleanly unregister room namespaces regardless of slash prefix
export function unregisterRoomNamespace(roomId: string, memRoomOverride?: Room) {
  if (!roomId) return;
  const memRoom = memRoomOverride || rooms.get(roomId);
  const idsToUnregister = new Set<string>([roomId]);
  if (memRoom?.roomId) {
    idsToUnregister.add(memRoom.roomId);
    idsToUnregister.add(`watch/${memRoom.roomId}`);
  }
  if (memRoom?.joiningId) {
    idsToUnregister.add(memRoom.joiningId);
  }
  if ((memRoom as any)?.attachedNamespaces) {
    for (const nsp of (memRoom as any).attachedNamespaces) {
      idsToUnregister.add(nsp);
    }
  }

  for (const id of idsToUnregister) {
    const cleanId = id.replace(/^\//, "");
    const bareNsp = (io as any)._nsps?.get(cleanId);
    if (bareNsp) {
      bareNsp.removeAllListeners();
      (io as any)._nsps?.delete(cleanId);
    }
    const slashNsp = (io as any)._nsps?.get(`/${cleanId}`);
    if (slashNsp) {
      slashNsp.removeAllListeners();
      (io as any)._nsps?.delete(`/${cleanId}`);
    }
  }
}

// Dynamic room namespace handler to prevent "Invalid namespace" on direct WebSocket or initial connection
// Supports canonical '/watch/:uuid', direct '/:uuid', and legacy '/:moniker'
const dynamicRoomNsp = io.of(/^\/(?:watch\/)?[a-zA-Z0-9_\-\s%]+$/);
dynamicRoomNsp.use(async (socket, next) => {
  const rawName = socket.nsp.name.replace(/^\/(?:watch\/)?/, "");
  const cleanId = sanitizeRoomId(rawName);
  if (!cleanId || cleanId === "notifications") {
    return next();
  }
  try {
    let memoryRoom = rooms.get(cleanId);
    if (!memoryRoom) {
      // Authorize caller & admission BEFORE hydrating a Room or attaching a namespace
      const token = extractCustomerSocketToken(socket.handshake) ?? "";
      if (!token) {
        return next(new Error("Authentication required"));
      }
      const decoded = await validateToken(token);
      if (!decoded || decoded === "EMAIL_NOT_VERIFIED" || !decoded.uid) {
        return next(new Error("Authentication required"));
      }

      if (!postgres) {
        return next(new Error("ROOM_LOAD_ERROR"));
      }

      const row = (
        await postgres.query<{ roomId: string; joining_id?: string | null; owner_id?: string | null; status?: string | null }>(
          `SELECT "roomId", joining_id, owner_id, status FROM public.rooms WHERE "roomId"::text = $1 OR joining_id = $1 LIMIT 1`,
          [cleanId],
        )
      )?.rows?.[0];

      if (!row) {
        return next(new Error("ROOM_NOT_FOUND"));
      }
      if (row.status === "ended" || row.status === "expired") {
        return next(new Error("This room has ended or expired."));
      }

      const isOwner = Boolean(row.owner_id && row.owner_id === decoded.uid);
      if (!isOwner) {
        if (row.status !== "active") {
          return next(new Error("ROOM_NOT_STARTED"));
        }
        const admissionToken = socket.handshake.auth?.admissionToken;
        const handshakeSessionId = typeof socket.handshake.auth?.sessionId === "string" ? socket.handshake.auth.sessionId : "";
        const expectedRooms = [row.roomId, row.joining_id].filter((v): v is string => Boolean(v));
        const verification = verifyAdmissionToken(admissionToken, expectedRooms, decoded.uid, handshakeSessionId);
        if (!verification.valid) {
          return next(new Error("passcode"));
        }
      }

      memoryRoom = (await getOrCreateRoom(cleanId)) || undefined;
    }
    if (!memoryRoom) {
      return next(new Error("ROOM_NOT_FOUND"));
    }
    if (memoryRoom.isEvicting) {
      return next(new Error("ROOM_EVICTING"));
    }
    if (typeof (memoryRoom as any).attachNamespace === "function") {
      (memoryRoom as any).attachNamespace(socket.nsp.name);
    }
    next();
  } catch (err) {
    console.error(`[Socket] Failed loading dynamic room namespace ${cleanId}:`, err);
    next(new Error("ROOM_LOAD_ERROR"));
  }
});
  // Background Scheduled Maintenance (Lifecycle, Persistence, Expiration, Metrics, Retention)
  registerBackgroundMaintenance({
    rooms,
    postgres,
    io,
    roomLifecycleManager,
    unregisterRoomNamespace,
    serverLifecycle,
  });

  if ((process.env.NODE_ENV?.trim() || config.NODE_ENV || "production") === "development") {
    try {

      // import('./syncSubs.ts');
      // import('./timeSeries.ts');
    } catch (e) {
      console.error(e);
    }
  }

  app.use(cors(corsOptions));

  app.use((err: Error | undefined, _req: Request, res: Response, next: NextFunction) => {
    if (err?.message === "CORS_ORIGIN_NOT_ALLOWED") {
      res.status(403).json({ error: "Origin not allowed by CORS policy", code: "CORS_ORIGIN_NOT_ALLOWED" });
      return;
    }
    next(err);
  });

  // NOTIFY-004: Production Security Headers (WebRTC, WebSocket, Media safe)
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    const isProd = (process.env.NODE_ENV?.trim() || config.NODE_ENV || "production") === "production";
    if (isProd) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    const scriptSrc = isProd
      ? "script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.youtube.com https://s.ytimg.com";
    const csp = [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: data: https:",
      "connect-src 'self' ws: wss: https: blob:",
      "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
      "worker-src 'self' blob:",
      "object-src 'none'",
    ].join("; ");
    res.setHeader("Content-Security-Policy", csp);
    next();
  });




  app.use(
    bodyParser.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString("utf8");
      },
    }),
  );
  app.use(bodyParser.raw({ type: "text/plain", limit: 1000000 }));
  app.use(requireCustomCookieCsrfMiddleware);
  app.use("/api/notifications", createNotificationRouter(io, (roomId) => rooms.get(roomId)));
  app.use("/api/invitations", createInvitationRouter({ roomLookup: (roomId) => rooms.get(roomId), rooms }));
  app.use("/api", profileRouter);
  app.use("/api", createStorageRouter({ postgres }));
  app.use(createFeedbackRouter({ postgres, supabaseAdmin }));

  // INTERNAL OPERATIONS & HEALTH: Handled by modular router (routes/internalOperationsRouter.ts)
  app.use(createInternalOperationsRouter({ postgres }));

  app.use(compression());
  app.use(apiMetricsMiddleware);
  app.use(createOperatorRouter({ postgres }));
  app.use(createAdminRouter({ postgres, rooms, io, unregisterRoomNamespace }));
  app.use(createMediaMetadataRouter({ postgres }));
  app.use(createRoomLifecycleRouter({ rooms, io, postgres, getOrCreateRoom, unregisterRoomNamespace }));
  app.use(createRoomConfigRouter({ rooms, io, postgres }));
  app.use(createRoomAdmissionRouter({ rooms, postgres, getOrCreateRoom }));
  app.use(createRoomDiscoveryRouter({ rooms, postgres, getOrCreateRoom }));
  app.use(createRoomOwnerInspectionRouter({ postgres }));
  app.use(createPublicUtilityRouter({ postgres }));
  app.use(createIceServersRouter({ rooms, postgres }));

  // AUTH & ACCOUNT SELF-SERVICE: Handled by modular routers (auth/router.ts & routes/authAccountRouter.ts)
  app.use(createAuthRouter({ postgres }));
  app.use(createAuthAccountRouter({ rooms, postgres, unregisterRoomNamespaceFn: unregisterRoomNamespace }));

  // FEEDBACK & ABUSE REPORTING: Handled by modular router mounted above (routes/feedbackRouter.ts)

  // OPERATOR & ADMIN ENDPOINTS: Handled by modular router mounted above (routes/operatorRouter.ts)

  // MEDIA METADATA & YOUTUBE: Handled by modular router mounted above (routes/mediaMetadataRouter.ts)

  // ROOM CONFIGURATION: Handled by modular router mounted above (routes/roomConfigRouter.ts)

  // DESTRUCTIVE ACCOUNT TEARDOWN: Handled by modular router (routes/accountTeardownRouter.ts)
  app.use(createAccountTeardownRouter({ rooms, postgres, unregisterRoomNamespaceFn: unregisterRoomNamespace }));

  // RUNTIME CLIENT METADATA: Handled by modular router mounted above (routes/mediaMetadataRouter.ts)



  // PUBLIC CONTENT & UTILITIES: Handled by modular router mounted above (routes/publicUtilityRouter.ts)

  // MEDIA PROXY: Handled by modular router (routes/mediaProxyRouter.ts)
  app.use(createMediaProxyRouter());

