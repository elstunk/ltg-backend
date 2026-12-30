ALTER TABLE ltg_schedule
  DROP CONSTRAINT ltg_schedule_slot_check,
  ADD CONSTRAINT ltg_schedule_slot_check CHECK (
    slot BETWEEN 1 AND CASE WHEN season = 2027 AND segment = 3 THEN 11 ELSE 10 END
  );
