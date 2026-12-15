-- Forward migration: 20261215_reconcile_room_covers_size_limit.sql
-- Reconciles room_covers bucket file_size_limit (1 MiB = 1048576 bytes)
-- with live Supabase Storage and frontend upload enforcement (Create.tsx).
-- Does not rewrite historical 20260909_storage_policies.sql.

UPDATE storage.buckets
SET file_size_limit = 1048576
WHERE id = 'room_covers'
  AND file_size_limit IS DISTINCT FROM 1048576;
