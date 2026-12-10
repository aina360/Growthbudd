-- AI features start OFF for a new firm (the owner's NDA review, 2026-12-09).
--
-- The firm is the data fiduciary for its investors, and the NDA (clause 4.7)
-- says AI-assisted features are off until the firm's owner or an administrator
-- switches them on (Settings → Security). Only the DEFAULT changes: firms that
-- already exist keep the setting they have, so nobody loses a feature they use.
ALTER TABLE tenants ALTER COLUMN ai_enabled SET DEFAULT false;
