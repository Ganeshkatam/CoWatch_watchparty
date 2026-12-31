import config from "../config.ts";
import { Server, Socket } from "socket.io";
import { redisCount } from "../utils/redis.ts";
import { safeExternalGet } from "../utils/ssrfValidator.ts";
import { findPlaylistVideoByUrl } from "../utils/playlist.ts";
import {
  fetchYoutubeVideo,
  getYoutubeVideoID,
  normalizeYouTubeUrl,
  isYouTube,
} from "../utils/youtube.ts";
//@ts-expect-error
import twitch from "twitch-m3u8";
import { TimelineAuthority } from "../timelineAuthority.ts";

export interface RoomPlaybackCoordinatorDependencies {
  roomId: string;
  io: Server;
  tsMap: NumberDict;
  canControlPlayback: (socket: Socket | null | undefined) => boolean;
  hasProcessedOperation: (clientId: string, operationId?: string) => boolean;
  recordProcessedOperation: (clientId: string, operationId?: string) => void;
  addChatMessage: (socket: Socket | null, chatMsg: ChatMessageBase) => Promise<void>;
  terminateSignalingSession: () => void;
  sendRoster: () => void;
  getHostState: () => HostState;
  twitchClient?: {
    getStream: (channel: string) => Promise<any>;
    getVod: (channel: string) => Promise<any>;
  };
  twitchProxyPath?: string;
  emitToRoom?: (event: string, ...args: any[]) => void;
  emitToRoomExcept?: (excludeSocketId: string | undefined, event: string, ...args: any[]) => void;
}

function parseTwitchUrl(rawUrl: string): { isTwitch: boolean; channel?: string; isStream?: boolean } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") {
      return { isTwitch: false };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== "twitch.tv" && host !== "www.twitch.tv") {
      return { isTwitch: false };
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length === 0) {
      return { isTwitch: true };
    }
    const last = segments[segments.length - 1];
    return { isTwitch: true, channel: last, isStream: isNaN(Number(last)) };
  } catch {
    return { isTwitch: false };
  }
}

function validateProxyBaseUrl(rawProxy?: string): URL | null {
  const trimmed = rawProxy?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      console.warn("[TWITCH_PROXY_INVALID_PROTOCOL]");
      return null;
    }
    if (url.username || url.password) {
      console.warn("[TWITCH_PROXY_CREDENTIALS_FORBIDDEN]");
      return null;
    }
    return url;
  } catch {
    console.warn("[TWITCH_PROXY_INVALID_CONFIG]");
    return null;
  }
}

export class RoomPlaybackCoordinator {
  public video: string = "";
  public paused: boolean = false;
  public playbackRate: number = 1;
  public loop: boolean = false;
  public playlist: PlaylistVideo[] = [];
  public timeline: TimelineAuthority = new TimelineAuthority();
  public preventTSUpdate: boolean = false;
  public lastTsMap: number = Date.now();

  public get videoTS(): number {
    return this.timeline.getCanonicalTime();
  }

  private readonly deps: RoomPlaybackCoordinatorDependencies;

  private get twitchClient() {
    return this.deps.twitchClient ?? twitch;
  }

  private get twitchProxyPath(): string {
    return this.deps.twitchProxyPath ?? config.TWITCH_PROXY_PATH;
  }

  constructor(deps: RoomPlaybackCoordinatorDependencies) {
    this.deps = deps;
  }

  private emitToAll = (event: string, ...args: any[]) => {
    if (this.deps.emitToRoom) {
      this.deps.emitToRoom(event, ...args);
    } else {
      this.deps.io.of(this.deps.roomId).emit(event, ...args);
    }
  };

  private emitToOthers = (socket: Socket, event: string, ...args: any[]) => {
    if (this.deps.emitToRoomExcept) {
      this.deps.emitToRoomExcept(socket.id, event, ...args);
    } else {
      socket.broadcast.emit(event, ...args);
    }
  };

  public cmdHost = (socket: Socket | null, data: string) => {
    if (data && data.length > 50000) {
      return;
    }
    if (this.video?.startsWith("localmedia://") && !data?.startsWith("localmedia://")) {
      this.deps.terminateSignalingSession();
    }
    this.video = data;
    this.paused = false;
    this.loop = false;
    this.playbackRate = 1;
    this.timeline.setMediaSource(data);
    for (const key of Object.keys(this.deps.tsMap)) {
      delete this.deps.tsMap[key];
    }
    this.preventTSUpdate = true;
    setTimeout(() => (this.preventTSUpdate = false), 1000);
    this.emitToAll("REC:tsMap", this.deps.tsMap);
    this.emitToAll("REC:host", this.deps.getHostState());
    this.emitToAll("REC:playbackSync", this.timeline.generateSyncPayload());
    if (socket && data) {
      const chatMsg = { id: socket.clientId, cmd: "host", msg: data };
      this.deps.addChatMessage(socket, chatMsg);
    }
    if (data === "") {
      this.playlistNext(null);
    }

    // Resend the roster (updates screenshare state etc)
    this.deps.sendRoster();
  };

  public startHosting = async (socket: Socket, data: string) => {
    redisCount("urlStarts");
    if (config.STREAM_PATH && data?.startsWith(config.STREAM_PATH)) {
      redisCount("streamStarts");
    }
    if (config.CONVERT_PATH && data?.startsWith(config.CONVERT_PATH)) {
      redisCount("convertStarts");
    }
    // If a Reddit URL (strict hostname allowlist to defeat prefix/userinfo SSRF), extract video URL safely
    let redditJsonUrl: string | null = null;
    if (typeof data === "string") {
      try {
        const parsed = new URL(data);
        const host = parsed.hostname.toLowerCase();
        if (
          parsed.protocol === "https:" &&
          !parsed.username &&
          !parsed.password &&
          (host === "reddit.com" || host === "www.reddit.com" || host === "old.reddit.com")
        ) {
          const cleanPath = parsed.pathname.replace(/\/+$/, "");
          parsed.pathname = cleanPath.endsWith(".json") ? cleanPath : `${cleanPath}.json`;
          parsed.search = "";
          parsed.hash = "";
          redditJsonUrl = parsed.toString();
        }
      } catch {
        redditJsonUrl = null;
      }
    }
    if (redditJsonUrl) {
      try {
        const resp = await safeExternalGet(redditJsonUrl, {
          allowedProtocols: ["https:"],
          timeoutMs: 5000,
          maxBytes: 2 * 1024 * 1024,
        });
        const json = JSON.parse(resp.data.toString("utf-8"));
        const reddit_m3u8 =
          json?.[0]?.data?.children?.[0]?.data?.secure_media?.reddit_video
            ?.hls_url;
        const reddit_mp4 =
          json?.[0]?.data?.children?.[0]?.data?.secure_media?.reddit_video
            ?.fallback_url;
        // prefer reddit m3u8 streams over the mp4 links as the m3u8 streams contain audio.
        data = reddit_m3u8 || reddit_mp4 || data;
      } catch {
        console.warn("[REDDIT_EXTRACT_FAILED]");
      }
    } else {
          const twitchInfo = parseTwitchUrl(data);
          if (twitchInfo.isTwitch) {
            const proxyBase = validateProxyBaseUrl(this.twitchProxyPath);
            if (proxyBase && twitchInfo.channel) {
              try {
                const streams = twitchInfo.isStream
                  ? await this.twitchClient.getStream(twitchInfo.channel)
                  : await this.twitchClient.getVod(twitchInfo.channel);
                const target =
                  streams?.find((str: any) => str?.quality?.includes("(source)")) ||
                  streams?.[0];
                if (target?.url && typeof target.url === "string") {
                  const targetUrl = new URL(target.url);
                  if (targetUrl.protocol === "http:" || targetUrl.protocol === "https:") {
                    proxyBase.pathname = "/proxy" + targetUrl.pathname;
                    proxyBase.searchParams.set("host", targetUrl.host);
                    proxyBase.searchParams.set("displayName", data);
                    data = proxyBase.toString();
                  } else {
                    console.warn("[TWITCH_PROXY_INVALID_TARGET_PROTOCOL]");
                  }
                }
              } catch {
                console.warn("[TWITCH_PROXY_FETCH_FAILED]");
              }
            }
          } else if (isYouTube(data)) {
            data = normalizeYouTubeUrl(data);
          }
        }
        this.cmdHost(socket, data);
      };

  public playlistNext = (raw: unknown) => {
    const data = raw ? String(raw) : null;
    // Clients may pass the URL that should be the current one.
    // If we've already advanced the playlist, we can ignore duplicate calls
    if (
      data &&
      this.video &&
      data !== this.video &&
      getYoutubeVideoID(data) !== getYoutubeVideoID(this.video)
    ) {
      // Validation didn't match
      return;
    }
    const next = this.playlist.shift();
    this.emitToAll("playlist", this.playlist);
    if (next) {
      this.cmdHost(null, next.url);
    }
  };

  public playlistAdd = async (socket: Socket | null, rawData: unknown) => {
    if (typeof rawData !== "string") {
      return;
    }
    const data = rawData.trim();
    if (!data || data.length > 20000) {
      return;
    }
    redisCount("playlistAdds");
    const youtubeVideoId = getYoutubeVideoID(data);
    const targetUrl = youtubeVideoId ? normalizeYouTubeUrl(data) : data;
    const item: PlaylistVideo = {
      name: data,
      channel: youtubeVideoId ? "YouTube" : "Video URL",
      duration: 0,
      url: targetUrl,
      type: youtubeVideoId ? "youtube" : data.startsWith("magnet:") ? "magnet" : "file",
    };
    let video: PlaylistVideo | null = null;
    const existing = findPlaylistVideoByUrl(this.playlist, targetUrl);
    if (existing) {
      video = { ...existing };
    } else {
      try {
        if (youtubeVideoId) {
          video = await fetchYoutubeVideo(youtubeVideoId);
        }
      } catch (e) {
        // Failed to fetch YouTube video info but can still add the URL
        console.warn(e);
      }
    }
    if (video) {
      this.playlist.push(video);
    } else {
      this.playlist.push(item);
    }
    this.emitToAll("playlist", this.playlist);
    const clientId = socket?.clientId;
    if (clientId) {
      const chatMsg = {
        id: clientId,
        cmd: "playlistAdd",
        msg: data,
      };
      this.deps.addChatMessage(socket, chatMsg);
    }
    if (!this.video) {
      this.playlistNext(null);
    }
  };

  private isValidPlaylistIndex(value: unknown): value is number {
    return (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value < this.playlist.length
    );
  }

  public playlistDelete = (raw: unknown) => {
    if (!this.isValidPlaylistIndex(raw)) {
      return;
    }
    this.playlist.splice(raw, 1);
    this.emitToAll("playlist", this.playlist);
  };

  public playlistMove = (raw: unknown) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return;
    }
    const { index, toIndex } = raw as { index?: unknown; toIndex?: unknown };
    if (!this.isValidPlaylistIndex(index) || !this.isValidPlaylistIndex(toIndex)) {
      return;
    }
    if (index === toIndex) {
      return;
    }
    const items = this.playlist.splice(index, 1);
    if (items.length === 0) {
      return;
    }
    this.playlist.splice(toIndex, 0, items[0]);
    this.emitToAll("playlist", this.playlist);
  };

  public playVideo = (socket: Socket, operationId?: string) => {
    if (!this.deps.canControlPlayback(socket)) {
      socket.emit("CMD:error", "Playback controls are locked to the host.");
      return;
    }
    if (this.deps.hasProcessedOperation(socket.clientId, operationId)) {
      socket.emit("REC:playbackSync", this.timeline.generateSyncPayload());
      return;
    }
    this.deps.recordProcessedOperation(socket.clientId, operationId);
    this.timeline.play();
    this.paused = false;
    this.emitToOthers(socket, "REC:play", this.video);
    this.emitToAll(
      "REC:playbackSync",
      this.timeline.generateSyncPayload(undefined, undefined, operationId),
    );
    const chatMsg = {
      id: socket.clientId,
      cmd: "play",
      msg: this.deps.tsMap[socket.clientId]?.toString(),
    };
    this.deps.addChatMessage(socket, chatMsg);
  };

  public pauseVideo = (socket: Socket, operationId?: string) => {
    if (!this.deps.canControlPlayback(socket)) {
      socket.emit("CMD:error", "Playback controls are locked to the host.");
      return;
    }
    if (this.deps.hasProcessedOperation(socket.clientId, operationId)) {
      socket.emit("REC:playbackSync", this.timeline.generateSyncPayload());
      return;
    }
    this.deps.recordProcessedOperation(socket.clientId, operationId);
    this.timeline.pause();
    this.paused = true;
    this.emitToOthers(socket, "REC:pause");
    this.emitToAll(
      "REC:playbackSync",
      this.timeline.generateSyncPayload(undefined, undefined, operationId),
    );
    const chatMsg = {
      id: socket.clientId,
      cmd: "pause",
      msg: this.deps.tsMap[socket.clientId]?.toString(),
    };
    this.deps.addChatMessage(socket, chatMsg);
  };

  public seekVideo = (
    socket: Socket,
    data: number | { time: number; operationId?: string },
  ) => {
    if (!this.deps.canControlPlayback(socket)) {
      socket.emit("CMD:error", "Playback controls are locked to the host.");
      return;
    }
    const rawTarget =
      typeof data === "object" ? Number(data?.time) : Number(data);
    const operationId =
      typeof data === "object" ? data?.operationId : undefined;
    if (String(rawTarget).length > 100 || !Number.isFinite(rawTarget)) {
      return;
    }
    if (this.deps.hasProcessedOperation(socket.clientId, operationId)) {
      socket.emit("REC:playbackSync", this.timeline.generateSyncPayload());
      return;
    }
    this.deps.recordProcessedOperation(socket.clientId, operationId);
    const targetTime = Math.max(0, rawTarget);
    this.timeline.seek(targetTime);
    this.emitToOthers(socket, "REC:seek", targetTime);
    this.emitToAll(
      "REC:playbackSync",
      this.timeline.generateSyncPayload(undefined, undefined, operationId),
    );
    const chatMsg = {
      id: socket.clientId,
      cmd: "seek",
      msg: targetTime?.toString(),
    };
    this.deps.addChatMessage(socket, chatMsg);
  };

  public setPlaybackRate = (
    socket: Socket,
    data: number | { rate: number; operationId?: string },
  ) => {
    if (!this.deps.canControlPlayback(socket)) {
      socket.emit("CMD:error", "Playback controls are locked to the host.");
      return;
    }
    const rawRate =
      typeof data === "object" ? Number(data?.rate) : Number(data);
    const operationId =
      typeof data === "object" ? data?.operationId : undefined;
    if (
      String(rawRate).length > 100 ||
      !Number.isFinite(rawRate) ||
      rawRate <= 0 ||
      rawRate > 16
    ) {
      return;
    }
    if (this.deps.hasProcessedOperation(socket.clientId, operationId)) {
      socket.emit("REC:playbackSync", this.timeline.generateSyncPayload());
      return;
    }
    this.deps.recordProcessedOperation(socket.clientId, operationId);
    this.timeline.setPlaybackRate(rawRate);
    this.playbackRate = rawRate;
    this.emitToAll("REC:playbackRate", rawRate);
    this.emitToAll(
      "REC:playbackSync",
      this.timeline.generateSyncPayload(undefined, undefined, operationId),
    );
    const chatMsg = {
      id: socket.clientId,
      cmd: "playbackRate",
      msg: rawRate?.toString(),
    };
    this.deps.addChatMessage(socket, chatMsg);
  };

  public setLoop = (data: boolean) => {
    if (String(data).length > 100) {
      return;
    }
    this.loop = data;
    this.emitToAll("REC:loop", data);
  };

  public setTimestamp = (socket: Socket, data: number) => {
    if (
      String(data).length > 100 ||
      typeof data !== "number" ||
      !Number.isFinite(data)
    ) {
      return;
    }
    // Prevent lagging TS updates from the old video from messing up our timestamps
    if (this.preventTSUpdate) {
      return;
    }
    // AUD-006: CMD:ts is strictly non-authoritative client telemetry for presence / roster display.
    // It NEVER mutates this.videoTS or this.timeline.
    const sanitizedTs = Math.max(0, Math.round(data * 100) / 100);
    const timeSinceTsMap = Date.now() - this.lastTsMap;
    this.deps.tsMap[socket.clientId] = sanitizedTs - timeSinceTsMap / 1000 + 1;
  };
}
