import { createHash } from 'node:crypto';
import axe from 'axe-core';
import type { Page } from 'playwright';
import type { CompiledPlan, Finding, RuleResult } from '@openkylin/contracts';
import { isReadabilityWarning } from '@openkylin/contracts';

// Basic public readability profile. All findings remain visible; only critical,
// unnamed interactive controls raise the default quality warning.
export const accessibilityPolicy = 'readability-v3';
export function accessibilityResult(findings: Finding[]): RuleResult {
  return { rule: 'A11Y', status: findings.some(isReadabilityWarning) ? 'WARN' : 'PASS', findings };
}

// Reviewed against the public login page on 2026-12-08. An ID or arbitrary image
// alone is insufficient: only these visible, decoded logos qualify as advisory.
const loginIcons = {
  '#gitee': { label: 'Gitee', className: 'button-gitee', sha256: 'f20c749040138b273cf273a0f0e322b40d40441a07293d0db906e5150b4c1539' },
  '#atomgit': { label: 'AtomGit', className: 'button-atomgit', sha256: '6f8bc08515eed10212146cca348ecc304785add406d54590a82f068503d408d5' },
} as const;
type Policy = CompiledPlan['executionOptions']['accessibilityPolicy'];
const inspectTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

export async function auditAccessibility(page: Page, policy: Policy = 'readability-v1'): Promise<RuleResult> {
  const captured = await page.evaluate(async ({ source, tags, icons, reviewIcons, reviewFilters }) => {
    const installAxe = new Function(source + '\nreturn window.axe;');
    const engine = installAxe() as typeof axe;
    const result = await engine.run({ exclude: [['[data-private]'], ['[data-sensitive]']] },
      { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'], iframes: false });
    // Keep individual unnamed buttons: a recognised icon must not hide an
    // unrelated unnamed control grouped under the same axe violation.
    const findings = result.violations.slice(0, 15).flatMap(({ id, help, impact, nodes }) =>
      (['button-name', 'label'].includes(id) ? nodes : nodes.slice(0, 1)).map(node => ({
        code: id, message: help, level: impact ?? undefined, target: node.target.flat().join(' ').slice(0, 160),
      })));
    const reviews: { target: string; source: string }[] = [];
    const controls: { target: string; label: '活动年份筛选' | '活动类型筛选' }[] = [];
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
      for (let parent: Element | null = element; parent; parent = parent.parentElement)
        if (Number(getComputedStyle(parent).opacity) === 0) return false;
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility === 'visible' &&
        !element.closest('[hidden],[aria-hidden="true"]');
    };
    if (reviewIcons && location.origin === 'https://id.openkylin.top' && location.pathname === '/login') {
      for (const [target, icon] of Object.entries(icons)) {
        if (!findings.some(f => f.code === 'button-name' && f.target === target)) continue;
        const button = document.querySelector(target), image = button?.querySelector('img');
        if (!(button instanceof HTMLButtonElement) || !button.classList.contains(icon.className) ||
          !(image instanceof HTMLImageElement) || !image.complete || !image.naturalWidth || !image.naturalHeight) continue;
        const imageSource = image.currentSrc;
        if (visible(button) && visible(image) && imageSource.length <= 32768 && /^data:image\/png;base64,/.test(imageSource))
          reviews.push({ target, source: imageSource });
      }
    }
    // Element Plus uses an unnamed internal input alongside the visible year /
    // activity-type text. Only these reviewed, non-editable calendar selectors
    // are advisory; an unnamed editable field must still warn.
    if (reviewFilters && location.origin === 'https://www.openkylin.top' && location.pathname === '/dynamic/schedules.html') {
      for (const finding of findings.filter(f => f.code === 'label')) {
        let input: Element | null = null;
        try { input = document.querySelector(finding.target); } catch { continue; }
        if (!(input instanceof HTMLInputElement) || !input.readOnly || input.type !== 'text' ||
          input.getAttribute('role') !== 'combobox' || !input.classList.contains('el-select__input') ||
          !input.closest('.el-select__input-wrapper.is-hidden')) continue;
        const select = input.closest('.schedule_search .schedule_select');
        const caption = select?.querySelector('.el-select__placeholder');
        const text = caption?.textContent?.trim();
        if (!caption || !visible(caption) || !select || !visible(select)) continue;
        if (/^20\d{2}$/.test(text ?? '')) controls.push({ target: finding.target, label: '活动年份筛选' });
        else if (text === '请选择活动类型') controls.push({ target: finding.target, label: '活动类型筛选' });
      }
    }
    return { findings, reviews, controls };
  }, { source: axe.source, tags: inspectTags, icons: loginIcons, reviewIcons: policy === 'readability-v2' || policy === 'readability-v3', reviewFilters: policy === 'readability-v3' });
  const findings: Finding[] = captured.findings.map(finding => {
    const control = captured.controls.find(r => r.target === finding.target);
    if (finding.code === 'label' && control) return { ...finding, controlReview: { policy: 'readability-v3', label: control.label } };
    const icon = loginIcons[finding.target as keyof typeof loginIcons];
    const review = captured.reviews.find(r => r.target === finding.target);
    if (finding.code !== 'button-name' || !icon || !review) return finding;
    const imageSha256 = createHash('sha256').update(Buffer.from(review.source.split(',')[1]!, 'base64')).digest('hex');
    return imageSha256 === icon.sha256
      ? { ...finding, iconReview: { policy: 'readability-v2', label: icon.label, imageSha256 } } : finding;
  });
  return accessibilityResult(findings);
}
