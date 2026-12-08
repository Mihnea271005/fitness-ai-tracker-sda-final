-- Security fixes from the December 2026 review.
-- Run once in the Supabase dashboard → SQL Editor, after 0006_height_limits.sql.
-- Safe to run before or after the code update: nothing current code reads is dropped or renamed.

------------------------------------------------------------------------------
-- 1. Account deletion.
-- delete_my_account() deletes the auth.users row, which cascades to the user's exercises,
-- workouts and routines. With "on delete restrict", a custom exercise that was used in a
-- workout or routine blocked that cascade at once (restrict is checked immediately), so the
-- whole deletion failed. "No action" is checked at the end of the statement, after the
-- workout and routine rows have been cascaded away too. Deleting a single exercise that is
-- still used in history is blocked just as before.
------------------------------------------------------------------------------
alter table public.workout_exercises drop constraint if exists workout_exercises_exercise_id_fkey;
alter table public.workout_exercises
  add constraint workout_exercises_exercise_id_fkey
  foreign key (exercise_id) references public.exercises (id) on delete no action;

alter table public.routine_exercises drop constraint if exists routine_exercises_exercise_id_fkey;
alter table public.routine_exercises
  add constraint routine_exercises_exercise_id_fkey
  foreign key (exercise_id) references public.exercises (id) on delete no action;

------------------------------------------------------------------------------
-- 2. Size caps. The vocabulary checks (focus <@ ..., locations <@ ...) allowed any number of
-- repeats, so one profile could hold millions of copies of "gym". Remove repeats, then cap.
------------------------------------------------------------------------------
update public.profiles set focus = array(select distinct unnest(focus)) where cardinality(focus) > 7;
update public.profiles set locations = array(select distinct unnest(locations)) where cardinality(locations) > 3;

alter table public.profiles drop constraint if exists profiles_focus_size;
alter table public.profiles add constraint profiles_focus_size check (cardinality(focus) <= 7);
alter table public.profiles drop constraint if exists profiles_locations_size;
alter table public.profiles add constraint profiles_locations_size check (cardinality(locations) <= 3);

------------------------------------------------------------------------------
-- 3. save_workouts: same as 0003, plus the limits the app already applies (at most 50
-- exercises per workout and 50 sets per exercise), so calling it directly can't skip them.
------------------------------------------------------------------------------
create or replace function public.save_workouts(payload jsonb)
returns uuid[]
language plpgsql
security invoker
set search_path = ''
as $$
declare
  w jsonb; e jsonb; s jsonb;
  wid uuid; weid uuid;
  ids uuid[] := '{}';
  epos int; spos int;
begin
  if jsonb_typeof(payload) <> 'array' or jsonb_array_length(payload) not between 1 and 500 then
    raise exception 'payload must be an array of 1–500 workouts';
  end if;
  for w in select value from jsonb_array_elements(payload) loop
    if jsonb_typeof(coalesce(w -> 'exercises', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(w -> 'exercises', '[]'::jsonb)) > 50 then
      raise exception 'a workout can have at most 50 exercises';
    end if;
    insert into public.workouts (title, started_at, ended_at, notes, plan_day)
    values (
      coalesce(nullif(btrim(w ->> 'title'), ''), 'Workout'),
      (w ->> 'started_at')::timestamptz,
      (w ->> 'ended_at')::timestamptz,
      nullif(w ->> 'notes', ''),
      nullif(w ->> 'plan_day', '')
    )
    returning id into wid;
    ids := ids || wid;
    epos := 0;
    for e in select value from jsonb_array_elements(coalesce(w -> 'exercises', '[]'::jsonb)) loop
      if jsonb_typeof(coalesce(e -> 'sets', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(e -> 'sets', '[]'::jsonb)) > 50 then
        raise exception 'an exercise can have at most 50 sets';
      end if;
      insert into public.workout_exercises (workout_id, exercise_id, position, notes)
      values (wid, (e ->> 'exercise_id')::uuid, epos, nullif(e ->> 'notes', ''))
      returning id into weid;
      epos := epos + 1;
      spos := 0;
      for s in select value from jsonb_array_elements(coalesce(e -> 'sets', '[]'::jsonb)) loop
        insert into public.sets (workout_exercise_id, position, type, weight_kg, reps, duration_s, distance_m, rpe, completed, feel)
        values (
          weid, spos, coalesce(s ->> 'type', 'working'),
          (s ->> 'weight_kg')::numeric, (s ->> 'reps')::smallint, (s ->> 'duration_s')::integer,
          (s ->> 'distance_m')::integer, (s ->> 'rpe')::numeric, coalesce((s ->> 'completed')::boolean, true),
          (s ->> 'feel')::smallint
        );
        spos := spos + 1;
      end loop;
    end loop;
  end loop;
  return ids;
end;
$$;
