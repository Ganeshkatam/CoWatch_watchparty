/**
 * NOTIFY-001 NotificationItem Component
 */

import React from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { ActionIcon, Tooltip } from '@mantine/core';
import {
  IconMail,
  IconUserCheck,
  IconPlayerPlay,
  IconPlayerStop,
  IconAlertTriangle,
  IconSpeakerphone,
  IconDoorEnter,
  IconHome,
  IconExternalLink,
  IconTrash,
} from '@tabler/icons-react';
import { resolveNotificationAction } from '../../utils/notificationAction';
import type { NotificationItem as NotificationItemType } from './notificationTypes';
import styles from './NotificationItem.module.css';

dayjs.extend(relativeTime);

interface NotificationItemProps {
  notification: NotificationItemType;
  onMarkRead: (id: string) => void;
  onDelete?: (id: string) => void;
  onClosePanel?: () => void;
}

export const NotificationItem: React.FC<NotificationItemProps> = ({
  notification,
  onMarkRead,
  onDelete,
  onClosePanel,
}) => {
  const isUnread = !notification.read_at;

  const handleClick = () => {
    if (isUnread) {
      onMarkRead(notification.id);
    }
  };

  const renderIcon = () => {
    switch (notification.type) {
      case 'ROOM_INVITATION':
        return (
          <div className={styles.iconWrapper}>
            <IconMail size={18} stroke={1.75} />
          </div>
        );
      case 'ROOM_HOST_TRANSFER':
        return (
          <div className={styles.iconWrapper}>
            <IconUserCheck size={18} stroke={1.75} />
          </div>
        );
      case 'ROOM_STARTED':
        return (
          <div className={styles.iconWrapper}>
            <IconPlayerPlay size={18} stroke={1.75} />
          </div>
        );
      case 'ROOM_ENDING':
        return (
          <div className={`${styles.iconWrapper} ${styles.iconWarning}`}>
            <IconAlertTriangle size={18} stroke={1.75} />
          </div>
        );
      case 'ROOM_ENDED':
        return (
          <div className={styles.iconWrapper}>
            <IconPlayerStop size={18} stroke={1.75} />
          </div>
        );
      case 'MODERATION_ACTION':
        return (
          <div className={`${styles.iconWrapper} ${styles.iconModeration}`}>
            <IconAlertTriangle size={18} stroke={1.75} />
          </div>
        );

      case 'SYSTEM_ANNOUNCEMENT':
      default:
        return (
          <div className={`${styles.iconWrapper} ${styles.iconSystem}`}>
            <IconSpeakerphone size={18} stroke={1.75} />
          </div>
        );
    }
  };

  const resolvedAction = resolveNotificationAction(notification);
  const timeFormatted = dayjs(notification.created_at).fromNow();

  return (
    <div className={`${styles.item} ${isUnread ? styles.unread : ''}`}>
      {renderIcon()}
      <div className={styles.content}>
        <div className={styles.headerRow}>
          <button
            type="button"
            className={styles.title}
            onClick={handleClick}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              textAlign: 'left',
              cursor: isUnread ? 'pointer' : 'default',
              font: 'inherit',
            }}
          >
            {notification.title}
          </button>
          <div className={styles.headerMeta}>
            <span className={styles.time}>{timeFormatted}</span>
            {onDelete && (
              <Tooltip label="Delete notification" withArrow position="left">
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="xs"
                  className={styles.deleteButton}
                  onClick={() => onDelete(notification.id)}
                  aria-label="Delete notification"
                >
                  <IconTrash size={13} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>
        </div>
        <div className={styles.body}>{notification.body}</div>
        {resolvedAction.action !== 'dismiss' && resolvedAction.url && (
          resolvedAction.isExternal ? (
            <a
              href={resolvedAction.url}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.actionLink}
              onClick={(e) => {
                e.stopPropagation();
                handleClick();
                if (onClosePanel) onClosePanel();
              }}
            >
              <IconExternalLink size={14} /> {resolvedAction.label}
            </a>
          ) : (
            <Link
              to={resolvedAction.url}
              className={styles.actionLink}
              onClick={(e) => {
                e.stopPropagation();
                handleClick();
                if (onClosePanel) onClosePanel();
              }}
            >
              {resolvedAction.action === 'go_home' ? (
                <IconHome size={14} />
              ) : (
                <IconDoorEnter size={14} />
              )}{' '}
              {resolvedAction.label}
            </Link>
          )
        )}
      </div>
      {isUnread && <div className={styles.unreadDot} />}
    </div>
  );
};
