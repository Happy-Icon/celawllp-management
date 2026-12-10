-- Phase 4D: Add restricted production login role (NOLOGIN by default) and sync converted
-- public consultations with Phase 4C categories, metadata, and stage workflows.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_prod_login') THEN
    CREATE ROLE management_prod_login
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
  END IF;
END $$;

ALTER ROLE management_prod_login
  NOLOGIN NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'management_prod_login' AND rolsuper
  ) THEN
    RAISE EXCEPTION 'Restricted management production role must not have SUPERUSER.';
  END IF;
END $$;

GRANT management_workspace_executor TO management_prod_login;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM management_prod_login;
REVOKE ALL ON ALL TABLES IN SCHEMA management_private FROM management_prod_login;

ALTER TABLE public.consultations
  ADD COLUMN IF NOT EXISTS practice_area_label text;

CREATE OR REPLACE FUNCTION management_private.sync_converted_consultation_metadata()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
AS $function$
DECLARE
  raw_label text := lower(trim(coalesce(NEW.practice_area_label, '')));
  resolved_category text;
  initial_stage text;
  actor_uuid uuid;
  matter_notes text;
BEGIN
  IF NEW.converted_matter_id IS NULL OR OLD.converted_matter_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  resolved_category := CASE raw_label
    WHEN 'civil litigation' THEN 'civil_litigation'
    WHEN 'criminal litigation' THEN 'criminal_litigation'
    WHEN 'conveyancing' THEN 'conveyancing'
    WHEN 'conveyancing & land' THEN 'conveyancing'
    WHEN 'commercial law' THEN 'commercial_law'
    WHEN 'family law' THEN 'family_law'
    WHEN 'employment & labour matters' THEN 'employment_labour'
    WHEN 'succession & probate' THEN 'succession_probate'
    WHEN 'other legal matters' THEN 'other_legal_matters'
    ELSE CASE NEW.practice_area::text
      WHEN 'land' THEN 'conveyancing'
      WHEN 'litigation' THEN 'civil_litigation'
      WHEN 'family' THEN 'family_law'
      ELSE 'other_legal_matters'
    END
  END;

  SELECT coalesce(m.created_by, m.responsible_advocate, NEW.assigned_advocate), m.notes
  INTO actor_uuid, matter_notes
  FROM public.matters m
  WHERE m.id = NEW.converted_matter_id;

  INSERT INTO management_private.matter_file_metadata (
    matter_id, category_code, brief_description, legal_status
  ) VALUES (
    NEW.converted_matter_id,
    resolved_category,
    coalesce(nullif(trim(matter_notes), ''), nullif(trim(NEW.notes), '')),
    'active'
  )
  ON CONFLICT (matter_id) DO NOTHING;

  SELECT tpl.stage_code INTO initial_stage
  FROM management_private.category_stage_templates tpl
  WHERE tpl.category_code = resolved_category AND tpl.is_enabled
  ORDER BY tpl.display_order
  LIMIT 1;

  IF actor_uuid IS NOT NULL THEN
    INSERT INTO management_private.matter_stage_state (
      matter_id, matter_type, current_stage, updated_by
    ) VALUES (
      NEW.converted_matter_id, NEW.practice_area, initial_stage, actor_uuid
    )
    ON CONFLICT (matter_id) DO NOTHING;

    IF NOT EXISTS (
      SELECT 1 FROM management_private.matter_stage_history h
      WHERE h.matter_id = NEW.converted_matter_id AND h.action = 'file_opened'
    ) THEN
      INSERT INTO management_private.matter_stage_history (
        matter_id, action, description, actor_id
      ) VALUES (
        NEW.converted_matter_id,
        'file_opened',
        'Matter opened from consultation request (' || coalesce(nullif(NEW.practice_area_label, ''), NEW.practice_area::text) || ')',
        actor_uuid
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS consultations_sync_converted_metadata ON public.consultations;
CREATE TRIGGER consultations_sync_converted_metadata
  AFTER UPDATE OF converted_matter_id ON public.consultations
  FOR EACH ROW
  WHEN (OLD.converted_matter_id IS NULL AND NEW.converted_matter_id IS NOT NULL)
  EXECUTE FUNCTION management_private.sync_converted_consultation_metadata();
