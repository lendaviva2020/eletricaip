-- Pin privileged Gate 4.3.2 RPCs to an empty search_path.
-- All non-catalog relations and helper functions in these RPC bodies are schema-qualified.
-- This is a forward-only hardening migration; it does not modify data or rewrite prior migrations.
ALTER FUNCTION public.append_fleet_audit_event_atomic(text, text, text, text, bigint, text, text, text, text, text, text, jsonb)
  SET search_path = '';

ALTER FUNCTION public.claim_provisioning_token_atomic(text, timestamptz, text, text, text, text, text, text, jsonb, jsonb)
  SET search_path = '';

ALTER FUNCTION public.record_ingested_batch_atomic(text, text, text, bigint, bigint, jsonb, text[])
  SET search_path = '';

ALTER FUNCTION public.append_remote_config_monotonic_atomic(text, text, integer, jsonb, boolean)
  SET search_path = '';

ALTER FUNCTION public.begin_webhook_event_atomic(text, text, text, bigint)
  SET search_path = '';

ALTER FUNCTION public.complete_webhook_event_atomic(text, text, text, text)
  SET search_path = '';

ALTER FUNCTION public.apply_mp_payment_transition_atomic(text, uuid, text, text, bigint, text)
  SET search_path = '';
