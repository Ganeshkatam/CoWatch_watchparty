/**
 * LOCAL-MEDIA-001: Local Media Signaling Coordinator
 * Relays WebRTC SDP offers/answers and ICE candidates securely between room participants.
 */

import type { Namespace, Server, Socket } from "socket.io";
import type { ServerLocalMediaManifest } from "./LocalMediaSession.ts";

export interface SignalMessagePayload {
  roomId: string;
  fromPeerId: string;
  toPeerId: string;
  signal: unknown;
  epoch: number;
}

export interface SignalingSocketContext {
  id?: string;
  uid?: string;
}

export class LocalMediaSignaling {
  private io: Namespace | Server;
  private emitToRoom?: (event: string, data: unknown) => void;

  constructor(io: Namespace | Server, emitToRoom?: (event: string, data: unknown) => void) {
    this.io = io;
    this.emitToRoom = emitToRoom;
  }

  public relaySignal(
    _socket: Socket | SignalingSocketContext | null | undefined,
    targetSocketId: string,
    payload: SignalMessagePayload,
    targetSocket?: { emit: (event: string, data: unknown) => unknown }
  ): boolean {
    if (!targetSocketId) return false;

    const outgoing = {
      fromPeerId: payload.fromPeerId,
      toPeerId: payload.toPeerId,
      signal: payload.signal,
      epoch: payload.epoch,
    };

    if (targetSocket && typeof targetSocket.emit === "function") {
      targetSocket.emit("LOCAL_MEDIA_SIGNAL", outgoing);
    } else {
      this.io.to(targetSocketId).emit("LOCAL_MEDIA_SIGNAL", outgoing);
    }

    return true;
  }

  private isNamespace(): boolean {
    return typeof (this.io as { name?: unknown }).name === "string";
  }

  public broadcastSession(roomId: string, manifest: ServerLocalMediaManifest): void {
    if (this.emitToRoom) {
      this.emitToRoom("LOCAL_MEDIA_ANNOUNCE", { manifest });
    } else if (!this.isNamespace() && "to" in this.io && typeof (this.io as { to: unknown }).to === "function") {
      this.io.to(roomId).emit("LOCAL_MEDIA_ANNOUNCE", {
        manifest,
      });
    } else {
      this.io.emit("LOCAL_MEDIA_ANNOUNCE", {
        manifest,
      });
    }
  }

  public broadcastUnavailable(roomId: string, mediaId: string): void {
    if (this.emitToRoom) {
      this.emitToRoom("LOCAL_MEDIA_UNAVAILABLE", { mediaId });
    } else if (!this.isNamespace() && "to" in this.io && typeof (this.io as { to: unknown }).to === "function") {
      this.io.to(roomId).emit("LOCAL_MEDIA_UNAVAILABLE", {
        mediaId,
      });
    } else {
      this.io.emit("LOCAL_MEDIA_UNAVAILABLE", {
        mediaId,
      });
    }
  }

  public sendSessionToSocket(targetSocketId: string, manifest: ServerLocalMediaManifest): void {
    if (!targetSocketId) return;
    this.io.to(targetSocketId).emit("LOCAL_MEDIA_ANNOUNCE", {
      manifest,
    });
  }
}
