DO $$
DECLARE
  source_rows integer;
  target_rows integer;
BEGIN
  SELECT count(*) INTO target_rows
  FROM "Creator"
  WHERE slug = 'kristina';

  IF target_rows > 1 OR EXISTS (
    SELECT 1 FROM "Creator"
    WHERE slug = 'kristina' AND lower("displayName") <> 'kristina'
  ) THEN
    RAISE EXCEPTION 'target creator slug kristina is occupied by a different creator';
  END IF;

  SELECT count(*) INTO source_rows
  FROM "Creator"
  WHERE slug = 'models-hub' AND lower("displayName") = 'kristina';

  IF source_rows > 1 THEN
    RAISE EXCEPTION 'multiple Kristina creators exist at models-hub';
  END IF;
  IF source_rows = 1 AND target_rows = 1 THEN
    RAISE EXCEPTION 'both old and new Kristina creator slugs exist';
  END IF;

  IF source_rows = 1 THEN
    UPDATE "Creator"
    SET slug = 'kristina'
    WHERE slug = 'models-hub' AND lower("displayName") = 'kristina';

    GET DIAGNOSTICS source_rows = ROW_COUNT;
    IF source_rows <> 1 THEN
      RAISE EXCEPTION 'expected to update exactly one Kristina creator; updated %', source_rows;
    END IF;
  END IF;
END $$;
