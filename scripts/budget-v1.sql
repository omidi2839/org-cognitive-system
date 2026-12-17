BEGIN;
CREATE SCHEMA IF NOT EXISTS sina_budget;
REVOKE ALL ON SCHEMA sina_budget FROM PUBLIC;
CREATE TABLE IF NOT EXISTS sina_budget.revisions (
 fiscal integer NOT NULL CHECK (fiscal BETWEEN 1300 AND 1599),
 unit text NOT NULL, code text NOT NULL,
 rev integer NOT NULL CHECK (rev > 0),
 payload jsonb NOT NULL, actor text NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (fiscal,unit,code,rev)
);
REVOKE ALL ON sina_budget.revisions FROM PUBLIC;
COMMIT;
