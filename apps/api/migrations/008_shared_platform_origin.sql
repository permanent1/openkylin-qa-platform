-- Platforms hosted under different paths may share the community portal origin.
-- Slugs remain unique. Compilation and execution still validate exact approved paths.
ALTER TABLE sites DROP CONSTRAINT sites_origin_key;
