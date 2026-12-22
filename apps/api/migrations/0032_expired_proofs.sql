-- Expiration scans run in bounded batches and must not inspect every active credential.
CREATE INDEX participant_challenge_expiry ON challenges(expires_at,id);
CREATE INDEX rate_bucket_expiry ON rate_buckets(window_start,subject);
