-- Saved variable value sets for WhatsApp templates (migrated from the legacy `predefinedtemplates`
-- collection). Each row fills a Meta template's {{1}}..{{n}} placeholders in one click.
CREATE TABLE predefined_templates (
  id          uuid PRIMARY KEY,
  legacy_id   char(24) UNIQUE,
  name        text NOT NULL,
  description text,
  values      text[] NOT NULL DEFAULT '{}',
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX predefined_templates_name_uq ON predefined_templates (lower(btrim(name)));
CREATE TRIGGER trg_predefined_templates_updated_at BEFORE UPDATE ON predefined_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
