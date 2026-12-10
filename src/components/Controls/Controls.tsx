import React, { useMemo, useState } from "react";
import { ActionIcon, Badge, Button, Menu, Progress, Slider, Tooltip } from "@mantine/core";
import { formatTimestamp, softWhite } from "../../utils/utils";
import styles from "./Controls.module.css";
import { MetadataContext } from "../../MetadataContext";
import {
  IconPlayerPlayFilled,
  IconPlayerPauseFilled,
  IconRefresh,
  IconCheck,
  IconRepeat,
  IconVolumeOff,
  IconVolume,
  IconTheater,
  IconMaximize,
  IconPictureInPicture,
  IconPlayerSkipForwardFilled,
  IconPlayerTrackPrevFilled,
  IconPlayerTrackNextFilled,
} from "@tabler/icons-react";

interface ControlsProps {
  duration: number;
  video: string;
  paused: boolean;
  muted: boolean;
  volume: number;
  currentTime: number;
  disabled?: boolean;
  leaderTime?: number;
  isPauseDisabled?: boolean;
  playbackRate: number;
  roomPlaybackRate: number;
  isYouTube: boolean;
  isLiveStream: boolean;
  timeRanges: { start: number; end: number }[];
  loop: boolean;
  roomTogglePlay: () => void;
  roomSeek: (time: number) => void;
  roomSetPlaybackRate: (rate: number) => void;
  roomSetLoop: (loop: boolean) => void;
  localFullScreen: (fs: boolean) => void;
  localToggleMute: () => void;
  localSeek: () => void;
  localSetVolume: (volume: number) => void;
  roomPlaylistPlay: (index: number) => void;
  playlist: PlaylistVideo[];
  isPiPSupported?: boolean;
  isPiPActive?: boolean;
  togglePiP?: () => void;
  isReconnecting?: boolean;
  isCatchingUp?: boolean;
}

export const Controls = (props: ControlsProps) => {
  const [hoverState, setHoverState] = useState({
    hoverTimestamp: 0,
    hoverPos: 0,
  });
  const [showTimestamp, setShowTimestamp] = useState(false);
  const safeDuration =
    Number.isFinite(props.duration) && props.duration > 0 ? props.duration : 0;
  const safeCurrent =
    Number.isFinite(props.currentTime) && props.currentTime >= 0
      ? props.currentTime
      : 0;
  const getEnd = () => safeDuration;
  const getStart = () => 0;
  const getLength = () => safeDuration;
  const getCurrent = () => safeCurrent;
  const getPercent = () =>
    safeDuration > 0 ? Math.min(1, Math.max(0, safeCurrent / safeDuration)) : 0;
  const zeroTime = useMemo(
    () => Math.floor(Date.now() / 1000) - safeDuration,
    [props.video, Boolean(safeDuration)],
  );
  const onMouseOver = () => {
    setShowTimestamp(true);
  };
  const onMouseOut = () => {
    setShowTimestamp(false);
  };
  const onMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (safeDuration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const target = getStart() + pct * safeDuration;
    setHoverState({ hoverTimestamp: target, hoverPos: pct });
  };
  const {
    roomTogglePlay,
    roomSeek,
    localFullScreen,
    localToggleMute,
    localSeek,
    currentTime,
    leaderTime,
    isPauseDisabled,
    disabled,
    isReconnecting,
    isCatchingUp,
    paused,
    muted,
    volume,
    isLiveStream,
    playlist,
    roomPlaylistPlay,
    timeRanges,
    roomSetPlaybackRate,
    roomPlaybackRate,
  } = props;
  // console.log(leaderTime, currentTime);
  const behindThreshold = 10;
  const behindTime =
    !isLiveStream && leaderTime && leaderTime < Infinity
      ? leaderTime - currentTime
      : getEnd() - getCurrent();
  const isBehind = behindTime > behindThreshold;
  const isServerControlDisabled = Boolean(disabled || isReconnecting);
  const buffers =
    safeDuration > 0
      ? timeRanges.map(({ start, end }) => {
          const buffStartPct = Math.min(100, Math.max(0, (start / safeDuration) * 100));
          const buffLengthPct = Math.min(
            100 - buffStartPct,
            Math.max(0, ((end - start) / safeDuration) * 100),
          );
          return (
            <div
              key={start}
              style={{
                position: "absolute",
                height: "8px",
                backgroundColor: "var(--border-subtle)",
                left: buffStartPct + "%",
                width: buffLengthPct + "%",
                bottom: "0em",
                zIndex: 0,
                pointerEvents: "none",
              }}
            ></div>
          );
        })
      : null;
  const playPauseProps = {
    onClick: () => {
      if (!isServerControlDisabled && !isPauseDisabled) {
        roomTogglePlay();
      }
    },
    className: ` ${styles.action}`,
    disabled: isServerControlDisabled || isPauseDisabled,
  };
  return (
    <div className={styles.controls}>
      {paused ? (
        <Tooltip
          label={
            isReconnecting
              ? "Reconnecting to room..."
              : isServerControlDisabled
              ? "Playback locked by host"
              : "Play (Space)"
          }
          withArrow
          position="top"
        >
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Play"
            {...playPauseProps}
          >
            <IconPlayerPlayFilled size={18} />
          </ActionIcon>
        </Tooltip>
      ) : (
        <Tooltip
          label={
            isReconnecting
              ? "Reconnecting to room..."
              : isServerControlDisabled
              ? "Playback locked by host"
              : "Pause (Space)"
          }
          withArrow
          position="top"
        >
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Pause"
            {...playPauseProps}
          >
            <IconPlayerPauseFilled size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      {!isLiveStream && (
        <>
          <Tooltip
            label={
              isReconnecting
                ? "Reconnecting to room..."
                : isServerControlDisabled
                ? "Playback locked by host"
                : "Rewind 10s (←)"
            }
            withArrow
            position="top"
          >
            <ActionIcon
              variant="subtle"
              color="gray"
              size="sm"
              aria-label="Rewind 10 seconds"
              className={styles.action}
              disabled={isServerControlDisabled}
              onClick={() => !isServerControlDisabled && roomSeek(Math.max(0, safeCurrent - 10))}
            >
              <IconPlayerTrackPrevFilled size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip
            label={
              isReconnecting
                ? "Reconnecting to room..."
                : isServerControlDisabled
                ? "Playback locked by host"
                : "Forward 10s (→)"
            }
            withArrow
            position="top"
          >
            <ActionIcon
              variant="subtle"
              color="gray"
              size="sm"
              aria-label="Forward 10 seconds"
              className={styles.action}
              disabled={isServerControlDisabled}
              onClick={() =>
                !isServerControlDisabled &&
                roomSeek(
                  safeDuration > 0
                    ? Math.min(safeDuration, safeCurrent + 10)
                    : safeCurrent + 10,
                )
              }
            >
              <IconPlayerTrackNextFilled size={18} />
            </ActionIcon>
          </Tooltip>
        </>
      )}
      {playlist.length > 0 && (
        <Tooltip
          label={
            isReconnecting
              ? "Reconnecting to room..."
              : isServerControlDisabled
              ? "Playback locked by host"
              : "Skip to next video in playlist"
          }
          withArrow
          position="top"
        >
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Skip to next video in playlist"
            className={styles.action}
            disabled={isServerControlDisabled}
            onClick={() => !isServerControlDisabled && roomPlaylistPlay(0)}
          >
            <IconPlayerSkipForwardFilled size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      {isBehind && (
        <Tooltip
          label={
            isReconnecting
              ? "Reconnecting to room..."
              : isServerControlDisabled
              ? "Playback locked by host"
              : `Behind by ~${Math.round(behindTime)}s — Click to catch up`
          }
          withArrow
          position="top"
        >
          <Button
            size="compact-xs"
            variant="light"
            color="blue"
            leftSection={<IconRefresh size={12} />}
            disabled={isServerControlDisabled}
            onClick={() => {
              if (isServerControlDisabled) return;
              if (isLiveStream) {
                // in live case we want to seek the entire room to edge
                roomSeek(props.duration);
              } else {
                localSeek();
              }
            }}
          >
            Catch Up
          </Button>
        </Tooltip>
      )}
      <div className={` ${styles.text}`}>
        {formatTimestamp(getCurrent(), isLiveStream ? zeroTime : undefined)}
      </div>
      {isCatchingUp && !isLiveStream && (
        <Badge
          size="xs"
          variant="light"
          color="violet"
          style={{ textTransform: "none", fontWeight: 500 }}
        >
          Catching up...
        </Badge>
      )}
      <Progress.Root
        radius="0px"
        role="slider"
        tabIndex={isServerControlDisabled || safeDuration <= 0 ? -1 : 0}
        aria-label="Seek timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(safeCurrent)}
        aria-disabled={isServerControlDisabled || safeDuration <= 0}
        onClick={(e: React.MouseEvent<HTMLDivElement>) => {
          if (isServerControlDisabled || safeDuration <= 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          roomSeek(safeDuration * pct);
        }}
        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
          if (isServerControlDisabled || safeDuration <= 0) return;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            roomSeek(Math.min(safeDuration, safeCurrent + 5));
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            roomSeek(Math.max(0, safeCurrent - 5));
          } else if (e.key === "Home") {
            e.preventDefault();
            roomSeek(0);
          } else if (e.key === "End") {
            e.preventDefault();
            roomSeek(safeDuration);
          }
        }}
        onMouseOver={onMouseOver}
        onMouseOut={onMouseOut}
        onMouseMove={onMouseMove}
        style={{
          flexGrow: 1,
          marginTop: 0,
          marginBottom: 0,
          position: "relative",
          minWidth: "50px",
          overflow: "visible",
          cursor: isServerControlDisabled || safeDuration <= 0 ? "not-allowed" : "pointer",
        }}
      >
        <Progress.Section
          style={{ pointerEvents: "none", zIndex: 1 }}
          value={getPercent() * 100}
        ></Progress.Section>
        {buffers}
        {getLength() < Infinity && showTimestamp && (
          <Badge
            style={{
              position: "absolute",
              bottom: "10px",
              left: `calc(${hoverState.hoverPos * 100 + "%"})`,
              transform: "translate(-50%)",
              display: "inline-block",
            }}
          >
            {formatTimestamp(
              hoverState.hoverTimestamp,
              isLiveStream ? zeroTime : undefined,
            )}
          </Badge>
        )}
      </Progress.Root>
      <div className={` ${styles.text}`}>{formatTimestamp(getEnd())}</div>
      {isLiveStream && (
        <Badge size="xs" color="red">
          LIVE
        </Badge>
      )}
      {
        <Menu disabled={isServerControlDisabled}>
          <Menu.Target>
            <button
              type="button"
              disabled={isServerControlDisabled}
              aria-label={`Playback speed ${props.playbackRate?.toFixed(2)}x`}
              className={`${styles.text} ${styles.action}`}
              style={{
                backgroundColor: "var(--surface-hover)",
                fontSize: 10,
                borderRadius: "4px",
                padding: "2px 6px",
                border: "none",
                color: "inherit",
                opacity: isServerControlDisabled ? 0.6 : 1,
                cursor: isServerControlDisabled ? "not-allowed" : "pointer",
              }}
            >
              {props.playbackRate?.toFixed(2)}x
            </button>
          </Menu.Target>
          <Menu.Dropdown>
            {[
              { key: "Auto", text: "Auto", value: 0 },
              { key: "0.25", text: "0.25x", value: 0.25 },
              { key: "0.5", text: "0.5x", value: 0.5 },
              { key: "1", text: "1x", value: 1 },
              { key: "1.5", text: "1.5x", value: 1.5 },
              { key: "2", text: "2x", value: 2 },
              { key: "3", text: "3x", value: 3 },
            ].map((item) => (
              <Menu.Item
                key={item.key}
                onClick={() => roomSetPlaybackRate(item.value)}
                rightSection={
                  roomPlaybackRate === item.value ? <IconCheck /> : null
                }
              >
                {item.text}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      }
      <ActionIcon
        variant="subtle"
        color={props.loop ? "green" : "gray"}
        size="sm"
        disabled={isServerControlDisabled}
        aria-label={props.loop ? "Disable loop" : "Enable loop"}
        aria-pressed={Boolean(props.loop)}
        onClick={() => {
          if (!isServerControlDisabled) {
            props.roomSetLoop(Boolean(!props.loop));
          }
        }}
        className={styles.action}
        title="Loop"
      >
        <IconRepeat size={18} />
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label="Theater Mode"
        onClick={() => localFullScreen(false)}
        className={`${styles.action} ${styles.desktopOnly}`}
        title="Theater Mode"
      >
        <IconTheater size={18} />
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label="Fullscreen"
        onClick={() => localFullScreen(true)}
        className={styles.action}
        title="Fullscreen"
      >
        <IconMaximize size={18} />
      </ActionIcon>
      {props.isPiPSupported && props.togglePiP && (
        <Tooltip
          label={
            props.isYouTube
              ? "YouTube: Right-click video twice for Picture-in-Picture"
              : props.isPiPActive
              ? "Exit Picture-in-Picture"
              : "Picture in Picture"
          }
          withArrow
          withinPortal
        >
          <ActionIcon
            variant="subtle"
            color={props.isPiPActive ? "violet" : "gray"}
            size="sm"
            aria-label={props.isPiPActive ? "Exit Picture-in-Picture" : "Picture in Picture"}
            aria-pressed={Boolean(props.isPiPActive)}
            onClick={props.togglePiP}
            className={styles.action}
          >
            <IconPictureInPicture size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-label={muted ? "Unmute" : "Mute"}
        aria-pressed={muted}
        onClick={() => {
          localToggleMute();
        }}
        className={styles.action}
      >
        {muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
      </ActionIcon>
      <div className={styles.volumeSlider}>
        <Slider
          value={volume}
          disabled={muted}
          aria-label="Volume"
          min={0}
          max={1}
          step={0.01}
          onChange={(value: number) => {
            props.localSetVolume(value);
          }}
        />
      </div>
    </div>
  );
};
