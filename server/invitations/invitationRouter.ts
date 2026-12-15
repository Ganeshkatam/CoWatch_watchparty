import crypto from 'node:crypto';
import express, { type Request, type Response, type RequestHandler } from 'express';
import { supabaseAdmin, validateToken } from '../utils/supabase.ts';
import { postgres } from '../utils/postgres.ts';
import { isTerminalRoom } from '../lifecycle/types.ts';
import { generateAdmissionToken, issueRoomAdmissionToken } from '../utils/admissionToken.ts';
import { isValidCanonicalUuid } from '../utils/roomIdentifier.ts';
import { checkRateLimit, recordAttempt, clearInMemoryRateLimitsForTesting } from '../utils/rateLimit.ts';
import config from '../config.ts';

export function hashInvitationToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

export function generateRawInvitationToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export const getCanonicalInvitationUrl = (token: string, baseOrigin?: string): string => {
  let validatedOrigin = '';
  if (baseOrigin && typeof baseOrigin === 'string') {
    const normalized = baseOrigin.trim().replace(/\/+$/, '');
    const allowedOrigins = new Set<string>(
      [config.APP_URL, ...(Array.isArray(config.ALLOWED_ORIGINS) ? config.ALLOWED_ORIGINS : [])]
        .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
        .map((o) => o.trim().replace(/\/+$/, '')),
    );
    if (allowedOrigins.has(normalized)) {
      validatedOrigin = normalized;
    }
  }
  const appBaseUrl = (validatedOrigin || config.APP_URL || '').replace(/\/+$/, '');
  return appBaseUrl ? `${appBaseUrl}/invite/${encodeURIComponent(token)}` : `/invite/${encodeURIComponent(token)}`;
};

// Rate limiting for invitation creation (per user, Redis-backed when available)
async function checkCreationRateLimit(callerUid: string): Promise<boolean> {
  const key = `invite_create:${callerUid}`;
  const res = await checkRateLimit(key, 15, 60);
  if (!res.allowed) return false;
  await recordAttempt(key, 60);
  return true;
}

export function resetInvitationRateLimitsForTesting(): void {
  clearInMemoryRateLimitsForTesting();
}

async function extractVerifiedCaller(req: Request): Promise<{ uid: string; email?: string } | 'EMAIL_NOT_VERIFIED' | null> {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : undefined;

  if (!token) return null;

  const validated = await validateToken(token, true);
  if (validated === 'EMAIL_NOT_VERIFIED') return 'EMAIL_NOT_VERIFIED';
  if (!validated) return null;
  return { uid: validated.uid, email: validated.email };
}

function requireAuth(
  handler: (req: Request, res: Response, callerUid: string) => Promise<void>,
): RequestHandler {
  return async (req, res) => {
    const caller = await extractVerifiedCaller(req);
    if (caller === 'EMAIL_NOT_VERIFIED') {
      res.status(403).json({ error: 'Email verification is required.' });
      return;
    }
    if (!caller || !caller.uid) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    await handler(req, res, caller.uid);
  };
}

export interface InvitationPreviewResult {
  status: number;
  body: {
    valid: boolean;
    error?: string;
    invitationId?: string;
    roomId?: string;
    roomTitle?: string;
    inviterName?: string;
    status?: string;
    isPermanent?: boolean;
    isReusable?: boolean;
  };
}

export function formatInvitationPreview(
  inv: {
    id: string;
    room_id: string;
    inviter_id: string;
    target_user_id?: string | null;
    expires_at?: string | null;
    revoked_at?: string | null;
    accepted_at?: string | null;
    is_reusable: boolean;
    roomTitle?: string;
    status?: string;
    isPermanent?: boolean;
    participants_locked?: boolean;
    inviter_name?: string;
    inviter_username?: string;
  },
  callerUid?: string,
): InvitationPreviewResult {
  // 1. Target recipient authorization check (if callerUid is provided or if invitation is targeted)
  if (inv.target_user_id && callerUid && inv.target_user_id !== callerUid && inv.inviter_id !== callerUid) {
    return { status: 403, body: { valid: false, error: 'Unauthorized to view this invitation' } };
  }

  // 2. Expiry check
  if (inv.expires_at && new Date(inv.expires_at).getTime() < Date.now()) {
    return { status: 404, body: { valid: false, error: 'This invitation has expired.' } };
  }

  // 3. Revocation check
  if (inv.revoked_at) {
    return { status: 404, body: { valid: false, error: 'This invitation has been revoked.' } };
  }

  // 4. Single-use consumption check
  if (!inv.is_reusable && inv.accepted_at) {
    return { status: 404, body: { valid: false, error: 'This invitation has already been accepted.' } };
  }

  // 5. Room lifecycle check
  if (isTerminalRoom({ status: inv.status, isPermanent: inv.isPermanent })) {
    return { status: 404, body: { valid: false, error: 'This room has ended or expired.' } };
  }

  const inviterDisplayName = inv.inviter_name || inv.inviter_username || 'The Host';

  // Strictly omit the room passcode
  return {
    status: 200,
    body: {
      valid: true,
      invitationId: inv.id,
      roomId: inv.room_id,
      roomTitle: inv.roomTitle || inv.room_id,
      inviterName: inviterDisplayName,
      status: inv.status,
      isPermanent: Boolean(inv.isPermanent),
      isReusable: Boolean(inv.is_reusable),
    },
  };
}

export interface InvitationAdmissionContext {
  inv: {
    id: string;
    room_id: string;
    inviter_id: string;
    target_user_id?: string | null;
    expires_at?: string | null;
    revoked_at?: string | null;
    accepted_at?: string | null;
    is_reusable: boolean;
    roomTitle?: string;
    status?: string;
    isPermanent?: boolean;
    owner_id?: string;
    participants_locked?: boolean;
    max_participants?: number;
  };
  callerUid: string;
  sessionId: string;
  pool: {
    query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>;
    connect?: () => Promise<{
      query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>;
      release?: () => void;
    }>;
  };
  roomLookup?: (roomId: string) => InvitationRoomLike | undefined;
  memoryRooms?: Map<string, InvitationRoomLike>;
}

export interface InvitationRoomLike {
  isHostUid?: (uid: string) => boolean;
  currentHostUid?: string;
  maxParticipants?: number;
  isRoomFull?: (isHost: boolean, sessionId: string, callerUid?: string) => boolean;
  admittedMembers?: Set<string>;
}

export interface InvitationAdmissionResult {
  status: number;
  body: {
    valid: boolean;
    error?: string;
    code?: string;
    roomId?: string;
    admissionToken?: string;
    sessionId?: string;
  };
}

export async function executeInvitationAdmission(
  ctx: InvitationAdmissionContext,
): Promise<InvitationAdmissionResult> {
  const { inv, callerUid, sessionId, pool, roomLookup, memoryRooms } = ctx;

  // 1. Expiry check
  if (inv.expires_at && new Date(inv.expires_at).getTime() < Date.now()) {
    return { status: 400, body: { valid: false, error: 'This invitation has expired.' } };
  }

  // 2. Revocation check
  if (inv.revoked_at) {
    return { status: 400, body: { valid: false, error: 'This invitation has been revoked.' } };
  }

  // 3. Early fast-check on acceptance (optimization only; database conditional update is authoritative)
  if (!inv.is_reusable && inv.accepted_at) {
    return { status: 409, body: { valid: false, error: 'This invitation has already been used.' } };
  }

  // 4. Targeted recipient authorization check
  if (inv.target_user_id && inv.target_user_id !== callerUid) {
    return { status: 403, body: { valid: false, error: 'This invitation is intended for another user.' } };
  }

  // 5. Host status for capacity and participant lock bypass
  const isOwner = Boolean(inv.owner_id && callerUid === inv.owner_id);
  let isHost = isOwner;
  const memoryRoom = memoryRooms ? memoryRooms.get(inv.room_id) : (roomLookup ? roomLookup(inv.room_id) : undefined);
  if ((memoryRoom as any)?.isEvicting) {
    return {
      status: 409,
      body: { valid: false, error: 'Room is currently unloading, please try again.', code: 'ROOM_UNLOADING' },
    };
  }
  if (memoryRoom && callerUid) {
    if (typeof memoryRoom.isHostUid === 'function') {
      isHost = isHost || memoryRoom.isHostUid(callerUid);
    } else if (memoryRoom.currentHostUid) {
      isHost = isHost || memoryRoom.currentHostUid === callerUid;
    }
  }

  // 6. Pre-admission validation (ensures invalid/locked/terminal/banned rooms do NOT consume single-use invitation)
  if (isTerminalRoom(inv)) {
    return {
      status: 400,
      body: { valid: false, error: 'This room has ended or expired.', code: 'ROOM_TERMINAL' },
    };
  }

  // Ban check (in-memory + durable room_bans)
  if (memoryRoom && typeof (memoryRoom as any).isBanned === 'function' && (memoryRoom as any).isBanned(callerUid)) {
    return {
      status: 403,
      body: { valid: false, error: 'You have been banned from this room.', code: 'BANNED' },
    };
  }
  const banCheckRoomUuid = (inv as any).roomId || (inv as any).room_uuid || (isValidCanonicalUuid(inv.room_id) ? inv.room_id : null);
  if (banCheckRoomUuid && typeof pool.query === 'function') {
    const banResult = await pool.query(
      `SELECT id FROM public.room_bans WHERE "roomId" = $1::uuid AND user_id = $2::uuid LIMIT 1`,
      [banCheckRoomUuid, callerUid],
    );
    if (banResult && banResult.rows && banResult.rows.length > 0) {
      return {
        status: 403,
        body: { valid: false, error: 'You have been banned from this room.', code: 'BANNED' },
      };
    }
  }

  if (inv.participants_locked && !isHost) {
    return {
      status: 403,
      body: { valid: false, error: 'This room is currently locked to new participants.', code: 'PARTICIPANTS_LOCKED' },
    };
  }

  if (memoryRoom && !isHost) {
    if (typeof inv.max_participants === 'number') {
      memoryRoom.maxParticipants = inv.max_participants;
    }
    const isFull = typeof memoryRoom.isRoomFull === 'function'
      ? memoryRoom.isRoomFull(isHost, sessionId, callerUid)
      : false;
    if (isFull) {
      return {
        status: 403,
        body: { valid: false, error: 'This room has reached its participant limit.', code: 'ROOM_FULL' },
      };
    }
  }

  // 7. Atomic transactional boundary: claim invitation and establish durable admission
  const hasPoolConnect = typeof pool.connect === 'function';
  if (hasPoolConnect && pool.connect) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      if (!inv.is_reusable) {
        const consumeResult = await client.query(
          `UPDATE public.room_invitations
           SET accepted_at = now(), accepted_by_user_id = $1
           WHERE id = $2
             AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at > now())
             AND accepted_at IS NULL
           RETURNING id`,
          [callerUid, inv.id],
        );

        if (!consumeResult || !consumeResult.rows || consumeResult.rows.length === 0) {
          await client.query('ROLLBACK');
          return {
            status: 409,
            body: { valid: false, error: 'This invitation has already been used.', code: 'ALREADY_ACCEPTED' },
          };
        }
      } else {
        await client.query(
          `UPDATE public.room_invitations
           SET accepted_at = COALESCE(accepted_at, now()), accepted_by_user_id = COALESCE(accepted_by_user_id, $1)
           WHERE id = $2`,
          [callerUid, inv.id],
        );
      }

      const roomUuid = (inv as any).roomId || (inv as any).room_uuid || (isValidCanonicalUuid(inv.room_id) ? inv.room_id : null);
      if (roomUuid) {
        await client.query(
          `INSERT INTO public.room_admissions ("roomId", user_id, admission_method, admitted_at, revoked_at, revoked_reason)
           VALUES ($1::uuid, $2::uuid, 'invite', now(), NULL, NULL)
           ON CONFLICT ("roomId", user_id) DO UPDATE
           SET admitted_at = now(), revoked_at = NULL, revoked_reason = NULL, admission_method = 'invite'`,
          [roomUuid, callerUid],
        );
      }

      await client.query('COMMIT');
    } catch (txErr) {
      try {
        await client.query('ROLLBACK');
      } catch { }
      throw txErr;
    } finally {
      client.release?.();
    }
  } else {
    // Non-pooled fallback (e.g. mock test pool)
    if (!inv.is_reusable) {
      const consumeResult = await pool.query(
        `UPDATE public.room_invitations
         SET accepted_at = now(), accepted_by_user_id = $1
         WHERE id = $2
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > now())
           AND accepted_at IS NULL
         RETURNING id`,
        [callerUid, inv.id],
      );

      if (!consumeResult || !consumeResult.rows || consumeResult.rows.length === 0) {
        return {
          status: 409,
          body: { valid: false, error: 'This invitation has already been used.', code: 'ALREADY_ACCEPTED' },
        };
      }
    } else {
      await pool.query(
        `UPDATE public.room_invitations
         SET accepted_at = COALESCE(accepted_at, now()), accepted_by_user_id = COALESCE(accepted_by_user_id, $1)
         WHERE id = $2`,
        [callerUid, inv.id],
      );
    }

    try {
      const roomUuid = (inv as any).roomId || (inv as any).room_uuid || (isValidCanonicalUuid(inv.room_id) ? inv.room_id : null);
      if (roomUuid) {
        await pool.query(
          `INSERT INTO public.room_admissions ("roomId", user_id, admission_method, admitted_at, revoked_at, revoked_reason)
           VALUES ($1::uuid, $2::uuid, 'invite', now(), NULL, NULL)
           ON CONFLICT ("roomId", user_id) DO UPDATE
           SET admitted_at = now(), revoked_at = NULL, revoked_reason = NULL, admission_method = 'invite'`,
          [roomUuid, callerUid],
        );
      }
    } catch (admDbErr) {
      console.error('[Admission] Failed to record durable admission for invite in DB:', admDbErr);
      return {
        status: 500,
        body: { valid: false, error: 'Database error recording room admission. Please try again.', code: 'DATABASE_ERROR' },
      };
    }
  }

  // 8. Post-commit: memory roster update and generate cryptographic admission token
  if (memoryRoom) {
    memoryRoom.admittedMembers?.add(callerUid);
  }

  const admissionToken = generateAdmissionToken({
    roomId: inv.room_id,
    userId: callerUid,
    sessionId,
  });

  return {
    status: 200,
    body: {
      valid: true,
      roomId: inv.room_id,
      admissionToken,
      sessionId,
    },
  };
}

export interface InvitationRouterOptions {
  postgresPool?: typeof postgres;
  roomLookup?: (roomId: string) => any;
  rooms?: Map<string, any>;
}

export function createInvitationRouter(options: InvitationRouterOptions = {}) {
  const router = express.Router();
  const pool = options.postgresPool || postgres;
  const roomLookup = options.roomLookup;
  const memoryRooms = options.rooms;

  // -------------------------------------------------------------------------
  // POST /api/invitations
  // Host or Owner creates an invitation (share link or targeted)
  // -------------------------------------------------------------------------
  router.post(
    '/',
    requireAuth(async (req, res, callerUid) => {
      const { roomId, targetUserId, isReusable, ttlHours } = req.body || {};

      if (!roomId || typeof roomId !== 'string' || !roomId.trim()) {
        res.status(400).json({ error: 'Valid roomId is required' });
        return;
      }

      if (!pool) {
        res.status(503).json({ error: 'Database service unavailable' });
        return;
      }

      if (!(await checkCreationRateLimit(callerUid))) {
        res.status(429).json({ error: 'Too many invitations created. Please wait a minute.' });
        return;
      }

      const cleanRoomId = roomId.trim().replace(/^\//, '');

      // Verify room existence and lifecycle
      const roomRes = await pool.query(
        `SELECT "roomId", "roomTitle", owner_id, status, "isPermanent", participants_locked
         FROM public.rooms
         WHERE ("roomId"::text = $1 OR joining_id = $1)`,
        [cleanRoomId],
      );

      if (!roomRes.rows || roomRes.rows.length === 0) {
        res.status(404).json({ error: 'Room not found' });
        return;
      }

      const room = roomRes.rows[0];
      if (isTerminalRoom(room)) {
        res.status(400).json({ error: 'Cannot create invitation for an ended or expired room' });
        return;
      }

      // Check caller authorization: must be room owner or active host
      let isAuthorized = Boolean(room.owner_id && room.owner_id === callerUid);
      if (!isAuthorized && roomLookup) {
        const liveRoom = roomLookup(cleanRoomId);
        if (liveRoom) {
          if (typeof liveRoom.isHostUid === 'function') {
            isAuthorized = liveRoom.isHostUid(callerUid);
          } else if (liveRoom.currentHostUid) {
            isAuthorized = liveRoom.currentHostUid === callerUid;
          }
        }
      }

      if (!isAuthorized) {
        res.status(403).json({ error: 'Only the room host or owner can create invitations' });
        return;
      }

      const isPermanentRoom = Boolean(room.isPermanent);
      // Permanent room invitations are reusable by default unless specified; temporary room invitations default to single-use
      const reusable = typeof isReusable === 'boolean' ? isReusable : isPermanentRoom;

      // TTL calculation
      const hours = typeof ttlHours === 'number' && ttlHours > 0 ? Math.min(ttlHours, 720) : (reusable ? 168 : 72);
      const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

      const rawToken = generateRawInvitationToken();
      const tokenHash = hashInvitationToken(rawToken);

      let cleanTargetUserId: string | null = null;
      if (typeof targetUserId === 'string' && targetUserId.trim()) {
        cleanTargetUserId = targetUserId.trim();
        if (cleanTargetUserId === callerUid) {
          res.status(400).json({ error: 'Cannot invite yourself' });
          return;
        }
      }

      const roomUuid = room.roomId || (isValidCanonicalUuid(cleanRoomId) ? cleanRoomId : null);
      const insertRes = await pool.query(
        `INSERT INTO public.room_invitations
           ("roomId", inviter_id, target_user_id, token_hash, expires_at, is_reusable)
           VALUES ($1::uuid, $2, $3, $4, $5, $6)
           RETURNING id, created_at`,
        [roomUuid || cleanRoomId, callerUid, cleanTargetUserId, tokenHash, expiresAt, reusable],
      );

      const invitation = insertRes.rows[0];
      const invitationUrl = getCanonicalInvitationUrl(rawToken, req.get('origin'));

      res.status(201).json({
        invitationId: invitation.id,
        token: rawToken,
        invitationUrl,
        roomId: roomUuid || cleanRoomId,
        expiresAt,
        isReusable: reusable,
      });
    }),
  );

  // -------------------------------------------------------------------------
  // GET /api/invitations/:token
  // Read-only preview & metadata resolution (NO PASSCODE EXPOSURE)
  // -------------------------------------------------------------------------
  router.get('/:token', async (req, res) => {
    const rawToken = req.params.token;
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
      res.status(404).json({ valid: false, error: 'Invitation not found' });
      return;
    }

    if (!pool) {
      res.status(503).json({ valid: false, error: 'Database service unavailable' });
      return;
    }

    const tokenHash = hashInvitationToken(rawToken);

    try {
      const result = await pool.query(
        `SELECT i.id, i."roomId", i."roomId" AS room_id, i.inviter_id, i.target_user_id, i.expires_at, i.revoked_at,
                i.accepted_at, i.is_reusable,
                r."roomTitle", r.status, r."isPermanent", r.participants_locked,
                p.display_name AS inviter_name, p.username AS inviter_username
         FROM public.room_invitations i
         JOIN public.rooms r ON r."roomId" = i."roomId"
         LEFT JOIN public.profiles p ON p.id = i.inviter_id
         WHERE i.token_hash = $1`,
        [tokenHash],
      );

      if (!result.rows || result.rows.length === 0) {
        res.status(404).json({ valid: false, error: 'This invitation is invalid or does not exist.' });
        return;
      }

      const preview = formatInvitationPreview(result.rows[0]);
      res.status(preview.status).json(preview.body);
    } catch (err) {
      console.error('Error resolving invitation token:', err);
      res.status(500).json({ valid: false, error: 'Failed to resolve invitation.' });
    }
  });

  // -------------------------------------------------------------------------
  // GET /api/invitations/by-id/:id
  // Read-only preview for authenticated target user via notification
  // -------------------------------------------------------------------------
  router.get('/by-id/:id', requireAuth(async (req, res, callerUid) => {
    const invId = req.params.id;
    if (!invId || typeof invId !== 'string') {
      res.status(404).json({ valid: false, error: 'Invitation not found' });
      return;
    }

    if (!pool) {
      res.status(503).json({ valid: false, error: 'Database service unavailable' });
      return;
    }

    try {
      const result = await pool.query(
        `SELECT i.id, i."roomId", i."roomId" AS room_id, i.inviter_id, i.target_user_id, i.expires_at, i.revoked_at,
                i.accepted_at, i.is_reusable,
                r."roomTitle", r.status, r."isPermanent", r.participants_locked,
                p.display_name AS inviter_name, p.username AS inviter_username
         FROM public.room_invitations i
         JOIN public.rooms r ON r."roomId" = i."roomId"
         LEFT JOIN public.profiles p ON p.id = i.inviter_id
         WHERE i.id = $1`,
        [invId],
      );

      if (!result.rows || result.rows.length === 0) {
        res.status(404).json({ valid: false, error: 'Invitation not found' });
        return;
      }

      const row = result.rows[0];
      if (!row.target_user_id && row.inviter_id !== callerUid) {
        res.status(403).json({ valid: false, error: 'This invitation is intended for another user.' });
        return;
      }

      const preview = formatInvitationPreview(row, callerUid);
      res.status(preview.status).json(preview.body);
    } catch (err) {
      console.error('Error fetching invitation by ID:', err);
      res.status(500).json({ valid: false, error: 'Server error' });
    }
  }));

  // -------------------------------------------------------------------------
  // POST /api/invitations/:token/accept
  // Sole state-changing admission endpoint via token
  // -------------------------------------------------------------------------
  router.post(
    '/:token/accept',
    requireAuth(async (req, res, callerUid) => {
      const rawToken = req.params.token;
      const { sessionId } = req.body || {};

      if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
        res.status(400).json({ valid: false, error: 'Missing invitation token' });
        return;
      }

      if (!pool) {
        res.status(503).json({ valid: false, error: 'Database service unavailable' });
        return;
      }

      const cleanSessionId = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : crypto.randomUUID();
      const tokenHash = hashInvitationToken(rawToken);

      try {
        const result = await pool.query(
          `SELECT i.id, i."roomId", i."roomId" AS room_id, i.inviter_id, i.target_user_id, i.expires_at, i.revoked_at,
                  i.accepted_at, i.is_reusable,
                  r."roomTitle", r.status, r."isPermanent", r.owner_id, r.participants_locked, r.max_participants
           FROM public.room_invitations i
           JOIN public.rooms r ON r."roomId" = i."roomId"
           WHERE i.token_hash = $1`,
          [tokenHash],
        );

        if (!result.rows || result.rows.length === 0) {
          res.status(404).json({ valid: false, error: 'This invitation is invalid or does not exist.' });
          return;
        }

        const admissionResult = await executeInvitationAdmission({
          inv: result.rows[0],
          callerUid,
          sessionId: cleanSessionId,
          pool,
          roomLookup,
          memoryRooms,
        });

        res.status(admissionResult.status).json(admissionResult.body);
      } catch (err) {
        console.error('Error accepting invitation:', err);
        res.status(500).json({ valid: false, error: 'Server error accepting invitation.' });
      }
    }),
  );

  // -------------------------------------------------------------------------
  // POST /api/invitations/accept-target
  // Admission for targeted user via notification ID without bearer token in notification
  // -------------------------------------------------------------------------
  router.post(
    '/accept-target',
    requireAuth(async (req, res, callerUid) => {
      const { invitationId, sessionId } = req.body || {};

      if (!invitationId || typeof invitationId !== 'string') {
        res.status(400).json({ valid: false, error: 'Missing invitationId' });
        return;
      }

      if (!pool) {
        res.status(503).json({ valid: false, error: 'Database service unavailable' });
        return;
      }

      const cleanSessionId = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : crypto.randomUUID();

      try {
        const result = await pool.query(
          `SELECT i.id, i."roomId", i."roomId" AS room_id, i.inviter_id, i.target_user_id, i.expires_at, i.revoked_at,
                  i.accepted_at, i.is_reusable,
                  r."roomTitle", r.status, r."isPermanent", r.owner_id, r.participants_locked, r.max_participants
           FROM public.room_invitations i
           JOIN public.rooms r ON r."roomId" = i."roomId"
           WHERE i.id = $1`,
          [invitationId],
        );

        if (!result.rows || result.rows.length === 0) {
          res.status(404).json({ valid: false, error: 'Invitation not found' });
          return;
        }

        const row = result.rows[0];
        if (!row.target_user_id || row.target_user_id !== callerUid) {
          res.status(403).json({
            valid: false,
            error: 'This invitation cannot be accepted via target shortcut.',
            code: 'TARGET_MISMATCH',
          });
          return;
        }

        const admissionResult = await executeInvitationAdmission({
          inv: row,
          callerUid,
          sessionId: cleanSessionId,
          pool,
          roomLookup,
          memoryRooms,
        });

        res.status(admissionResult.status).json(admissionResult.body);
      } catch (err) {
        console.error('Error accepting target invitation:', err);
        res.status(500).json({ valid: false, error: 'Server error accepting invitation.' });
      }
    }),
  );

  // -------------------------------------------------------------------------
  // POST /api/invitations/:id/revoke
  // Host or Owner revokes an invitation
  // -------------------------------------------------------------------------
  router.post(
    '/:id/revoke',
    requireAuth(async (req, res, callerUid) => {
      const invId = req.params.id;
      if (!invId || typeof invId !== 'string') {
        res.status(400).json({ error: 'Valid invitation ID is required' });
        return;
      }

      if (!pool) {
        res.status(503).json({ error: 'Database service unavailable' });
        return;
      }

      const invRes = await pool.query(
        `SELECT i.id, i."roomId", i."roomId" AS room_id, r.owner_id
         FROM public.room_invitations i
         JOIN public.rooms r ON r."roomId" = i."roomId"
         WHERE i.id = $1`,
        [invId],
      );

      if (!invRes.rows || invRes.rows.length === 0) {
        res.status(404).json({ error: 'Invitation not found' });
        return;
      }

      const inv = invRes.rows[0];

      let isAuthorized = Boolean(inv.owner_id && inv.owner_id === callerUid);
      if (!isAuthorized && roomLookup) {
        const liveRoom = roomLookup(inv.room_id);
        if (liveRoom) {
          if (typeof liveRoom.isHostUid === 'function') {
            isAuthorized = liveRoom.isHostUid(callerUid);
          } else if (liveRoom.currentHostUid) {
            isAuthorized = liveRoom.currentHostUid === callerUid;
          }
        }
      }

      if (!isAuthorized) {
        res.status(403).json({ error: 'Only the room host or owner can revoke invitations' });
        return;
      }

      await pool.query(
        `UPDATE public.room_invitations
         SET revoked_at = now()
         WHERE id = $1`,
        [invId],
      );

      res.json({ success: true, message: 'Invitation revoked successfully' });
    }),
  );

  return router;
}
