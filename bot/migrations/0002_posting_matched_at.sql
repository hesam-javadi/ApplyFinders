-- Postings are matched to profiles after insertion. If matching fails (and the
-- collector retries), the retry must still match postings stored by the failed
-- attempt, so matching is tracked per posting instead of "only new inserts".
ALTER TABLE postings ADD COLUMN matched_at TEXT;
CREATE INDEX postings_unmatched ON postings (fingerprint) WHERE matched_at IS NULL;
