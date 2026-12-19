-- Coarse, unverified display hint only. Never store the full user agent.
ALTER TABLE platform_sessions ADD COLUMN device_label text NOT NULL DEFAULT 'Unknown device'
  CHECK (device_label IN ('Android','iPhone','iPad','Mac','Windows','ChromeOS','Linux','Unknown device'));
