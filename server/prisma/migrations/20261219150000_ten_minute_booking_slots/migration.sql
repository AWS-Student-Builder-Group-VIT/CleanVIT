-- New booking choices are ten minutes long. Preserve administrator-defined schedules;
-- replace only the exact stock ten-slot schedule from the previous release.
ALTER TABLE "TimeSlotConfig" ALTER COLUMN "durationMinutes" SET DEFAULT 10;

DO $$
DECLARE
    slot_count INTEGER;
    legacy_match_count INTEGER;
BEGIN
    SELECT COUNT(*) INTO slot_count FROM "TimeSlotConfig";

    SELECT COUNT(*) INTO legacy_match_count
    FROM "TimeSlotConfig" config
    JOIN (VALUES
        ('09:00', '09:30'), ('09:30', '10:00'), ('10:00', '10:30'),
        ('10:30', '11:00'), ('11:00', '11:30'), ('14:00', '14:30'),
        ('14:30', '15:00'), ('15:00', '15:30'), ('15:30', '16:00'),
        ('16:00', '16:30')
    ) AS legacy("startTime", "endTime")
      ON config."startTime" = legacy."startTime" AND config."endTime" = legacy."endTime"
     AND config."durationMinutes" = 30
     AND config."isActive" = true
     AND config."label" = config."startTime" || ' - ' || config."endTime";

    IF slot_count = 10 AND legacy_match_count = 10 THEN
        DELETE FROM "TimeSlotConfig";

        INSERT INTO "TimeSlotConfig" ("id", "label", "startTime", "endTime", "durationMinutes", "isActive", "sortOrder")
        SELECT
            gen_random_uuid()::text,
            to_char(slot_start, 'HH24:MI') || ' - ' || to_char(slot_start + interval '10 minutes', 'HH24:MI'),
            to_char(slot_start, 'HH24:MI'),
            to_char(slot_start + interval '10 minutes', 'HH24:MI'),
            10,
            true,
            row_number() OVER (ORDER BY slot_start)::integer
        FROM (
            SELECT generate_series(timestamp '2000-01-01 09:00', timestamp '2000-01-01 11:20', interval '10 minutes') AS slot_start
            UNION ALL
            SELECT generate_series(timestamp '2000-01-01 14:00', timestamp '2000-01-01 16:20', interval '10 minutes') AS slot_start
        ) slots;
    END IF;
END $$;
