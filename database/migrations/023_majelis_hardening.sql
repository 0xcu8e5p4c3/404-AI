-- Phase 7: Production Hardening — indeks monitoring & audit.
-- Tidak mengubah skema bisnis. Hanya indeks baca untuk endpoint
-- monitoring Phase 6 dan retensi audit log.
-- (Tidak ada kolom baru yang menyimpan secret; credential tetap
-- terenkripsi di nexus.profile_credentials, lihat 013/020.)

create index if not exists audit_logs_project_created_idx
  on nexus.audit_logs (project_id, created_at desc);
create index if not exists orchestration_jobs_project_status_idx
  on nexus.orchestration_jobs (project_id, status, updated_at desc);
create index if not exists agent_contracts_job_step_idx
  on nexus.agent_contracts (job_id, step_index);
create index if not exists render_jobs_project_state_idx
  on nexus.render_jobs (project_id, state, updated_at desc);

-- Retensi audit log: hapus entri > 180 hari hanya bila operator
-- menjalankan prosedur backup (lihat docs/BACKUP_RECOVERY.md).
-- TIDAK dijalankan otomatis oleh migrasi ini.
