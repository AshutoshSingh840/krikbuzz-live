CREATE TABLE ai_instances (
  id uuid PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- One app-wide window at a time. Limit rows are provisioned privately, never by startup.
CREATE TABLE ai_windows (
  id uuid PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  endpoint text NOT NULL,
  model text NOT NULL,
  total_limit int NOT NULL CHECK (total_limit BETWEEN 1 AND 120),
  minute_limit int NOT NULL CHECK (minute_limit BETWEEN 1 AND 46 AND minute_limit <= total_limit),
  unit_limit int NOT NULL CHECK (unit_limit BETWEEN 1 AND 600),
  units_per_call int NOT NULL CHECK (units_per_call BETWEEN 1 AND unit_limit),
  commentary_total int NOT NULL CHECK (commentary_total BETWEEN 0 AND 72),
  ask_total int NOT NULL CHECK (ask_total BETWEEN 0 AND 16),
  moderation_total int NOT NULL CHECK (moderation_total BETWEEN 0 AND 30),
  highlights_total int NOT NULL CHECK (highlights_total BETWEEN 0 AND 2),
  commentary_minute int NOT NULL CHECK (commentary_minute BETWEEN 0 AND 26 AND commentary_minute <= commentary_total),
  ask_minute int NOT NULL CHECK (ask_minute BETWEEN 0 AND 6 AND ask_minute <= ask_total),
  moderation_minute int NOT NULL CHECK (moderation_minute BETWEEN 0 AND 12 AND moderation_minute <= moderation_total),
  highlights_minute int NOT NULL CHECK (highlights_minute BETWEEN 0 AND 2 AND highlights_minute <= highlights_total),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '3 minutes'),
  CHECK ((starts_at AT TIME ZONE 'UTC')::date = (ends_at AT TIME ZONE 'UTC')::date),
  CHECK (commentary_total + ask_total + moderation_total + highlights_total <= total_limit),
  CHECK (commentary_minute + ask_minute + moderation_minute + highlights_minute <= minute_limit),
  CHECK (total_limit * units_per_call <= unit_limit),
  EXCLUDE USING gist (tstzrange(starts_at, ends_at, '[)') WITH &&)
);

-- Provision no more than one judging window per UTC quota day.
CREATE UNIQUE INDEX ai_windows_day ON ai_windows (((starts_at AT TIME ZONE 'UTC')::date));

CREATE TABLE ai_window_controls (
  window_id uuid PRIMARY KEY REFERENCES ai_windows(id),
  instance_id uuid REFERENCES ai_instances(id),
  paused boolean NOT NULL DEFAULT false
);

CREATE TABLE ai_reservations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  window_id uuid NOT NULL REFERENCES ai_windows(id),
  feature text NOT NULL CHECK (feature IN ('commentary', 'ask', 'moderation', 'highlights')),
  admitted_at timestamptz NOT NULL,
  units int NOT NULL CHECK (units > 0)
);
CREATE INDEX ai_reservations_window ON ai_reservations (window_id);
CREATE INDEX ai_reservations_recent ON ai_reservations (admitted_at);
