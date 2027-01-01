import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import {
  enumerateMediaDevices,
  queryMediaPermissions,
  stopMediaStream,
  terminateAllMedia,
  testAutoplayDiagnostic,
  probeWebRtcDiagnostic,
  createMicVolumeMonitor,
  playSpeakerTestSound,
  applySpeakerDevice,
  subscribeMediaDeviceChanges,
} from "./mediaPreflight";

/**
 * Test suite for mediaPreflight diagnostics and device utilities.
 * Run via: npx tsx src/utils/mediaPreflight.test.ts
 */

async function runMediaPreflightTests() {
  console.log("Running MediaPreflight diagnostics and device test suite...");

  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  const setMockNavigator = (mock: any) => {
    Object.defineProperty(globalThis, "navigator", {
      value: mock,
      configurable: true,
      writable: true,
    });
  };

  const restoreNavigator = () => {
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, "navigator", originalNavigatorDesc);
    } else {
      // @ts-ignore
      delete (globalThis as any).navigator;
    }
  };

  // 1. enumerateMediaDevices test
  {
    // Test when navigator.mediaDevices is undefined
    setMockNavigator({ mediaDevices: undefined });
    const emptyResult = await enumerateMediaDevices();
    assert.deepStrictEqual(emptyResult, {
      audioInputs: [],
      videoInputs: [],
      audioOutputs: [],
    });

    // Test when devices are present
    const mockDevices = [
      { deviceId: "mic1", kind: "audioinput", label: "USB Mic", groupId: "g1" },
      { deviceId: "cam1", kind: "videoinput", label: "HD Webcam", groupId: "g1" },
      { deviceId: "spk1", kind: "audiooutput", label: "Studio Speakers", groupId: "g1" },
    ];
    setMockNavigator({
      mediaDevices: {
        enumerateDevices: async () => mockDevices as any,
      },
    });

    const grouped = await enumerateMediaDevices();
    assert.strictEqual(grouped.audioInputs.length, 1);
    assert.strictEqual(grouped.audioInputs[0].label, "USB Mic");
    assert.strictEqual(grouped.videoInputs.length, 1);
    assert.strictEqual(grouped.videoInputs[0].label, "HD Webcam");
    assert.strictEqual(grouped.audioOutputs.length, 1);
    assert.strictEqual(grouped.audioOutputs[0].label, "Studio Speakers");

    // Test error handling during enumeration
    setMockNavigator({
      mediaDevices: {
        enumerateDevices: async () => {
          throw new Error("Device enumeration blocked");
        },
      },
    });
    const errorHandled = await enumerateMediaDevices();
    assert.deepStrictEqual(errorHandled, {
      audioInputs: [],
      videoInputs: [],
      audioOutputs: [],
    });

    restoreNavigator();
    console.log("✓ enumerateMediaDevices tests passed.");
  }

  // 2. queryMediaPermissions test
  {
    // When permissions API is unsupported
    setMockNavigator({ permissions: undefined });
    const unsupported = await queryMediaPermissions();
    assert.deepStrictEqual(unsupported, {
      camera: "unsupported",
      microphone: "unsupported",
    });

    // When permissions API is supported
    setMockNavigator({
      permissions: {
        query: async ({ name }: { name: string }) => {
          if (name === "camera") return { state: "granted" };
          if (name === "microphone") return { state: "denied" };
          throw new Error("Unknown permission name");
        },
      },
    });

    const activePermissions = await queryMediaPermissions();
    assert.strictEqual(activePermissions.camera, "granted");
    assert.strictEqual(activePermissions.microphone, "denied");

    restoreNavigator();
    console.log("✓ queryMediaPermissions tests passed.");
  }

  // 3. stopMediaStream test
  {
    let track1Stopped = false;
    let track2Stopped = false;

    const mockStream = {
      getTracks: () => [
        {
          kind: "video",
          stop: () => {
            track1Stopped = true;
          },
        },
        {
          kind: "audio",
          stop: () => {
            track2Stopped = true;
          },
        },
      ],
    } as any;

    stopMediaStream(mockStream);
    assert.strictEqual(track1Stopped, true);
    assert.strictEqual(track2Stopped, true);

    // Null and undefined safety
    assert.doesNotThrow(() => stopMediaStream(null));
    assert.doesNotThrow(() => stopMediaStream(undefined));
    console.log("✓ stopMediaStream tests passed.");
  }

  // 4. testAutoplayDiagnostic test
  {
    const autoResult = await testAutoplayDiagnostic();
    assert.strictEqual(typeof autoResult.canAutoplay, "boolean");
    assert.strictEqual(typeof autoResult.message, "string");
    assert.ok(autoResult.message.length > 0);
    console.log("✓ testAutoplayDiagnostic tests passed.");
  }

  // 5. probeWebRtcDiagnostic test
  {
    const originalRTCPeerConnection = (globalThis as any).RTCPeerConnection;

    // Test unsupported environment
    delete (globalThis as any).RTCPeerConnection;
    const unsupportedWebRtc = await probeWebRtcDiagnostic();
    assert.strictEqual(unsupportedWebRtc.supported, false);
    assert.strictEqual(unsupportedWebRtc.status, "unavailable");
    assert.ok(unsupportedWebRtc.message.includes("not supported"));

    // Test diagnostic probe with mock RTCPeerConnection
    let closed = false;
    class MockRTCPeerConnection {
      onicecandidate: ((e: any) => void) | null = null;
      close = () => {
        closed = true;
      };
      createDataChannel = () => ({});
      createOffer = async () => ({ type: "offer", sdp: "" });
      setLocalDescription = async () => {};

      constructor() {
        setTimeout(() => {
          if (this.onicecandidate) {
            this.onicecandidate({ candidate: { type: "srflx" } });
          }
        }, 15);
      }
    }

    (globalThis as any).RTCPeerConnection = MockRTCPeerConnection;
    const probeResult = await probeWebRtcDiagnostic();
    assert.strictEqual(probeResult.supported, true);
    assert.strictEqual(probeResult.status, "available");
    assert.ok(probeResult.candidateTypes.includes("srflx"));
    assert.strictEqual(closed, true);

    (globalThis as any).RTCPeerConnection = originalRTCPeerConnection;
    console.log("✓ probeWebRtcDiagnostic tests passed.");
  }

  // 6. createMicVolumeMonitor test
  {
    let volumeEmitted = -1;
    const mockEmptyStream = {
      getAudioTracks: () => [],
    } as any;

    const cleanup = createMicVolumeMonitor(mockEmptyStream, (level) => {
      volumeEmitted = level;
    });
    assert.strictEqual(volumeEmitted, 0);
    assert.strictEqual(typeof cleanup, "function");
    cleanup();
    console.log("✓ createMicVolumeMonitor tests passed.");
  }

  // 7. playSpeakerTestSound test
  {
    const originalAudioContext = (globalThis as any).AudioContext;

    let oscStarted = false;
    let oscStopped = false;

    class MockAudioContext {
      currentTime = 0;
      state = "suspended";
      destination = {};
      createOscillator = () => ({
        type: "sine",
        frequency: { setValueAtTime: () => {} },
        connect: () => {},
        start: () => {
          oscStarted = true;
        },
        stop: () => {
          oscStopped = true;
        },
      });
      createGain = () => ({
        gain: {
          setValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      });
      resume = async () => {
        this.state = "running";
      };
      close = async () => {};
    }

    (globalThis as any).AudioContext = MockAudioContext;
    const played = await playSpeakerTestSound();
    assert.strictEqual(played, true);
    assert.strictEqual(oscStarted, true);
    assert.strictEqual(oscStopped, true);

    (globalThis as any).AudioContext = originalAudioContext;
    console.log("✓ playSpeakerTestSound tests passed.");
  }

  // 8. terminateAllMedia test
  {
    let videoChatStopped = false;
    let track1Stopped = false;
    let track2Stopped = false;
    let remoteTrackStopped = false;
    let pcClosed = false;

    (globalThis as any).window = {
      cowatch: {
        videoChat: {
          stopWebRTC: (_isUnmounting: boolean) => {
            videoChatStopped = true;
          },
        },
        ourStream: {
          getTracks: () => [
            { stop: () => { track1Stopped = true; } },
            { stop: () => { track2Stopped = true; } },
          ],
        },
        remoteStreams: {
          peer1: {
            getTracks: () => [
              { stop: () => { remoteTrackStopped = true; } },
            ],
          },
        },
        videoPCs: {
          peer1: {
            close: () => { pcClosed = true; },
          },
        },
      },
    };

    terminateAllMedia();

    assert.strictEqual(videoChatStopped, true, "videoChat.stopWebRTC must be called");
    assert.strictEqual(track1Stopped, true, "Local stream track 1 must be stopped");
    assert.strictEqual(track2Stopped, true, "Local stream track 2 must be stopped");
    assert.strictEqual(remoteTrackStopped, true, "Remote stream track must be stopped");
    assert.strictEqual(pcClosed, true, "RTCPeerConnection must be closed");
    assert.strictEqual((globalThis as any).window.cowatch.ourStream, undefined, "ourStream must be cleared");
    assert.deepStrictEqual((globalThis as any).window.cowatch.remoteStreams, {}, "remoteStreams must be cleared");
    assert.deepStrictEqual((globalThis as any).window.cowatch.videoPCs, {}, "videoPCs must be cleared");

    delete (globalThis as any).window;
    console.log("✓ terminateAllMedia tests passed.");
  }

  // 7. Test applySpeakerDevice & subscribeMediaDeviceChanges (migration invariants)
  {
    const unsupportedRes = await applySpeakerDevice({} as any, "spk-1");
    assert.deepStrictEqual(unsupportedRes, { supported: false, applied: false });

    let appliedId: string | null = null;
    const supportedEl = {
      setSinkId: async (id: string) => {
        appliedId = id;
      },
    };
    const okRes = await applySpeakerDevice(supportedEl as any, "spk-2");
    assert.deepStrictEqual(okRes, { supported: true, applied: true });
    assert.strictEqual(appliedId, "spk-2");

    const failingEl = {
      setSinkId: async () => {
        throw new Error("Device not found");
      },
    };
    const failRes = await applySpeakerDevice(failingEl as any, "spk-missing");
    assert.strictEqual(failRes.supported, true);
    assert.strictEqual(failRes.applied, false);
    assert.strictEqual(failRes.error, "Device not found");

    // Test subscribeMediaDeviceChanges cleanup
    const listeners = new Map<string, Set<Function>>();
    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        mediaDevices: {
          addEventListener: (evt: string, cb: Function) => {
            if (!listeners.has(evt)) listeners.set(evt, new Set());
            listeners.get(evt)!.add(cb);
          },
          removeEventListener: (evt: string, cb: Function) => {
            listeners.get(evt)?.delete(cb);
          },
        },
      },
    });
    try {
      const unsub = subscribeMediaDeviceChanges(() => {});
      assert.strictEqual(listeners.get("devicechange")?.size, 1);
      unsub();
      assert.strictEqual(listeners.get("devicechange")?.size, 0);
    } finally {
      if (origNavDesc) {
        Object.defineProperty(globalThis, "navigator", origNavDesc);
      }
    }
    console.log("✓ applySpeakerDevice & subscribeMediaDeviceChanges tests passed.");
  }

  // 8. Verify Join -> Admission -> Watch/Waiting bypasses mandatory preflight while preserving /preflight route
  {
    const joinSrc = fs.readFileSync(path.resolve(process.cwd(), "web/src/components/Join/Join.tsx"), "utf8");
    const indexSrc = fs.readFileSync(path.resolve(process.cwd(), "web/src/index.tsx"), "utf8");
    assert.strictEqual(joinSrc.includes('setStage("preflight")'), false, "Join.tsx must not force mandatory preflight stage");
    assert.strictEqual(joinSrc.includes("completeAdmission("), true, "Join.tsx must route via completeAdmission");
    assert.strictEqual(joinSrc.includes("initialCameraOn: prefs?.initialCameraOn ?? false"), true, "Camera defaults to false");
    assert.strictEqual(joinSrc.includes("initialMicOn: prefs?.initialMicOn ?? false"), true, "Mic defaults to false");
    assert.strictEqual(indexSrc.includes('path="/preflight/:roomId"'), true, "/preflight/:roomId route compatibility preserved");
    console.log("✓ Mandatory preflight bypass & route compatibility checks passed.");
  }

  console.log("All MediaPreflight tests completed successfully!");
}

runMediaPreflightTests().catch((err) => {
  console.error("MediaPreflight test failed:", err);
  process.exit(1);
});
