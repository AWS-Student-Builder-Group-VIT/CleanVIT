-- Booking slots now run all day (00:00 to 24:00), every 15 minutes: 96 slots.
-- Like the ten-minute migration, only a stock schedule is replaced (the ten-minute
-- one, or the older thirty-minute one); a schedule set up by hand is kept.
ALTER TABLE "TimeSlotConfig" ALTER COLUMN "durationMinutes" SET DEFAULT 15;

DO $$
DECLARE
    slot_count INTEGER;
    stock_ten INTEGER;
    stock_thirty INTEGER;
BEGIN
    SELECT COUNT(*) INTO slot_count FROM "TimeSlotConfig";

    -- The ten-minute stock schedule: 09:00-11:30 and 14:00-16:30.
    SELECT COUNT(*) INTO stock_ten
    FROM "TimeSlotConfig" config
    JOIN (
        SELECT to_char(t, 'HH24:MI') AS s, to_char(t + interval '10 minutes', 'HH24:MI') AS e
        FROM (
            SELECT generate_series(timestamp '2000-01-01 09:00', timestamp '2000-01-01 11:20', interval '10 minutes') AS t
            UNION ALL
            SELECT generate_series(timestamp '2000-01-01 14:00', timestamp '2000-01-01 16:20', interval '10 minutes')
        ) g
    ) stock ON config."startTime" = stock.s AND config."endTime" = stock.e
     AND config."durationMinutes" = 10 AND config."isActive" = true
     AND config."label" = config."startTime" || ' - ' || config."endTime";

    -- The older thirty-minute stock schedule (if the ten-minute migration skipped it).
    SELECT COUNT(*) INTO stock_thirty
    FROM "TimeSlotConfig" config
    JOIN (VALUES
        ('09:00', '09:30'), ('09:30', '10:00'), ('10:00', '10:30'),
        ('10:30', '11:00'), ('11:00', '11:30'), ('14:00', '14:30'),
        ('14:30', '15:00'), ('15:00', '15:30'), ('15:30', '16:00'),
        ('16:00', '16:30')
    ) AS stock(s, e) ON config."startTime" = stock.s AND config."endTime" = stock.e
     AND config."durationMinutes" = 30 AND config."isActive" = true
     AND config."label" = config."startTime" || ' - ' || config."endTime";

    IF (slot_count = 30 AND stock_ten = 30) OR (slot_count = 10 AND stock_thirty = 10) THEN
        DELETE FROM "TimeSlotConfig";

        INSERT INTO "TimeSlotConfig" ("id", "label", "startTime", "endTime", "durationMinutes", "isActive", "sortOrder")
        SELECT
            gen_random_uuid()::text,
            s || ' - ' || e,
            s,
            e,
            15,
            true,
            n::integer
        FROM (
            SELECT
                n,
                to_char(timestamp '2000-01-01 00:00' + (n - 1) * interval '15 minutes', 'HH24:MI') AS s,
                -- The last slot ends at 24:00 (midnight), written that way so it sorts after 23:45.
                CASE WHEN n = 96 THEN '24:00'
                     ELSE to_char(timestamp '2000-01-01 00:00' + n * interval '15 minutes', 'HH24:MI') END AS e
            FROM generate_series(1, 96) AS n
        ) slots;
    END IF;
END $$;
