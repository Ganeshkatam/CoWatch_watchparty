import { randomUUID } from "crypto";
import type { Server, Socket } from "socket.io";
import config from "../config.ts";
import { redisCount } from "../utils/redis.ts";
import { postgres } from "../utils/postgres.ts";
import {
  authorizeRoomAction as pureAuthorizeRoomAction,
  type AuthorizationContext,
} from "../roomAuthorization.ts";
import { isValidCanonicalUuid } from "../utils/roomIdentifier.ts";
import { LocalMediaAuthority } from "../media/local/LocalMediaAuthority.ts";
import { LocalMediaSignaling } from "../media/local/LocalMediaSignaling.ts";
import type { ServerLocalMediaManifest } from "../media/local/LocalMediaSession.ts";

export interface RoomSignalingOptions {
  roomId: string;
  io: Server;
  socketIdMap: StringDict;
  roster: User[];
  localMediaAuthority?: LocalMediaAuthority;
  postgres?: any;
  getRosterForApp: () => User[];
  setMediaSource: (socket: Socket | null, mediaUrl: string) => void;
  buildAuthorizationContext: (socket: Socket) => AuthorizationContext;
  getRoomUuid?: () => string | undefined;
  findSocket?: (clientId: string) => Socket | undefined;
  emitToRoom?: (event: string, ...args: any[]) => void;
}

export class RoomSignalingCoordinator {
  private readonly options: RoomSignalingOptions;
  public readonly localMediaAuthority: LocalMediaAuthority;

  public constructor(options: RoomSignalingOptions) {
    this.options = options;
    this.localMediaAuthority =
      options.localMediaAuthority ??
      new LocalMediaAuthority(
        options.postgres ?? postgres,
        new LocalMediaSignaling(options.io.of(options.roomId), options.emitToRoom),
      );
  }

  public sendSignal = (
    socket: Socket,
    raw: unknown,
    eventName: "signal" | "signalSS",
  ): void => {
    const data = raw as { to: string; msg: string; sharer?: boolean };
    if (!data || typeof data.to !== "string" || !data.msg) {
      return;
    }
    const fromClientId = socket.clientId;
    if (!fromClientId) {
      return;
    }
    const isSenderInRoster = this.options.roster.some((user) => user.id === fromClientId);
    const isTargetInRoster = this.options.roster.some((user) => user.id === data.to);
    if (!isSenderInRoster || !isTargetInRoster) {
      return;
    }
    const roomUuid = this.options.getRoomUuid?.() || undefined;
    const signalPayload = {
      from: fromClientId,
      msg: data.msg,
      sharer: data.sharer,
      roomUuid,
    };

    const targetSocket = this.options.findSocket
      ? this.options.findSocket(data.to)
      : undefined;

    if (targetSocket) {
      targetSocket.emit(eventName, signalPayload);
      return;
    }

    const toId = this.options.socketIdMap[data.to];
    if (toId) {
      this.options.io.of(this.options.roomId).to(toId).emit(eventName, signalPayload);
    }
  };

  public joinVideo = async (socket: Socket): Promise<void> => {
    const match = this.options.roster.find((user) => user.id === socket.clientId);
    if (match) {
      match.isVideoChat = true;
      redisCount("videoChatStarts");
    }
    const rosterData = this.options.getRosterForApp();
    if (this.options.emitToRoom) {
      this.options.emitToRoom("roster", rosterData);
    } else {
      this.options.io.of(this.options.roomId).emit("roster", rosterData);
    }
  };

  public leaveVideo = async (socket: Socket): Promise<void> => {
    const match = this.options.roster.find((user) => user.id === socket.clientId);
    if (match) {
      match.isVideoChat = false;
    }
    const rosterData = this.options.getRosterForApp();
    if (this.options.emitToRoom) {
      this.options.emitToRoom("roster", rosterData);
    } else {
      this.options.io.of(this.options.roomId).emit("roster", rosterData);
    }
  };

  public setUserMute = (socket: Socket, raw: unknown): void => {
    const data = raw as { isMuted: boolean };
    if (!data) {
      return;
    }
    const match = this.options.roster.find((user) => user.id === socket.clientId);
    if (match) {
      match.isMuted = data.isMuted;
    }
    const rosterData = this.options.getRosterForApp();
    if (this.options.emitToRoom) {
      this.options.emitToRoom("roster", rosterData);
    } else {
      this.options.io.of(this.options.roomId).emit("roster", rosterData);
    }
  };

  public joinScreenSharing = (socket: Socket, raw: unknown): void => {
    const data = raw as { file: boolean; mediasoup?: boolean };
    if (!data) {
      return;
    }
    const sharer = this.options.getRosterForApp().find((user) => user.isScreenShare);
    if (sharer) {
      socket.emit(
        "errorMessage",
        "There is already an active share in this room",
      );
      return;
    }
    let mediasoupSuffix = "";
    if (data?.mediasoup) {
      mediasoupSuffix =
        "@" + config.MEDIASOUP_SERVER + "/" + randomUUID();
      redisCount("mediasoupStarts");
    }
    if (data && data.file) {
      this.options.setMediaSource(socket, "fileshare://" + socket.clientId + mediasoupSuffix);
      redisCount("fileShareStarts");
    } else {
      this.options.setMediaSource(
        socket,
        "screenshare://" + socket.clientId + mediasoupSuffix,
      );
      redisCount("screenShareStarts");
    }
    const rosterData = this.options.getRosterForApp();
    if (this.options.emitToRoom) {
      this.options.emitToRoom("roster", rosterData);
    } else {
      this.options.io.of(this.options.roomId).emit("roster", rosterData);
    }
  };

  public leaveScreenSharing = (socket: Socket): void => {
    const sharer = this.options.getRosterForApp().find((user) => user.isScreenShare);
    if (!sharer || sharer?.id !== socket.clientId) {
      socket.emit("errorMessage", "Not the active sharer");
      return;
    }
    this.options.setMediaSource(socket, "");
    const rosterData = this.options.getRosterForApp();
    if (this.options.emitToRoom) {
      this.options.emitToRoom("roster", rosterData);
    } else {
      this.options.io.of(this.options.roomId).emit("roster", rosterData);
    }
  };

  public handleLocalMediaAnnounce = async (
    socket: Socket,
    data: { roomId: string; manifest: ServerLocalMediaManifest },
  ): Promise<void> => {
    const context = this.options.buildAuthorizationContext(socket);
    const auth = pureAuthorizeRoomAction(context, "room:set_media");
    if (!auth.allowed) {
      socket.emit("CMD:error", { code: "FORBIDDEN" });
      return;
    }
    const userId = socket.uid || socket.clientId;
    const peerId = socket.clientId;
    if (!peerId) {
      socket.emit("CMD:error", { code: "INVALID_PEER" });
      return;
    }
    const roomUuid = this.options.getRoomUuid?.() || (data?.roomId && isValidCanonicalUuid(data.roomId) ? data.roomId : undefined);
    const session = await this.localMediaAuthority.announceSession(
      this.options.roomId,
      userId,
      auth.allowed,
      data?.manifest,
      peerId,
      roomUuid,
    );
    if (session) {
      this.options.setMediaSource(socket, "localmedia://" + data.manifest.mediaId);
    } else {
      socket.emit("CMD:error", { code: "MEDIA_PERSISTENCE_FAILED", message: "Failed to persist local media session" });
    }
  };

  public handleLocalMediaSignal = (socket: Socket, data: any): void => {
    if (!data || typeof data !== "object" || Array.isArray(data)) return;

    const senderPeerId = socket.clientId;
    if (!senderPeerId || typeof senderPeerId !== "string") return;

    const targetPeerId = data.toPeerId;
    if (!targetPeerId || typeof targetPeerId !== "string" || targetPeerId === senderPeerId) return;

    // Reject explicit sender spoofing
    if (data.fromPeerId !== undefined && data.fromPeerId !== senderPeerId) return;

    // Validate roomId if provided by client against roomId or canonical roomUuid
    const canonicalRoomUuid = this.options.getRoomUuid?.();
    if (
      data.roomId !== undefined &&
      (typeof data.roomId !== "string" ||
        (data.roomId !== this.options.roomId && (!canonicalRoomUuid || data.roomId !== canonicalRoomUuid)))
    ) {
      return;
    }

    // Validate mediaId, epoch, and signal payload shape
    if (typeof data.mediaId !== "string" || data.mediaId.trim().length === 0) return;
    if (typeof data.epoch !== "number" || !Number.isInteger(data.epoch) || data.epoch < 1) return;
    if (!data.signal || typeof data.signal !== "object" || Array.isArray(data.signal)) return;

    const targetSocket = this.options.findSocket
      ? this.options.findSocket(targetPeerId)
      : undefined;

    const targetSocketId = targetSocket ? targetSocket.id : this.options.socketIdMap[targetPeerId];
    if (!targetSocketId) return;

    const effectiveTargetSocket = targetSocket || this.options.io.of(this.options.roomId).sockets.get(targetSocketId);
    if (!effectiveTargetSocket) return;

    const relayPayload = {
      roomId: this.options.roomId,
      fromPeerId: senderPeerId,
      toPeerId: targetPeerId,
      signal: data.signal,
      epoch: data.epoch,
    };

    // Fail-closed: only LocalMediaAuthority may relay validated signals
    this.localMediaAuthority.handleSignalRelay(
      socket,
      targetSocketId,
      relayPayload,
      data.mediaId.trim(),
      effectiveTargetSocket,
    );
  };

  public handleLocalMediaAvailability = (socket: Socket, data: any): void => {
    if (!data || typeof data !== "object") return;
    const { mediaId, epoch, availableChunksCount, contiguousThrough } = data;
    if (!mediaId || typeof mediaId !== "string" || typeof epoch !== "number") return;

    this.localMediaAuthority.updatePeerAvailability(
      this.options.roomId,
      socket.clientId,
      mediaId,
      epoch,
      availableChunksCount,
      contiguousThrough,
    );
  };

  public registerPeer = (clientId: string, userId: string, socketId: string): void => {
    this.localMediaAuthority.registerPeer(this.options.roomId, userId, clientId, socketId);
  };

  public unregisterPeer = (clientId: string, socketId: string): void => {
    this.localMediaAuthority.unregisterPeer(this.options.roomId, clientId, socketId);
  };

  public terminateSession = (): void => {
    this.localMediaAuthority.terminateSession(this.options.roomId);
  };
}
