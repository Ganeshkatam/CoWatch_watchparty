import React, { RefObject, useContext } from "react";
import {
  ActionIcon,
  Avatar,
  Button,
  HoverCard,
  TextInput,
  Tooltip,
} from "@mantine/core";
import Picker from "@emoji-mart/react";
import { init } from "emoji-mart";
import Linkify from "react-linkify";
import { SecureLink } from "react-secure-link";
import { IconArrowBackUp, IconArrowDown, IconCheck, IconInfoCircle, IconMoodSmile, IconPencil, IconSend, IconTrash, IconX } from "@tabler/icons-react";
import styles from "./Chat.module.css";
import { useEffect, useState, useCallback } from 'react';
import { createUuid } from "../../utils/utils";

export interface RoomMessage {
  id: string; // author clientId
  msg: string;
  cmd?: string;
  timestamp: string;
  videoTS?: number;
  dbId?: string;
  clientMessageId?: string;
  name?: string;
  picture?: string;
  userId?: string;
  updatedAt?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  reactions?: { [value: string]: string[] };
  persistFailed?: boolean;
  persistError?: string;
}

export function useRoomMessages(socket: Socket | undefined) {
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);

  useEffect(() => {
    if (!socket) return;

    const handleRoomMessages = (data: RoomMessage[]) => {
      setMessages((prev) => {
        const merged = [...prev, ...data];
        const unique = Array.from(
          new Map(
            merged.map((item) => [
              item.dbId || item.clientMessageId || `${item.id}:${item.timestamp}`,
              item,
            ]),
          ).values(),
        );
        unique.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        return unique;
      });
      setIsLoading(false);
      setIsLoadingMore(false);
      if (data.length < 50) {
        setHasMore(false);
      }
    };

    const handleRoomMessage = (data: RoomMessage) => {
      setMessages((prev) => {
        const existingIdx = prev.findIndex(
          (m) =>
            (data.dbId && m.dbId && m.dbId === data.dbId) ||
            (data.clientMessageId && m.clientMessageId && m.clientMessageId === data.clientMessageId) ||
            (m.timestamp === data.timestamp && m.id === data.id)
        );
        if (existingIdx >= 0) {
          const copy = [...prev];
          copy[existingIdx] = { ...copy[existingIdx], ...data };
          return copy;
        }
        return [...prev, data];
      });
    };

    const handleChatInit = (data: RoomMessage[]) => {
      const sorted = Array.isArray(data)
        ? [...data].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
        : [];
      setMessages(sorted);
      setIsLoading(false);
    };

    const handleMessagesDeleted = (data: { messageIds: string[] }) => {
      if (!data?.messageIds || !Array.isArray(data.messageIds)) return;
      const deletedSet = new Set(data.messageIds);
      setMessages((prev) =>
        prev.map((msg) =>
          (msg.dbId && deletedSet.has(msg.dbId))
            ? { ...msg, isDeleted: true, msg: "This message was deleted." }
            : msg
        )
      );
    };

    const handleMessageEdited = (data: RoomMessage) => {
      if (!data) return;
      setMessages((prev) =>
        prev.map((msg) =>
          (msg.dbId && data.dbId && msg.dbId === data.dbId) ||
          (msg.clientMessageId && data.clientMessageId && msg.clientMessageId === data.clientMessageId) ||
          (msg.timestamp === data.timestamp && msg.id === data.id)
            ? { ...msg, ...data, msg: data.msg, updatedAt: data.updatedAt || new Date().toISOString() }
            : msg
        )
      );
    };

    const handleMessagePersistFailed = (data: { clientMessageId?: string; error?: string; timestamp?: string }) => {
      if (!data) return;
      setMessages((prev) =>
        prev.map((msg) =>
          (data.clientMessageId && msg.clientMessageId && msg.clientMessageId === data.clientMessageId) ||
          (data.timestamp && msg.timestamp === data.timestamp)
            ? { ...msg, persistFailed: true, persistError: data.error || "Failed to save message" }
            : msg
        )
      );
    };

    const handleAddReaction = (data: Reaction) => {
      if (!data?.value) return;
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== data.msgId || msg.timestamp !== data.msgTimestamp) return msg;
          const currentReactions = msg.reactions || {};
          const existingUsers = currentReactions[data.value] || [];
          if (existingUsers.includes(data.user)) return msg;
          return {
            ...msg,
            reactions: {
              ...currentReactions,
              [data.value]: [...existingUsers, data.user],
            },
          };
        })
      );
    };

    const handleRemoveReaction = (data: Reaction) => {
      if (!data?.value) return;
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== data.msgId || msg.timestamp !== data.msgTimestamp) return msg;
          const existingUsers = msg.reactions?.[data.value];
          if (!existingUsers) return msg;
          const nextUsers = existingUsers.filter((u) => u !== data.user);
          const nextReactions = { ...msg.reactions };
          if (nextUsers.length === 0) {
            delete nextReactions[data.value];
          } else {
            nextReactions[data.value] = nextUsers;
          }
          return { ...msg, reactions: nextReactions };
        })
      );
    };

    socket.on("ROOM_MESSAGES", handleRoomMessages);
    socket.on("ROOM_MESSAGE", handleRoomMessage);
    socket.on("ROOM_MESSAGE_EDITED", handleMessageEdited);
    socket.on("chatinit", handleChatInit);
    socket.on("REC:chat", handleRoomMessage);
    socket.on("REC:messagePersisted", handleMessageEdited);
    socket.on("REC:messagePersistFailed", handleMessagePersistFailed);
    socket.on("REC:editMessage", handleMessageEdited);
    socket.on("REC:addReaction", handleAddReaction);
    socket.on("REC:removeReaction", handleRemoveReaction);
    socket.on("REC:chatMessagesDeleted", handleMessagesDeleted);

    return () => {
      socket.off("ROOM_MESSAGES", handleRoomMessages);
      socket.off("ROOM_MESSAGE", handleRoomMessage);
      socket.off("ROOM_MESSAGE_EDITED", handleMessageEdited);
      socket.off("chatinit", handleChatInit);
      socket.off("REC:chat", handleRoomMessage);
      socket.off("REC:messagePersisted", handleMessageEdited);
      socket.off("REC:messagePersistFailed", handleMessagePersistFailed);
      socket.off("REC:editMessage", handleMessageEdited);
      socket.off("REC:addReaction", handleAddReaction);
      socket.off("REC:removeReaction", handleRemoveReaction);
      socket.off("REC:chatMessagesDeleted", handleMessagesDeleted);
    };
  }, [socket]);

  const loadMoreTimeoutRef = React.useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (loadMoreTimeoutRef.current !== null) {
        window.clearTimeout(loadMoreTimeoutRef.current);
      }
    };
  }, []);

  const loadMore = useCallback(() => {
    if (!socket || isLoadingMore || !hasMore || messages.length === 0) return;
    const oldestMessage = messages[0];
    if (!oldestMessage || (!oldestMessage.dbId && !oldestMessage.timestamp)) {
      return;
    }
    setIsLoadingMore(true);
    if (loadMoreTimeoutRef.current !== null) {
      window.clearTimeout(loadMoreTimeoutRef.current);
    }
    loadMoreTimeoutRef.current = window.setTimeout(() => {
      setIsLoadingMore(false);
      loadMoreTimeoutRef.current = null;
    }, 8000);
    if (oldestMessage.dbId) {
      socket.emit("CMD:loadMessages", {
        beforeCursor: { createdAt: oldestMessage.timestamp, id: oldestMessage.dbId }
      });
    } else {
      socket.emit("CMD:loadMessages", { beforeCursor: oldestMessage.timestamp });
    }
  }, [socket, messages, isLoadingMore, hasMore]);

  const sendMessage = useCallback((msg: string, replyTo?: any) => {
    if (!socket) return;
    const chatPayload: any = {
      msg,
      replyToId: replyTo?.id,
      replyToTimestamp: replyTo?.timestamp,
      clientMessageId: createUuid(),
    };
    socket.emit("CMD:chatV2", chatPayload);
  }, [socket]);

  return {
    messages,
    isLoading,
    isLoadingMore,
    hasMore,
    loadMore,
    sendMessage,
  };
}

import {
  formatTimestamp,
  getColorForStringHex,
  getDefaultPicture,
  isEmojiString,
} from "../../utils/utils";
import { UserMenu } from "../UserMenu/UserMenu";
import { Socket } from "socket.io-client";
import {
  CSSTransition,
  SwitchTransition,
  TransitionGroup,
} from "react-transition-group";
import { MetadataContext } from "../../MetadataContext";

const truncateReply = (input?: string, max = 30) =>
  input && input.length > max ? `${input.slice(0, max)}...` : input || "";

interface ChatProps {
  chat: ChatMessage[];
  nameMap: StringDict;
  pictureMap: StringDict;
  socket: Socket;
  scrollTimestamp: number;
  className?: string;
  getMediaDisplayName: (input?: string) => string;
  hide?: boolean;
  isChatDisabled?: boolean;
  isReconnecting?: boolean;
  owner: string | undefined;
  isHost?: boolean;
  myClientId?: string;
  onEdit?: (messageId: string, newMessage: string) => void;
  clearChat?: () => void;
}

interface ChatState {
  chatMsg: string;
  replyTo?: { id: string; timestamp: string; msg?: string };
  isNearBottom: boolean;
  isPickerOpen: boolean;
  confirmClear: boolean;
  reactionMenu: {
    isOpen: boolean;
    selectedMsgId?: string;
    selectedMsgTimestamp?: string;
    yPosition?: number;
    xPosition?: number;
  };
  newMessageCount: number;
  unreadStartTimestamp: string;
}

export class ChatComponent extends React.Component<
  ChatProps & { onLoadMore?: () => void; hasMore?: boolean; isLoading?: boolean },
  ChatState
> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;
  public state: ChatState = {
    chatMsg: "",
    replyTo: undefined as
      | { id: string; timestamp: string; msg?: string }
      | undefined,
    isNearBottom: true,
    isPickerOpen: false,
    confirmClear: false,
    reactionMenu: {
      isOpen: false,
      selectedMsgId: "",
      selectedMsgTimestamp: "",
      yPosition: 0,
      xPosition: 0,
    },
    newMessageCount: 0,
    unreadStartTimestamp: "" as string,
  };
  messagesRef = React.createRef<HTMLDivElement>();
  chatInputRef = React.createRef<HTMLInputElement>();

  async componentDidMount() {
    this.scrollToBottom();
    this.messagesRef.current?.addEventListener("scroll", this.onScroll);
    init({});
  }

  componentWillUnmount() {
    this.messagesRef.current?.removeEventListener("scroll", this.onScroll);
  }

  componentDidUpdate(prevProps: ChatProps) {
    if (this.props.scrollTimestamp !== prevProps.scrollTimestamp) {
      if (prevProps.scrollTimestamp === 0 || this.state.isNearBottom) {
        this.scrollToBottom();
      }
    }

    if (this.props.chat.length > prevProps.chat.length) {
      const prevKeys = new Set(
        prevProps.chat.map(
          (m) => m.dbId || m.clientMessageId || `${m.id}:${m.timestamp}`,
        ),
      );
      const newlyArrived = this.props.chat.filter((message) => {
        const key =
          message.dbId ||
          message.clientMessageId ||
          `${message.id}:${message.timestamp}`;
        return !prevKeys.has(key);
      });

      if (newlyArrived.length > 0 && !this.state.isNearBottom) {
        this.setState((state) => ({
          newMessageCount: state.newMessageCount + newlyArrived.length,
          unreadStartTimestamp:
            state.unreadStartTimestamp ||
            newlyArrived[0].timestamp,
        }));
      }
    }

    if (this.props.hide !== prevProps.hide) {
      if (!this.props.hide) {
        this.scrollToBottom();
      }
    }
  }

  setReactionMenu = (
    isOpen: boolean,
    selectedMsgId?: string,
    selectedMsgTimestamp?: string,
    yPosition?: number,
    xPosition?: number,
  ) => {
    this.setState({
      reactionMenu: {
        isOpen,
        selectedMsgId,
        selectedMsgTimestamp,
        yPosition,
        xPosition,
      },
    });
  };

  getMyClientId = () => this.props.myClientId || this.props.socket?.id || "";

  handleReactionClick = (value: string, id?: string, timestamp?: string) => {
    if (this.props.isReconnecting || !this.props.socket?.connected) {
      return;
    }
    const msg = this.props.chat.find(
      (m) => m.id === id && m.timestamp === timestamp,
    );
    const data = {
      value,
      msgId: id || this.state.reactionMenu.selectedMsgId,
      msgTimestamp: timestamp || this.state.reactionMenu.selectedMsgTimestamp,
    };
    const myId = this.getMyClientId();
    if (msg?.reactions?.[value]?.includes(myId)) {
      this.props.socket.emit("CMD:removeReaction", data);
    } else {
      this.props.socket.emit("CMD:addReaction", data);
    }
  };

  updateChatMsg = (e: any) => {
    // console.log(e.target.selectionStart);
    this.setState({ chatMsg: e.target.value });
  };

  sendChatMsg = () => {
    if (
      !this.state.chatMsg ||
      this.props.isChatDisabled ||
      this.props.isReconnecting ||
      !this.props.socket?.connected
    ) {
      return;
    }
    if (this.chatTooLong()) {
      return;
    }
    const clientMessageId = createUuid();
    if (this.state.replyTo?.id && this.state.replyTo.timestamp) {
      const chatPayload: ChatPayload = {
        msg: this.state.chatMsg,
        replyToId: this.state.replyTo.id,
        replyToTimestamp: this.state.replyTo.timestamp,
        clientMessageId,
      };
      this.props.socket.emit("CMD:chatV2", chatPayload);
      this.setState({ chatMsg: "", replyTo: undefined });
      return;
    }
    this.setState({ chatMsg: "", replyTo: undefined });
    this.props.socket.emit("CMD:chatV2", { msg: this.state.chatMsg, clientMessageId });
  };

  setReplyTo = (id: string, timestamp: string, msg?: string) => {
    this.setState({ replyTo: { id, timestamp, msg } });
    this.chatInputRef.current?.focus();
  };

  clearReplyTo = () => {
    this.setState({ replyTo: undefined });
  };

  chatTooLong = () => {
    return Boolean(this.state.chatMsg?.length > 10000);
  };

  onScroll = () => {
    const nearBottom = this.isChatNearBottom();
    this.setState({
      isNearBottom: nearBottom,
      newMessageCount: nearBottom ? 0 : this.state.newMessageCount,
      unreadStartTimestamp: nearBottom ? "" : this.state.unreadStartTimestamp,
    });
    if (this.messagesRef.current && this.messagesRef.current.scrollTop === 0) {
      if (this.props.onLoadMore) {
        this.props.onLoadMore();
      }
    }
  };

  isChatNearBottom = (): boolean => {
    return Boolean(
      this.messagesRef.current &&
      this.messagesRef.current.scrollHeight -
      this.messagesRef.current.scrollTop -
      this.messagesRef.current.offsetHeight <
      50
    );
  };

  scrollToBottom = () => {
    if (this.messagesRef.current) {
      this.messagesRef.current.scrollTop =
        this.messagesRef.current.scrollHeight;
      this.setState({
        isNearBottom: true,
        newMessageCount: 0,
        unreadStartTimestamp: "",
      });
    }
  };

  formatMessage = (cmd: string, msg?: string): React.ReactNode | string => {
    if (cmd === "host") {
      return (
        <React.Fragment>
          {`changed the video to `}
          <span style={{ textTransform: "initial" }}>
            {this.props.getMediaDisplayName(msg)}
          </span>
        </React.Fragment>
      );
    } else if (cmd === "playlistAdd") {
      return (
        <React.Fragment>
          {`added to the playlist: `}
          <span style={{ textTransform: "initial" }}>
            {this.props.getMediaDisplayName(msg)}
          </span>
        </React.Fragment>
      );
    } else if (cmd === "seek") {
      return `jumped to ${formatTimestamp(msg)}`;
    } else if (cmd === "play") {
      return `started the video at ${formatTimestamp(msg)}`;
    } else if (cmd === "pause") {
      return `paused the video at ${formatTimestamp(msg)}`;
    } else if (cmd === "playbackRate") {
      return `set the playback rate to ${msg === "0" ? "auto" : `${msg}x`}`;
    } else if (cmd === "lock") {
      return `locked the room`;
    } else if (cmd === "unlock") {
      return "unlocked the room";
    }

    return cmd;
  };

  addEmoji = (emoji: any) => {
    this.setState({ chatMsg: this.state.chatMsg + emoji.native });
  };

  render() {
    const isOwner = Boolean(this.context?.user && this.props.owner && this.props.owner === this.context.user.id);
    const isChatBlocked = Boolean(
      this.props.isChatDisabled ||
      this.props.isReconnecting ||
      !this.props.socket?.connected
    );
    return (
      <div
        className={this.props.className}
        style={{
          display: this.props.hide ? "none" : "flex",
          flexDirection: "column",
          flexGrow: 1,
          minHeight: 0,
          height: "100%",
          maxHeight: "100%",
          overflow: "hidden",
          marginTop: 0,
          marginBottom: 0,
          padding: "8px",
          backgroundColor: "var(--bg-elevated)",
        }}
      >
        {isOwner && this.props.clearChat && (
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              padding: "4px 0",
              marginBottom: "4px",
              borderBottom: "1px solid var(--border-subtle)",
              minHeight: "32px",
            }}
          >
            {this.state.confirmClear ? (
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Clear all messages?
                </span>
                <Button
                  size="compact-xs"
                  color="red"
                  variant="filled"
                  onClick={() => {
                    this.props.clearChat?.();
                    this.setState({ confirmClear: false });
                  }}
                >
                  Confirm
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => this.setState({ confirmClear: false })}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Tooltip label="Clear all chat messages" position="left">
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  onClick={() => this.setState({ confirmClear: true })}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>
        )}
        <div
          className={styles.chatContainer}
          ref={this.messagesRef}
          style={{ position: "relative" }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {this.props.isLoading && <div style={{ textAlign: 'center', padding: '10px', color: 'var(--text)' }}>Loading...</div>}
            {!this.props.isLoading && this.props.hasMore && (
              <div style={{ textAlign: 'center', padding: '10px' }}>
                <Button size="xs" variant="subtle" onClick={this.props.onLoadMore}>Load Older Messages</Button>
              </div>
            )}
            {!this.props.isLoading && this.props.chat.filter((msg) => !msg.cmd).length === 0 && (
              <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                  No messages yet
                </div>
                <div style={{ fontSize: '12px' }}>
                  Say hello or share a reaction to get the party started!
                </div>
              </div>
            )}
            {this.props.chat.map((msg) => {
              const messageTime = new Date(msg.timestamp).getTime();
              const unreadStart = this.state.unreadStartTimestamp
                ? new Date(this.state.unreadStartTimestamp).getTime()
                : 0;
              const showNewDivider =
                Boolean(this.state.unreadStartTimestamp) &&
                messageTime >= unreadStart &&
                this.props.chat.findIndex((item) => {
                  return new Date(item.timestamp).getTime() >= unreadStart;
                }) === this.props.chat.indexOf(msg);

              return (
                <React.Fragment key={msg.timestamp + msg.id}>
                  {showNewDivider && (
                    <div className={styles.newMessagesDivider} role="status">
                      <span>New Messages</span>
                    </div>
                  )}
                  <ChatMessage
                    className={
                      msg.id === this.state.reactionMenu.selectedMsgId &&
                        msg.timestamp === this.state.reactionMenu.selectedMsgTimestamp
                        ? styles.selected
                        : ""
                    }
                    message={msg}
                    pictureMap={this.props.pictureMap}
                    nameMap={this.props.nameMap}
                    formatMessage={this.formatMessage}
                    owner={this.props.owner}
                    isHost={this.props.isHost}
                    socket={this.props.socket}
                    isChatDisabled={this.props.isChatDisabled}
                    setReactionMenu={this.setReactionMenu}
                    handleReactionClick={this.handleReactionClick}
                    onReply={this.setReplyTo}
                    onEdit={this.props.onEdit}
                    myClientId={this.getMyClientId()}
                  />
                </React.Fragment>
              );
            })}
          </div>
          {!this.state.isNearBottom && (
            <Button
              size="xs"
              variant="light"
              color="violet"
              leftSection={<IconArrowDown size={14} />}
              onClick={this.scrollToBottom}
              className={styles.unreadJumpButton}
              aria-label="Jump to newest messages"
            >
              {this.state.newMessageCount > 0
                ? `${this.state.newMessageCount} new message${this.state.newMessageCount === 1 ? "" : "s"}`
                : "Jump to bottom"}
            </Button>
          )}
        </div>
        <div className={styles.inputArea}>
              {this.state.isPickerOpen && (
                <div className={styles.emojiPickerContainer}>
                  <Picker
                    theme={typeof document !== "undefined" && document.documentElement.getAttribute("data-color-scheme") === "dark" ? "dark" : "light"}
                    previewPosition="none"
                    maxFrequentRows={1}
                    onEmojiSelect={this.addEmoji}
                    onClickOutside={() => this.setState({ isPickerOpen: false })}
                  />
                </div>
              )}
              <CSSTransition
                in={this.state.reactionMenu.isOpen}
                timeout={300}
                classNames={{
                  enter: styles["reactionMenu-enter"],
                  enterActive: styles["reactionMenu-enter-active"],
                  exit: styles["reactionMenu-exit"],
                  exitActive: styles["reactionMenu-exit-active"],
                }}
                unmountOnExit
              >
                <div
                  className={styles.reactionPickerContainer}
                  style={{
                    position: "fixed",
                    top: Math.max(12, Math.min(
                      (this.state.reactionMenu.yPosition ?? 0) - 160,
                      (typeof window !== "undefined" ? window.innerHeight : 800) - 440,
                    )),
                    left: Math.max(12, Math.min(
                      (this.state.reactionMenu.xPosition ?? 0) - 220,
                      (typeof window !== "undefined" ? window.innerWidth : 600) - 340,
                    )),
                  }}
                >
                  <Picker
                    theme={typeof document !== "undefined" && document.documentElement.getAttribute("data-color-scheme") === "dark" ? "dark" : "light"}
                    previewPosition="none"
                    maxFrequentRows={1}
                    perLine={6}
                    onClickOutside={() => this.setReactionMenu(false)}
                    onEmojiSelect={(emoji: any) => {
                      this.handleReactionClick(emoji.native);
                      this.setReactionMenu(false);
                    }}
                  />
                </div>
              </CSSTransition>
              {this.state.replyTo && (
                <div
                  className={styles.replyComposer}
                  style={{
                    marginBottom: 6,
                    padding: "6px 8px",
                    borderLeft: "2px solid var(--color-violet)",
                    borderRadius: "6px",
                    background: "var(--surface-hover)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <div className={styles.small + " " + styles.light}>
                    Replying to {this.props.nameMap[this.state.replyTo.id] || "Unknown"}
                    {this.state.replyTo.msg ? (
                      <div
                        style={{
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          maxWidth: 260,
                          color: "var(--text-muted)",
                          fontSize: "11px",
                        }}
                      >
                        {this.state.replyTo.msg}
                      </div>
                    ) : null}
                  </div>
                  <Button size="xs" variant="subtle" color="gray" onClick={this.clearReplyTo}>
                    Cancel
                  </Button>
                </div>
              )}
              <TextInput
                ref={this.chatInputRef}
                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) =>
                  e.key === "Enter" && this.sendChatMsg()
                }
                onChange={this.updateChatMsg}
                value={this.state.chatMsg}
                error={
                  this.chatTooLong()
                    ? "Message exceeds 10,000 character limit"
                    : undefined
                }
                disabled={isChatBlocked}
                placeholder={
                  this.props.isChatDisabled
                    ? "The chat was disabled by the room owner."
                    : (this.props.isReconnecting || !this.props.socket?.connected)
                    ? "Reconnecting to chat..."
                    : "Enter a message..."
                }
                rightSection={
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "2px",
                      marginRight: "4px",
                    }}
                  >
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      onClick={() => {
                        const curr = this.state.isPickerOpen;
                        setTimeout(() => this.setState({ isPickerOpen: !curr }), 100);
                      }}
                      disabled={isChatBlocked}
                      title="Select emoji"
                    >
                      <IconMoodSmile size={18} />
                    </ActionIcon>
                    {Boolean(this.state.chatMsg.trim()) && (
                      <ActionIcon
                        variant="filled"
                        color="violet"
                        size="sm"
                        onClick={this.sendChatMsg}
                        disabled={isChatBlocked || this.chatTooLong()}
                        title="Send message"
                      >
                        <IconSend size={14} />
                      </ActionIcon>
                    )}
                  </div>
                }
                rightSectionWidth={this.state.chatMsg.trim() ? 64 : 36}
              />
            </div>
      </div>
    );
  }
}

const ChatMessage = ({
  message,
  nameMap,
  pictureMap,
  formatMessage,
  socket,
  owner,
  isHost,
  isChatDisabled,
  setReactionMenu,
  handleReactionClick,
  onReply,
  onEdit,
  className,
  myClientId,
}: {
  message: ChatMessage;
  nameMap: StringDict;
  pictureMap: StringDict;
  formatMessage: (cmd: string, msg?: string) => React.ReactNode;
  socket: Socket;
  owner: string | undefined;
  isHost?: boolean;
  isChatDisabled: boolean | undefined;
  setReactionMenu: (
    isOpen: boolean,
    selectedMsgId?: string,
    selectedMsgTimestamp?: string,
    yPosition?: number,
    xPosition?: number,
  ) => void;
  handleReactionClick: (value: string, id?: string, timestamp?: string) => void;
  onReply: (id: string, timestamp: string, msg?: string) => void;
  onEdit?: (messageId: string, newMessage: string) => void;
  className: string;
  myClientId?: string;
}) => {
  const { user, avatarUrl } = useContext(MetadataContext);
  const myId = myClientId || socket?.id || "";
  const { id, timestamp, cmd, msg, system, isSub, reactions, videoTS, name, picture, userId, updatedAt } =
    message;
  const [isEditing, setIsEditing] = useState(false);
  const [editMsg, setEditMsg] = useState(msg || "");
  const spellFull = 5; // the number of people whose names should be written out in full in the reaction popup
  const imageMsg = renderImageString(msg);

  useEffect(() => {
    setEditMsg(msg || "");
  }, [msg]);

  const isDeleted = Boolean(
    message.isDeleted ||
    msg === "This message was deleted." ||
    msg === "This message was deleted"
  );
  const isMe = id === myId || (Boolean(userId) && userId === user?.id);

  if (isDeleted) {
    return (
      <div
        className={`${styles.comment} ${styles.deletedComment} ${className}`}
        role="status"
        aria-label="Deleted message"
      >
        <div className={styles.deletedPill}>
          <IconTrash size={12} className={styles.deletedIcon} />
          <span className={styles.deletedText}>
            {isMe ? "You deleted this message" : "This message was deleted"}
          </span>
          <span className={styles.deletedTime}>
            {new Date(timestamp).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${styles.comment} ${className} ${message.replyToUserId === myId ? styles.replyMessage : ""} ${cmd || system ? styles.systemMessage : ""} ${id === myId ? styles.selfMessage : styles.otherMessage}`}
    >
      {!cmd && id ? (
        <Avatar
          className={styles.messageAvatar}
          src={
            (id === myId ? (pictureMap[id] || avatarUrl) : pictureMap[id]) ||
            picture ||
            getDefaultPicture(nameMap[id] || name || 'Unknown', getColorForStringHex(id))
          }
        />
      ) : null}
      <div className={styles.messageBody}>
        <div className={styles.messageHeader}>
          {!cmd && (
            <>
              {isHost || id === myId ? (
                <UserMenu
                  displayName={nameMap[id] || name || "Unknown"}
                  timestamp={timestamp}
                  socket={socket}
                  userToManage={id}
                  targetUserId={userId}
                  targetRoomId={
                    typeof window !== "undefined"
                      ? (window.location.pathname.split("/").filter(Boolean).pop() || undefined)
                      : undefined
                  }
                  isChatMessage
                  isHost={isHost}
                  selfClientId={myId}
                  trigger={
                    <div className={`${styles.messageAuthor} ${styles.hoverEffect}`}>
                      {nameMap[id] || name || "Unknown"}
                    </div>
                  }
                />
              ) : (
                <div className={styles.messageAuthor}>
                  {nameMap[id] || name || "Unknown"}
                </div>
              )}
              {id === myId && <span className={styles.selfBadge}>You</span>}
              {userId === owner && <span className={styles.hostBadge}>Host</span>}
              <div className={styles.messageTime}>
                {new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} {updatedAt ? "· edited" : ""}
              </div>
            </>
          )}
        </div>
        <div className={styles.messageBubble}>
          {cmd || system ? (
            <div className={styles.systemPill}>
              <IconInfoCircle size={14} />
              <span>{cmd ? formatMessage(cmd, msg) : msg}</span>
            </div>
          ) : null}
        {message.replyToUserId && (
          <HoverCard withinPortal={false} openDelay={120}>
            <HoverCard.Target>
              <div className={styles.replyInfo}>
                {`Replying to @${nameMap[message.replyToUserId] || "user"}: `}
                {truncateReply(message.replyToMsg, 30)}
              </div>
            </HoverCard.Target>
            <HoverCard.Dropdown className={styles.replyTooltip}>
              {message.replyToMsg || ""}
            </HoverCard.Dropdown>
          </HoverCard>
        )}
        {isEditing ? (
          <div style={{ flexGrow: 1 }}>
            <TextInput
              value={editMsg}
              onChange={(e) => setEditMsg(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (editMsg.trim().length > 0 && editMsg.trim() !== msg) {
                    onEdit && message.dbId && onEdit(message.dbId, editMsg.trim());
                  }
                  setIsEditing(false);
                } else if (e.key === 'Escape') {
                  setIsEditing(false);
                  setEditMsg(msg || '');
                }
              }}
              autoFocus
              rightSectionWidth={60}
              rightSection={
                <div style={{ display: 'flex', gap: '4px', marginRight: '4px' }}>
                  <ActionIcon onClick={() => { setIsEditing(false); setEditMsg(msg || ''); }} size="sm" aria-label="Cancel">
                    <IconX size={14} />
                  </ActionIcon>
                  <ActionIcon onClick={() => {
                    if (editMsg.trim().length > 0 && editMsg.trim() !== msg) {
                      onEdit && message.dbId && onEdit(message.dbId, editMsg.trim());
                    }
                    setIsEditing(false);
                  }} size="sm" aria-label="Save">
                    <IconCheck size={14} />
                  </ActionIcon>
                </div>
              }
            />
          </div>
        ) : (
          <>
            <Linkify
              componentDecorator={(
                decoratedHref: string,
                decoratedText: string,
                key: number,
              ) => (
                <SecureLink href={decoratedHref} key={key}>
                  {decoratedText}
                </SecureLink>
              )}
            >
              <div
                className={`${styles.light} ${isEmojiString(msg) ? styles.emoji : ""
                  }`}
              >
                {!cmd && msg}
              </div>
            </Linkify>
            {imageMsg}
          </>
        )}
        </div>
        <div className={styles.commentMenu}>
          {isMe && !isEditing && (
            <ActionIcon
              variant="subtle"
              color="gray"
              size="xs"
              className={styles.menuActionIcon}
              onClick={() => { setIsEditing(true); setEditMsg(msg || ""); }}
              disabled={isChatDisabled}
              title="Edit message"
            >
              <IconPencil size={13} />
            </ActionIcon>
          )}
          {id && id !== myId && (
            <ActionIcon
              variant="subtle"
              color="gray"
              size="xs"
              className={styles.menuActionIcon}
              onClick={() => onReply(id, timestamp, msg)}
              disabled={isChatDisabled}
              title="Reply"
            >
              <IconArrowBackUp size={13} />
            </ActionIcon>
          )}
          <ActionIcon
            variant="subtle"
            color="gray"
            size="xs"
            className={styles.menuActionIcon}
            onClick={(e) => {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setTimeout(() => {
                setReactionMenu(
                  true,
                  id,
                  timestamp,
                  rect.top,
                  rect.right,
                );
              }, 50);
            }}
            disabled={isChatDisabled}
            title="Add reaction"
          >
            <IconMoodSmile size={14} />
          </ActionIcon>
        </div>
        <TransitionGroup>
          {Object.keys(reactions ?? []).map((key) =>
            reactions?.[key].length ? (
              <CSSTransition
                key={key}
                timeout={200}
                classNames={{
                  enter: styles["reaction-enter"],
                  enterActive: styles["reaction-enter-active"],
                  exit: styles["reaction-exit"],
                  exitActive: styles["reaction-exit-active"],
                }}
                unmountOnExit
              >
                <HoverCard>
                  <HoverCard.Target>
                    <div
                      className={`${styles.reactionContainer} ${reactions[key].includes(myId)
                        ? styles.highlighted
                        : ""
                        }`}
                      onClick={() =>
                        handleReactionClick(key, message.id, message.timestamp)
                      }
                    >
                      <span
                        style={{
                          fontSize: 17,
                          position: "relative",
                          bottom: 1,
                        }}
                      >
                        {key}
                      </span>
                      <SwitchTransition>
                        <CSSTransition
                          key={key + "-" + reactions[key].length}
                          classNames={{
                            enter: styles["reactionCounter-enter"],
                            enterActive: styles["reactionCounter-enter-active"],
                            exit: styles["reactionCounter-exit"],
                            exitActive: styles["reactionCounter-exit-active"],
                          }}
                          addEndListener={(node, done) =>
                            node.addEventListener("transitionend", done, false)
                          }
                          unmountOnExit
                        >
                          <span
                            className={styles.reactionCounter}
                            style={{
                              color: "var(--text-secondary)",
                              textDecoration: "none",
                              marginLeft: 3,
                            }}
                          >
                            {reactions[key].length}
                          </span>
                        </CSSTransition>
                      </SwitchTransition>
                    </div>
                  </HoverCard.Target>
                  <HoverCard.Dropdown>
                    {`${reactions[key]
                      .slice(0, spellFull)
                      .map((id) => nameMap[id] || "Unknown")
                      .concat(
                        reactions[key].length > spellFull
                          ? [`${reactions[key].length - spellFull} more`]
                          : [],
                      )
                      .reduce(
                        (text, value, i, array) =>
                          text +
                          (i < array.length - 1 ? ", " : " and ") +
                          value,
                      )} reacted.`}
                  </HoverCard.Dropdown>
                </HoverCard>
              </CSSTransition>
            ) : null,
          )}
        </TransitionGroup>
      </div>
    </div>
  );
};

export const renderImageString = (
  input: string | undefined,
): React.ReactNode | null => {
  // If a valid image string, return an image
  let regex =
    /^https?:\/\/.*\/.*\.(png|gif|webp|jpeg|jpg|heic|heif|jfif)\??.*$/gim;
  if (String(input)?.match(regex)) {
    return <img style={{ maxWidth: "100%" }} src={input} />;
  }
  return null;
};

// class ReactionMenuInner extends React.Component<{
//   handleReactionClick: (value: string, id?: string, timestamp?: string) => void;
//   closeMenu: () => void;
//   yPosition: number;
//   xPosition: number;
// }> {
//   state = {
//     containerWidth: 0,
//   };
//   handleClickOutside = () => {
//     this.props.closeMenu();
//   };
//   containerRef = React.createRef<HTMLDivElement>();
//   componentDidMount() {
//     this.setState({ containerWidth: this.containerRef.current?.offsetWidth });
//   }
//   render() {
//     return (
//       <div
//         ref={this.containerRef}
//         className={styles.reactionMenuContainer}
//         style={{
//           top: this.props.yPosition - 9,
//           left: this.props.xPosition - this.state.containerWidth - 35,
//         }}
//       >
//         {reactionEmojis.map((reaction) => (
//           <div
//             onClick={() => {
//               this.props.handleReactionClick(reaction);
//               this.props.closeMenu();
//             }}
//             style={{ cursor: 'pointer' }}
//           >
//             {reaction}
//           </div>
//         ))}
//       </div>
//     );
//   }
// }
// const ReactionMenu = onClickOutside(ReactionMenuInner);

export const Chat = React.forwardRef<ChatComponent, ChatProps>((props, ref) => {
  const { messages, isLoading, hasMore, loadMore } = useRoomMessages(props.socket);
  return <ChatComponent {...props} chat={messages} onLoadMore={loadMore} hasMore={hasMore} isLoading={isLoading} ref={ref} />;
});

