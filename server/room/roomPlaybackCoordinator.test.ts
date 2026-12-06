import assert from "node:assert/strict";
import { RoomPlaybackCoordinator } from "./roomPlaybackCoordinator.ts";

function createMockDeps(overrides?: Partial<any>) {
  const tsMap: Record<string, number> = {};
  return {
    roomId: "test-room",
    io: {
      of: () => ({
        emit: () => {},
      }),
    } as any,
    tsMap,
    canControlPlayback: () => true,
    hasProcessedOperation: () => false,
    recordProcessedOperation: () => {},
    addChatMessage: async () => {},
    terminateSignalingSession: () => {},
    sendRoster: () => {},
    getHostState: () => ({} as any),
    ...overrides,
  };
}

async function runTests() {
  console.log("=== RoomPlaybackCoordinator Twitch Guarding Test Suite ===\n");

  console.log("1. Empty or whitespace proxy configuration...");
  {
    let getStreamCalls = 0;
    const deps = createMockDeps({
      twitchProxyPath: "",
      twitchClient: {
        getStream: async () => {
          getStreamCalls++;
          return [];
        },
        getVod: async () => {
          getStreamCalls++;
          return [];
        },
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/ninja");

    assert.equal(
      coordinator.video,
      "https://www.twitch.tv/ninja",
      "Video must remain original unproxied URL when proxy is empty"
    );
    assert.equal(getStreamCalls, 0, "Twitch API must not be called when proxy path is empty");
    console.log("  PASS: Empty proxy configuration bypasses API calls and leaves URL unchanged");
  }

  {
    let getStreamCalls = 0;
    const deps = createMockDeps({
      twitchProxyPath: "   ",
      twitchClient: {
        getStream: async () => {
          getStreamCalls++;
          return [];
        },
        getVod: async () => {
          getStreamCalls++;
          return [];
        },
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://twitch.tv/ninja");

    assert.equal(coordinator.video, "https://twitch.tv/ninja");
    assert.equal(getStreamCalls, 0, "Twitch API must not be called when proxy path is whitespace");
    console.log("  PASS: Whitespace proxy configuration bypasses API calls and leaves URL unchanged");
  }

  console.log("\n2. Invalid proxy configuration validation...");
  {
    let getStreamCalls = 0;
    const deps = createMockDeps({
      twitchProxyPath: "ftp://proxy.example.com",
      twitchClient: {
        getStream: async () => {
          getStreamCalls++;
          return [];
        },
        getVod: async () => {
          getStreamCalls++;
          return [];
        },
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/ninja");

    assert.equal(coordinator.video, "https://www.twitch.tv/ninja");
    assert.equal(getStreamCalls, 0, "Non-HTTP(S) proxy protocol must be rejected");
    console.log("  PASS: Non-HTTP(S) proxy protocol is rejected with 0 network calls");
  }

  {
    let getStreamCalls = 0;
    const deps = createMockDeps({
      twitchProxyPath: "https://user:pass@proxy.example.com",
      twitchClient: {
        getStream: async () => {
          getStreamCalls++;
          return [];
        },
        getVod: async () => {
          getStreamCalls++;
          return [];
        },
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/ninja");

    assert.equal(coordinator.video, "https://www.twitch.tv/ninja");
    assert.equal(getStreamCalls, 0, "Embedded proxy credentials must be rejected");
    console.log("  PASS: Embedded proxy credentials rejected with 0 network calls");
  }

  {
    let getStreamCalls = 0;
    const deps = createMockDeps({
      twitchProxyPath: "not a valid url",
      twitchClient: {
        getStream: async () => {
          getStreamCalls++;
          return [];
        },
        getVod: async () => {
          getStreamCalls++;
          return [];
        },
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/ninja");

    assert.equal(coordinator.video, "https://www.twitch.tv/ninja");
    assert.equal(getStreamCalls, 0, "Malformed proxy URL must be rejected");
    console.log("  PASS: Malformed proxy URL rejected with 0 network calls");
  }

  console.log("\n3. Deceptive domain prefix protection...");
  {
    let getStreamCalls = 0;
    const deps = createMockDeps({
      twitchProxyPath: "https://proxy.example.com",
      twitchClient: {
        getStream: async () => {
          getStreamCalls++;
          return [];
        },
        getVod: async () => {
          getStreamCalls++;
          return [];
        },
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv.evil.com/phishing");

    assert.equal(coordinator.video, "https://www.twitch.tv.evil.com/phishing");
    assert.equal(getStreamCalls, 0, "Deceptive domain must not trigger Twitch stream resolution");
    console.log("  PASS: Deceptive hostname prefix (twitch.tv.evil.com) rejected");
  }

  console.log("\n4. API failures and invalid target URLs...");
  {
    const deps = createMockDeps({
      twitchProxyPath: "https://proxy.example.com",
      twitchClient: {
        getStream: async () => {
          throw new Error("Channel offline / upstream network error");
        },
        getVod: async () => [],
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/offlinechannel");

    assert.equal(coordinator.video, "https://www.twitch.tv/offlinechannel");
    console.log("  PASS: Upstream Twitch API failure gracefully preserves original URL");
  }

  {
    const deps = createMockDeps({
      twitchProxyPath: "https://proxy.example.com",
      twitchClient: {
        getStream: async () => [{ quality: "1080p", url: "javascript:alert(1)" }],
        getVod: async () => [],
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/ninja");

    assert.equal(coordinator.video, "https://www.twitch.tv/ninja");
    console.log("  PASS: Target stream URL with non-HTTP(S) scheme rejected");
  }

  console.log("\n5. Valid Twitch live stream and VOD proxying...");
  {
    let calledChannel = "";
    const deps = createMockDeps({
      twitchProxyPath: "https://proxy.example.com",
      twitchClient: {
        getStream: async (ch: string) => {
          calledChannel = ch;
          return [
            { quality: "720p", url: "https://video-edge.twitch.tv/v1/720.m3u8" },
            { quality: "1080p (source)", url: "https://video-edge.twitch.tv/v1/source.m3u8" },
          ];
        },
        getVod: async () => [],
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/shroud");

    assert.equal(calledChannel, "shroud");
    assert(
      coordinator.video.startsWith("https://proxy.example.com/proxy/v1/source.m3u8"),
      `Video URL must point to proxy path, got: ${coordinator.video}`
    );
    const parsed = new URL(coordinator.video);
    assert.equal(parsed.searchParams.get("host"), "video-edge.twitch.tv");
    assert.equal(parsed.searchParams.get("displayName"), "https://www.twitch.tv/shroud");
    console.log("  PASS: Valid live stream proxied with source quality and metadata query params");
  }

  {
    let calledVod = "";
    const deps = createMockDeps({
      twitchProxyPath: "https://proxy.example.com",
      twitchClient: {
        getStream: async () => [],
        getVod: async (vod: string) => {
          calledVod = vod;
          return [
            { quality: "(source)", url: "https://vod-secure.twitch.tv/hls/vod12345/master.m3u8" },
          ];
        },
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    await coordinator.startHosting(null as any, "https://www.twitch.tv/videos/12345");

    assert.equal(calledVod, "12345");
    assert(
      coordinator.video.startsWith("https://proxy.example.com/proxy/hls/vod12345/master.m3u8"),
      `Video URL must point to VOD proxy path, got: ${coordinator.video}`
    );
    console.log("  PASS: Valid VOD URL invokes getVod and constructs proxied URL");
  }

  console.log("\n6. P0-4 Playlist mutation validation (delete, move, add)...");
  {
    const emitted: Array<{ event: string; data: any }> = [];
    const deps = createMockDeps({
      io: {
        of: () => ({
          emit: (event: string, data: any) => {
            emitted.push({ event, data: JSON.parse(JSON.stringify(data)) });
          },
        }),
      },
    });
    const coordinator = new RoomPlaybackCoordinator(deps);
    // Prevent playlistNext from calling cmdHost side effects by setting video first
    coordinator.video = "https://example.com/current.mp4";

    // Reject invalid playlistAdd payloads
    await coordinator.playlistAdd(null, null as any);
    await coordinator.playlistAdd(null, undefined as any);
    await coordinator.playlistAdd(null, {} as any);
    await coordinator.playlistAdd(null, "   ");
    assert.equal(coordinator.playlist.length, 0, "Invalid playlistAdd payloads must be rejected");

    // Seed 3 valid items
    await coordinator.playlistAdd(null, "https://example.com/a.mp4");
    await coordinator.playlistAdd(null, "https://example.com/b.mp4");
    await coordinator.playlistAdd(null, "https://example.com/c.mp4");
    assert.equal(coordinator.playlist.length, 3);
    emitted.length = 0;

    // Adversarial playlistDelete inputs
    const badDeleteInputs: unknown[] = [
      null,
      undefined,
      "",
      "0",
      false,
      true,
      NaN,
      Infinity,
      -Infinity,
      -1,
      -2,
      1.5,
      3,
      999,
      {},
      [],
    ];
    for (const bad of badDeleteInputs) {
      coordinator.playlistDelete(bad);
    }
    assert.equal(coordinator.playlist.length, 3, "Invalid playlistDelete indexes must not mutate playlist");
    assert.equal(emitted.length, 0, "Invalid playlistDelete must not emit playlist event");

    // Adversarial playlistMove inputs
    const badMoveInputs: unknown[] = [
      null,
      undefined,
      "0",
      [],
      {},
      { index: -1, toIndex: 0 },
      { index: 0, toIndex: -1 },
      { index: -2, toIndex: 1 },
      { index: 0.5, toIndex: 1 },
      { index: 0, toIndex: 1.2 },
      { index: 3, toIndex: 0 },
      { index: 0, toIndex: 3 },
      { index: NaN, toIndex: 1 },
      { index: "0", toIndex: "1" },
      { index: 1, toIndex: 1 }, // no-op
    ];
    for (const bad of badMoveInputs) {
      coordinator.playlistMove(bad);
    }
    assert.deepEqual(
      coordinator.playlist.map((p) => p.url),
      ["https://example.com/a.mp4", "https://example.com/b.mp4", "https://example.com/c.mp4"],
      "Invalid playlistMove payloads must not mutate playlist"
    );
    assert.equal(emitted.length, 0, "Invalid/no-op playlistMove must not emit playlist event");

    // Valid playlistMove (0 -> 2)
    coordinator.playlistMove({ index: 0, toIndex: 2 });
    assert.deepEqual(
      coordinator.playlist.map((p) => p.url),
      ["https://example.com/b.mp4", "https://example.com/c.mp4", "https://example.com/a.mp4"]
    );
    assert.equal(emitted.length, 1);

    // Valid playlistDelete (1)
    coordinator.playlistDelete(1);
    assert.deepEqual(
      coordinator.playlist.map((p) => p.url),
      ["https://example.com/b.mp4", "https://example.com/a.mp4"]
    );
    assert.equal(emitted.length, 2);

    console.log("  PASS: Playlist delete, move, and add strictly reject malformed/out-of-range inputs");
  }

  console.log("\nAll RoomPlaybackCoordinator Twitch Guarding & P0 Playlist Validation tests PASSED successfully!\n");
}

runTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("Test execution failed:", err);
    process.exit(1);
  });

