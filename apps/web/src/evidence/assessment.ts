import type { StepResult } from '@openkylin/contracts';

export function assessEvidence(nodes: StepResult[]) {
  const issues = new Map<string, { page: string; rule: string; code: string; target: string; occurrences: number }>();
  let pendingBaselines = 0;
  for (const node of nodes) {
    const evidence = node.evidence?.at(-1);
    if (!evidence) continue;
    if (evidence.visual.status === 'NO_BASELINE' && !evidence.visualBaselineReview) pendingBaselines++;
    for (const rule of evidence.rules) {
      for (const finding of rule.findings) {
        if (finding.code === 'LINKS_SKIPPED') continue;
        const page = node.finalUrl ?? node.step.siteId;
        const key = JSON.stringify([page, rule.rule, finding.code, finding.target ?? '']);
        const previous = issues.get(key);
        issues.set(key, { page, rule: rule.rule, code: finding.code, target: finding.target ?? '', occurrences: (previous?.occurrences ?? 0) + 1 });
      }
    }
  }
  return { executed: nodes.filter(n => n.status === 'PASSED').length, total: nodes.length,
    failed: nodes.filter(n => ['FAILED', 'TIMED_OUT'].includes(n.status)).length,
    pendingBaselines, issues: [...issues.values()] };
}

export const findingHelp: Record<string, string> = {
  'button-name': '按钮缺少可识别名称；需站点为按钮添加明确文字或 aria-label（如“使用 Gitee 登录”）。',
  'input-button-name': '输入按钮缺少名称；需站点补充 value 或 aria-label。',
  'input-field-name': '输入控件缺少名称；需站点补充关联 label 或 aria-label。',
  'label': '表单字段缺少标签；需站点为输入框关联 label。',
  'select-name': '选择框缺少名称；需站点补充关联 label 或 aria-label。',
  'aria-valid-attr-value': 'ARIA 属性值无效；需站点校正属性类型及引用的元素 ID，便于读屏识别。',
  'link-in-text-block': '链接仅靠颜色区分；建议站点添加下划线或其他可识别样式。',
  'color-contrast': '文字对比度不足；通常仍可浏览，但可能影响低视力用户。',
  'html-has-lang': '页面未声明语言；通常不影响视觉阅读，影响读屏发音。',
  'image-alt': '图片缺少替代文本；影响读屏用户理解图片。',
  'link-name': '链接缺少可识别名称；影响读屏和键盘操作。',
  'meta-viewport': '页面限制缩放；影响需要放大阅读的用户。',
  'aria-progressbar-name': '加载进度条缺少名称；不代表页面访问失败。',
  'object-alt': '嵌入内容缺少替代说明；影响辅助技术读取。',
  'scrollable-region-focusable': '滚动区域无法通过键盘聚焦；影响键盘阅读。',
};
