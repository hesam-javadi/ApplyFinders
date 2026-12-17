-- Extra facts about a posting (funding, tuition, requirements, how to apply...) as a JSON object.
ALTER TABLE postings ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
