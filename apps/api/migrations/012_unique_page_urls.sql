-- Shared-origin assets may refer to the same page. Preserve old job snapshots,
-- but give each URL only one active owner in an environment.
WITH ranked AS (
 SELECT p.id,row_number() OVER(PARTITION BY p.environment_id,p.url
  ORDER BY p.core DESC,(s.slug='public-home'),p.id) AS n
 FROM page_inventory p JOIN sites s ON s.id=p.site_id WHERE p.status<>'EXCLUDED'
)
UPDATE page_inventory p SET status='EXCLUDED',reason='同环境重复 URL；保留专属平台归属，历史探测快照不变',
 revision=revision+1,last_status=NULL,last_probed_at=NULL
FROM ranked r WHERE r.id=p.id AND r.n>1;
CREATE UNIQUE INDEX page_inventory_active_url ON page_inventory(environment_id,url) WHERE status<>'EXCLUDED';
