-- ============================================================================
-- Migration: 20261231_drop_duplicate_room_invitations_token_hash_idx.sql
-- Purpose:   Drop redundant non-unique index idx_room_invitations_token_hash.
--            Exact duplicate of UNIQUE constraint index
--            room_invitations_token_hash_key (btree, token_hash, text_ops,
--            default collation, ASC NULLS LAST, no predicate, no INCLUDE).
-- Rollback:  CREATE INDEX IF NOT EXISTS idx_room_invitations_token_hash
--              ON public.room_invitations USING btree (token_hash);
-- ============================================================================

DROP INDEX IF EXISTS public.idx_room_invitations_token_hash;
