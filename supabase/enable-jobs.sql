-- Run manually only after reconciliation. Requires pg_cron, pg_net and Vault.
-- Create the Vault values through a secure dashboard, never by committing secrets here.
SELECT cron.schedule('aero-nightly','0 21 * * *',$job$
 SELECT net.http_post(
  url:=(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='aero_app_url')||'/api/v1/internal/nightly',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='aero_job_secret')),
  body:='{}'::jsonb,timeout_milliseconds:=110000);
$job$);
SELECT cron.schedule('aero-email-dispatch','* 5 * * *',$job$
 SELECT net.http_post(
  url:=(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='aero_app_url')||'/api/v1/internal/dispatch',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='aero_job_secret')),
  body:='{}'::jsonb,timeout_milliseconds:=55000);
$job$);
