CREATE TABLE app.coisle_docs (
  owner_id text NOT NULL,
  doc_key text NOT NULL,
  content jsonb NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, doc_key)
);
CREATE INDEX coisle_docs_owner_idx ON app.coisle_docs (owner_id);

CREATE TABLE app.coisle_api_usage (
  owner_id text NOT NULL,
  period text NOT NULL,
  requests integer NOT NULL DEFAULT 0,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  chars integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, period)
);
CREATE INDEX coisle_api_usage_period_idx ON app.coisle_api_usage (period);
