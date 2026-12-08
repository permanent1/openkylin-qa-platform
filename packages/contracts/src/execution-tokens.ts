// Public metadata only. The secret is returned once on creation and never stored here.
export type ExecutionToken = {
  id: string;
  name: string;
  scopes: string[];
  environmentIds: string[];
  repository: string | null;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  actorId: string;
};
