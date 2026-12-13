-- Movement type for custom exercises, so the AI coach can schedule them and suggest a first weight.
-- Run once in the Supabase dashboard → SQL Editor, after 0007_security_fixes.sql.
-- Expand only: adds one optional column. Built-in exercises keep it empty (the app knows their
-- movement by slug), and existing custom exercises stay empty until their owner picks one.
-- The app still loads exercises if this hasn't been run yet; saving a movement needs it.

alter table public.exercises
  add column if not exists movement text
    check (movement in ('squat', 'hinge', 'lunge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'biceps', 'triceps',
                        'delts', 'calves', 'glutes', 'core', 'conditioning', 'cardio'));

grant insert (movement) on public.exercises to authenticated;
grant update (movement) on public.exercises to authenticated;
