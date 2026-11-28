-- Receipt duplicate lookup for the live Edge Function schema.
-- gigtax.expenses stores the API document in jsonb column doc (0003).
-- amount_cents is read from that document so the same dollar total matches
-- exactly. profile_id and date are already generated columns. This does not
-- touch public.expenses. Safe to run once; IF NOT EXISTS keeps a second apply
-- a no-op. No new secret.

begin;

alter table gigtax.expenses
  add column if not exists amount_cents integer
  generated always as (
    case
      when coalesce(doc->>'amount_cents', '') ~ '^-?[0-9]+$'
        then (doc->>'amount_cents')::integer
      else null
    end
  ) stored;

create index if not exists expenses_profile_date_amount_idx
  on gigtax.expenses (profile_id, date collate "C", amount_cents);

commit;
