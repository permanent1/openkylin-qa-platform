-- Preserve original revisions; prevent case aliases from representing one remote repository twice.
CREATE UNIQUE INDEX contribution_repository_identity ON contribution_repositories(lower(url));
