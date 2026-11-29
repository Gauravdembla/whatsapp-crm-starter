-- Removing a team member must be possible without destroying their work. Every "created_by"
-- reference becomes SET NULL so the contacts, campaigns and notes they made survive the person
-- leaving; the row simply stops being attributed to a live user.
ALTER TABLE api_keys              DROP CONSTRAINT api_keys_created_by_users_id_fk,
  ADD CONSTRAINT api_keys_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE batch_runs            DROP CONSTRAINT batch_runs_created_by_users_id_fk,
  ADD CONSTRAINT batch_runs_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE campaigns             DROP CONSTRAINT campaigns_created_by_users_id_fk,
  ADD CONSTRAINT campaigns_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE contacts              DROP CONSTRAINT contacts_owner_id_users_id_fk,
  ADD CONSTRAINT contacts_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE export_batches        DROP CONSTRAINT export_batches_created_by_users_id_fk,
  ADD CONSTRAINT export_batches_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE exports               DROP CONSTRAINT exports_created_by_users_id_fk,
  ADD CONSTRAINT exports_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE import_jobs           DROP CONSTRAINT import_jobs_created_by_users_id_fk,
  ADD CONSTRAINT import_jobs_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE jobs                  DROP CONSTRAINT jobs_created_by_users_id_fk,
  ADD CONSTRAINT jobs_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE notes                 DROP CONSTRAINT notes_created_by_users_id_fk,
  ADD CONSTRAINT notes_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE predefined_templates  DROP CONSTRAINT predefined_templates_created_by_fkey,
  ADD CONSTRAINT predefined_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE webhook_subscriptions DROP CONSTRAINT webhook_subscriptions_created_by_users_id_fk,
  ADD CONSTRAINT webhook_subscriptions_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE webinars              DROP CONSTRAINT webinars_created_by_users_id_fk,
  ADD CONSTRAINT webinars_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE whatsapp_connections  DROP CONSTRAINT whatsapp_connections_created_by_users_id_fk,
  ADD CONSTRAINT whatsapp_connections_created_by_users_id_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
