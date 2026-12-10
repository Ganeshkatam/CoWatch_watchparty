-- Set Premium plan maximum limits to 25 participants and 24 hours duration.

UPDATE public.subscription_plans
SET max_participant_capacity = 25,
    max_room_duration_hours = 24
WHERE id = 'premium';
