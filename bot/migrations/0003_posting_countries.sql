-- A posting can be in several countries (Erasmus Mundus programmes run in 2-4).
-- "EU" means "several European countries, not known which".
ALTER TABLE postings ADD COLUMN countries TEXT NOT NULL DEFAULT '[]';
UPDATE postings SET countries = json_array(country) WHERE country IS NOT NULL;
