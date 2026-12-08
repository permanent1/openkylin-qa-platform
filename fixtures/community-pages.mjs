export function communityPages(homeOrigin, docsOrigin, renderPage) {
  const home = [
    ['/community', renderPage('社区基础设施演练', 'openKylin 社区基础设施演练', `
      <p>从社区公共入口访问文档、下载和协作服务。</p>
      <ul aria-label="社区服务">
        <li><a href="${docsOrigin}/docs">文档中心</a></li>
        <li><a href="/downloads">系统下载</a></li>
        <li><a href="${docsOrigin}/sig">SIG 列表</a></li>
        <li><a href="${docsOrigin}/forum">社区论坛</a></li>
        <li><a href="${docsOrigin}/cla">社区 CLA</a></li>
        <li><a href="${docsOrigin}/feedback">社区反馈</a></li>
        <li><a href="/enterprise">企业成员服务</a></li>
        <li><a href="/campus">高校开源频道</a></li>
      </ul>`)],
    ['/downloads', renderPage('系统下载', '系统下载中心', `
      <p id="version-current">演练稳定版和长期维护版均有发布说明。</p>
      <p><a href="/downloads/architectures">更多架构版本</a></p>`)],
    ['/downloads/architectures', renderPage('架构版本', '架构版本列表', `
      <ul aria-label="系统架构"><li>x86_64</li><li>ARM64</li><li>RISC-V64</li></ul>
      <p><a href="${docsOrigin}/mirrors">镜像站点推荐</a></p>`)],
    ['/identity', renderPage('身份入口', '统一身份服务', `
      <p id="identity-policy">本页是身份服务公开说明。联系所在社区管理员了解账号服务。</p>`)],
    ['/enterprise', renderPage('企业成员服务', '企业成员服务', `
      <p>查看设备和软件在测试发行版中的适配信息。</p>
      <p><a href="${docsOrigin}/ecosystem/compatibility">生态适配清单</a></p>`)],
    ['/campus', renderPage('高校开源频道', '高校开源频道', `
      <p>浏览高校社团的公开学习资料和实践路径。</p>
      <p><a href="${docsOrigin}/docs/campus">课程与实验资料</a></p>`)],
  ];
  const docs = [
    ['/docs', renderPage('文档中心', '社区文档中心', '<p><a href="/docs/install">安装文档</a></p>')],
    ['/docs/install', renderPage('安装文档', '安装文档', `
      <article><h2 id="install-topic">安装前准备</h2><p>确认设备架构及最低硬件需求。</p></article>`)],
    ['/mirrors', renderPage('镜像信息', '镜像站点与校验', `
      <p id="mirror-index">镜像文件名、架构及校验和用于核对下载内容。</p>`)],
    ['/sig', renderPage('SIG 列表', '社区兴趣小组', `
      <ul aria-label="公开 SIG"><li><a href="/sig/docs">文档 SIG</a></li><li>桌面 SIG</li></ul>`)],
    ['/sig/docs', renderPage('文档 SIG', '文档 SIG', `
      <p id="sig-description">协调社区文档维护和内容审阅。</p><p><a href="/docs">SIG 贡献指南</a></p>`)],
    ['/forum', renderPage('论坛', '社区论坛', `
      <ul aria-label="公开版块"><li><a href="/forum/topic">论坛入门须知</a></li><li>技术交流</li></ul>`)],
    ['/forum/topic', renderPage('论坛入门须知', '论坛入门须知', `
      <article id="forum-content"><p>论坛公开版块提供帮助与交流资料。</p></article>
      <p><a href="/forum">返回论坛版块</a></p>`)],
    ['/cla', renderPage('社区 CLA', '社区贡献者许可协议', `
      <p id="cla-agreement">贡献者许可协议适用于社区中的个人或组织贡献。</p>
      <p><a href="/cla/guide">协议阅读指引</a></p>`)],
    ['/cla/guide', renderPage('CLA 阅读指引', '协议阅读指引', `
      <p>了解个人协议与组织协议的适用范围。</p>
      <p><a href="${homeOrigin}/identity">统一身份入口</a></p>`)],
    ['/feedback', renderPage('反馈与建议', '反馈与建议', `
      <p id="feedback-description">本板块介绍反馈流程、建议分类与帮助渠道。</p>
      <p><a href="/feedback/guide">反馈使用说明</a></p>`)],
    ['/feedback/guide', renderPage('反馈使用说明', '反馈使用说明', `
      <p>反馈类别包含常见问题与社区建议。</p><p><a href="/docs">常见问题</a></p>`)],
    ['/ecosystem/compatibility', renderPage('生态适配清单', '生态适配清单', `
      <p id="compatibility-fields">适配信息包括设备、架构和对应版本。</p>
      <p><a href="${homeOrigin}/downloads">下载适配版本</a></p>`)],
    ['/docs/campus', renderPage('高校课程资料', '课程与实验资料', `
      <p id="campus-course-outline">课程涵盖系统入门、开源实践和实验环境。</p>
      <p><a href="/forum">社团交流入口</a></p>`)],
  ];
  return { home, docs };
}
