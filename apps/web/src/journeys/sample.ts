import { stringify } from 'yaml';
import type { Journey } from '@openkylin/contracts';

export function controlledJourney(journey: Journey) {
  return stringify({
    schemaVersion: '1.0.0',
    meta: { id: journey.slug, name: journey.name, persona: journey.persona, readOnly: true },
    allowedSites: ['fixture-home', 'fixture-docs'],
    steps: [
      { id: 'open-home', name: '打开社区首页', action: 'goto', siteId: 'fixture-home', path: '/' },
      { id: 'find-docs', name: '检查安装指南入口', action: 'assertVisible', siteId: 'fixture-home',
        locator: { role: 'link', name: '阅读安装指南', exact: true } },
      { id: 'open-docs', name: '跨站进入文档', action: 'clickNavigation', siteId: 'fixture-home', destinationSiteId: 'fixture-docs',
        locator: { role: 'link', name: '阅读安装指南', exact: true }, expectedPathPrefix: '/guide' },
      { id: 'check-title', name: '检查文档标题', action: 'assertText', siteId: 'fixture-docs',
        locator: { role: 'heading', name: '安装指南', exact: true }, expectedText: '安装指南', match: 'equals' },
      { id: 'check-url', name: '核查文档路径', action: 'assertUrl', siteId: 'fixture-docs', expectedPathPrefix: '/guide' },
    ],
  });
}
