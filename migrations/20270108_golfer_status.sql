ALTER TABLE ltg_fields
  ADD COLUMN cut_after_round jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN withdrawn_in_round jsonb NOT NULL DEFAULT '{}';
