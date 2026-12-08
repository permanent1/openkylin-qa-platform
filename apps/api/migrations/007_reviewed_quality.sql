CREATE VIEW attempt_visual_reviews AS
SELECT a.variant_id, a.step_run_id, a.attempt_no, b.status
FROM visual_baselines b JOIN artifacts a ON a.id=b.artifact_id
WHERE a.kind='SCREENSHOT_CURRENT' AND b.status IN ('APPROVED','SUPERSEDED');

CREATE VIEW step_review_quality AS
SELECT flags.*, flags.rule_alert OR flags.missing_baseline OR flags.visual_diff AS has_alert
FROM (
    SELECT s.id AS step_run_id, s.variant_id,
        coalesce(latest.visual_status='NO_BASELINE' AND review.status IS NULL,false) AS missing_baseline,
        coalesce(latest.visual_status='DIFFERENT' AND review.status IS NULL,false) AS visual_diff,
        EXISTS (SELECT 1 FROM jsonb_array_elements(latest.rules) rule WHERE rule->>'status' IN ('WARN','FAIL')) AS rule_alert
    FROM step_runs s
    LEFT JOIN LATERAL (
        SELECT a.attempt_no,e.visual->>'status' AS visual_status,e.rules
        FROM step_attempts a LEFT JOIN attempt_evidence e ON e.step_run_id=a.step_run_id AND e.attempt_no=a.attempt_no
        WHERE a.step_run_id=s.id ORDER BY a.attempt_no DESC LIMIT 1
    ) latest ON true
    LEFT JOIN attempt_visual_reviews review ON review.variant_id=s.variant_id
        AND review.step_run_id=s.id AND review.attempt_no=latest.attempt_no
) flags;

-- Apply baseline decisions to live quality views. Gates and execution reports use variant_quality.
CREATE VIEW variant_review_quality AS
SELECT q.variant_id,
    CASE WHEN q.quality='WARN' AND NOT remaining.has_alert THEN 'PASS' ELSE q.quality END AS quality,
    CASE WHEN remaining.has_visual THEN q.categories ELSE array_remove(q.categories,'VISUAL') END AS categories
FROM variant_quality q
CROSS JOIN LATERAL (
    SELECT coalesce(bool_or(step.has_alert),false) AS has_alert,
        coalesce(bool_or(step.missing_baseline OR step.visual_diff),false) AS has_visual
    FROM step_review_quality step WHERE step.variant_id=q.variant_id
) remaining;
