DO $$
DECLARE
  matched_rows integer;
BEGIN
  IF EXISTS (SELECT 1 FROM "Creator" WHERE slug = 'kristina') THEN
    RAISE EXCEPTION 'target creator slug kristina is already in use';
  END IF;

  SELECT count(*) INTO matched_rows
  FROM "Creator"
  WHERE slug = 'models-hub' AND lower("displayName") = 'kristina';

  IF matched_rows <> 1 THEN
    RAISE EXCEPTION 'expected exactly one Kristina creator at models-hub; found %', matched_rows;
  END IF;

  UPDATE "Creator"
  SET slug = 'kristina'
  WHERE slug = 'models-hub' AND lower("displayName") = 'kristina';

  GET DIAGNOSTICS matched_rows = ROW_COUNT;
  IF matched_rows <> 1 THEN
    RAISE EXCEPTION 'expected to update exactly one Kristina creator; updated %', matched_rows;
  END IF;
END $$;
