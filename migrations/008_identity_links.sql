-- Connected sign-in. An external issuer proves who signed in. These tables say which membership that person is.
-- Nothing here grants access by email, domain, profile or a role claim: a person reaches TeamFlow only through a
-- row an operator created or a one-time code an operator issued for one named membership.

-- A member reached only through an issuer has no TeamFlow password. Password sign-in rejects a missing hash.
ALTER TABLE memberships ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE identity_links (
  issuer text NOT NULL CHECK (length(issuer) BETWEEN 8 AND 300),
  subject text NOT NULL CHECK (subject ~ '^[!-~]{1,128}$'),
  business_id uuid NOT NULL,
  member_id uuid NOT NULL,
  provider text CHECK (provider ~ '^[a-z0-9_-]{1,40}$'),
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, subject),
  FOREIGN KEY (business_id, member_id) REFERENCES memberships
);
-- One external identity per issuer for each member. A second one needs an explicit operator change.
CREATE UNIQUE INDEX identity_links_one_per_member ON identity_links (business_id, member_id, issuer);

CREATE TABLE link_codes (
  digest text PRIMARY KEY,
  business_id uuid NOT NULL,
  member_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  FOREIGN KEY (business_id, member_id) REFERENCES memberships
);
CREATE INDEX link_codes_member_idx ON link_codes (business_id, member_id);

GRANT SELECT, INSERT ON identity_links, link_codes TO teamflow_app;
GRANT UPDATE (used_at) ON link_codes TO teamflow_app;
