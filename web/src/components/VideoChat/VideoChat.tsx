import React from "react";
import { ActionIcon, Avatar, Button } from "@mantine/core";
import { Socket } from "socket.io-client";

import {
  formatTimestamp,
  getColorForStringHex,
  getDefaultPicture,
  iceServers,
  softWhite,
} from "../../utils/utils";
import { UserMenu } from "../UserMenu/UserMenu";
import { MetadataContext } from "../../MetadataContext";
import { operationCoordinator } from "../../utils/operationState";
import {
  IconCheck,
  IconChevronRight,
  IconDotsVertical,
  IconMicrophone,
  IconMicrophoneOff,
  IconScreenShare,
  IconUserPlus,
  IconVideo,
  IconVideoOff,
  IconX,
} from "@tabler/icons-react";
import styles from "./VideoChat.module.css";
import { InviteModal } from "../Modal/InviteModal";
import { showUserMessage } from "../../utils/toast";
import { applySpeakerDevice } from "../../utils/mediaPreflight";

interface VideoChatProps {
  socket: Socket;
  participants: User[];
  pictureMap: StringDict;
  nameMap: StringDict;
  tsMap: NumberDict;
  rosterUpdateTS: Number;
  hide?: boolean;
  owner: string | undefined;
  getLeaderTime: () => number;
  roomId?: string;
  joiningId?: string;
  passcode?: string;
  onOpenInviteModal?: () => void;
  initialCameraOn?: boolean;
  initialMicOn?: boolean;
  cameraDeviceId?: string;
  micDeviceId?: string;
  speakerDeviceId?: string;
  isHost?: boolean;
  currentHostClientId?: string;
  selfClientId?: string;
}

export class VideoChatErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: string | null }
> {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      error: error instanceof Error ? error.message : "Video chat error",
    };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("VideoChat error caught by boundary:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: "16px", textAlign: "center", color: "var(--text-muted)" }}>
          <p style={{ color: "var(--text-primary)", fontWeight: 600, marginBottom: "8px" }}>
            Video chat encountered an issue
          </p>
          <Button
            size="xs"
            variant="light"
            color="violet"
            onClick={() => this.setState({ hasError: false, error: null })}
          >
            Retry Video Chat
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

function getMediaDeviceErrorMessage(err: unknown, deviceType: "camera" | "microphone"): string {
  if (err && typeof err === "object" && "name" in err) {
    const errorName = (err as { name: unknown }).name;
    if (errorName === "NotAllowedError" || errorName === "PermissionDeniedError") {
      return `Access to your ${deviceType} was denied. Please check your browser permissions.`;
    }
    if (errorName === "NotFoundError" || errorName === "DevicesNotFoundError") {
      return `No ${deviceType} device was found on your system.`;
    }
    if (errorName === "NotReadableError" || errorName === "TrackStartError") {
      return `Your ${deviceType} is already in use by another application.`;
    }
  }
  return `Unable to access ${deviceType}. Please check browser permissions.`;
}

interface PeerAudioNodes {
  source: MediaStreamAudioSourceNode;
  analyserA: AnalyserNode;
  gain: GainNode;
  stream: MediaStream;
}

class PeerAudioBooster {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private makeUpGain: GainNode | null = null; // post-compressor make-up gain
  private analyserB: AnalyserNode | null = null; // post-compressor/make-up gain
  private peerNodes: Map<string, PeerAudioNodes> = new Map();
  private metricInterval: number | null = null;

  private getAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx || this.ctx.state === "closed") {
      try {
        this.ctx = new AudioCtx();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-22, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(12, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(3, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.25, this.ctx.currentTime);

        this.makeUpGain = this.ctx.createGain();
        this.makeUpGain.gain.setValueAtTime(1.65, this.ctx.currentTime); // +4.35 dB make-up gain

        // Analyser B: Measures signal after compressor & make-up gain
        this.analyserB = this.ctx.createAnalyser();
        this.analyserB.fftSize = 512;

        this.compressor.connect(this.makeUpGain);
        this.makeUpGain.connect(this.analyserB);
        this.analyserB.connect(this.ctx.destination);
      } catch (err) {
        console.warn("Could not create AudioContext or compressor:", err);
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => { });
    }
    return this.ctx;
  }

  public attachStream(peerId: string, stream: MediaStream, boostFactor = 1.25): void {
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return;
    const ctx = this.getAudioContext();
    if (!ctx || !this.compressor) return;

    this.detachPeer(peerId);

    try {
      const source = ctx.createMediaStreamSource(stream);

      // Analyser A: Measures raw signal from remote MediaStream before compressor
      const analyserA = ctx.createAnalyser();
      analyserA.fftSize = 512;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(boostFactor, ctx.currentTime);

      // Pipeline: MediaStream -> source -> analyserA -> gain -> compressor -> analyserB -> destination
      source.connect(analyserA);
      analyserA.connect(gain);
      gain.connect(this.compressor);

      this.peerNodes.set(peerId, { source, analyserA, gain, stream });

      console.log(`[AUDIO_EVIDENCE:attachStream] ${JSON.stringify({
        peerId,
        ctxState: ctx.state,
        trackId: audioTrack.id,
        trackEnabled: audioTrack.enabled,
        trackMuted: audioTrack.muted,
        trackReadyState: audioTrack.readyState,
        settings: audioTrack.getSettings ? audioTrack.getSettings() : undefined,
      })}`);

      this.startMetricsPolling();
    } catch (err) {
      console.warn("PeerAudioBooster error attaching peer:", peerId, err);
    }
  }

  private startMetricsPolling(): void {
    if (this.metricInterval !== null || typeof window === "undefined") return;
    this.metricInterval = window.setInterval(() => {
      if (!this.ctx || !this.compressor || !this.analyserB) return;
      for (const [peerId, node] of this.peerNodes.entries()) {
        const audioTrack = node.stream.getAudioTracks()[0];
        if (!audioTrack) continue;

        // Sample Analyser A (pre-compressor)
        const bufA = new Float32Array(node.analyserA.fftSize);
        node.analyserA.getFloatTimeDomainData(bufA);
        let sumA = 0;
        let peakA = 0;
        for (let i = 0; i < bufA.length; i++) {
          const val = Math.abs(bufA[i]);
          if (val > peakA) peakA = val;
          sumA += val * val;
        }
        const rmsA = Math.sqrt(sumA / bufA.length);

        // Sample Analyser B (post-compressor)
        const bufB = new Float32Array(this.analyserB.fftSize);
        this.analyserB.getFloatTimeDomainData(bufB);
        let sumB = 0;
        let peakB = 0;
        for (let i = 0; i < bufB.length; i++) {
          const val = Math.abs(bufB[i]);
          if (val > peakB) peakB = val;
          sumB += val * val;
        }
        const rmsB = Math.sqrt(sumB / bufB.length);

        console.log(`[AUDIO_EVIDENCE:levels] ${JSON.stringify({
          peerId,
          ctxState: this.ctx.state,
          trackEnabled: audioTrack.enabled,
          trackMuted: audioTrack.muted,
          trackReadyState: audioTrack.readyState,
          rmsA_preCompressor: rmsA.toFixed(4),
          peakA_preCompressor: peakA.toFixed(4),
          rmsB_postCompressor: rmsB.toFixed(4),
          peakB_postCompressor: peakB.toFixed(4),
          compressorReductionDb: this.compressor.reduction,
        })}`);
      }
    }, 1000);
  }

  public detachPeer(peerId: string): void {
    const node = this.peerNodes.get(peerId);
    if (node) {
      try {
        node.source.disconnect();
        node.analyserA.disconnect();
        node.gain.disconnect();
      } catch { }
      this.peerNodes.delete(peerId);
    }
  }

  public detachAll(): void {
    if (this.metricInterval !== null && typeof window !== "undefined") {
      window.clearInterval(this.metricInterval);
      this.metricInterval = null;
    }
    for (const peerId of Array.from(this.peerNodes.keys())) {
      this.detachPeer(peerId);
    }
    if (this.analyserB) {
      try {
        this.analyserB.disconnect();
      } catch { }
      this.analyserB = null;
    }
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch { }
      this.ctx = null;
      this.compressor = null;
    }
  }
}

export class VideoChat extends React.Component<VideoChatProps> {

  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;

  socket = this.props.socket;
  getSelfId = () => this.props.selfClientId || this.props.socket?.id || "";
  private audioBooster = new PeerAudioBooster();

  state = {
    isInviteModalOpen: false,
  };

  private handleOpenInvite = () => {
    const canInvite = Boolean(
      this.props.isHost ||
      (this.props.owner && this.context.user?.id && this.props.owner === this.context.user.id)
    );
    if (!canInvite) return;
    if (this.props.onOpenInviteModal) {
      this.props.onOpenInviteModal();
    } else {
      this.setState({ isInviteModalOpen: true });
    }
  };


  private lastPrefCameraOn: boolean = false;
  private lastPrefMicOn: boolean = false;

  componentDidMount() {
    this.lastPrefCameraOn =
      this.props.initialCameraOn !== undefined
        ? this.props.initialCameraOn
        : (this.context.profile?.pref_camera_on ?? false);
    this.lastPrefMicOn =
      this.props.initialMicOn !== undefined
        ? this.props.initialMicOn
        : (this.context.profile?.pref_mic_on ?? false);
    this.socket?.on("signal", this.handleSignal);

    if (typeof window !== "undefined" && window.cowatch) {
      window.cowatch.videoChat = this;
      window.cowatch.getVideoDiagnostics = (targetId?: string) => {
        const pcs = window.cowatch.videoPCs || {};
        const remoteStreams = window.cowatch.remoteStreams || {};
        const videoRefs = window.cowatch.videoRefs || {};
        const inspectId = targetId || Object.keys(pcs)[0];
        const pc = inspectId ? pcs[inspectId] : undefined;
        const stream = inspectId ? remoteStreams[inspectId] : undefined;
        const videoEl = inspectId ? videoRefs[inspectId] : undefined;
        return {
          inspectId,
          signalingState: pc?.signalingState,
          connectionState: pc?.connectionState,
          iceConnectionState: pc?.iceConnectionState,
          localTracks: window.cowatch.ourStream?.getTracks().map((t) => ({ kind: t.kind, enabled: t.enabled, readyState: t.readyState })) || [],
          remoteTracks: stream?.getTracks().map((t) => ({ kind: t.kind, enabled: t.enabled, readyState: t.readyState })) || [],
          videoWidth: videoEl?.videoWidth,
          videoHeight: videoEl?.videoHeight,
          paused: videoEl?.paused,
          readyState: videoEl?.readyState,
        };
      };
    }
  }

  componentWillUnmount() {
    this.stopWebRTC(true);
    this.socket?.off("signal", this.handleSignal);
    this.audioBooster.detachAll();
    if (typeof window !== "undefined" && window.cowatch) {
      if (window.cowatch.videoChat === this) {
        delete window.cowatch.videoChat;
      }
      if (window.cowatch.getVideoDiagnostics) {
        delete window.cowatch.getVideoDiagnostics;
      }
    }
  }

  componentDidUpdate(prevProps: VideoChatProps) {
    if (this.props.socket !== prevProps.socket) {
      this.socket = this.props.socket;
      prevProps.socket?.off("signal", this.handleSignal);
      this.socket?.on("signal", this.handleSignal);
    }

    if (this.props.rosterUpdateTS !== prevProps.rosterUpdateTS) {
      this.updateWebRTC();
    }

    const currentPrefCamera = this.context.profile?.pref_camera_on ?? false;
    if (this.lastPrefCameraOn !== currentPrefCamera) {
      this.lastPrefCameraOn = currentPrefCamera;
      // If we are in a room and the preference diverges from our current stream state, apply the preference change
      if (window.cowatch.ourStream && currentPrefCamera !== Boolean(this.getVideoWebRTC())) {
        this.toggleVideoWebRTC();
      }
    }

    const currentPrefMic = this.context.profile?.pref_mic_on ?? false;
    if (this.lastPrefMicOn !== currentPrefMic) {
      this.lastPrefMicOn = currentPrefMic;
      // If we are in a room and the preference diverges from our current stream state, apply the preference change
      if (window.cowatch.ourStream && currentPrefMic !== Boolean(this.getAudioWebRTC())) {
        this.toggleAudioWebRTC();
      }
    }

    if (prevProps.cameraDeviceId !== this.props.cameraDeviceId && this.getVideoWebRTC()) {
      void this.switchMediaDeviceTrack("video", this.props.cameraDeviceId);
    }
    if (prevProps.micDeviceId !== this.props.micDeviceId && this.getAudioWebRTC()) {
      void this.switchMediaDeviceTrack("audio", this.props.micDeviceId);
    }
    if (prevProps.speakerDeviceId !== this.props.speakerDeviceId) {
      this.applySpeakerToRemoteElements();
    }
  }

  private applySpeakerToRemoteElements = () => {
    const refs = window.cowatch?.videoRefs;
    if (!refs) return;
    Object.entries(refs).forEach(([id, el]) => {
      if (id !== this.props.selfClientId && el) {
        void applySpeakerDevice(el, this.props.speakerDeviceId);
      }
    });
  };

  private switchMediaDeviceTrack = async (kind: "video" | "audio", deviceId?: string) => {
    const ourStream = window.cowatch?.ourStream;
    if (!ourStream) return;
    try {
      const constraints: MediaStreamConstraints = kind === "video"
        ? { video: deviceId ? { deviceId: { exact: deviceId } } : true }
        : {
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
              sampleRate: 48000,
              ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            },
          };
      const newStream = await navigator.mediaDevices.getUserMedia(constraints);
      const newTrack = kind === "video" ? newStream.getVideoTracks()[0] : newStream.getAudioTracks()[0];
      if (!newTrack) return;

      const oldTracks = kind === "video" ? ourStream.getVideoTracks() : ourStream.getAudioTracks();
      oldTracks.forEach((t) => {
        ourStream.removeTrack(t);
        t.stop();
      });
      ourStream.addTrack(newTrack);

      const pcs = window.cowatch?.videoPCs || {};
      Object.values(pcs).forEach((pc: RTCPeerConnection) => {
        const sender = pc.getSenders?.().find((s) => s.track?.kind === kind);
        if (sender && typeof sender.replaceTrack === "function") {
          void sender.replaceTrack(newTrack);
        } else {
          pc.addTrack(newTrack, ourStream);
        }
      });
      this.forceUpdate();
    } catch (err) {
      console.warn(`Failed to switch ${kind} device:`, err);
      showUserMessage({
        message: getMediaDeviceErrorMessage(err, kind === "video" ? "camera" : "microphone"),
        severity: "warning",
        presentation: "toast",
        duration: 4000,
        action: "none",
      });
    }
  };

  emitUserMute = () => {
    this.socket.emit("CMD:userMute", { isMuted: !this.getAudioWebRTC() });
  };

  makingOffer: Record<string, boolean> = {};
  ignoreOffer: Record<string, boolean> = {};
  isSettingRemoteAnswerPending: Record<string, boolean> = {};

  handleSignal = async (data: any) => {
    // Handle messages received from signaling server
    const msg = data.msg;
    const from = data.from;
    const selfId = this.getSelfId();

    let pc = window.cowatch.videoPCs[from];
    if (!pc) {
      if (msg.sdp && msg.sdp.type === "answer") return;
      pc = this.createPeerConnection(from);
    }

    try {
      if (msg.sdp) {
        const polite = selfId > from;
        const readyForOffer =
          !this.makingOffer[from] &&
          (pc.signalingState === "stable" || this.isSettingRemoteAnswerPending[from]);
        const offerCollision = msg.sdp.type === "offer" && !readyForOffer;

        this.ignoreOffer[from] = !polite && offerCollision;
        if (this.ignoreOffer[from]) {
          return;
        }

        if (offerCollision) {
          try {
            await Promise.all([
              pc.setLocalDescription({ type: "rollback" }),
              pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)),
            ]);
          } catch (rbErr) {
            console.warn("Rollback handling error:", rbErr);
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          }
        } else {
          if (msg.sdp.type === "answer") {
            this.isSettingRemoteAnswerPending[from] = true;
          }
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          } finally {
            this.isSettingRemoteAnswerPending[from] = false;
          }
        }

        if (msg.sdp.type === "offer") {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.sendSignal(from, { sdp: pc.localDescription });
        }

        const queue = window.cowatch.iceQueues[from];
        if (queue && queue.length > 0) {
          for (const candidate of queue) {
            try {
              await pc.addIceCandidate(candidate);
            } catch (err) {
              console.warn("Failed to add queued ICE candidate", err);
            }
          }
          window.cowatch.iceQueues[from] = [];
        }
      } else if (msg.ice !== undefined) {
        try {
          const candidate = new RTCIceCandidate(msg.ice);
          if (pc.remoteDescription) {
            await pc.addIceCandidate(candidate);
          } else {
            window.cowatch.iceQueues[from] = window.cowatch.iceQueues[from] || [];
            window.cowatch.iceQueues[from].push(candidate);
          }
        } catch (err) {
          if (!this.ignoreOffer[from]) {
            console.warn("Error adding ICE candidate:", err);
          }
        }
      }
    } catch (err) {
      console.error("Signal handling error", err);
    }
  };

  setupWebRTC = async () => {
    try {
      let stream = new MediaStream([]);

      const prefCameraOn =
        this.props.initialCameraOn !== undefined
          ? this.props.initialCameraOn
          : (this.context.profile?.pref_camera_on ?? true);
      const prefMicOn =
        this.props.initialMicOn !== undefined
          ? this.props.initialMicOn
          : (this.context.profile?.pref_mic_on ?? true);

      if (prefCameraOn || prefMicOn) {
        try {
          const constraints: MediaStreamConstraints = {
            audio: prefMicOn
              ? {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
                channelCount: 1,
                sampleRate: 48000,
                ...(this.props.micDeviceId ? { deviceId: { exact: this.props.micDeviceId } } : {}),
              }
              : false,
            video: prefCameraOn
              ? (this.props.cameraDeviceId ? { deviceId: { exact: this.props.cameraDeviceId } } : true)
              : false,
          };
          stream = await navigator?.mediaDevices?.getUserMedia(constraints);
        } catch (e) {
          console.warn("Failed initial getUserMedia with audio+video, falling back:", e);
          if (prefMicOn) {
            try {
              stream = await navigator?.mediaDevices?.getUserMedia({
                audio: {
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: true,
                  channelCount: 1,
                  sampleRate: 48000,
                },
                video: false,
              });
            } catch (fallbackErr) {
              console.warn("Audio-only fallback also failed or was denied:", fallbackErr);
            }
          }
        }
      }

      window.cowatch.ourStream = stream;
      // Immediately synchronize local tracks to existing peer connections
      this.updateWebRTC();
      // alert server we've joined video chat
      this.socket?.emit("CMD:joinVideo");
      this.emitUserMute();
      this.forceUpdate();
    } catch (err) {
      console.error("Critical error in setupWebRTC:", err);
    }
  };

  stopWebRTC = (unmountOption?: boolean | React.SyntheticEvent) => {
    const isUnmounting = unmountOption === true;
    try {
      this.audioBooster.detachAll();
      const ourStream = window.cowatch?.ourStream;
      const videoPCs = window.cowatch?.videoPCs;
      if (ourStream) {
        ourStream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch (e) {
            console.warn("Failed to stop track:", e);
          }
        });
      }
      if (window.cowatch) {
        window.cowatch.ourStream = undefined;
        window.cowatch.remoteStreams = {};
      }
      if (videoPCs) {
        Object.keys(videoPCs).forEach((key) => {
          try {
            videoPCs[key]?.close();
          } catch (e) { }
          delete videoPCs[key];
        });
      }
      try {
        this.socket?.emit("CMD:leaveVideo");
      } catch (e) { }
      if (!isUnmounting) {
        this.forceUpdate();
      }
    } catch (err) {
      console.error("Critical error in stopWebRTC:", err);
    }
  };
  addTrackToAllPCs = (track: MediaStreamTrack) => {
    const ourStream = window.cowatch.ourStream;
    const videoPCs = window.cowatch.videoPCs;
    if (!ourStream) return;
    Object.values(videoPCs).forEach((pc: any) => {
      const senders = pc.getSenders();
      if (!senders.find((s: any) => s.track === track)) {
        pc.addTrack(track, ourStream);
      }
    });
  };

  toggleVideoWebRTC = async () => {
    const ourStream = window.cowatch.ourStream;
    if (!ourStream) return;
    const videoTrack = ourStream.getVideoTracks()[0];

    if (videoTrack) {
      videoTrack.enabled = !videoTrack.enabled;
    } else {
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: this.props.cameraDeviceId ? { deviceId: { exact: this.props.cameraDeviceId } } : true,
          });
        } catch (exactErr) {
          if (this.props.cameraDeviceId) {
            stream = await navigator.mediaDevices.getUserMedia({ video: true });
          } else {
            throw exactErr;
          }
        }
        const newTrack = stream.getVideoTracks()[0];
        ourStream.addTrack(newTrack);
        this.addTrackToAllPCs(newTrack);
      } catch (e: unknown) {
        console.warn("Failed to acquire video track dynamically", e);
        showUserMessage({
          message: getMediaDeviceErrorMessage(e, "camera"),
          severity: "warning",
          presentation: "toast",
          duration: 4000,
          action: "none",
        });
      }
    }
    this.forceUpdate();
  };

  getVideoWebRTC = () => {
    const ourStream = window.cowatch.ourStream;
    return ourStream && ourStream.getVideoTracks()[0]?.enabled;
  };

  toggleAudioWebRTC = async () => {
    const ourStream = window.cowatch.ourStream;
    if (!ourStream) return;
    const audioTrack = ourStream.getAudioTracks()[0];

    if (audioTrack) {
      audioTrack.enabled = !audioTrack.enabled;
    } else {
      try {
        const baseAudio = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 48000,
        };
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              ...baseAudio,
              ...(this.props.micDeviceId ? { deviceId: { exact: this.props.micDeviceId } } : {}),
            },
          });
        } catch (exactErr) {
          if (this.props.micDeviceId) {
            stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
          } else {
            throw exactErr;
          }
        }
        const newTrack = stream.getAudioTracks()[0];
        ourStream.addTrack(newTrack);
        this.addTrackToAllPCs(newTrack);
      } catch (e: unknown) {
        console.warn("Failed to acquire audio track dynamically", e);
        showUserMessage({
          message: getMediaDeviceErrorMessage(e, "microphone"),
          severity: "warning",
          presentation: "toast",
          duration: 4000,
          action: "none",
        });
      }
    }
    this.emitUserMute();
    this.forceUpdate();
  };

  getAudioWebRTC = () => {
    const ourStream = window.cowatch.ourStream;
    return (
      ourStream &&
      ourStream.getAudioTracks()[0] &&
      ourStream.getAudioTracks()[0].enabled
    );
  };

  createPeerConnection = (id: string) => {
    const existing = window.cowatch.videoPCs[id];
    if (existing) {
      return existing;
    }

    const pc = new RTCPeerConnection({ iceServers: iceServers() });
    window.cowatch.videoPCs[id] = pc;
    window.cowatch.iceQueues[id] = [];

    const ourStream = window.cowatch.ourStream;
    const videoRefs = window.cowatch.videoRefs;

    // Attach Perfect Negotiation handler on both peers before adding tracks
    pc.onnegotiationneeded = async () => {
      try {
        this.makingOffer[id] = true;
        const offer = await pc.createOffer();
        if (pc.signalingState !== "stable") return;
        await pc.setLocalDescription(offer);
        this.sendSignal(id, { sdp: pc.localDescription });
      } catch (e) {
        console.warn("Negotiation error for peer", id, e);
      } finally {
        this.makingOffer[id] = false;
      }
    };

    // Add our own video as outgoing stream
    if (ourStream) {
      ourStream.getTracks().forEach((track) => {
        try {
          pc.addTrack(track, ourStream);
        } catch (e) {
          console.warn("Could not add track to pc:", e);
        }
      });
    }

    pc.onicecandidate = (event) => {
      // We generated an ICE candidate, send it to peer
      if (event.candidate) {
        this.sendSignal(id, { ice: event.candidate });
      }
    };

    pc.ontrack = (event: RTCTrackEvent) => {
      if (!window.cowatch.remoteStreams) {
        window.cowatch.remoteStreams = {};
      }
      let stream = window.cowatch.remoteStreams[id];
      if (!stream) {
        stream = event.streams?.[0] || new MediaStream();
        window.cowatch.remoteStreams[id] = stream;
      }
      if (!stream.getTracks().some((t: MediaStreamTrack) => t.id === event.track.id)) {
        stream.addTrack(event.track);
      }

      if (stream.getAudioTracks().length > 0) {
        this.audioBooster.attachStream(id, stream);
      }

      event.track.onunmute = () => {
        const videoEl = window.cowatch.videoRefs?.[id];
        if (videoEl && stream) {
          if (videoEl.srcObject !== stream) {
            videoEl.srcObject = stream;
          }
          videoEl.play().catch((err) => {
            console.warn("Playback retry on track onunmute deferred:", err);
          });
        }
        if (stream && stream.getAudioTracks().length > 0) {
          this.audioBooster.attachStream(id, stream);
        }
      };

      const videoEl = window.cowatch.videoRefs?.[id];
      if (videoEl && stream) {
        try {
          if (videoEl.srcObject !== stream) {
            videoEl.srcObject = stream;
          }
          videoEl.play().catch((e) => {
            console.warn("Autoplay playback attempt deferred for remote peer", id, e);
          });
        } catch (e) {
          console.warn("Could not set remote stream on video element:", e);
        }
      }

      this.forceUpdate();
    };

    pc.oniceconnectionstatechange = () => {
      const iceState = pc.iceConnectionState;
      if (iceState === "connected" || iceState === "completed") {
        operationCoordinator.setPeerRtcStatus(id, "connected");
      } else if (iceState === "checking") {
        operationCoordinator.setPeerRtcStatus(id, "connecting");
      } else if (iceState === "disconnected") {
        operationCoordinator.setPeerRtcStatus(id, "disconnected");
      } else if (iceState === "failed") {
        operationCoordinator.setPeerRtcStatus(id, "failed");
        // ICE failed (permanently, not a temporary disconnection, which would be "disconnected"), tear down and attempt to re-establish
        try {
          pc.close();
        } catch (e) { }
        delete window.cowatch.videoPCs[id];
        delete window.cowatch.iceQueues[id];
        if (window.cowatch.remoteStreams) {
          delete window.cowatch.remoteStreams[id];
        }
        this.audioBooster.detachPeer(id);
        this.updateWebRTC();
      } else if (iceState === "closed") {
        operationCoordinator.setPeerRtcStatus(id, "closed");
      }
    };

    pc.onconnectionstatechange = () => {
      const connState = pc.connectionState;
      if (connState === "connected") {
        operationCoordinator.setPeerRtcStatus(id, "connected");
      } else if (connState === "connecting") {
        operationCoordinator.setPeerRtcStatus(id, "connecting");
      } else if (connState === "disconnected") {
        operationCoordinator.setPeerRtcStatus(id, "disconnected");
      } else if (connState === "failed") {
        operationCoordinator.setPeerRtcStatus(id, "failed");
      } else if (connState === "closed") {
        operationCoordinator.setPeerRtcStatus(id, "closed");
      }
    };

    return pc;
  };

  updateWebRTC = () => {
    try {
      const ourStream = window.cowatch.ourStream;
      const videoPCs = window.cowatch.videoPCs;
      const videoRefs = window.cowatch.videoRefs;
      if (!ourStream) {
        // We haven't started video chat, exit
        return;
      }
      const selfId = this.getSelfId();

      // Delete and close any connections that aren't in the current member list (maybe someone disconnected)
      // This allows them to rejoin later
      const clientIds = new Set(
        this.props.participants.filter((p) => p.isVideoChat).map((p) => p.id),
      );
      Object.entries(videoPCs).forEach(([key, value]) => {
        if (!clientIds.has(key)) {
          try {
            value.close();
          } catch (e) { }
          delete videoPCs[key];
          delete window.cowatch.iceQueues[key];
          if (window.cowatch.remoteStreams) {
            delete window.cowatch.remoteStreams[key];
          }
          this.audioBooster.detachPeer(key);
        }
      });

      this.props.participants.forEach((user) => {
        const id = user.id;
        if (!user.isVideoChat) {
          // User isn't in video chat, skip
          return;
        }
        if (id === selfId) {
          if (!videoPCs[id]) {
            videoPCs[id] = new RTCPeerConnection();
          }
          if (videoRefs && videoRefs[id] && ourStream) {
            try {
              if (videoRefs[id].srcObject !== ourStream) {
                videoRefs[id].srcObject = ourStream;
              }
              videoRefs[id].play().catch(() => { });
            } catch (e) {
              console.warn("Could not set local stream on video element:", e);
            }
          }
        } else {
          const pc = this.createPeerConnection(id);
          // Synchronize local tracks to existing PeerConnection if missing
          if (pc && ourStream) {
            const senders = pc.getSenders();
            ourStream.getTracks().forEach((track) => {
              const hasSender = senders.some((s: RTCRtpSender) => s.track === track);
              if (!hasSender) {
                try {
                  pc.addTrack(track, ourStream);
                } catch (e) {
                  console.warn("Could not add track to existing peer connection:", id, e);
                }
              }
            });
          }
        }
      });
    } catch (err) {
      console.error("Critical error in updateWebRTC:", err);
    }
  };

  sendSignal = async (to: string, data: any) => {
    console.log("send", to, data);
    this.socket.emit("signal", { to, msg: data });
  };

  render() {
    const { participants, pictureMap, nameMap, tsMap, socket, owner } =
      this.props;
    const ourStream = window.cowatch.ourStream;
    const videoRefs = window.cowatch.videoRefs;
    const selfId = this.getSelfId();
    const isRoomOwner = Boolean(owner && this.context.user?.id && owner === this.context.user.id);
    const canInvite = Boolean(this.props.isHost || isRoomOwner);

    return (
      <div className={styles.container} data-count={participants.length}>
        {participants.map((p) => {
          const isSelf = p.id === selfId;
          const displayName =
            (isSelf ? this.context.displayName : null) ||
            nameMap[p.id] ||
            p.name ||
            "Guest";
          const videoTS = tsMap[p.id];
          const hasVideo = p.isVideoChat;
          const isLeader =
            this.props.getLeaderTime() &&
            Math.abs(videoTS - this.props.getLeaderTime()) < 1;
          const isSelected = false;
          const isCurrentTargetHost = p.id === this.props.currentHostClientId;
          const isSelfVideoActive = Boolean(ourStream && ourStream.getVideoTracks().some(t => t.enabled));
          return (
            <div
              key={p.id}
              className={`${styles.videoTile} ${isSelf ? styles.selfTile : ""} ${hasVideo ? styles.hasVideo : styles.noVideo}`}
            >
              {/* Media Container: Camera Stream or Fallback Avatar */}
              {hasVideo ? (
                <div style={{ width: '100%', height: '100%', position: 'relative' }}>
                  <video
                    ref={(el) => {
                      if (el) {
                        videoRefs[p.id] = el;
                        const targetStream = isSelf ? ourStream : window.cowatch.remoteStreams?.[p.id];
                        if (targetStream) {
                          if (el.srcObject !== targetStream) {
                            el.srcObject = targetStream;
                          }
                          el.play().catch((playErr) => {
                            console.warn("Autoplay attempt deferred for", p.id, playErr);
                          });
                        }
                      } else {
                        delete videoRefs[p.id];
                      }
                    }}
                    onLoadedMetadata={(e) => {
                      const videoEl = e.currentTarget;
                      videoEl.play().catch((playErr) => {
                        console.warn("Play on loadedmetadata deferred:", playErr);
                      });
                    }}
                    onClick={(e) => {
                      const videoEl = e.currentTarget;
                      if (videoEl && videoEl.paused) {
                        videoEl.play().catch((err) => {
                          console.warn("User gesture playback retry deferred:", err);
                        });
                      }
                    }}
                    autoPlay
                    playsInline
                    muted={true} // Audio is exclusively and clearly routed through PeerAudioBooster to eliminate echo
                    className={styles.videoElement}
                  />
                  {/* Subtle audio indicator if unmuted */}
                  <div className={styles.videoOverlayBadges}>
                    {/* Placeholder for audio meter or active speaking pulse */}
                  </div>
                </div>
              ) : (
                <div className={styles.avatarPlaceholder}>
                  <Avatar
                    src={pictureMap[p.id] || p.picture || getDefaultPicture(displayName, getColorForStringHex(p.id))}
                    alt={displayName}
                    size={84}
                    radius="100%"
                    className={styles.largeAvatar}
                    imageProps={{
                      onError: (e: any) => {
                        // Resilient fallback if custom avatar 404s
                        const target = e.target as HTMLImageElement;
                        target.src = getDefaultPicture(displayName, getColorForStringHex(p.id));
                      }
                    }}
                  />
                  {isSelf && !ourStream && (
                    <Button
                      size="xs"
                      variant="gradient"
                      gradient={{ from: "violet", to: "indigo", deg: 45 }}
                      radius="md"
                      onClick={this.setupWebRTC}
                      leftSection={<IconVideo size={14} />}
                      style={{ marginTop: "4px" }}
                      className={styles.joinCallBtn}
                    >
                      Join Video Call
                    </Button>
                  )}
                  {isSelf && ourStream && !isSelfVideoActive && (
                    <span className={styles.cameraOffNotice}>Camera is turned off</span>
                  )}
                  {!isSelf && (
                    <span className={styles.peerStatusNotice}>
                      {p.isVideoChat ? "Camera is turned off" : "Watching"}
                    </span>
                  )}
                </div>
              )}

              {/* Top Bar: Participant Name and Options Menu */}
              <div className={styles.tileTopBar}>
                <div className={styles.nameBadge} title={displayName}>
                  <div className={styles.statusDot} />
                  <span className={styles.nameText}>{displayName}</span>
                  {isSelf && <span className={styles.youBadge}>You</span>}
                </div>

                {(this.props.isHost || isSelf) && (
                  <UserMenu
                    displayName={displayName}
                    socket={socket}
                    userToManage={p.id}
                    isHost={this.props.isHost}
                    isCurrentTargetHost={p.id === this.props.currentHostClientId}
                    selfClientId={selfId}
                    trigger={
                      <button
                        type="button"
                        className={styles.menuTrigger}
                      >
                        <IconDotsVertical size={15} />
                      </button>
                    }
                  />
                )}
              </div>

              {/* Bottom Bar: Timestamp and Video/Audio Controls */}
              <div className={styles.tileBottomBar}>
                <div className={styles.timeBadge}>
                  Watching {tsMap[p.id] ? formatTimestamp(tsMap[p.id]) : "0:00"}
                </div>

                <div className={styles.controlsBadge}>
                  {isSelf && ourStream && (
                    <div className={styles.controlPill}>
                      <ActionIcon
                        size="sm"
                        radius="sm"
                        color={this.getVideoWebRTC() ? "green" : "red"}
                        variant="filled"
                        onClick={this.toggleVideoWebRTC}
                      >
                        {this.getVideoWebRTC() ? (
                          <IconVideo size={13} />
                        ) : (
                          <IconVideoOff size={13} />
                        )}
                      </ActionIcon>
                      <ActionIcon
                        size="sm"
                        radius="sm"
                        color={this.getAudioWebRTC() ? "green" : "red"}
                        variant="filled"
                        onClick={this.toggleAudioWebRTC}
                      >
                        {this.getAudioWebRTC() ? (
                          <IconMicrophone size={13} />
                        ) : (
                          <IconMicrophoneOff size={13} />
                        )}
                      </ActionIcon>
                      <ActionIcon
                        size="sm"
                        radius="sm"
                        color="red"
                        variant="subtle"
                        onClick={this.stopWebRTC}
                      >
                        <IconX size={13} />
                      </ActionIcon>
                    </div>
                  )}

                  {isSelf && !ourStream && (
                    <ActionIcon
                      size="sm"
                      radius="sm"
                      color="violet"
                      variant="light"
                      onClick={this.setupWebRTC}
                    >
                      <IconVideo size={13} />
                    </ActionIcon>
                  )}

                  {!isSelf && (
                    <div className={styles.peerIndicators}>
                      {p.isVideoChat && (
                        <div className={styles.indicatorItem}>
                          <IconVideo size={13} color="var(--color-live)" />
                        </div>
                      )}
                      {p.isMuted ? (
                        <div className={styles.indicatorItem}>
                          <IconMicrophoneOff size={13} color="var(--color-danger)" />
                        </div>
                      ) : p.isVideoChat ? (
                        <div className={styles.indicatorItem}>
                          <IconMicrophone size={13} color="var(--color-live)" />
                        </div>
                      ) : null}
                      {p.isScreenShare && (
                        <div className={styles.indicatorItem}>
                          <IconScreenShare size={13} color="var(--media-video)" />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {canInvite && (
          <div
            className={`${styles.inviteCard} ${participants.length === 1 ? styles.inviteCardSlot : ""}`}
            onClick={this.handleOpenInvite}
            role="button"
            tabIndex={0}
          >
            <div
              className={styles.inviteIconBadge}
              style={{
                backgroundColor: "var(--bg-surface)",
                color: "var(--color-violet)",
              }}
            >
              <IconUserPlus size={18} />
            </div>
            <div className={styles.inviteMeta}>
              <span className={styles.inviteTitle}>
                Invite people
              </span>
            </div>
            <IconChevronRight size={16} color="var(--text-muted)" className={styles.inviteChevron} />
          </div>
        )}

        {this.state.isInviteModalOpen && canInvite && (
          <InviteModal
            roomId={this.props.roomId || ""}
            joiningId={this.props.joiningId}
            passcode={this.props.passcode}
            isHost={this.props.isHost}
            isOwner={isRoomOwner}
            closeInviteModal={() => this.setState({ isInviteModalOpen: false })}
          />
        )}
      </div>
    );
  }
}
