import { safeJourneyPath } from './journeys.js';
export const publicCommunityEnvironment = 'community-public';
export const publicCommunityEnvironments = ['community-public', 'community-ci'] as const;
export const isPublicCommunityEnvironment = (slug: string) => (publicCommunityEnvironments as readonly string[]).includes(slug);
export const publicCommunitySites = {
  'public-home': {
    name: 'openKylin 官网', facility: '官网',
    origin: 'https://www.openkylin.top', paths: ['/index-cn.html', '/home_content/index-cn.html', '/downloads/os-cn.html',
      '/downloads/mirrors-cn.html', '/sig/siglist-cn.html', '/sig/application-cn.html', '/'],
  },
  'public-docs': { name: 'openKylin文档平台', facility: '文档', origin: 'https://docs.openkylin.top', paths: ['/zh/home'] },
  'public-forum': { name: 'openKylin社区论坛', facility: '论坛', origin: 'https://bbs.openkylin.top',
    paths: ['/', '/categories', '/c/61-category/61', '/c/69-category/69', '/t/topic/170980',
      '/t/topic/170980/1', '/t/topic/170980/2', '/t/topic/170980/3'] },
  'public-cla': { name: '开放麒麟CLA签署系统', facility: 'CLA', origin: 'https://cla.openkylin.top', paths: ['/'] },
  'public-identity': { name: 'openKylin统一用户中心', facility: '统一身份', origin: 'https://id.openkylin.top', paths: ['/personal-center', '/login'] },
  'public-sig': { name: 'SIG 申请', facility: 'SIG', origin: 'https://www.openkylin.top',
    paths: ['/sig/application-cn.html', '/sig/siglist-cn.html'] },
  'public-events': { name: '社区日程', facility: '活动', origin: 'https://www.openkylin.top', paths: ['/dynamic/schedules.html'] },
  'public-build': { name: '开发者资源（软件包编译平台入口）', facility: '构建', origin: 'https://www.openkylin.top', paths: ['/developers/index-cn.html'] },
  'public-ecosystem': { name: '兼容适配', facility: '生态', origin: 'https://www.openkylin.top', paths: ['/support/'] },
  'public-mirrors': { name: '系统下载（含镜像服务）', facility: '下载', origin: 'https://www.openkylin.top',
    paths: ['/downloads/index-cn.html', '/downloads/os-cn.html', '/downloads/mirrors-cn.html'] },
} as const;

export function publicCommunityPaths(slug: string, origin: string, configuredPaths?: readonly string[]): readonly string[] {
  if (!Object.hasOwn(publicCommunitySites, slug)) return [];
  const site = publicCommunitySites[slug as keyof typeof publicCommunitySites];
  return site.origin === origin ? (configuredPaths ?? site.paths).filter(safeJourneyPath) : [];
}
