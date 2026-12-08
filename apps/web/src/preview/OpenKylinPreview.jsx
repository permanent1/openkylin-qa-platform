import React, { useState, useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { CronExpressionParser } from 'cron-parser';
import { DEFAULT_GATE_RULES, EnvironmentSettings, GateWorkspace, MembersPanel } from './PreviewAdministration';
import { DomSnapshot, TraceActions } from './PreviewArtifacts';
import { JourneyPageControls, PageControls, useJourneyPagination } from '../journeys/JourneyPagination';
import { useTaskPagination } from '../journeys/TaskPagination';
import JourneyCreationPage from '../journeys/JourneyCreationPage';
import { previewJourneySource, readJourneyForm } from '../journeys/creationSource';
import { ApiFailure, appBase } from '../catalog/client';
import { notify } from '../catalog/notifications';
import { Metrics, SiteMatrix } from '../quality/DashboardPanels';
import { PREVIEW_DEFAULTS, parseHttpUrl, parseJourneyDsl } from './preview-dsl';
import {
  LayoutDashboard,
  GitBranch,
  PlayCircle,
  FileSearch,
  ShieldCheck,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Plus,
  RefreshCw,
  Download,
  Search,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  LogOut,
  Clock,
  Globe,
  Monitor,
  Smartphone,
  Laptop,
  Play,
  GitCompare,
  Copy,
  Check,
  Sliders,
  Terminal,
  Eye,
  EyeOff,
  ExternalLink,
  Activity,
  Cpu,
  Code2,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Edit3,
  Key,
  Webhook,
  CalendarClock,
  Filter,
  ArrowRight,
  Sparkles,
  FileText,
  FileJson,
  Menu
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';

// ============================================================================
// 初始静态数据与领域模型 (openKylin 社区基础设施测试领域)
// ============================================================================

const INITIAL_SITES = [
  {
    id: 'site-www',
    name: '社区官网',
    code: 'official-web',
    domain: 'www.openkylin.top',
    stagingDomain: 'staging.openkylin.top',
    ciDomain: 'pr-412.preview.openkylin.top',
    healthPath: '/api/health',
    slaMs: 800,
    latencyMs: 214,
    status: 'healthy',
    passNodes: 11,
    totalNodes: 11,
    journeysCount: 5,
    owner: '基础设施 SIG'
  },
  {
    id: 'site-docs',
    name: '文档平台',
    code: 'docs-hub',
    domain: 'docs.openkylin.top',
    stagingDomain: 'docs-stg.openkylin.top',
    ciDomain: 'docs-pr412.openkylin.top',
    healthPath: '/zh/healthz',
    slaMs: 1000,
    latencyMs: 318,
    status: 'error',
    passNodes: 6,
    totalNodes: 7,
    journeysCount: 4,
    owner: '文档 SIG'
  },
  {
    id: 'site-forum',
    name: '社区论坛',
    code: 'discourse-forum',
    domain: 'bbs.openkylin.top',
    stagingDomain: 'forum-stg.openkylin.top',
    ciDomain: 'forum-pr412.openkylin.top',
    healthPath: '/srv/status',
    slaMs: 1200,
    latencyMs: 462,
    status: 'healthy',
    passNodes: 6,
    totalNodes: 6,
    journeysCount: 3,
    owner: '社区运营组'
  },
  {
    id: 'site-id',
    name: '统一身份 (SSO)',
    code: 'unified-id',
    domain: 'id.openkylin.top',
    stagingDomain: 'id-stg.openkylin.top',
    ciDomain: 'id-pr412.openkylin.top',
    healthPath: '/oauth2/jwks',
    slaMs: 600,
    latencyMs: 175,
    status: 'healthy',
    passNodes: 5,
    totalNodes: 5,
    journeysCount: 2,
    owner: '安全与认证 SIG'
  },
  {
    id: 'site-cla',
    name: 'CLA 签署平台',
    code: 'cla-portal',
    domain: 'cla.openkylin.top',
    stagingDomain: 'cla-stg.openkylin.top',
    ciDomain: 'cla-pr412.openkylin.top',
    healthPath: '/api/v1/ping',
    slaMs: 900,
    latencyMs: 389,
    status: 'warning',
    passNodes: 3,
    totalNodes: 4,
    journeysCount: 1,
    owner: '法务与合规组'
  },
  {
    id: 'site-sig',
    name: 'SIG 管理平台',
    code: 'sig-center',
    domain: 'www.openkylin.top',
    stagingDomain: 'sig-stg.openkylin.top',
    ciDomain: 'sig-pr412.openkylin.top',
    healthPath: '/sig/application-cn.html',
    slaMs: 1000,
    latencyMs: 294,
    status: 'healthy',
    passNodes: 4,
    totalNodes: 4,
    journeysCount: 2,
    owner: 'TC 委员会'
  },
  {
    id: 'site-download',
    name: '镜像服务',
    code: 'mirror-download',
    domain: 'www.openkylin.top',
    stagingDomain: 'dl-stg.openkylin.top',
    ciDomain: 'dl-pr412.openkylin.top',
    healthPath: '/downloads/index-cn.html',
    slaMs: 1500,
    latencyMs: 520,
    status: 'healthy',
    passNodes: 5,
    totalNodes: 5,
    journeysCount: 2,
    owner: '构建与镜像 SIG'
  },
  ...[
    ['events', '活动平台', '/dynamic/schedules.html', '社区运营组'],
    ['build', '开发者构建平台', '/developers/index-cn.html', '构建 SIG'],
    ['ecosystem', '软件生态平台', '/support/', '生态适配组'],
  ].map(([key, name, healthPath, owner]) => ({
    id: 'site-' + key, name, code: key, domain: 'www.openkylin.top',
    stagingDomain: key + '-stg.openkylin.top', ciDomain: key + '-pr412.openkylin.top',
    healthPath, owner, slaMs: 1500, latencyMs: 260, status: 'healthy',
    passNodes: 4, totalNodes: 4, journeysCount: 1,
  }))
];

const JOURNEY_PERSONAS = ['社区小白', '社区爱好者', '开发者', '企业成员', '高校成员'];

const INITIAL_JOURNEYS = [
  {
    id: 'JRN-001',
    name: '新手入门与系统镜像下载路径',
    persona: '社区小白',
    status: 'passed',
    lastRunAt: '10 分钟前',
    avgDuration: '3.82s',
    passRate: 99.2,
    sites: ['官网', '下载中心', '文档平台'],
    currentVersion: 'v2.3.0',
    versions: {
      'v2.3.0': {
        updatedAt: '2026-11-20 14:20',
        author: '张明 (QA)',
        yaml: `version: "2.3.0"
meta:
  id: JRN-001
  name: 新手入门与系统镜像下载路径
  persona: 社区小白
  readOnly: true
  tags: [core, release-gate, download]
runtime:
  browsers: [chromium, firefox, webkit]
  viewports: ["1440x900", "390x844"]
  concurrency: 4
  rateLimit: 6 # req/s
  defaultTimeout: 20000
  defaultRetry: 2
steps:
  - id: step-01
    name: 访问 openKylin 社区官网首页
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/"
    assert:
      - status: 200
      - visible: "nav.ok-header-main"
    checks: [links, dom, a11y]
  - id: step-02
    name: 点击顶部「下载」导航跨站跳转
    site: openkylin.top -> download.openkylin.top
    action: click
    selector: 'a[data-track="nav-download"]'
    waitForUrl: "**/download.openkylin.top/**"
    timeout: 15000
  - id: step-03
    name: 切换架构标签页 (x86_64 / ARM64 / RISC-V)
    site: download.openkylin.top
    action: click
    selector: '[data-arch="RISC-V"]'
    assert:
      - countGt: { selector: ".iso-card", value: 1 }
    checks: [dom, visual]
  - id: step-04
    name: 校验最新 LTS 镜像 SHA256 与镜像源链接
    site: download.openkylin.top
    action: verifyLinks
    selector: ".mirror-list a[href$='.iso']"
    mode: HEAD
    retry: 2
    checks: [links]
  - id: step-05
    name: 跳转至安装指南与镜像校验文档
    site: download.openkylin.top -> docs.openkylin.top
    action: click
    selector: 'a:has-text("安装与校验指南")'
    waitForUrl: "**/docs.openkylin.top/zh/install/**"
    checks: [links, a11y]
  - id: step-06
    name: 验证文档目录树与代码块渲染
    site: docs.openkylin.top
    action: assertDom
    selector: "article.markdown-body pre code"
    assert:
      - textContains: "sha256sum"
  - id: step-07
    name: 移动端视口下载按钮视觉基线比对
    site: download.openkylin.top
    action: snapshot
    visualThreshold: 0.01
    checks: [visual, a11y]`
      },
      'v2.2.1': {
        updatedAt: '2026-11-12 09:45',
        author: '康艳红',
        yaml: `version: "2.2.1"
meta:
  id: JRN-001
  name: 新手入门与系统镜像下载路径
  persona: 社区小白
  readOnly: true
runtime:
  browsers: [chromium, firefox]
  viewports: ["1440x900"]
  concurrency: 2
  rateLimit: 4
  defaultTimeout: 15000
  defaultRetry: 1
steps:
  - id: step-01
    name: 访问 openKylin 社区官网首页
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/"
    checks: [links, dom]
  - id: step-02
    name: 点击顶部「下载」导航跨站跳转
    site: openkylin.top -> download.openkylin.top
    action: click
    selector: 'a[data-track="nav-download"]'
  - id: step-03
    name: 校验最新 LTS 镜像链接
    site: download.openkylin.top
    action: verifyLinks
    selector: ".mirror-list a"
    mode: HEAD`
      },
      'v2.1.0': {
        updatedAt: '2026-10-28 17:10',
        author: '李思远',
        yaml: `version: "2.1.0"
meta:
  id: JRN-001
  name: 镜像下载冒烟路径 (早期基线)
  persona: 社区小白
runtime:
  browsers: [chromium]
  viewports: ["1440x900"]
steps:
  - id: step-01
    name: 打开下载中心首页
    site: download.openkylin.top
    action: goto
    target: "https://download.openkylin.top/"`
      }
    },
    steps: [
      { id: 'step-01', name: '访问 openKylin 社区官网首页', site: 'openkylin.top', action: 'GOTO', checks: ['链接', 'DOM', 'A11y'], retry: 2, timeout: '20s', yamlLine: 16 },
      { id: 'step-02', name: '点击「下载」导航跨站跳转', site: 'openkylin.top → download', action: 'CLICK / 跨站', checks: ['路由'], retry: 2, timeout: '15s', yamlLine: 24 },
      { id: 'step-03', name: '切换 x86_64 / ARM64 / RISC-V 架构标签', site: 'download.openkylin.top', action: 'CLICK', checks: ['DOM', '视觉'], retry: 1, timeout: '15s', yamlLine: 30 },
      { id: 'step-04', name: '校验最新 LTS 镜像 SHA256 与镜像源 HEAD 状态', site: 'download.openkylin.top', action: 'VERIFY_LINKS', checks: ['死链'], retry: 2, timeout: '20s', yamlLine: 37 },
      { id: 'step-05', name: '跨站跳转至安装指南与校验文档', site: 'download → docs', action: 'CLICK / 跨站', checks: ['链接', 'A11y'], retry: 2, timeout: '20s', yamlLine: 44 },
      { id: 'step-06', name: '验证文档目录树与 sha256sum 代码块', site: 'docs.openkylin.top', action: 'ASSERT_DOM', checks: ['DOM'], retry: 1, timeout: '15s', yamlLine: 51 },
      { id: 'step-07', name: '下载卡片视觉回归基线快照', site: 'download.openkylin.top', action: 'SNAPSHOT', checks: ['视觉', 'A11y'], retry: 1, timeout: '20s', yamlLine: 57 }
    ]
  },
  {
    id: 'JRN-002',
    name: '开发者贡献与 CLA/SIG 协作链路',
    persona: '开发者',
    status: 'warning',
    lastRunAt: '24 分钟前',
    avgDuration: '5.41s',
    passRate: 91.5,
    sites: ['官网', '统一身份', 'CLA签署', 'SIG管理'],
    currentVersion: 'v2.3.0',
    versions: {
      'v2.3.0': {
        updatedAt: '2026-11-21 11:05',
        author: '张明 (QA)',
        yaml: `version: "2.3.0"
meta:
  id: JRN-002
  name: 开发者贡献与 CLA/SIG 协作链路
  persona: 开发者
  readOnly: true
  tags: [ci-gate, developer, cross-domain]
runtime:
  browsers: [chromium, firefox, webkit]
  viewports: ["1440x900", "1280x800"]
  concurrency: 4
  rateLimit: 5
  defaultTimeout: 25000
  defaultRetry: 2
steps:
  - id: step-01
    name: 进入官网开发者贡献指南入口
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/community/contribute"
    checks: [links, dom]
  - id: step-02
    name: 触发统一身份 OAuth2 登录态校验 (只读探测)
    site: openkylin.top -> id.openkylin.top
    action: click
    selector: 'a[href*="id.openkylin.top/oauth2"]'
    waitForUrl: "**/id.openkylin.top/**"
    assert:
      - visible: "#login-form-container"
    checks: [dom, a11y]
  - id: step-03
    name: 跨站进入 CLA 贡献者协议签署门户
    site: cla.openkylin.top
    action: goto
    target: "https://cla.openkylin.top/sign/individual"
    assert:
      - visible: ".cla-agreement-viewer"
    checks: [dom, a11y, visual]
  - id: step-04
    name: 校验 CLA 协议条款 DOM 与签署按钮视觉基线
    site: cla.openkylin.top
    action: snapshot
    selector: ".cla-action-footer"
    visualThreshold: 0.01
    checks: [visual, a11y]
  - id: step-05
    name: 跨站进入 SIG 管理中心列表页
    site: cla.openkylin.top -> sig.openkylin.top
    action: goto
    target: "https://sig.openkylin.top/list"
    checks: [links, dom]
  - id: step-06
    name: 检索 Kernel SIG 并校验 Maintainer 卡片结构
    site: sig.openkylin.top
    action: fillAndSearch
    selector: 'input[placeholder="搜索 SIG 名称"]'
    value: "Kernel"
    assert:
      - textContains: "Kernel SIG"
    checks: [dom]
  - id: step-07
    name: 检查 SIG Gitee 仓库外链可用性
    site: sig.openkylin.top
    action: verifyLinks
    selector: ".sig-repo-links a"
    checks: [links]
  - id: step-08
    name: 验证跨站面包屑返回与网络无 5xx 错误
    site: sig.openkylin.top
    action: assertNetwork
    noStatusGte: 500`
      },
      'v2.2.1': {
        updatedAt: '2026-11-10 16:30',
        author: '张明 (QA)',
        yaml: `version: "2.2.1"
meta:
  id: JRN-002
  name: 开发者贡献与 CLA/SIG 协作链路
  persona: 开发者
  readOnly: true
runtime:
  browsers: [chromium, firefox]
  viewports: ["1440x900"]
steps:
  - id: step-01
    name: 进入官网开发者贡献指南入口
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/community/contribute"
  - id: step-02
    name: 跨站进入 CLA 贡献者协议签署门户
    site: cla.openkylin.top
    action: goto
    target: "https://cla.openkylin.top/sign/individual"
    checks: [dom, visual]
  - id: step-03
    name: 进入 SIG 列表页
    site: sig.openkylin.top
    action: goto
    target: "https://sig.openkylin.top/list"`
      },
      'v2.1.0': {
        updatedAt: '2026-10-20 10:00',
        author: '康艳红',
        yaml: `version: "2.1.0"
meta:
  id: JRN-002
  name: CLA/SIG 基础连通性检查
  persona: 开发者
steps:
  - id: step-01
    name: 打开 CLA 首页
    site: cla.openkylin.top
    action: goto
    target: "https://cla.openkylin.top/"`
      }
    },
    steps: [
      { id: 'step-01', name: '进入官网开发者贡献指南入口', site: 'openkylin.top', action: 'GOTO', checks: ['链接', 'DOM'], retry: 2, timeout: '20s', yamlLine: 16 },
      { id: 'step-02', name: '统一身份 OAuth2 登录页只读探测', site: 'openkylin → id', action: 'CLICK / 跨站', checks: ['DOM', 'A11y'], retry: 2, timeout: '25s', yamlLine: 22 },
      { id: 'step-03', name: '跨站进入 CLA 贡献者协议签署门户', site: 'cla.openkylin.top', action: 'GOTO', checks: ['DOM', 'A11y', '视觉'], retry: 2, timeout: '25s', yamlLine: 31 },
      { id: 'step-04', name: 'CLA 签署按钮视觉回归基线比对', site: 'cla.openkylin.top', action: 'SNAPSHOT', checks: ['视觉', 'A11y'], retry: 1, timeout: '20s', yamlLine: 39 },
      { id: 'step-05', name: '跨站进入 SIG 管理中心列表页', site: 'cla → sig', action: 'GOTO / 跨站', checks: ['链接', 'DOM'], retry: 2, timeout: '20s', yamlLine: 46 },
      { id: 'step-06', name: '检索 Kernel SIG 校验 Maintainer 卡片', site: 'sig.openkylin.top', action: 'SEARCH', checks: ['DOM'], retry: 1, timeout: '15s', yamlLine: 52 },
      { id: 'step-07', name: '检查 SIG Gitee 仓库外链可用性', site: 'sig.openkylin.top', action: 'VERIFY_LINKS', checks: ['死链'], retry: 2, timeout: '25s', yamlLine: 60 },
      { id: 'step-08', name: '断言跨站网络请求无 5xx 异常', site: 'sig.openkylin.top', action: 'ASSERT_NET', checks: ['网络'], retry: 1, timeout: '15s', yamlLine: 66 }
    ]
  },
  {
    id: 'JRN-003',
    name: '社区论坛检索与知识学习路径',
    persona: '社区爱好者',
    status: 'failed',
    lastRunAt: '42 分钟前',
    avgDuration: '4.65s',
    passRate: 86.4,
    sites: ['官网', '社区论坛', '文档平台'],
    currentVersion: 'v2.3.0',
    versions: {
      'v2.3.0': {
        updatedAt: '2026-11-19 19:15',
        author: '李思远',
        yaml: `version: "2.3.0"
meta:
  id: JRN-003
  name: 社区论坛检索与知识学习路径
  persona: 社区爱好者
  readOnly: true
runtime:
  browsers: [chromium, webkit]
  viewports: ["1440x900", "390x844"]
  concurrency: 3
  rateLimit: 5
steps:
  - id: step-01
    name: 从官网导航进入 openKylin 社区论坛
    site: openkylin.top -> forum.openkylin.top
    action: goto
    target: "https://forum.openkylin.top/"
    checks: [dom, links]
  - id: step-02
    name: 执行站内关键词搜索「UKUI 桌面美化」
    site: forum.openkylin.top
    action: fillAndEnter
    selector: 'input#search-term'
    value: "UKUI 桌面"
    checks: [dom]
  - id: step-03
    name: 打开置顶精华帖并校验图片资源加载
    site: forum.openkylin.top
    action: click
    selector: '.topic-list-item:first-child a.title'
    checks: [links, visual]
  - id: step-04
    name: 点击帖子内引用链接跳转文档平台
    site: forum.openkylin.top -> docs.openkylin.top
    action: click
    selector: 'a[href*="docs.openkylin.top"]'
    checks: [links, dom]
  - id: step-05
    name: 扫描文档页侧边栏与正文死链
    site: docs.openkylin.top
    action: verifyLinks
    selector: "main a[href]"
    checks: [links, a11y]
  - id: step-06
    name: 检查移动端阅读排版无障碍对比度
    site: docs.openkylin.top
    action: auditA11y
    standard: "WCAG21AA"
    checks: [a11y]`
      },
      'v2.2.1': {
        updatedAt: '2026-11-05 15:00',
        author: '李思远',
        yaml: `version: "2.2.1"
meta:
  id: JRN-003
  name: 社区论坛检索与知识学习路径
  persona: 社区爱好者
steps:
  - id: step-01
    name: 进入社区论坛首页
    site: forum.openkylin.top
    action: goto
    target: "https://forum.openkylin.top/"`
      },
      'v2.1.0': {
        updatedAt: '2026-10-15 11:20',
        author: '张明 (QA)',
        yaml: `version: "2.1.0"
meta:
  id: JRN-003
  name: 论坛基础巡检
  persona: 社区爱好者
steps:
  - id: step-01
    name: 论坛首页状态码检查
    site: forum.openkylin.top
    action: goto
    target: "https://forum.openkylin.top/"`
      }
    },
    steps: [
      { id: 'step-01', name: '从官网导航进入 openKylin 社区论坛', site: 'openkylin → forum', action: 'GOTO / 跨站', checks: ['DOM', '链接'], retry: 2, timeout: '20s', yamlLine: 13 },
      { id: 'step-02', name: '站内搜索「UKUI 桌面美化」校验结果列表', site: 'forum.openkylin.top', action: 'SEARCH', checks: ['DOM'], retry: 1, timeout: '15s', yamlLine: 19 },
      { id: 'step-03', name: '打开置顶精华帖校验图片与代码块', site: 'forum.openkylin.top', action: 'CLICK', checks: ['链接', '视觉'], retry: 2, timeout: '20s', yamlLine: 25 },
      { id: 'step-04', name: '点击帖子引用链接跨站跳转文档平台', site: 'forum → docs', action: 'CLICK / 跨站', checks: ['链接', 'DOM'], retry: 2, timeout: '20s', yamlLine: 31 },
      { id: 'step-05', name: '全量扫描文档页侧边栏与正文死链', site: 'docs.openkylin.top', action: 'VERIFY_LINKS', checks: ['死链', 'A11y'], retry: 2, timeout: '30s', yamlLine: 37 },
      { id: 'step-06', name: '移动端文档阅读排版 WCAG2.1 对比度审计', site: 'docs.openkylin.top', action: 'AUDIT_A11Y', checks: ['A11y'], retry: 1, timeout: '15s', yamlLine: 43 }
    ]
  },
  {
    id: 'JRN-004',
    name: '企业会员服务与生态适配查询',
    persona: '企业成员',
    status: 'passed',
    lastRunAt: '1 小时前',
    avgDuration: '3.45s',
    passRate: 98.8,
    sites: ['官网', '生态兼容页', '下载中心'],
    currentVersion: 'v2.3.0',
    versions: {
      'v2.3.0': {
        updatedAt: '2026-11-18 10:12',
        author: '王雪',
        yaml: `version: "2.3.0"
meta:
  id: JRN-004
  name: 企业会员服务与生态适配查询
  persona: 企业成员
  readOnly: true
runtime:
  browsers: [chromium, firefox]
  viewports: ["1440x900"]
  concurrency: 3
  rateLimit: 6
steps:
  - id: step-01
    name: 访问官网企业会员与生态合作专区
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/enterprise"
    checks: [dom, visual]
  - id: step-02
    name: 打开软硬件兼容性适配清单
    site: openkylin.top
    action: click
    selector: 'a[href*="/compatibility"]'
    checks: [dom, links]
  - id: step-03
    name: 筛选 ARM64 / 飞腾 / 鲲鹏 硬件兼容列表
    site: openkylin.top
    action: filter
    selector: 'select[name="cpu-arch"]'
    value: "ARM64"
    checks: [dom]
  - id: step-04
    name: 校验企业版适配证书预览弹窗与下载链接
    site: openkylin.top
    action: verifyLinks
    selector: ".cert-download-btn"
    checks: [links, a11y]
  - id: step-05
    name: 跳转至企业级镜像下载与校验说明页
    site: openkylin.top -> download.openkylin.top
    action: click
    selector: 'a[data-track="enterprise-iso"]'
    checks: [links, visual]`
      },
      'v2.2.1': {
        updatedAt: '2026-11-01 09:00',
        author: '王雪',
        yaml: `version: "2.2.1"
meta:
  id: JRN-004
  name: 企业会员服务与生态适配查询
  persona: 企业成员
steps:
  - id: step-01
    name: 访问企业专区
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/enterprise"`
      },
      'v2.1.0': {
        updatedAt: '2026-10-12 14:00',
        author: '王雪',
        yaml: `version: "2.1.0"
meta:
  id: JRN-004
  name: 生态适配查询初版
  persona: 企业成员
steps:
  - id: step-01
    name: 打开兼容列表
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/compatibility"`
      }
    },
    steps: [
      { id: 'step-01', name: '访问官网企业会员与生态合作专区', site: 'openkylin.top', action: 'GOTO', checks: ['DOM', '视觉'], retry: 2, timeout: '20s', yamlLine: 12 },
      { id: 'step-02', name: '打开软硬件兼容性适配清单', site: 'openkylin.top', action: 'CLICK', checks: ['DOM', '链接'], retry: 2, timeout: '15s', yamlLine: 18 },
      { id: 'step-03', name: '筛选 ARM64 处理器兼容认证列表', site: 'openkylin.top', action: 'FILTER', checks: ['DOM'], retry: 1, timeout: '15s', yamlLine: 24 },
      { id: 'step-04', name: '校验适配证书下载链接与无障碍属性', site: 'openkylin.top', action: 'VERIFY_LINKS', checks: ['死链', 'A11y'], retry: 2, timeout: '20s', yamlLine: 31 },
      { id: 'step-05', name: '跨站跳转企业镜像下载校验页', site: 'openkylin → download', action: 'CLICK / 跨站', checks: ['链接', '视觉'], retry: 2, timeout: '20s', yamlLine: 37 }
    ]
  },
  {
    id: 'JRN-005',
    name: '高校开源社团与课程资源获取',
    persona: '高校成员',
    status: 'passed',
    lastRunAt: '2 小时前',
    avgDuration: '4.12s',
    passRate: 97.4,
    sites: ['官网', '高校频道', '文档平台', '社区论坛'],
    currentVersion: 'v2.3.0',
    versions: {
      'v2.3.0': {
        updatedAt: '2026-11-17 16:40',
        author: '康艳红',
        yaml: `version: "2.3.0"
meta:
  id: JRN-005
  name: 高校开源社团与课程资源获取
  persona: 高校成员
  readOnly: true
runtime:
  browsers: [chromium, webkit]
  viewports: ["1440x900", "390x844"]
steps:
  - id: step-01
    name: 打开官网高校合作与开源之夏专题页
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/campus"
    checks: [dom, visual]
  - id: step-02
    name: 校验高校社团申请指南与活动日历 DOM
    site: openkylin.top
    action: assertDom
    selector: ".campus-club-grid .club-card"
    checks: [dom, a11y]
  - id: step-03
    name: 跳转文档平台获取操作系统实训课程大纲
    site: openkylin.top -> docs.openkylin.top
    action: click
    selector: 'a[href*="docs.openkylin.top/campus"]'
    checks: [links, dom]
  - id: step-04
    name: 跨站进入论坛高校交流专属板块
    site: docs.openkylin.top -> forum.openkylin.top
    action: goto
    target: "https://forum.openkylin.top/c/campus"
    checks: [links, dom]
  - id: step-05
    name: 校验课件资源与竞赛报名外链状态
    site: forum.openkylin.top
    action: verifyLinks
    selector: ".campus-resources a"
    checks: [links]`
      },
      'v2.2.1': {
        updatedAt: '2026-11-02 14:20',
        author: '康艳红',
        yaml: `version: "2.2.1"
meta:
  id: JRN-005
  name: 高校开源社团与课程资源获取
  persona: 高校成员
steps:
  - id: step-01
    name: 打开高校专题页
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/campus"`
      },
      'v2.1.0': {
        updatedAt: '2026-10-10 10:00',
        author: '张明 (QA)',
        yaml: `version: "2.1.0"
meta:
  id: JRN-005
  name: 高校频道冒烟测试
  persona: 高校成员
steps:
  - id: step-01
    name: 打开高校专题页
    site: openkylin.top
    action: goto
    target: "https://openkylin.top/campus"`
      }
    },
    steps: [
      { id: 'step-01', name: '打开官网高校合作与开源之夏专题页', site: 'openkylin.top', action: 'GOTO', checks: ['DOM', '视觉'], retry: 2, timeout: '20s', yamlLine: 10 },
      { id: 'step-02', name: '校验高校社团卡片与活动日历结构', site: 'openkylin.top', action: 'ASSERT_DOM', checks: ['DOM', 'A11y'], retry: 1, timeout: '15s', yamlLine: 16 },
      { id: 'step-03', name: '跨站跳转文档平台实训课程大纲', site: 'openkylin → docs', action: 'CLICK / 跨站', checks: ['链接', 'DOM'], retry: 2, timeout: '20s', yamlLine: 22 },
      { id: 'step-04', name: '跨站进入论坛高校交流板块', site: 'docs → forum', action: 'GOTO / 跨站', checks: ['链接', 'DOM'], retry: 2, timeout: '20s', yamlLine: 28 },
      { id: 'step-05', name: '全量校验课件与竞赛报名外链可用性', site: 'forum.openkylin.top', action: 'VERIFY_LINKS', checks: ['死链'], retry: 2, timeout: '25s', yamlLine: 34 }
    ]
  },
  {
    id: 'JRN-006',
    name: '统一身份单点登录跨站会话验证',
    persona: '开发者',
    status: 'passed',
    lastRunAt: '3 小时前',
    avgDuration: '4.09s',
    passRate: 96.8,
    sites: ['统一身份', '社区论坛', 'SIG管理', '文档平台'],
    currentVersion: 'v2.3.0',
    versions: {
      'v2.3.0': {
        updatedAt: '2026-11-20 09:30',
        author: '张明 (QA)',
        yaml: `version: "2.3.0"
meta:
  id: JRN-006
  name: 统一身份单点登录跨站会话验证
  persona: 开发者
  readOnly: true
  tags: [sso, security, cross-domain]
runtime:
  browsers: [chromium, firefox, webkit]
  viewports: ["1440x900"]
steps:
  - id: step-01
    name: 访问统一身份中心验证 OIDC Discovery 端点
    site: id.openkylin.top
    action: goto
    target: "https://id.openkylin.top/login"
    checks: [dom, a11y]
  - id: step-02
    name: 注入只读测试会话 Cookie 并跳转论坛
    site: id.openkylin.top -> forum.openkylin.top
    action: gotoWithSession
    target: "https://forum.openkylin.top/"
    checks: [dom]
  - id: step-03
    name: 跨站跳转 SIG 管理中心验证登录态透传
    site: forum.openkylin.top -> sig.openkylin.top
    action: goto
    target: "https://sig.openkylin.top/"
    assert:
      - visible: ".user-avatar-menu"
    checks: [dom]
  - id: step-04
    name: 跨站跳转文档平台验证 Header 渲染一致
    site: sig.openkylin.top -> docs.openkylin.top
    action: goto
    target: "https://docs.openkylin.top/"
    checks: [dom, visual]
  - id: step-05
    name: 验证 CSP 安全头与无跨域 Cookie 警告
    site: docs.openkylin.top
    action: assertHeaders
    required: ["content-security-policy", "x-frame-options"]`
      },
      'v2.2.1': {
        updatedAt: '2026-11-08 11:00',
        author: '张明 (QA)',
        yaml: `version: "2.2.1"
meta:
  id: JRN-006
  name: 统一身份单点登录跨站会话验证
  persona: 开发者
steps:
  - id: step-01
    name: 打开统一身份中心
    site: id.openkylin.top
    action: goto
    target: "https://id.openkylin.top/login"`
      },
      'v2.1.0': {
        updatedAt: '2026-10-18 15:00',
        author: '张明 (QA)',
        yaml: `version: "2.1.0"
meta:
  id: JRN-006
  name: SSO 探测初版
  persona: 开发者
steps:
  - id: step-01
    name: 打开登录页
    site: id.openkylin.top
    action: goto
    target: "https://id.openkylin.top/login"`
      }
    },
    steps: [
      { id: 'step-01', name: '统一身份中心 OIDC 登录页与表单校验', site: 'id.openkylin.top', action: 'GOTO', checks: ['DOM', 'A11y'], retry: 2, timeout: '20s', yamlLine: 11 },
      { id: 'step-02', name: '注入只读会话跨站跳转社区论坛', site: 'id → forum', action: 'SESSION / 跨站', checks: ['DOM'], retry: 2, timeout: '20s', yamlLine: 17 },
      { id: 'step-03', name: '跨站跳转 SIG 管理中心校验态透传', site: 'forum → sig', action: 'GOTO / 跨站', checks: ['DOM'], retry: 2, timeout: '20s', yamlLine: 23 },
      { id: 'step-04', name: '跨站跳转文档平台检验顶栏视觉一致', site: 'sig → docs', action: 'GOTO / 跨站', checks: ['DOM', '视觉'], retry: 1, timeout: '20s', yamlLine: 31 },
      { id: 'step-05', name: '断言 CSP 安全响应头与控制台零报错', site: 'docs.openkylin.top', action: 'ASSERT_HDR', checks: ['网络'], retry: 1, timeout: '15s', yamlLine: 37 }
    ]
  }
];

const feedbackYaml = `version: "1.0.0"
meta:
  id: JRN-007
  name: 社区反馈入口（只读示例）
  persona: 社区爱好者
  readOnly: true
steps:
  - id: step-01
    name: 查看社区官网
    site: openkylin.top
    action: goto
    target: https://openkylin.top/
    checks: [dom]
  - id: step-02
    name: 定位社区反馈入口
    site: openkylin.top
    action: assertDom
    selector: 'a:has-text("反馈")'
    checks: [dom]
  - id: step-03
    name: 查看论坛公开反馈引导
    site: openkylin.top -> forum.openkylin.top
    action: goto
    target: https://forum.openkylin.top/
    checks: [links, dom]
  - id: step-04
    name: 查看公开反馈说明区域
    site: forum.openkylin.top
    action: assertDom
    selector: main
    checks: [dom]
`;
INITIAL_JOURNEYS.push({
  id: 'JRN-007', name: '社区反馈入口（只读示例）', persona: '社区爱好者',
  status: 'pending', lastRunAt: '未运行', avgDuration: '--', passRate: null,
  sites: ['官网', '社区论坛'], currentVersion: 'v1.0.0',
  versions: { 'v1.0.0': { updatedAt: '示例', author: 'openKylin QA', yaml: feedbackYaml } },
  steps: parseJourneyDsl(feedbackYaml, 'JRN-007').steps
});

const INITIAL_RUNS = [
  {
    id: 'RUN-20261121-089',
    journeyId: 'JRN-002',
    journeyName: '开发者贡献与 CLA/SIG 协作链路',
    triggerType: 'ci',
    triggerLabel: 'CI PR #412',
    browsers: ['Chromium', 'Firefox', 'WebKit'],
    viewports: ['1440×900', '390×844'],
    arch: 'x86_64',
    env: 'prod',
    status: 'warning',
    progress: 100,
    duration: '5.41s',
    startedAt: '2026-11-21 22:11:04',
    passedSteps: 7,
    warningSteps: 1,
    failedSteps: 0,
    totalSteps: 8,
    issueSummary: 'CLA 签署页主按钮视觉偏移 (Diff 2.41%)'
  },
  {
    id: 'RUN-20261121-088',
    journeyId: 'JRN-003',
    journeyName: '社区论坛检索与知识学习路径',
    triggerType: 'cron',
    triggerLabel: '定时 Cron (每小时)',
    browsers: ['Chromium', 'WebKit'],
    viewports: ['1440×900', '390×844'],
    arch: 'ARM64',
    env: 'prod',
    status: 'failed',
    progress: 100,
    duration: '4.65s',
    startedAt: '2026-11-21 21:50:00',
    passedSteps: 4,
    warningSteps: 1,
    failedSteps: 1,
    totalSteps: 6,
    issueSummary: 'docs.openkylin.top 发现 1 处 404 死链'
  },
  {
    id: 'RUN-20261121-087',
    journeyId: 'JRN-001',
    journeyName: '新手入门与系统镜像下载路径',
    triggerType: 'manual',
    triggerLabel: '手动触发 · 张明',
    browsers: ['Chromium', 'Firefox', 'WebKit'],
    viewports: ['1440×900', '1280×800', '390×844'],
    arch: 'RISC-V',
    env: 'prod',
    status: 'passed',
    progress: 100,
    duration: '3.82s',
    startedAt: '2026-11-21 21:24:18',
    passedSteps: 7,
    warningSteps: 0,
    failedSteps: 0,
    totalSteps: 7,
    issueSummary: '全部节点与断言通过'
  },
  {
    id: 'RUN-20261121-086',
    journeyId: 'JRN-004',
    journeyName: '企业会员服务与生态适配查询',
    triggerType: 'api',
    triggerLabel: 'API Webhook',
    browsers: ['Chromium', 'Firefox'],
    viewports: ['1440×900'],
    arch: 'ARM64',
    env: 'staging',
    status: 'passed',
    progress: 100,
    duration: '3.45s',
    startedAt: '2026-11-21 20:30:11',
    passedSteps: 5,
    warningSteps: 0,
    failedSteps: 0,
    totalSteps: 5,
    issueSummary: '全部节点与断言通过'
  },
  {
    id: 'RUN-20261121-085',
    journeyId: 'JRN-005',
    journeyName: '高校开源社团与课程资源获取',
    triggerType: 'cron',
    triggerLabel: '定时 Cron (每日全站)',
    browsers: ['Chromium', 'WebKit'],
    viewports: ['1440×900', '390×844'],
    arch: 'x86_64',
    env: 'prod',
    status: 'passed',
    progress: 100,
    duration: '4.12s',
    startedAt: '2026-11-21 19:00:00',
    passedSteps: 5,
    warningSteps: 0,
    failedSteps: 0,
    totalSteps: 5,
    issueSummary: '全部节点与断言通过'
  },
  {
    id: 'RUN-20261121-084',
    journeyId: 'JRN-006',
    journeyName: '统一身份单点登录跨站会话验证',
    triggerType: 'ci',
    triggerLabel: 'CI PR #409',
    browsers: ['Chromium', 'Firefox', 'WebKit'],
    viewports: ['1440×900'],
    arch: 'x86_64',
    env: 'ci-preview',
    status: 'passed',
    progress: 100,
    duration: '4.09s',
    startedAt: '2026-11-21 17:42:33',
    passedSteps: 5,
    warningSteps: 0,
    failedSteps: 0,
    totalSteps: 5,
    issueSummary: 'PR 质量门禁通过'
  }
];

const RUN_BROWSERS = ['Chromium', 'Firefox', 'WebKit'];
const RUN_VIEWPORTS = ['1440×900', '1280×800', '390×844'];
const RUN_ARCHITECTURES = ['x86_64', 'ARM64', 'RISC-V'];
const RUN_ENVIRONMENTS = {
  prod: '生产环境（只读）',
  staging: '预发环境',
  'ci-preview': 'CI 预览环境'
};
const PREVIEW_ENVIRONMENTS = {
  prod: { name: RUN_ENVIRONMENTS.prod, domainTemplate: 'https://*.openkylin.top', variables: { BASE_URL: 'https://openkylin.top' } },
  staging: { name: RUN_ENVIRONMENTS.staging, domainTemplate: 'https://*-stg.openkylin.top', variables: { SESSION_REF: 'preview-staging' } },
  'ci-preview': { name: RUN_ENVIRONMENTS['ci-preview'], domainTemplate: 'https://pr-{id}.preview.openkylin.top', variables: { SESSION_REF: 'preview-ci' } }
};
const SCHEDULE_TIME_ZONE = 'Asia/Shanghai';
const runDateFormat = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: SCHEDULE_TIME_ZONE
});
const CRON_PRESETS = [
  { cron: '0 * * * *', label: '每小时整点' },
  { cron: '0 2 * * *', label: '每天 02:00' },
  { cron: '*/30 8-22 * * *', label: '每天 08:00–22:30，每 30 分钟' },
  { cron: '0 4 * * 1', label: '每周一 04:00' }
];

function nextCronTime(cron, now = new Date()) {
  if (cron.trim().split(/\s+/).length !== 5 || cron.length > 100 || !/^[0-9*,/\s-]+$/.test(cron)) {
    throw new Error('预期五段 Cron 表达式');
  }
  return CronExpressionParser.parse(cron, {
    currentDate: now,
    tz: SCHEDULE_TIME_ZONE
  }).next().getTime();
}

const INITIAL_CRON_JOBS = [
  {
    id: 'CRON-01',
    name: '每日凌晨全站全旅程回归巡检',
    cron: '0 2 * * *',
    journeyIds: INITIAL_JOURNEYS.map((journey) => journey.id),
    browsers: RUN_BROWSERS,
    viewports: [RUN_VIEWPORTS[0]],
    arch: 'x86_64',
    env: 'prod',
    enabled: true,
    lastStatus: 'passed'
  },
  {
    id: 'CRON-02',
    name: '核心镜像下载与官网可用性高频拨测',
    cron: '0 * * * *',
    journeyIds: ['JRN-001'],
    browsers: ['Chromium'],
    viewports: [RUN_VIEWPORTS[0], RUN_VIEWPORTS[2]],
    arch: 'x86_64',
    env: 'prod',
    enabled: true,
    lastStatus: 'passed'
  },
  {
    id: 'CRON-03',
    name: '文档平台与社区论坛死链专项扫描',
    cron: '*/30 8-22 * * *',
    journeyIds: ['JRN-003'],
    browsers: ['Chromium', 'WebKit'],
    viewports: [RUN_VIEWPORTS[0]],
    arch: 'ARM64',
    env: 'prod',
    enabled: true,
    lastStatus: 'failed'
  },
  {
    id: 'CRON-04',
    name: 'RISC-V 生态镜像与 SIG 协作每周深度校验',
    cron: '0 4 * * 1',
    journeyIds: ['JRN-002', 'JRN-006'],
    browsers: ['Chromium'],
    viewports: [RUN_VIEWPORTS[0]],
    arch: 'RISC-V',
    env: 'prod',
    enabled: false,
    lastStatus: 'warning'
  }
];

const TREND_DATA_BY_RANGE = {
  '7d': [
    { date: '11-15', passRate: 91.2, durationSeconds: 5.14, brokenLinks: 4, domShift: 2, visualDiff: 3, a11y: 5 },
    { date: '11-16', passRate: 92.8, durationSeconds: 4.92, brokenLinks: 3, domShift: 1, visualDiff: 2, a11y: 4 },
    { date: '11-17', passRate: 93.4, durationSeconds: 4.73, brokenLinks: 2, domShift: 2, visualDiff: 2, a11y: 3 },
    { date: '11-18', passRate: 90.5, durationSeconds: 5.28, brokenLinks: 5, domShift: 3, visualDiff: 4, a11y: 4 },
    { date: '11-19', passRate: 94.1, durationSeconds: 4.55, brokenLinks: 2, domShift: 1, visualDiff: 2, a11y: 3 },
    { date: '11-20', passRate: 95.3, durationSeconds: 4.16, brokenLinks: 1, domShift: 1, visualDiff: 1, a11y: 2 },
    { date: '11-21', passRate: 94.6, durationSeconds: 4.28, brokenLinks: 1, domShift: 0, visualDiff: 2, a11y: 3 }
  ],
  '14d': [
    { date: '11-08', passRate: 88.4, durationSeconds: 5.85, brokenLinks: 6, domShift: 3, visualDiff: 4, a11y: 7 },
    { date: '11-10', passRate: 90.1, durationSeconds: 5.62, brokenLinks: 5, domShift: 2, visualDiff: 3, a11y: 6 },
    { date: '11-12', passRate: 91.8, durationSeconds: 5.39, brokenLinks: 4, domShift: 2, visualDiff: 3, a11y: 5 },
    { date: '11-14', passRate: 92.0, durationSeconds: 5.22, brokenLinks: 3, domShift: 2, visualDiff: 2, a11y: 5 },
    { date: '11-16', passRate: 92.8, durationSeconds: 4.92, brokenLinks: 3, domShift: 1, visualDiff: 2, a11y: 4 },
    { date: '11-18', passRate: 90.5, durationSeconds: 5.28, brokenLinks: 5, domShift: 3, visualDiff: 4, a11y: 4 },
    { date: '11-20', passRate: 95.3, durationSeconds: 4.16, brokenLinks: 1, domShift: 1, visualDiff: 1, a11y: 2 },
    { date: '11-21', passRate: 94.6, durationSeconds: 4.28, brokenLinks: 1, domShift: 0, visualDiff: 2, a11y: 3 }
  ],
  '30d': [
    { date: '10-25', passRate: 85.2, durationSeconds: 6.92, brokenLinks: 9, domShift: 5, visualDiff: 6, a11y: 11 },
    { date: '10-30', passRate: 87.9, durationSeconds: 6.55, brokenLinks: 7, domShift: 4, visualDiff: 5, a11y: 8 },
    { date: '11-04', passRate: 89.4, durationSeconds: 6.04, brokenLinks: 6, domShift: 3, visualDiff: 4, a11y: 7 },
    { date: '11-09', passRate: 91.0, durationSeconds: 5.69, brokenLinks: 4, domShift: 2, visualDiff: 3, a11y: 6 },
    { date: '11-14', passRate: 92.5, durationSeconds: 5.22, brokenLinks: 3, domShift: 2, visualDiff: 2, a11y: 5 },
    { date: '11-19', passRate: 94.1, durationSeconds: 4.55, brokenLinks: 2, domShift: 1, visualDiff: 2, a11y: 3 },
    { date: '11-21', passRate: 94.6, durationSeconds: 4.28, brokenLinks: 1, domShift: 0, visualDiff: 2, a11y: 3 }
  ]
};

const INITIAL_RBAC = [
  {
    role: '超级管理员',
    desc: '平台全局治理与安全配置',
    perms: { assets: true, dsl: true, trigger: true, baseline: true, ciToken: true, rbac: true }
  },
  {
    role: '质量工程师 (QA)',
    desc: '旅程编排、视觉基线审批与缺陷分析',
    perms: { assets: true, dsl: true, trigger: true, baseline: true, ciToken: true, rbac: false }
  },
  {
    role: 'SIG 维护者',
    desc: '负责对应 SIG 站点巡检与 PR 门禁查看',
    perms: { assets: false, dsl: true, trigger: true, baseline: false, ciToken: false, rbac: false }
  },
  {
    role: '只读访客',
    desc: '社区贡献者查看质量看板与公开报告',
    perms: { assets: false, dsl: false, trigger: false, baseline: false, ciToken: false, rbac: false }
  }
];
const PREVIEW_MEMBERS = [
  { id: 'demo-admin', name: '演示管理员', username: 'admin', role: '超级管理员', protected: true },
  { id: 'demo-qa', name: '演示质量工程师', role: '质量工程师 (QA)' },
  { id: 'demo-sig', name: '演示 SIG 维护者', role: 'SIG 维护者' },
  { id: 'demo-viewer', name: '演示访客', role: '只读访客' }
];

// ============================================================================
// 通用轻量级状态徽章与工具函数 (TDesign 极简企业风)
// ============================================================================

const StatusBadge = ({ status, text }) => {
  const map = {
    passed: { bg: 'bg-[#E3F9E9]', text: 'text-[#00A870]', dot: 'bg-[#00A870]', label: text || '通过' },
    healthy: { bg: 'bg-[#E3F9E9]', text: 'text-[#00A870]', dot: 'bg-[#00A870]', label: text || '健康' },
    warning: { bg: 'bg-[#FFF1E9]', text: 'text-[#ED7B2F]', dot: 'bg-[#ED7B2F]', label: text || '视觉告警' },
    failed: { bg: 'bg-[#FFF0ED]', text: 'text-[#E34D59]', dot: 'bg-[#E34D59]', label: text || '失败' },
    error: { bg: 'bg-[#FFF0ED]', text: 'text-[#E34D59]', dot: 'bg-[#E34D59]', label: text || '异常' },
    timed_out: { bg: 'bg-[#FFF0ED]', text: 'text-[#B42335]', dot: 'bg-[#E34D59]', label: text || '超时' },
    cancelled: { bg: 'bg-[#F3F4F7]', text: 'text-[#5E6D82]', dot: 'bg-[#8A94A6]', label: text || '已取消' },
    skipped: { bg: 'bg-[#F3F4F7]', text: 'text-[#5E6D82]', dot: 'bg-[#8A94A6]', label: text || '未执行' },
    pending: { bg: 'bg-[#F3F4F7]', text: 'text-[#5E6D82]', dot: 'bg-[#8A94A6]', label: text || '未检测' },
    running: { bg: 'bg-[#F2F6FF]', text: 'text-[#0052D9]', dot: 'bg-[#0052D9] animate-pulse', label: text || '执行中' }
  };
  const cfg = map[status] || map.passed;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[3px] text-xs font-medium ${cfg.bg} ${cfg.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
};

const TriggerBadge = ({ type, label }) => {
  const styles = {
    ci: 'bg-[#F2F6FF] text-[#0052D9] border-[#D4E3FC]',
    cron: 'bg-[#F3F4F7] text-[#5E6D82] border-[#E7E7E7]',
    manual: 'bg-[#E8F8F2] text-[#008858] border-[#B7EBDB]',
    api: 'bg-[#FFF5EC] text-[#C86419] border-[#FCD9BD]'
  };
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded-[3px] border ${styles[type] || styles.cron}`}>
      {label}
    </span>
  );
};

// 生成简易行级 Diff（用于 DSL 版本对比）
function computeLineDiff(oldText, newText) {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);
  const result = [];
  const maxLen = Math.max(oldLines.length, newLines.length);

  for (let i = 0; i < maxLen; i++) {
    const o = oldLines[i];
    const n = newLines[i];
    if (o === n && n !== undefined) {
      result.push({ type: 'same', text: n, line: i + 1 });
    } else {
      if (o !== undefined && !newSet.has(o)) {
        result.push({ type: 'del', text: o, line: i + 1 });
      }
      if (n !== undefined && !oldSet.has(n)) {
        result.push({ type: 'add', text: n, line: i + 1 });
      } else if (n !== undefined && o !== n) {
        result.push({ type: 'same', text: n, line: i + 1 });
      }
    }
  }
  return result;
}

export function PageHeader({ children }) {
  return (
    <div className="sticky top-0 z-20 -mx-4 border-b border-[#E7E7E7] bg-white px-4 py-3.5 sm:-mx-5 sm:px-5">
      {children}
    </div>
  );
}

// ============================================================================
// 主应用组件
// ============================================================================

/** @param {{
 * initialMemberId: string, signedInUsername: string,
 * registeredMembers?: import('./PreviewAdministration').PreviewMember[], canSwitchMembers?: boolean,
 * onEditAccount?: (memberId: string, patch: import('./PreviewAdministration').PreviewMemberPatch) => Promise<void>, onSignOut: () => void,
 * live?: { member: { name: string, role: string }, environmentIndicator?: import('react').ReactNode, page: 'dashboard' | 'assets' | 'journeys' | 'tasks' | 'evidence',
 * pages: Record<'dashboard' | 'assets' | 'journeys' | 'tasks' | 'evidence', import('react').ReactNode>,
 * onSearch?: (query: string) => void,
 * onNavigate: (page: 'dashboard' | 'assets' | 'journeys' | 'tasks' | 'evidence') => void }
 * }} props */
export default function App({ initialMemberId, signedInUsername, registeredMembers = [], canSwitchMembers = false,
  onEditAccount, onSignOut, live }) {
  // 全局导航与控制台上下文状态
  const [previewNav, setPreviewNav] = useState('dashboard');
  const activeNav = live?.page ?? previewNav;
  const setActiveNav = live?.onNavigate ?? setPreviewNav;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [runSearchQuery, setRunSearchQuery] = useState('');
  const [runSearchSubmission, setRunSearchSubmission] = useState(0);
  const [env, setEnv] = useState('prod'); // prod | staging | ci-preview
  const [arch, setArch] = useState('x86_64'); // x86_64 | ARM64 | RISC-V

  // 业务实体状态
  const [sites, setSites] = useState(INITIAL_SITES);
  const [journeys, setJourneys] = useState(INITIAL_JOURNEYS);
  const [runs, setRuns] = useState(() => INITIAL_RUNS.map((run) => {
    const journey = INITIAL_JOURNEYS.find((item) => item.id === run.journeyId);
    return { ...run, journeySteps: journey.steps, journeyVersion: journey.currentVersion };
  }));
  const [cronJobs, setCronJobs] = useState(() => INITIAL_CRON_JOBS.map((job) => ({
    ...job, nextRunAt: job.enabled ? nextCronTime(job.cron) : null
  })));
  const nextRunNumber = useRef(90);
  const runningCronJobIds = useRef(new Set());
  const [rbacRoles, setRbacRoles] = useState(INITIAL_RBAC);
  const [demoMembers, setMembers] = useState(PREVIEW_MEMBERS);
  const members = [...demoMembers, ...registeredMembers];
  const [memberId, setMemberId] = useState(initialMemberId);
  const [environments, setEnvironments] = useState(PREVIEW_ENVIRONMENTS);
  const [executionDefaults, setExecutionDefaults] = useState(PREVIEW_DEFAULTS);
  const [gateRules, setGateRules] = useState(DEFAULT_GATE_RULES);
  const member = live?.member ?? members.find((item) => item.id === memberId);
  const permissions = live ? {} : rbacRoles.find((item) => item.role === member.role).perms;

  // 跨页联动与抽屉/弹窗状态
  const [selectedRunId, setSelectedRunId] = useState(INITIAL_RUNS[0].id);
  const [quickRunOpen, setQuickRunOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(3);

  useEffect(() => {
    if (runSearchSubmission > 0) {
      document.getElementById('dashboard-recent-runs')?.scrollIntoView({ block: 'start' });
    }
  }, [runSearchSubmission]);

  // Toast 通知辅助函数
  const addToast = (message, type = 'success') => {
    notify(message, type === 'warning' || type === 'error' ? 'error' : 'success');
  };

  // 从任意页面跳转到证据中心并定位指定执行记录
  const openRunEvidence = (runId) => {
    setSelectedRunId(runId);
    setActiveNav('evidence');
  };

  const triggerNewRun = (config, job = null, scheduled = false) => {
    if (!scheduled && (!permissions.trigger || (config.source === 'ci' && !permissions.ciToken))) return;
    const targets = config.journeyIds.map((id) => journeys.find((journey) => journey.id === id)).filter(Boolean);
    if (!targets.length) {
      addToast('没有可执行的旅程，请检查任务配置', 'warning');
      return;
    }
    const startedAt = runDateFormat.format(Date.now());
    const date = startedAt.split(' ')[0].replaceAll('-', '');
    const newRuns = targets.map((journey) => {
      const version = journey.currentVersion;
      const plan = parseJourneyDsl(journey.versions[version].yaml, journey.id, executionDefaults);
      const retry = config.retry ?? plan.runtime?.retry ?? executionDefaults.defaultRetry;
      const timeoutSec = config.timeoutSec ?? plan.runtime?.timeoutSec ?? executionDefaults.defaultTimeout;
      const concurrency = config.concurrency ?? plan.runtime?.concurrency ?? executionDefaults.maxConcurrency;
      const rateLimit = config.rateLimit ?? plan.runtime?.rateLimit ?? executionDefaults.rateLimitPerSec;
      const triggerType = job ? 'cron' : config.source ?? 'manual';
      const journeySteps = (plan.steps ?? journey.steps).map((step) => ({
        ...step,
        retry: step.explicitRetry ? step.retry : retry,
        timeoutSec: step.explicitTimeout ? step.timeoutSec : timeoutSec,
        timeout: step.explicitTimeout ? step.timeout : `${timeoutSec}s`
      }));
      return {
        id: `RUN-${date}-${String(nextRunNumber.current++).padStart(3, '0')}`,
        journeyId: journey.id, journeyName: journey.name, journeyVersion: version, journeySteps,
        triggerType,
        triggerLabel: job ? `${scheduled ? '定时调度' : '策略手动执行'} · ${job.name}`
          : triggerType === 'ci' ? `模拟 CI${config.pr ? ` · PR #${config.pr}` : ''}` : '手动触发 · 控制台',
        gateRules: triggerType === 'ci' ? gateRules : undefined,
        browsers: config.browsers, viewports: config.viewports, arch: config.arch, env: config.env ?? env,
        executionOptions: { retry, timeoutSec, concurrency, rateLimit, visualThreshold: executionDefaults.visualThreshold, checks: config.checks },
        status: 'running', progress: 12, duration: '—', startedAt,
        passedSteps: 0, warningSteps: 0, failedSteps: 0, totalSteps: journeySteps.length,
        issueSummary: `并发 ${concurrency} · 限流 ${rateLimit} req/s`
      };
    });
    const runIds = new Set(newRuns.map(({ id }) => id));
    setRuns((previous) => [...newRuns, ...previous]);
    if (!scheduled) {
      setQuickRunOpen(false);
      setActiveNav('tasks');
      addToast(`已发起 ${newRuns.length} 条模拟运行`, 'info');
    }

    [
      { delay: 900, progress: 38, summary: '正在模拟跨站跳转与 DOM 断言' },
      { delay: 1900, progress: 72, summary: '正在模拟采集截图与检测结果' }
    ].forEach(({ delay, progress, summary }) => {
      setTimeout(() => setRuns((previous) => previous.map((run) => runIds.has(run.id)
        ? { ...run, progress, issueSummary: summary } : run)), delay);
    });

    const finishedRuns = new Map(newRuns.map((run) => {
      const scenario = config.scenario ?? 'normal';
      const firstStep = run.journeySteps[0];
      const warning = scenario === 'normal' && run.journeyId === 'JRN-002'
        && config.checks?.visual !== false && run.executionOptions.visualThreshold < 2.41;
      const cancelled = scenario === 'cancelled';
      const timedOut = scenario === 'timed_out';
      const failed = timedOut || scenario === 'failed';
      const retried = scenario === 'retried';
      const retryAttempts = timedOut ? firstStep.retry : Number(retried && firstStep.retry > 0);
      const recovered = retried && retryAttempts > 0;
      const unrecovered = retried && !recovered;
      const status = cancelled ? 'cancelled' : timedOut ? 'timed_out' : (failed || unrecovered) ? 'failed' : warning ? 'warning' : 'passed';
      const affectedStepId = failed || retried ? firstStep.id : undefined;
      const attemptSummary = timedOut ? `节点超时（单次上限 ${firstStep.timeout}），已重试 ${retryAttempts} 次`
        : recovered ? '节点首次失败，重试 1 次后通过' : unrecovered ? '节点首次失败，当前配置不允许重试'
          : cancelled ? '运行已取消，节点未执行' : failed ? '示例节点检测失败'
            : warning ? 'CLA 签署按钮存在示例视觉偏移 (Diff 2.41%)' : '模拟运行完成，全部节点通过';

      return [run.id, {
        ...run, status, affectedStepId, retryAttempts,
        progress: cancelled ? 0 : 100,
        duration: cancelled ? '0s' : timedOut ? `${firstStep.timeoutSec * (retryAttempts + 1)}s` : warning ? '5.18s' : '3.94s',
        passedSteps: cancelled || timedOut ? 0 : run.totalSteps - Number(warning || failed || unrecovered),
        warningSteps: Number(warning),
        failedSteps: Number(failed || unrecovered),
        issueSummary: attemptSummary
      }];
    }));

    setTimeout(() => {
      setRuns((previous) => previous.map((run) => finishedRuns.get(run.id) ?? run));
      if (job) {
        runningCronJobIds.current.delete(job.id);
        const statuses = new Set([...finishedRuns.values()].map((run) => run.status));
        const lastStatus = ['timed_out', 'failed', 'warning', 'cancelled', 'passed'].find((status) => statuses.has(status));
        setCronJobs((previous) => previous.map((item) => item.id === job.id ? { ...item, lastStatus } : item));
      }
      if (!scheduled) addToast(`${newRuns.length} 条模拟运行已结束，可查看节点证据`, 'info');
    }, 2900);
  };
  const executeCronJob = (job, scheduled = false) => {
    if (!scheduled && !permissions.trigger) return;
    if (runningCronJobIds.current.has(job.id)) return;
    if (!journeys.some((journey) => job.journeyIds.includes(journey.id))) {
      addToast('该策略没有可执行的旅程', 'warning');
      return;
    }
    runningCronJobIds.current.add(job.id);
    const now = new Date();
    setCronJobs((previous) => previous.map((item) => item.id === job.id ? {
      ...item,
      lastStatus: 'running',
      lastRunAt: now.getTime(),
      nextRunAt: scheduled ? nextCronTime(item.cron, now) : item.nextRunAt
    } : item));
    triggerNewRun(job, job, scheduled);
  };

  const runDueSchedules = useEffectEvent(() => {
    const now = Date.now();
    cronJobs.forEach((job) => {
      if (job.enabled && job.nextRunAt != null && job.nextRunAt <= now) executeCronJob(job, true);
    });
  });

  useEffect(() => {
    if (live) return;
    const interval = setInterval(() => runDueSchedules(), 1000);
    return () => clearInterval(interval);
  }, [Boolean(live)]);

  // 菜单定义
  const navItems = [
    { id: 'dashboard', label: '质量概览', icon: LayoutDashboard },
    { id: 'journeys', label: '用户旅程与 DSL', icon: GitBranch },
    { id: 'tasks', label: '任务调度与执行', icon: PlayCircle },
    { id: 'evidence', label: '证据与缺陷中心', icon: FileSearch },
    { id: 'assets', label: '资产环境与权限', icon: ShieldCheck }
  ];

  const envLabels = {
    prod: { name: '生产环境 (Prod)', short: 'Prod', color: 'bg-[#00A870]' },
    staging: { name: '预发环境 (Staging)', short: 'Staging', color: 'bg-[#ED7B2F]' },
    'ci-preview': { name: 'PR 门禁环境 (CI Preview)', short: 'CI Preview', color: 'bg-[#0052D9]' }
  };

  return (
    <div className="h-dvh overflow-hidden flex flex-col bg-[#F3F4F7] text-[#1D2129] font-sans antialiased selection:bg-[#D4E3FC] selection:text-[#0052D9]">
      {/* ================= 顶部深色全局导航栏 ================= */}
      <header className="sticky top-0 z-40 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b border-[#2C3242] bg-[#1E222D] px-3 py-2 text-white sm:px-4 lg:h-12 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:py-0">
        {/* 左侧 Brand + 移动端菜单 */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden p-1.5 rounded-[3px] hover:bg-[#2C3242] text-gray-300"
            aria-label="打开导航菜单"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div
            onClick={() => setActiveNav(live ? 'assets' : 'dashboard')}
            className="flex min-w-0 items-center gap-2 cursor-pointer select-none"
          >
            {/* 极简几何 Logo */}
            <div className="w-6 h-6 rounded-[3px] bg-[#0052D9] flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" className="w-4 h-4 text-white" fill="none" stroke="currentColor" strokeWidth="2.2">
                <polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2" />
                <polyline points="8.5 12.5 11 15 16 9.5" />
              </svg>
            </div>
            <span className="truncate font-semibold text-[14px] tracking-tight">
              openKylin 质量观测台
            </span>
            <span className="hidden sm:inline-block text-[10px] font-mono px-1.5 py-0.5 rounded-[2px] bg-[#2C3242] text-[#A6B3C6] border border-[#3B4254]">
              {live ? '正式版' : '演示版'}
            </span>
          </div>

          {/* 垂直分隔线 */}
          {live?.environmentIndicator}
          {!live && <div className="hidden md:block h-4 w-[1px] bg-[#343B4D] mx-1" />}

          {/* 全局环境切换器 */}
          {!live && <div className="hidden md:flex items-center gap-2">
            <div className="relative flex items-center bg-[#282D3B] hover:bg-[#2F3545] border border-[#383F52] rounded-[3px] px-2.5 py-1 text-xs transition-colors">
              <span className={`w-1.5 h-1.5 rounded-full mr-2 ${envLabels[env].color}`} />
              <select
                value={env}
                onChange={(e) => {
                  setEnv(e.target.value);
                  addToast(`已切换观测环境至 ${envLabels[e.target.value].name}`, 'info');
                }}
                className="bg-transparent text-[#E5EAF3] outline-none cursor-pointer pr-1 text-xs font-medium"
              >
                <option value="prod" className="bg-[#1E222D] text-white">生产环境 (Prod)</option>
                <option value="staging" className="bg-[#1E222D] text-white">预发环境 (Staging)</option>
                <option value="ci-preview" className="bg-[#1E222D] text-white">PR 门禁环境 (CI Preview)</option>
              </select>
            </div>

            {/* 目标架构切换 Pill */}
            <div className="hidden xl:flex items-center bg-[#282D3B] border border-[#383F52] rounded-[3px] p-0.5 text-[11px]">
              <Cpu className="w-3.5 h-3.5 text-[#8A94A6] mx-1.5" />
              {['x86_64', 'ARM64', 'RISC-V'].map((a) => (
                <button
                  key={a}
                  onClick={() => {
                    setArch(a);
                    addToast(`已筛选执行节点架构：${a}`, 'info');
                  }}
                  className={`px-2 py-0.5 rounded-[2px] font-mono transition-colors ${
                    arch === a
                      ? 'bg-[#0052D9] text-white font-medium'
                      : 'text-[#A6B3C6] hover:text-white'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>}
        </div>

        {(!live || live.onSearch) && <form
          role="search"
          aria-label="执行记录搜索"
          onSubmit={(event) => {
            event.preventDefault();
            if (live) {
              setMobileMenuOpen(false);
              live.onSearch?.(runSearchQuery.trim());
              return;
            }
            if (!runSearchQuery.trim()) return;
            setMobileMenuOpen(false);
            setActiveNav('dashboard');
            setRunSearchSubmission((count) => count + 1);
          }}
          className="col-span-2 col-start-1 row-start-2 mx-auto flex w-full min-w-0 items-center rounded-sm border border-[#383F52] bg-[#282D3B] focus-within:border-[#4B8BF4] lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:max-w-lg"
        >
          <button type="submit" aria-label="搜索执行记录" className="shrink-0 px-2.5 py-1.5 text-[#A6B3C6] hover:text-white">
            <Search aria-hidden="true" className="h-4 w-4" />
          </button>
          <input
            type="search"
            maxLength={100}
            aria-label="搜索执行编号、旅程或站点"
            aria-controls={activeNav === 'dashboard' ? 'dashboard-recent-runs' : undefined}
            value={runSearchQuery}
            onChange={(event) => setRunSearchQuery(event.target.value)}
            placeholder="搜索执行编号、旅程或站点"
            className="min-w-0 flex-1 bg-transparent py-1.5 pr-2.5 text-xs text-white outline-none placeholder:text-[#A6B3C6] [color-scheme:dark]"
          />
        </form>}

        {/* 右侧全局快捷操作与用户信息 */}
        <div className="col-start-2 row-start-1 flex shrink-0 items-center gap-2 sm:gap-3 lg:col-start-3">
          {!live && <button
            onClick={() => setQuickRunOpen(true)}
            disabled={!permissions.trigger}
            title={!permissions.trigger ? '当前角色无法发起巡检' : undefined}
            className="flex items-center gap-1.5 bg-[#0052D9] hover:bg-[#266FE8] text-white text-xs font-medium px-3 py-1.5 rounded-[3px] transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>发起巡检任务</span>
          </button>}

          {/* 告警铃铛 */}
          {!live && <div className="relative">
            <button
              onClick={() => {
                setNotificationsOpen(!notificationsOpen);
                if (!notificationsOpen) setUnreadCount(0);
              }}
              className="p-1.5 rounded-[3px] hover:bg-[#2C3242] text-[#C2CAD8] hover:text-white relative"
              title="质量告警通知"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 bg-[#E34D59] text-white text-[10px] font-mono rounded-full flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div className="absolute right-0 mt-2 w-80 bg-white text-[#1D2129] rounded-[4px] shadow-lg border border-[#E7E7E7] z-50 overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[#E7E7E7] flex items-center justify-between bg-[#FAFAFA]">
                  <span className="text-xs font-semibold">最近质量告警 (3)</span>
                  <button
                    onClick={() => setNotificationsOpen(false)}
                    className="text-[#8A94A6] hover:text-[#1D2129]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="divide-y divide-[#F0F0F0] max-h-72 overflow-y-auto">
                  <div
                    onClick={() => {
                      setNotificationsOpen(false);
                      openRunEvidence('RUN-20261121-089');
                    }}
                    className="p-3 hover:bg-[#F7F9FC] cursor-pointer"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <StatusBadge status="warning" text="视觉回归告警" />
                      <span className="text-[11px] text-[#8A94A6]">24分钟前</span>
                    </div>
                    <p className="text-xs text-[#1D2129] font-medium">CLA 签署页提交按钮像素偏移 2.41%</p>
                    <p className="text-[11px] text-[#5E6D82] mt-0.5 font-mono">CI PR #412 · cla.openkylin.top</p>
                  </div>
                  <div
                    onClick={() => {
                      setNotificationsOpen(false);
                      openRunEvidence('RUN-20261121-088');
                    }}
                    className="p-3 hover:bg-[#F7F9FC] cursor-pointer"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <StatusBadge status="failed" text="死链 404" />
                      <span className="text-[11px] text-[#8A94A6]">42分钟前</span>
                    </div>
                    <p className="text-xs text-[#1D2129] font-medium">文档平台检测到 1 处失效引用链接</p>
                    <p className="text-[11px] text-[#5E6D82] mt-0.5 font-mono">docs.openkylin.top/zh/legacy/...</p>
                  </div>
                  <div className="p-3 hover:bg-[#F7F9FC]">
                    <div className="flex items-center justify-between mb-1">
                      <StatusBadge status="passed" text="门禁通过" />
                      <span className="text-[11px] text-[#8A94A6]">2小时前</span>
                    </div>
                    <p className="text-xs text-[#1D2129] font-medium">RISC-V 架构镜像下载链路全量回归通过</p>
                    <p className="text-[11px] text-[#5E6D82] mt-0.5 font-mono">JRN-001 · 7/7 节点</p>
                  </div>
                </div>
              </div>
            )}
          </div>}

          {/* 文档入口 */}
          {!live && <button
            onClick={() => addToast('已打开 openKylin 旅程 DSL 规范与运维接入文档', 'info')}
            className="hidden sm:flex p-1.5 rounded-[3px] hover:bg-[#2C3242] text-[#C2CAD8] hover:text-white"
            title="DSL 与平台文档"
          >
            <BookOpen className="w-4 h-4" />
          </button>}

          {/* 用户角色信息 */}
          <details
            className="relative border-l border-[#343B4D] pl-2 text-xs text-[#DCE2EC]"
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }}
          >
            <summary aria-label={`账号菜单，${member.name}，${member.role}`} title={`${member.name} · ${member.role}`}
              className="flex cursor-pointer list-none items-center gap-2 rounded-[3px] [&::-webkit-details-marker]:hidden">
              <span className="flex size-6 items-center justify-center rounded-[3px] bg-[#2D4A7C] text-[11px] font-semibold text-[#A8C7FA]">
                {canSwitchMembers ? 'QA' : signedInUsername.slice(0, 2).toUpperCase()}
              </span>
              <span className="hidden 2xl:inline">{member.role}</span>
            </summary>
            <div className="absolute top-full right-0 z-50 mt-2 w-48 overflow-hidden rounded-[4px] border border-[#E7E7E7] bg-white text-[#1D2129] shadow-lg">
              <div className="border-b border-[#E7E7E7] px-3 py-2.5">
                <p className="truncate font-semibold">{signedInUsername}</p>
                <p className="mt-1 text-[#5E6D82]">{member.role}</p>
              </div>
              <a href={live ? appBase + '?mode=presentation' : appBase} className="block px-3 py-2.5 hover:bg-[#F2F6FF]">
                {live ? '打开前端演示' : '进入正式版'}
              </a>
              <button type="button" onClick={onSignOut} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-[#F2F6FF] focus-visible:bg-[#F2F6FF]">
                <LogOut className="size-3.5" aria-hidden="true" />
                退出登录
              </button>
            </div>
          </details>
        </div>
      </header>

      {/* ================= 主体容器：左侧可折叠边栏 + 右侧工作区 ================= */}
      <div className="flex flex-1 min-h-0 relative">
        {/* 移动端遮罩 */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="absolute inset-0 bg-black/40 z-30 lg:hidden"
          />
        )}

        {/* 左侧白色导航边栏 (216px / 折叠 56px) */}
        <aside
          className={`
            absolute lg:static inset-y-0 left-0 z-30 bg-white border-r border-[#E7E7E7]
            flex flex-col justify-between transition-all duration-200 shrink-0
            ${mobileMenuOpen ? 'translate-x-0 w-[216px]' : '-translate-x-full lg:translate-x-0'}
            ${sidebarCollapsed ? 'lg:w-[56px]' : 'lg:w-[216px]'}
          `}
        >
          <div className="py-3">
            {!sidebarCollapsed && (
              <div className="px-4 mb-2 text-[11px] font-medium text-[#8A94A6] uppercase tracking-wider">
                质量控制台
              </div>
            )}
            <nav className="space-y-0.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                const unavailable = Boolean(live && !Object.hasOwn(live.pages, item.id));
                return (
                  <button
                    key={item.id}
                    disabled={unavailable}
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    title={unavailable ? '该模块在后续阶段接入' : sidebarCollapsed ? item.label : undefined}
                    className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-[13px] relative transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                      active
                        ? 'bg-[#F2F6FF] text-[#0052D9] font-medium'
                        : 'text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]'
                    }`}
                  >
                    {active && (
                      <span className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#0052D9]" />
                    )}
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#0052D9]' : 'text-[#5E6D82]'}`} />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </nav>

            {/* 边栏底部社区基础设施概览小卡片 */}
            {!sidebarCollapsed && !live && (
              <div className="mx-3 mt-6 p-3 rounded-[4px] bg-[#F7F8FA] border border-[#E7E7E7]">
                <div className="flex items-center justify-between text-[11px] text-[#5E6D82] mb-1.5">
                  <span>Playwright 执行节点</span>
                  <span className="text-[#00A870] font-medium">在线 3/3</span>
                </div>
                <div className="space-y-1 font-mono text-[11px] text-[#4E5969]">
                  <div className="flex justify-between">
                    <span>x86_64-runner</span>
                    <span className="text-[#00A870]">空闲</span>
                  </div>
                  <div className="flex justify-between">
                    <span>arm64-runner</span>
                    <span className="text-[#00A870]">空闲</span>
                  </div>
                  <div className="flex justify-between">
                    <span>riscv64-runner</span>
                    <span className="text-[#0052D9]">待命</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 折叠按钮 */}
          <div className="hidden lg:flex border-t border-[#E7E7E7] p-2 justify-end">
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="p-1.5 rounded-[3px] text-[#5E6D82] hover:bg-[#F3F4F7] hover:text-[#1D2129] w-full flex items-center justify-center gap-1.5 text-xs"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <>
                  <PanelLeftClose className="w-4 h-4" />
                  <span>收起侧边栏</span>
                </>
              )}
            </button>
          </div>
        </aside>

        {/* 右侧主内容区域 */}
        <main key={activeNav} className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
          {live && live.pages[live.page]}
          {!live && activeNav === 'dashboard' && (
            <DashboardPage
              env={env}
              arch={arch}
              sites={sites}
              journeys={journeys}
              runs={runs}
              searchQuery={runSearchQuery}
              canTrigger={permissions.trigger}
              onInspectRun={openRunEvidence}
              onQuickRun={() => setQuickRunOpen(true)}
              onOpenJourneys={() => setActiveNav('journeys')}
              onOpenTasks={() => setActiveNav('tasks')}
              addToast={addToast}
            />
          )}

          {!live && activeNav === 'journeys' && (
            <JourneysDslPage
              journeys={journeys}
              sites={sites}
              canEdit={permissions.dsl}
              defaults={executionDefaults}
              setJourneys={setJourneys}
              addToast={addToast}
            />
          )}

          {!live && activeNav === 'tasks' && (
            <TasksCenterPage
              runs={runs}
              journeys={journeys}
              cronJobs={cronJobs}
              setCronJobs={setCronJobs}
              defaultEnvironment={env}
              defaultArchitecture={arch}
              permissions={permissions}
              gateRules={gateRules}
              onSaveGateRules={(rules) => {
                if (!permissions.ciToken) return;
                setGateRules(rules);
                addToast('门禁规则已保存', 'success');
              }}
              onOpenQuickRun={() => setQuickRunOpen(true)}
              onInspectRun={openRunEvidence}
              onTriggerCronNow={executeCronJob}
              addToast={addToast}
            />
          )}

          {!live && activeNav === 'evidence' && (
            <EvidenceInspectorPage
              runs={runs}
              selectedRunId={selectedRunId}
              setSelectedRunId={setSelectedRunId}
              journeys={journeys}
              canApprove={permissions.baseline}
              addToast={addToast}
            />
          )}

          {!live && activeNav === 'assets' && (
            <AssetsRbacPage
              sites={sites}
              setSites={setSites}
              rbacRoles={rbacRoles}
              setRbacRoles={setRbacRoles}
              permissions={permissions}
              members={members}
              memberId={memberId}
              setMemberId={canSwitchMembers ? setMemberId : undefined}
              setMembers={setMembers}
              onEditAccount={onEditAccount}
              onDisableSelected={(id) => { if (id === memberId) setMemberId(initialMemberId); }}
              environments={environments}
              setEnvironments={setEnvironments}
              defaults={executionDefaults}
              setDefaults={setExecutionDefaults}
              addToast={addToast}
            />
          )}
        </main>
      </div>

      {/* ================= 全局快捷发起巡检任务抽屉 ================= */}
      {quickRunOpen && permissions.trigger && (
        <QuickRunDrawer
          journeys={journeys}
          defaultArch={arch}
          defaults={executionDefaults}
          canSimulateCi={permissions.ciToken}
          env={envLabels[env].name}
          onClose={() => setQuickRunOpen(false)}
          onSubmit={triggerNewRun}
        />
      )}

    </div>
  );
}

// ============================================================================
// 页面 1：质量概览 (Dashboard)
// ============================================================================

function DashboardPage({ env, arch, sites, journeys, runs, searchQuery, canTrigger, onInspectRun, onQuickRun, onOpenJourneys, onOpenTasks, addToast }) {
  const [timeRange, setTimeRange] = useState('7d');
  const [chartMode, setChartMode] = useState('both');
  const [refreshing, setRefreshing] = useState(false);
  const [selectedSiteId, setSelectedSiteId] = useState(null);
  const latestTrend = TREND_DATA_BY_RANGE['7d'].at(-1);
  const envMultiplier = env === 'prod' ? 1 : env === 'staging' ? 0.985 : 0.962;
  const passRateLabel = `${(latestTrend.passRate * envMultiplier).toFixed(1)}%`;
  const chartData = TREND_DATA_BY_RANGE[timeRange];
  const totalNodes = journeys.reduce((sum, journey) => sum + journey.steps.length, 0);
  const healthySites = sites.filter((site) => site.status === 'healthy').length;
  const alerts = runs.filter((run) => ['warning', 'failed', 'timed_out'].includes(run.status)).length;
  const selectedSite = sites.find((site) => site.id === selectedSiteId);
  const query = searchQuery.trim().toLowerCase();

  const recentRuns = runs.filter((run) => {
    const journey = journeys.find((item) => item.id === run.journeyId);
    const siteNames = journey?.sites ?? [];
    const stepSites = journey?.steps.flatMap((step) => step.site.toLowerCase().split(/\s*(?:→|->)\s*/)) ?? [];
    const matchesSite = !selectedSite ||
      siteNames.some((name) => selectedSite.name.includes(name) || name.includes(selectedSite.name)) ||
      stepSites.some((host) => host === selectedSite.domain || host === selectedSite.domain.split('.')[0]);
    return matchesSite && (!query || [
      run.id, run.journeyName, run.journeyId, run.issueSummary, ...siteNames, ...stepSites
    ].some((value) => value.toLowerCase().includes(query)));
  }).slice(0, 6);
  const showPassRate = chartMode === 'both' || chartMode === 'pass';
  const showDuration = chartMode === 'both' || chartMode === 'duration';

  const handleRefresh = () => {
    setRefreshing(true);
    setTimeout(() => {
      setRefreshing(false);
      addToast('已刷新示例巡检指标', 'success');
    }, 550);
  };

  const handleExportWeekly = () => {
    const summary = {
      platform: 'openKylin 自动化质量测试平台',
      exportedAt: new Date().toISOString(),
      environment: env,
      architecture: arch,
      timeRange,
      metrics: {
        passRate: passRateLabel,
        totalJourneys: journeys.length,
        totalNodes,
        infrastructuresCovered: sites.length,
        todayExecutions: 128,
        avgLatency: `${latestTrend.durationSeconds.toFixed(2)}s`,
        avgDurationSeconds: latestTrend.durationSeconds
      },
      trend: chartData
    };
    const blob = new Blob([JSON.stringify(summary, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openKylin-质量周报-${timeRange}.json`;
    a.click();
    URL.revokeObjectURL(url);
    addToast('已导出示例质量分析周报', 'success');
  };

  const latestMetricRuns = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .filter((run, index, all) => ['passed', 'warning', 'failed', 'timed_out'].includes(run.status)
      && all.findIndex(item => item.journeyId === run.journeyId && item.env === run.env
        && ['passed', 'warning', 'failed', 'timed_out'].includes(item.status)) === index);
  const latestMetricAlerts = latestMetricRuns.filter(run => run.status !== 'passed');
  const metricOverview = {
    currentHealth: { journeyCount: latestMetricRuns.length,
      healthyCount: latestMetricRuns.length - latestMetricAlerts.length,
      passRate: latestMetricRuns.length ? 100 * (latestMetricRuns.length - latestMetricAlerts.length) / latestMetricRuns.length : null,
      alertCount: latestMetricAlerts.length, runIds: latestMetricRuns.map(run => run.id), alertRunIds: latestMetricAlerts.map(run => run.id),
      categories: { LINK: latestMetricAlerts.filter(run => run.status === 'failed').length,
        A11Y: 0, VISUAL: latestMetricAlerts.filter(run => run.status === 'warning').length, DOM: 0 } },
    summary: { passRate: parseFloat(passRateLabel), siteCount: sites.length, alertCount: alerts,
      runsLast24h: { SCHEDULE: 76, CI: 38, MANUAL: 14, API: 0 }, categories: { LINK: 1, A11Y: 0, VISUAL: 1, DOM: 0 } },
    journeys: journeys.map((journey) => ({ ...journey, stepCount: journey.steps.length }))
  };
  const matrixSites = sites.map((site) => ({
    id: site.id, name: site.name, origin: 'https://' + (env === 'prod' ? site.domain : env === 'staging' ? site.stagingDomain : site.ciDomain),
    status: site.status === 'healthy' ? 'HEALTHY' : site.status === 'error' ? 'FAILED' : 'DEGRADED',
    availabilityRate: site.totalNodes ? Math.round(10000 * site.passNodes / site.totalNodes) / 100 : null,
    avgResponseMs: site.latencyMs ?? null, linkIssueCount: site.status === 'error' ? 1 : 0, a11yIssueCount: 0,
    failureSummary: '演示数据 · ' + site.name
  }));

  return (
    <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      <PageHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-[#5E6D82]">openKylin 质量观测台 / 质量概览</p>
            <h1 className="mt-0.5 text-[18px] font-semibold leading-tight">社区基础设施质量总览</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={handleRefresh} className="inline-flex items-center gap-1.5 rounded-sm border border-[#DCDCDC] px-3 py-2 text-xs hover:bg-[#F7F8FA]">
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <button onClick={handleExportWeekly} className="inline-flex items-center gap-1.5 rounded-sm border border-[#DCDCDC] px-3 py-2 text-xs hover:bg-[#F7F8FA]">
              <Download className="h-3.5 w-3.5" />
              导出周报
            </button>
            <button onClick={onQuickRun} disabled={!canTrigger} className="inline-flex items-center gap-1.5 rounded-sm bg-[#0052D9] px-3 py-2 text-xs font-medium text-white hover:bg-[#266FE8] disabled:opacity-50">
              <Plus className="h-3.5 w-3.5" />
              新建巡检任务
            </button>
          </div>
        </div>
      </PageHeader>

      <Metrics overview={metricOverview} scope={env.toUpperCase() + ' / ' + arch} mayReadCatalog onTasks={onOpenTasks} onJourneys={onOpenJourneys} />
      <SiteMatrix sites={matrixSites} selectedId={selectedSiteId ?? ''} onSelect={setSelectedSiteId} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="min-w-0 rounded-sm border border-[#E7E7E7] bg-white p-4">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">质量通过率与执行耗时趋势</h2>
              <p className="mt-0.5 text-xs text-[#5E6D82]">只读巡检与 CI 门禁示例数据</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div role="group" aria-label="趋势指标" className="inline-flex rounded-sm border border-[#DCDCDC] p-0.5">
                {[
                  ['both', '双指标'],
                  ['pass', '通过率'],
                  ['duration', '耗时'],
                  ['breakdown', '失败归因']
                ].map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={chartMode === id} onClick={() => setChartMode(id)}
                    className="rounded-xs px-2 py-1.5 text-[#4E5969] hover:bg-[#F3F4F7] aria-pressed:bg-[#EAF2FF] aria-pressed:font-medium aria-pressed:text-[#0052D9]">
                    {label}
                  </button>
                ))}
              </div>
              <div role="group" aria-label="趋势时间范围" className="inline-flex rounded-sm border border-[#DCDCDC] p-0.5">
                {Object.keys(TREND_DATA_BY_RANGE).map((range) => (
                  <button key={range} type="button" aria-pressed={timeRange === range} onClick={() => setTimeRange(range)}
                    className="rounded-xs px-2 py-1.5 text-[#4E5969] hover:bg-[#F3F4F7] aria-pressed:bg-[#0052D9] aria-pressed:text-white">
                    近 {range.slice(0, -1)} 天
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="h-[282px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 3, left: 3, bottom: 0 }}>
                <defs>
                  <linearGradient id="passGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0052D9" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#0052D9" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#EFEFEF" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#5E6D82' }} tickLine={false} />
                {showPassRate && <YAxis yAxisId="pass" width={44} domain={[80, 100]} unit="%" tick={{ fontSize: 11, fill: '#0052D9' }} axisLine={false} tickLine={false} />}
                {showDuration && <YAxis yAxisId="duration" width={36} orientation={showPassRate ? 'right' : 'left'} domain={['dataMin - 1', 'dataMax + 1']} unit="s" tick={{ fontSize: 11, fill: '#008B61' }} axisLine={false} tickLine={false} />}
                {chartMode === 'breakdown' && <YAxis yAxisId="findings" width={32} allowDecimals={false} tick={{ fontSize: 11, fill: '#5E6D82' }} axisLine={false} tickLine={false} />}
                <Tooltip contentStyle={{ borderRadius: 4, borderColor: '#DCDCDC', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12, paddingTop: 6 }} />
                {showPassRate && <Area yAxisId="pass" type="monotone" dataKey="passRate" name="旅程通过率" unit="%" stroke="#0052D9" strokeWidth={2} fill="url(#passGrad)" dot={{ r: 3, fill: '#fff' }} isAnimationActive={false} />}
                {showDuration && <Line yAxisId="duration" type="monotone" dataKey="durationSeconds" name="平均执行耗时" unit="s" stroke="#00A870" strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3, fill: '#fff' }} isAnimationActive={false} />}
                {chartMode === 'breakdown' && [
                  ['brokenLinks', '链接失效', '#E34D59'],
                  ['visualDiff', '视觉回归偏移', '#ED7B2F'],
                  ['domShift', 'DOM 结构变化', '#0052D9'],
                  ['a11y', '无障碍告警', '#7D90A8']
                ].map(([key, label, color]) => (
                  <Bar key={key} yAxisId="findings" dataKey={key} name={label} fill={color} stackId="findings" barSize={22} />
                ))}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="min-w-0 rounded-sm border border-[#E7E7E7] bg-white p-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">用户旅程健康度</h2>
            <button type="button" onClick={onOpenJourneys} className="text-xs font-medium text-[#0052D9] hover:underline">管理旅程</button>
          </div>
          <ul className="space-y-3">
            {journeys.map((journey) => (
              <li key={journey.id}>
                <div className="mb-1 flex items-start gap-2 text-xs">
                  <span className="shrink-0 rounded-xs bg-[#EAF2FF] px-1.5 py-0.5 text-[#0052D9]">{journey.persona}</span>
                  <span className="min-w-0 flex-1 self-center break-words">{journey.name}</span>
                  <span className="shrink-0 self-center font-mono tabular-nums">{journey.passRate == null ? '未运行' : `${journey.passRate}%`}</span>
                </div>
                {journey.passRate != null && (
                  <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-[#EEF0F3]">
                    <div className={`h-full rounded-full ${journey.passRate >= 95 ? 'bg-[#00A870]' : 'bg-[#ED7B2F]'}`} style={{ width: `${journey.passRate}%` }} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* 底部：最近执行记录与 CI 门禁动态 */}
      <div id="dashboard-recent-runs" className="scroll-mt-32 bg-white border border-[#E7E7E7] rounded-[4px] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E7E7E7] flex items-center justify-between">
          <div>
            <h2 className="text-[14px] font-semibold text-[#1D2129]">最近执行记录与 CI 门禁动态</h2>
            <p className="text-xs text-[#5E6D82] mt-0.5" aria-live="polite">
              {selectedSite ? `${selectedSite.name} · ` : ''}显示 {recentRuns.length} 条执行记录
            </p>
          </div>
          <button
            onClick={onOpenTasks}
            className="text-xs text-[#0052D9] hover:text-[#266FE8] font-medium cursor-pointer"
          >
            进入任务中心
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#FAFAFA] border-b border-[#E7E7E7] text-[11px] font-medium text-[#5E6D82]">
                <th className="py-2.5 px-4">执行编号 (Run ID)</th>
                <th className="py-2.5 px-3">用户旅程</th>
                <th className="py-2.5 px-3">触发来源</th>
                <th className="py-2.5 px-3">浏览器 / 架构</th>
                <th className="py-2.5 px-3">节点状态</th>
                <th className="py-2.5 px-3">耗时</th>
                <th className="py-2.5 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F0F0] text-xs">
              {recentRuns.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-[#5E6D82]">没有符合条件的执行记录</td></tr>
              )}
              {recentRuns.map((run) => (
                <tr key={run.id} className="hover:bg-[#F7F9FC] transition-colors">
                  <td className="py-2.5 px-4 font-mono text-[#0052D9] font-medium whitespace-nowrap">
                    {run.id}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-[#1D2129]">{run.journeyName}</div>
                    <div className="text-[11px] text-[#8A94A6] mt-0.5">{run.issueSummary}</div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <TriggerBadge type={run.triggerType} label={run.triggerLabel} />
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#4E5969] font-mono">
                      <span>{run.browsers.join(' / ')}</span>
                      <span className="px-1 py-0.2 bg-[#F3F4F7] rounded-[2px] text-[#5E6D82]">
                        {run.arch}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={run.status} />
                      <span className="text-[11px] font-mono text-[#5E6D82] tabular-nums">
                        {run.passedSteps}/{run.totalSteps}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-[#5E6D82] whitespace-nowrap">
                    {run.duration}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      onClick={() => onInspectRun(run.id)}
                      className="text-xs text-[#0052D9] hover:underline font-medium cursor-pointer"
                    >
                      查看证据
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 页面 2：用户旅程与 DSL 工作台 (Journeys & DSL Studio)
// ============================================================================

function JourneysDslPage({ journeys, sites, canEdit, defaults, setJourneys, addToast }) {
  const firstJourney = journeys[0];
  const [personaFilter, setPersonaFilter] = useState('全部');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJourneyId, setSelectedJourneyId] = useState(firstJourney.id);
  const [selectedVersion, setSelectedVersion] = useState(firstJourney.currentVersion);
  const [draftYaml, setDraftYaml] = useState(firstJourney.versions[firstJourney.currentVersion].yaml);
  const [showDiff, setShowDiff] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const [activeStepId, setActiveStepId] = useState(firstJourney.steps[0]?.id);
  const detailsRef = useRef(null);
  const yamlRef = useRef(null);
  const scrollToDetails = () => requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ block: 'start' }));

  // 试运行动画状态
  const [dryRunActive, setDryRunActive] = useState(false);
  const [dryRunStepStates, setDryRunStepStates] = useState({});
  const [dryRunLogs, setDryRunLogs] = useState([]);

  const selectedJourney = journeys.find((j) => j.id === selectedJourneyId) || journeys[0];
  const validation = useMemo(() => parseJourneyDsl(draftYaml, selectedJourney.id, defaults), [draftYaml, selectedJourney.id, defaults]);
  const draftSteps = validation.ok ? validation.steps : [];
  const dryRunTimers = useRef([]);

  useEffect(() => () => dryRunTimers.current.forEach(clearTimeout), []);

  const resetDryRun = () => {
    dryRunTimers.current.forEach(clearTimeout);
    dryRunTimers.current = [];
    setDryRunActive(false);
    setDryRunStepStates({});
    setDryRunLogs([]);
  };

  const selectJourney = (journey) => {
    resetDryRun();
    setSelectedJourneyId(journey.id);
    setSelectedVersion(journey.currentVersion);
    setDraftYaml(journey.versions[journey.currentVersion].yaml);
    setActiveStepId(journey.steps[0]?.id);
    setShowDiff(false);
  };

  function openJourney(journey, edit = false, version = journey.currentVersion) {
    if (journey.id !== selectedJourneyId) selectJourney(journey);
    if (edit && canEdit) setEditing({ journey, version });
    else scrollToDetails();
  }

  function jumpToStep(step) {
    setActiveStepId(step.id);
    const input = yamlRef.current;
    if (!input || !step.yamlLine) return;
    const lines = input.value.split('\n');
    const start = lines.slice(0, step.yamlLine - 1).reduce((length, line) => length + line.length + 1, 0);
    input.focus({ preventScroll: true });
    input.setSelectionRange(start, start + (lines[step.yamlLine - 1]?.length ?? 0));
    const lineHeight = parseFloat(getComputedStyle(input).lineHeight);
    input.scrollTop = Math.max(0, (step.yamlLine - 1) * lineHeight - input.clientHeight / 3);
  }

  const handleVersionChange = (version) => {
    resetDryRun();
    setSelectedVersion(version);
    setDraftYaml(selectedJourney.versions[version].yaml);
    setActiveStepId(null);
    setShowDiff(false);
    addToast(`已加载 ${selectedJourney.id} 快照 ${version}`, 'info');
  };

  function saveEditedJourney(journey, editedDsl) {
    const [major, minor, patch] = journey.currentVersion.slice(1).split('.').map(Number);
    const nextVersion = `v${major}.${minor}.${patch + 1}`;
    const yaml = editedDsl.withVersion(nextVersion.slice(1));
    const hosts = [...new Set(editedDsl.steps.flatMap((step) => step.site.split(/\s*(?:→|->)\s*/)))];
    const updated = {
      ...journey,
      name: editedDsl.name,
      persona: JOURNEY_PERSONAS.includes(editedDsl.persona) ? editedDsl.persona : journey.persona,
      sites: hosts.map((host) => sites.find((site) => site.domain === host)?.name ?? host),
      steps: editedDsl.steps,
      currentVersion: nextVersion,
      versions: { [nextVersion]: { updatedAt: '刚刚', author: '当前演示成员', yaml }, ...journey.versions }
    };
    setJourneys((previous) => previous.map((item) => item.id === journey.id ? updated : item));
    selectJourney(updated);
    setEditing(null);
    scrollToDetails();
    addToast(`已发布可版本化旅程 DSL 快照 ${nextVersion}`, 'success');
  }

  const handleDryRun = () => {
    if (!canEdit || dryRunActive || !validation.ok) return;
    const { steps } = validation;
    setDryRunActive(true);
    setDryRunStepStates({});
    setDryRunLogs([`[DSL] 模拟试运行 ${selectedJourney.id}@${selectedVersion}，共 ${steps.length} 个只读节点`]);

    dryRunTimers.current = steps.map((step, index) => setTimeout(() => {
      const status = selectedJourney.id === 'JRN-002' && step.action === 'SNAPSHOT' ? 'warning'
        : selectedJourney.id === 'JRN-003' && step.action === 'VERIFY_LINKS' ? 'failed' : 'passed';
      const label = { passed: 'PASS', warning: 'WARN', failed: 'FAIL' }[status];
      setActiveStepId(step.id);
      setDryRunStepStates((previous) => ({ ...previous, [step.id]: status }));
      setDryRunLogs((previous) => [...previous,
        `[${label}] ${step.name} · ${step.action} · ${step.target || step.selector || step.site} · 重试 ${step.retry} 次／超时 ${step.timeout}`
      ]);
      if (index === steps.length - 1) {
        setDryRunActive(false);
        setDryRunLogs((previous) => [...previous, '[DSL] 模拟试运行结束。']);
        addToast(`旅程 ${selectedJourney.id} 模拟试运行完成`, 'success');
      }
    }, (index + 1) * 480));
  };
  const personas = ['全部', ...JOURNEY_PERSONAS];
  const filteredJourneys = journeys.filter((j) => {
    const matchPersona = personaFilter === '全部' || j.persona === personaFilter;
    const matchSearch =
      !searchQuery.trim() ||
      j.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      j.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      j.sites.some((s) => s.includes(searchQuery));
    return matchPersona && matchSearch;
  });
  const pagination = useJourneyPagination(filteredJourneys.length);

  // 计算与上一版本的 Diff
  const versionList = Object.keys(selectedJourney.versions);
  const prevVersionKey = versionList[versionList.indexOf(selectedVersion) + 1] ?? versionList.find((version) => version !== selectedVersion);
  const diffLines = useMemo(() => {
    if (!showDiff) return [];
    return computeLineDiff(selectedJourney.versions[prevVersionKey]?.yaml || '', draftYaml);
  }, [showDiff, prevVersionKey, selectedJourney, draftYaml]);

  if ((creating || editing) && canEdit) {
    const nextNumber = Math.max(...journeys.map((journey) => Number(journey.id.slice(4)))) + 1;
    const nextId = editing?.journey.id ?? `JRN-${String(nextNumber).padStart(3, '0')}`;
    const metadata = editing && { slug: nextId, name: editing.journey.name, persona: editing.journey.persona };
    const existingSource = editing?.journey.versions[editing.version].yaml;
    return (
        <JourneyCreationPage initialSlug={nextId} initialRole={metadata?.persona ?? (personaFilter === '全部' ? '开发者' : personaFilter)}
          initialUrl="https://openkylin.top/" onCancel={() => { setCreating(false); setEditing(null); if (editing) scrollToDetails(); }}
          editing={editing && {
            initialForm: readJourneyForm(existingSource, metadata), initialSource: { source: existingSource, format: 'yaml' },
            versionLabel: editing.version, readForm: (value) => readJourneyForm(value, metadata),
          }}
          renderDsl={(form) => previewJourneySource(form, defaults)}
          save={(form, source) => {
            const validation = parseJourneyDsl(source, nextId, defaults);
            if (!validation.ok) throw new ApiFailure(422, validation.message);
            if (editing) { saveEditedJourney(editing.journey, validation); return; }
            const domains = [...new Set(validation.steps.flatMap((step) => step.site.split(/\s*→\s*/)))];
            const created = {
              id: nextId, name: form.name, persona: form.persona, steps: validation.steps, status: 'pending',
              lastRunAt: '未运行', avgDuration: '--', passRate: null, currentVersion: 'v1.0.0',
              sites: domains.map((domain) => sites.find((site) => site.domain === domain)?.name ?? domain),
              versions: { 'v1.0.0': { updatedAt: '刚刚', author: '管理员 · QA', yaml: source } }
            };
            setJourneys((prev) => [created, ...prev]);
            selectJourney(created);
            setPersonaFilter('全部');
            setSearchQuery('');
            pagination.showItem(0);
            setCreating(false);
            addToast(`已创建新用户旅程 ${created.id}`, 'success');
          }}
        />
    );
  }

  return (
    <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      {/* 页头 */}
      <PageHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-[18px] font-semibold text-[#1D2129]">用户旅程与 DSL 工作台</h1>
            <p className="text-xs text-[#5E6D82] mt-0.5">
              按社区 5 类核心角色编排跨站点只读旅程，提供版本化 YAML DSL 和模拟试运行
            </p>
          </div>
          <button
            onClick={() => setCreating(true)}
            disabled={!canEdit}
            className="inline-flex items-center gap-1.5 bg-[#0052D9] hover:bg-[#266FE8] text-white text-xs font-medium px-3 py-1.5 rounded-[3px] cursor-pointer self-start sm:self-auto disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新建用户旅程</span>
          </button>
        </div>
      </PageHeader>

      {/* 角色标签栏 + 搜索框 */}
      <div className="bg-white border border-[#E7E7E7] rounded-[4px] p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {personas.map((p) => {
            const count = p === '全部' ? journeys.length : journeys.filter((j) => j.persona === p).length;
            const active = personaFilter === p;
            return (
              <button
                key={p}
                onClick={() => { setPersonaFilter(p); pagination.showItem(0); }}
                className={`px-2.5 py-1 rounded-[3px] text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#F2F6FF] text-[#0052D9] font-medium border border-[#B5C7FF]'
                    : 'text-[#5E6D82] hover:bg-[#F3F4F7] border border-transparent'
                }`}
              >
                {p} <span className="font-mono text-[11px] opacity-80">({count})</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-64">
          <Search className="w-3.5 h-3.5 text-[#8A94A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); pagination.showItem(0); }}
            placeholder="搜索旅程编号、名称或站点..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#DCDCDC] rounded-[3px] focus:outline-none focus:border-[#0052D9]"
          />
        </div>
      </div>

      {/* 旅程资产列表表格 */}
      <section ref={pagination.sectionRef} className="bg-white border border-[#E7E7E7] rounded-[4px] overflow-hidden">
        <div data-journey-table-scroll className="overflow-x-auto">
          <table aria-label="用户旅程列表" className="journey-table w-full min-w-[920px] text-left border-collapse">
            <thead>
              <tr className="bg-[#FAFAFA] border-b border-[#E7E7E7] text-[11px] font-medium text-[#5E6D82]">
                <th className="py-2.5 px-4">编号</th>
                <th className="py-2.5 px-3">旅程名称</th>
                <th className="py-2.5 px-3">目标角色</th>
                <th className="py-2.5 px-3">跨站链路</th>
                <th className="py-2.5 px-3">节点 / 版本</th>
                <th className="py-2.5 px-3">最新状态</th>
                <th className="py-2.5 px-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F0F0] text-xs">
              {filteredJourneys.slice(pagination.start, pagination.end).map((j) => {
                const isSelected = j.id === selectedJourney.id;
                return (
                  <tr
                    key={j.id}
                    onClick={() => openJourney(j)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#F2F6FF]' : 'hover:bg-[#FAFAFA]'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-mono font-medium text-[#0052D9] whitespace-nowrap">
                      {j.id}
                    </td>
                    <td className="py-2.5 px-3"><button type="button" title={j.name} aria-pressed={isSelected}
                      className="block w-full truncate text-left font-medium text-[#1D2129] hover:text-[#0052D9]">{j.name}</button></td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 bg-[#F3F4F7] text-[#4E5969] rounded-[2px] text-[11px]">
                        {j.persona}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <div title={j.sites.join(' → ')} className="flex items-center gap-1 overflow-hidden whitespace-nowrap text-[11px] text-[#5E6D82]">
                        {j.sites.map((s, idx) => (
                          <React.Fragment key={s}>
                            <span className="shrink-0 px-1.5 py-0.2 bg-white border border-[#E7E7E7] rounded-[2px]">
                              {s}
                            </span>
                            {idx < j.sites.length - 1 && (
                              <ArrowRight className="w-3 h-3 shrink-0 text-[#A6B3C6]" />
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#5E6D82] whitespace-nowrap">
                      {j.steps.length} 节点 · <span className="text-[#1D2129]">{j.currentVersion}</span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusBadge status={j.status} />
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openJourney(j, canEdit);
                        }}
                        className="text-xs text-[#0052D9] hover:underline font-medium mr-3 cursor-pointer"
                      >
                        {canEdit ? '编辑 DSL' : '查看 DSL'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!filteredJourneys.length && <tr><td colSpan={7} className="px-4 text-center text-[#5E6D82]">没有符合条件的旅程。</td></tr>}
            </tbody>
          </table>
        </div>
        <JourneyPageControls pagination={pagination} />
      </section>

      {/* ================= 分栏式 DSL 可视化编排与代码工作台 ================= */}
      <section ref={detailsRef} aria-label="旅程节点详情" className="scroll-mt-24 bg-white border border-[#E7E7E7] rounded-[4px] overflow-hidden">
        {/* 工作台顶栏 */}
        <div className="px-4 py-3 border-b border-[#E7E7E7] bg-[#FAFAFA] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <Code2 className="w-4 h-4 text-[#0052D9] shrink-0" />
            <span className="font-mono text-xs font-semibold text-[#0052D9]">{selectedJourney.id}</span>
            <h2 className="text-sm font-semibold text-[#1D2129]">{selectedJourney.name}</h2>

            {/* 版本下拉选择器 */}
            <select
              aria-label="旅程 DSL 版本"
              value={selectedVersion}
              onChange={(e) => handleVersionChange(e.target.value)}
              className="ml-1 text-xs font-mono bg-white border border-[#DCDCDC] rounded-[3px] px-2 py-1 text-[#1D2129] outline-none focus:border-[#0052D9] cursor-pointer"
            >
              {versionList.map((ver, i) => (
                <option key={ver} value={ver}>
                  {ver} {i === 0 ? '(当前)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowDiff(!showDiff)}
              disabled={!prevVersionKey}
              aria-expanded={showDiff}
              className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-[3px] border cursor-pointer transition-colors ${
                showDiff
                  ? 'bg-[#F2F6FF] border-[#0052D9] text-[#0052D9] font-medium'
                  : 'bg-white border-[#DCDCDC] text-[#4E5969] hover:bg-[#F3F4F7]'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>版本对比 Diff</span>
            </button>

            {canEdit && <button type="button"
              onClick={() => openJourney(selectedJourney, true, selectedVersion)}
              className="inline-flex items-center gap-1.5 bg-white hover:bg-[#F7F8FA] border border-[#DCDCDC] text-[#1D2129] text-xs px-2.5 py-1.5 rounded-[3px] cursor-pointer disabled:opacity-50"
            >
              <Edit3 className="w-3.5 h-3.5 text-[#5E6D82]" />
              <span>编辑 DSL</span>
            </button>}

            <button
              onClick={handleDryRun}
              disabled={!canEdit || !validation.ok || dryRunActive}
              className="inline-flex items-center gap-1.5 bg-[#0052D9] hover:bg-[#266FE8] disabled:opacity-60 text-white text-xs font-medium px-3 py-1.5 rounded-[3px] cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{dryRunActive ? 'Playwright 执行中...' : '试运行（Playwright）'}</span>
            </button>
          </div>
        </div>

        <p role={validation.ok ? 'status' : 'alert'}
          className={`whitespace-pre-wrap border-b border-[#E7E7E7] px-4 py-2 text-xs ${validation.ok ? 'bg-[#F0FBF5] text-[#00845B]' : 'bg-[#FFF3F3] text-[#B42335]'}`}>
          {validation.ok ? `YAML 校验通过 · ${draftSteps.length} 个节点`
            : `YAML 校验失败：${validation.message}`}
        </p>
        {/* 左右分栏主区域 */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#E7E7E7]">
          {/* 左栏：可视化跨站步骤流水线 (5 cols) */}
          <div className="lg:col-span-5 p-4 bg-[#FAFBFD] max-h-[520px] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-[#1D2129]">
                可视化节点编排 ({draftSteps.length} 节点)
              </span>
              <span className="text-[11px] text-[#8A94A6]">点击节点定位 DSL 行</span>
            </div>

            <div className="space-y-2.5 relative">
              {draftSteps.map((step, idx) => {
                const isSelected = activeStepId === step.id;
                const runState = dryRunStepStates[step.id];
                return (
                  <button type="button" aria-pressed={isSelected}
                    key={step.id}
                    onClick={() => jumpToStep(step)}
                    className={`block w-full p-3 text-left rounded-[4px] border bg-white cursor-pointer transition-all ${
                      isSelected
                        ? 'border-[#0052D9] ring-1 ring-[#0052D9]/20'
                        : 'border-[#E7E7E7] hover:border-[#B5C7FF]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-[3px] text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 ${
                            runState === 'passed'
                              ? 'bg-[#E3F9E9] text-[#00A870]'
                              : runState === 'failed'
                              ? 'bg-[#FFF0ED] text-[#E34D59]'
                              : runState === 'warning'
                              ? 'bg-[#FFF1E9] text-[#ED7B2F]'
                              : runState === 'running'
                              ? 'bg-[#0052D9] text-white animate-pulse'
                              : isSelected
                              ? 'bg-[#0052D9] text-white'
                              : 'bg-[#F3F4F7] text-[#5E6D82]'
                          }`}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-xs font-medium text-[#1D2129] truncate">
                          {step.name}
                        </span>
                      </div>

                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-[2px] bg-[#F2F6FF] text-[#0052D9] shrink-0">
                        {step.action}
                      </span>
                    </div>

                    <div className="mt-2 pl-7 flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[11px] font-mono text-[#5E6D82] bg-[#F7F8FA] px-1.5 py-0.5 rounded-[2px] border border-[#EFEFEF]">
                        {step.site}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {step.checks.map((c) => (
                          <span
                            key={c}
                            className="text-[10px] px-1.5 py-0.2 bg-[#FAFAFA] border border-[#E7E7E7] text-[#5E6D82] rounded-[2px]"
                          >
                            {c}
                          </span>
                        ))}
                        <span className="text-[10px] font-mono text-[#8A94A6]">
                          R{step.retry}·{step.timeout}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 右栏：只读 YAML DSL / Diff 视图 */}
          <div className="lg:col-span-7 flex flex-col bg-[#1B1F2A] text-[#E5EAF3]">
            <div className="px-3.5 py-2 border-b border-[#2C3242] flex items-center justify-between text-[11px] font-mono text-[#9AA5B8]">
              <div className="flex items-center gap-2">
                <span>{selectedJourney.id.toLowerCase()}.journey.yaml</span>
                <span className="px-1.5 py-0.5 rounded-[2px] bg-[#282D3B] text-[#A8C7FA]">
                  YAML Schema v2
                </span>
              </div>
              {showDiff ? (
                <span className="text-[#ED7B2F]">{prevVersionKey} → {selectedVersion}</span>
              ) : (
                <span>
                  定位节点：
                  <span className="text-[#4B8BF4]">{activeStepId || 'root'}</span>
                </span>
              )}
            </div>

            {showDiff ? (
              <div className="p-3 font-mono text-xs leading-relaxed overflow-auto max-h-[476px] space-y-0.5">
                {diffLines.map((d, i) => (
                  <div
                    key={i}
                    className={`px-2 py-0.5 rounded-[2px] whitespace-pre ${
                      d.type === 'add'
                        ? 'bg-[#00A870]/20 text-[#6EE7B7]'
                        : d.type === 'del'
                        ? 'bg-[#E34D59]/20 text-[#FCA5A5]'
                        : 'text-[#C2CAD8]'
                    }`}
                  >
                    <span className="inline-block w-5 select-none opacity-60">
                      {d.type === 'add' ? '+' : d.type === 'del' ? '-' : ' '}
                    </span>
                    {d.text}
                  </div>
                ))}
              </div>
            ) : (
              <textarea
                ref={yamlRef}
                aria-label="旅程 YAML"
                value={draftYaml}
                readOnly
                spellCheck={false}
                className="w-full flex-1 min-h-[420px] max-h-[476px] bg-[#1B1F2A] text-[#DCE4F0] font-mono text-xs leading-relaxed p-4 outline-none resize-none"
              />
            )}

            {/* 试运行实时终端日志条 */}
            {dryRunLogs.length > 0 && (
              <div className="border-t border-[#2C3242] bg-[#13161E] p-3 max-h-40 overflow-y-auto font-mono text-[11px] space-y-1">
                <div className="flex items-center justify-between text-[#8A94A6] mb-1">
                  <span className="flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-[#00A870]" />
                    Playwright 实时试运行日志
                  </span>
                  <button
                    onClick={() => setDryRunLogs([])}
                    className="hover:text-white cursor-pointer"
                  >
                    清空
                  </button>
                </div>
                {dryRunLogs.map((log, i) => (
                  <div
                    key={i}
                    className={
                      log.includes('[FAIL]')
                        ? 'text-[#F87171]'
                        : log.includes('[WARN]')
                        ? 'text-[#FBBF24]'
                        : log.includes('[PASS]')
                        ? 'text-[#34D399]'
                        : 'text-[#9AA5B8]'
                    }
                  >
                    {log}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

    </div>
  );
}

// ============================================================================
// 页面 3：任务调度与执行中心 (Tasks, Scheduling & CI)
// ============================================================================

function TasksCenterPage({
  runs,
  journeys,
  cronJobs,
  setCronJobs,
  defaultEnvironment,
  defaultArchitecture,
  permissions,
  gateRules,
  onSaveGateRules,
  onOpenQuickRun,
  onInspectRun,
  onTriggerCronNow,
  addToast
}) {
  const [subTab, setSubTab] = useState('runs'); // runs | cron | ci
  const [triggerFilter, setTriggerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [browserFilter, setBrowserFilter] = useState('all');
  const [expandedRun, setExpandedRun] = useState(null);
  const [cronDraft, setCronDraft] = useState(null);

  const saveCronJob = (configuration) => {
    if (!permissions.trigger) return;
    setCronJobs((previous) => {
      if (cronDraft.id) {
        return previous.map((job) => job.id === cronDraft.id ? { ...job, ...configuration } : job);
      }
      const id = `CRON-${String(previous.length + 1).padStart(2, '0')}`;
      return [...previous, { id, lastStatus: 'pending', ...configuration }];
    });
    addToast(cronDraft.id ? '定时策略已更新' : '定时策略已创建', 'success');
    setCronDraft(null);
  };

  // CI Token 状态
  const [tokenVisible, setTokenVisible] = useState(false);
  const [apiToken, setApiToken] = useState('okqa_demo_placeholder');
  const [copiedId, setCopiedId] = useState(null);

  const filteredRuns = runs.filter((r) => {
    if (triggerFilter !== 'all' && r.triggerType !== triggerFilter) return false;
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (browserFilter !== 'all' && !r.browsers.includes(browserFilter)) return false;
    return true;
  });
  const pagination = useTaskPagination(filteredRuns.length, filteredRuns.findIndex(({ id }) => id === expandedRun), () => setExpandedRun(null));

  function toggleDetails(id) {
    pagination.setPage(pagination.page);
    setExpandedRun(expandedRun === id ? null : id);
  }

  const copyText = (id, text) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    addToast('已复制到剪贴板', 'success');
    setTimeout(() => setCopiedId(null), 1800);
  };

  const curlSnippet = `curl -X POST https://qa-api.example.invalid/v1/runs/trigger \\
  -H "Authorization: Bearer ${permissions.ciToken ? apiToken : '$OKQA_API_TOKEN'}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "journeys": ["JRN-001", "JRN-002"],
    "browsers": ["chromium", "firefox", "webkit"],
    "viewports": ["1440x900", "390x844"],
    "arch": "x86_64",
    "prRef": "gitee/openkylin/community-platform#412",
    "gatePolicy": { "failOnBrokenLink": true, "visualDiffMax": 0.01 }
  }'`;

  const giteeCiYaml = `# .gitee/workflows/openkylin-quality-gate.yml
name: openKylin Infrastructure Quality Gate
on:
  pull_request:
    branches: [ main, release/* ]
jobs:
  playwright-journey-gate:
    runs-on: openkylin-runner-x86_64
    steps:
      - name: 触发跨站用户旅程质量门禁
        run: |
          curl -fSL -X POST "$QA_PLATFORM_URL/v1/runs/trigger-sync" \\
            -H "Authorization: Bearer \${{ secrets.OKQA_API_TOKEN }}" \\
            -d '{"env":"ci-preview","journeys":["JRN-001","JRN-002","JRN-006"],"timeout":300}'`;

  return (
    <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      <PageHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-[18px] font-semibold text-[#1D2129]">任务调度与执行中心</h1>
            <p className="text-xs text-[#5E6D82] mt-0.5">
              模拟执行、定时策略和 CI／API 接入示例
            </p>
          </div>
          <button
            onClick={subTab === 'cron' ? () => setCronDraft({}) : onOpenQuickRun}
            disabled={!permissions.trigger}
            className="inline-flex items-center gap-1.5 bg-[#0052D9] hover:bg-[#266FE8] text-white text-xs font-medium px-3 py-1.5 rounded-[3px] cursor-pointer self-start sm:self-auto disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{subTab === 'cron' ? '新建定时策略' : '新建巡检任务'}</span>
          </button>
        </div>
      </PageHeader>

      {/* 子标签页 */}
      <div className="flex items-center gap-5 overflow-x-auto rounded-t-[4px] border border-[#E7E7E7] bg-white px-4">
        {[
          { id: 'runs', label: `执行任务列表 (${runs.length})`, icon: Activity },
          { id: 'cron', label: `定时调度 Cron (${cronJobs.length})`, icon: CalendarClock },
          { id: 'ci', label: 'CI / API 触发集成', icon: Webhook },
          { id: 'gate', label: 'CI 质量门禁', icon: ShieldCheck }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-3 text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'border-[#0052D9] text-[#0052D9]'
                  : 'border-transparent text-[#5E6D82] hover:text-[#1D2129]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: 执行任务列表 */}
      {subTab === 'runs' && (
        <div className="bg-white border border-[#E7E7E7] rounded-[4px] overflow-hidden -mt-4 border-t-0 rounded-t-none [container-type:inline-size]">
          {/* 筛选工具条 */}
          <div className="p-3.5 border-b border-[#E7E7E7] flex flex-wrap items-center gap-2.5 bg-[#FAFAFA] text-xs">
            <div className="flex items-center gap-1.5 text-[#5E6D82]">
              <Filter className="w-3.5 h-3.5" />
              <span>筛选：</span>
            </div>
            <select
              aria-label="触发来源筛选"
              value={triggerFilter}
              onChange={(e) => { setTriggerFilter(e.target.value); pagination.reset(); }}
              className="bg-white border border-[#DCDCDC] rounded-[3px] px-2.5 py-1 text-xs outline-none focus:border-[#0052D9]"
            >
              <option value="all">全部触发方式</option>
              <option value="manual">手动触发</option>
              <option value="cron">定时 Cron</option>
              <option value="ci">CI 门禁</option>
              <option value="api">API Webhook</option>
            </select>

            <select
              aria-label="任务状态筛选"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); pagination.reset(); }}
              className="bg-white border border-[#DCDCDC] rounded-[3px] px-2.5 py-1 text-xs outline-none focus:border-[#0052D9]"
            >
              <option value="all">全部状态</option>
              <option value="running">执行中</option>
              <option value="passed">通过</option>
              <option value="warning">视觉告警</option>
              <option value="failed">失败</option>
              <option value="timed_out">超时</option>
              <option value="cancelled">已取消</option>
            </select>

            <select
              aria-label="浏览器筛选"
              value={browserFilter}
              onChange={(e) => { setBrowserFilter(e.target.value); pagination.reset(); }}
              className="bg-white border border-[#DCDCDC] rounded-[3px] px-2.5 py-1 text-xs outline-none focus:border-[#0052D9]"
            >
              <option value="all">全部浏览器</option>
              <option value="Chromium">Chromium</option>
              <option value="Firefox">Firefox</option>
              <option value="WebKit">WebKit</option>
            </select>
          </div>

          <div role="region" aria-label="执行任务列表，可横向滚动" tabIndex={0} className="overflow-x-auto">
            <table className="w-full min-w-[72rem] table-fixed border-collapse text-left">
              <colgroup>
                <col className="w-[13%]" />
                <col className="w-[17%]" />
                <col className="w-[10%]" />
                <col className="w-[15%]" />
                <col className="w-[18%]" />
                <col className="w-[7%]" />
                <col className="w-[13%]" />
                <col className="w-[7%]" />
              </colgroup>
              <thead className="border-b border-[#E7E7E7] bg-[#F7F8FA] text-xs text-[#4E5969]">
                <tr className="[&>th]:px-3 [&>th]:py-3 [&>th]:font-medium">
                  <th scope="col">任务 ID</th>
                  <th scope="col">旅程与环境</th>
                  <th scope="col">触发来源</th>
                  <th scope="col">浏览器矩阵与视口</th>
                  <th scope="col">执行进度与结论</th>
                  <th scope="col">状态</th>
                  <th scope="col">开始时间 / 耗时</th>
                  <th scope="col" className="text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDEEF0] text-sm">
                {filteredRuns.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-[#5E6D82]">没有符合筛选条件的任务</td></tr>
                )}
                {filteredRuns.slice(pagination.start, pagination.end).map((run) => {
                  const journey = journeys.find((item) => item.id === run.journeyId);
                  const expanded = expandedRun === run.id;
                  const detailId = `preview-run-details-${run.id}`;
                  return (
                    <React.Fragment key={run.id}>
                      <tr onClick={() => toggleDetails(run.id)} className={`cursor-pointer [&>td]:px-3 [&>td]:py-4 ${expanded ? 'bg-[#F2F6FF]' : 'hover:bg-[#F7F9FC]'}`}>
                        <td><button type="button" onClick={(event) => { event.stopPropagation(); onInspectRun(run.id); }}
                          className="whitespace-nowrap font-mono text-xs font-semibold text-[#0052D9] hover:underline">{run.id}</button></td>
                        <td className="break-words">
                          <div className="font-medium">{run.journeyName}</div>
                          <div className="mt-1 text-xs text-[#5E6D82]">
                            {[run.journeyId, journey?.persona, RUN_ENVIRONMENTS[run.env]].filter(Boolean).join(' · ')}
                          </div>
                        </td>
                        <td className="break-words">
                          <TriggerBadge type={run.triggerType} label={run.triggerLabel} />
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {run.browsers.map((browser) => <span key={browser} className="rounded-xs bg-[#F3F4F7] px-1.5 py-0.5 text-xs">{browser}</span>)}
                          </div>
                          <div className="mt-1 font-mono text-xs text-[#5E6D82]">{run.viewports.join(' / ')} · {run.arch}</div>
                        </td>
                        <td className="break-words">
                          {run.status === 'running' ? (
                            <div className="max-w-sm space-y-1.5">
                              <div className="flex items-start justify-between gap-2 text-xs text-[#0052D9]">
                                <span>{run.issueSummary}</span>
                                <span className="font-mono">{run.progress}%</span>
                              </div>
                              <progress value={run.progress} max={100} aria-label={`任务 ${run.id} 进度`}
                                className="block h-1.5 w-full overflow-hidden rounded-full accent-[#0052D9]" />
                            </div>
                          ) : (
                            <>
                              <div className="flex flex-wrap gap-x-2 text-xs">
                                <span className="text-[#00845B]">通过 {run.passedSteps}/{run.totalSteps}</span>
                                {run.warningSteps > 0 && <span className="text-[#A55012]">告警 {run.warningSteps}</span>}
                                {run.failedSteps > 0 && <span className="text-[#B42335]">失败 {run.failedSteps}</span>}
                              </div>
                              <div className="mt-1 text-xs text-[#5E6D82]">{run.issueSummary}</div>
                            </>
                          )}
                        </td>
                        <td><StatusBadge status={run.status} text={run.status === 'warning' ? '告警' : undefined} /></td>
                        <td className="font-mono text-xs text-[#4E5969]">
                          <div className="whitespace-nowrap text-[11px]">{run.startedAt}</div>
                          <div className="mt-1 text-[#5E6D82]">{run.duration}</div>
                        </td>
                        <td><div className="flex flex-wrap justify-end gap-x-3 gap-y-1 whitespace-nowrap">
                          <button type="button" onClick={(event) => { event.stopPropagation(); onInspectRun(run.id); }}
                            className="text-xs font-medium text-[#0052D9] hover:underline">查看证据</button>
                          <button type="button" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}
                            onClick={(event) => { event.stopPropagation(); toggleDetails(run.id); }}
                            className="inline-flex items-center gap-0.5 text-xs font-medium text-[#0052D9] hover:underline">
                            {expanded ? '收起节点' : '查看节点'}<ChevronDown aria-hidden="true" className={'size-3' + (expanded ? ' rotate-180' : '')} />
                          </button>
                        </div></td>
                      </tr>
                      {expanded && <tr><td colSpan={8} className="bg-[#F7F8FA] p-0">
                        <div id={detailId} className="sticky left-0 w-[100cqw] max-w-full p-3">
                          <PreviewTaskDetails run={run} steps={run.journeySteps ?? journey?.steps ?? []} />
                        </div>
                      </td></tr>}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PageControls label="任务分页" pagination={pagination} />
        </div>
      )}

      {/* TAB 2: 定时调度 Cron */}
      {subTab === 'cron' && (
        <div className="bg-white border border-[#E7E7E7] rounded-[4px] overflow-hidden -mt-4 border-t-0 rounded-t-none">
          <div className="border-b border-[#E7E7E7] px-4 py-3 text-xs text-[#5E6D82]">
            调度时区 {SCHEDULE_TIME_ZONE} · 启用的策略在当前预览打开期间自动模拟执行
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[68rem] text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFAFA] border-b border-[#E7E7E7] text-[11px] font-medium text-[#5E6D82]">
                  <th className="py-2.5 px-4">策略名称</th>
                  <th className="py-2.5 px-3">Cron 表达式</th>
                  <th className="py-2.5 px-3">覆盖旅程与矩阵</th>
                  <th className="py-2.5 px-3">下次执行时间</th>
                  <th className="py-2.5 px-3">最近结果</th>
                  <th className="py-2.5 px-3">启停开关</th>
                  <th className="py-2.5 px-4 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0] text-xs">
                {cronJobs.map((job) => (
                  <tr key={job.id} className="hover:bg-[#FAFAFA]">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#1D2129]">{job.name}</div>
                      <div className="text-[11px] font-mono text-[#8A94A6]">{job.id}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-mono text-[#0052D9] bg-[#F2F6FF] px-2 py-0.5 rounded-[2px] inline-block">
                        {job.cron}
                      </div>
                      <div className="text-[11px] text-[#5E6D82] mt-0.5">{CRON_PRESETS.find((item) => item.cron === job.cron)?.label ?? '自定义计划'}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-[#1D2129]">{job.journeyIds.length === 1
                        ? journeys.find((journey) => journey.id === job.journeyIds[0])?.name ?? job.journeyIds[0]
                        : `${job.journeyIds.length} 条旅程 · ${job.journeyIds.join(' / ')}`}</div>
                      <div className="mt-0.5 text-[11px] text-[#5E6D82]">{RUN_ENVIRONMENTS[job.env]} · {job.browsers.join(' / ')} · {job.viewports.join(' / ')} · {job.arch}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[#4E5969] whitespace-nowrap">
                      {job.nextRunAt == null ? '已暂停' : runDateFormat.format(job.nextRunAt)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <StatusBadge status={job.lastStatus} text={job.lastStatus === 'pending' ? '未运行' : undefined} />
                      {job.lastRunAt && <div className="mt-0.5 font-mono text-[11px] text-[#5E6D82]">{runDateFormat.format(job.lastRunAt)}</div>}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        role="switch"
                        disabled={!permissions.trigger}
                        aria-checked={job.enabled}
                        aria-label={`定时策略 ${job.name}`}
                        onClick={() => {
                          const enabled = !job.enabled;
                          const nextRunAt = enabled ? nextCronTime(job.cron) : null;
                          setCronJobs((prev) =>
                            prev.map((c) => (c.id === job.id ? { ...c, enabled, nextRunAt } : c))
                          );
                          addToast(`${job.enabled ? '已暂停' : '已启用'}定时策略：${job.name}`, 'info');
                        }}
                        className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer ${
                          job.enabled ? 'bg-[#0052D9]' : 'bg-[#DCDCDC]'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 rounded-full bg-white transition-transform ${
                            job.enabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="flex justify-end gap-3">
                        <button type="button" disabled={!permissions.trigger} onClick={() => setCronDraft(job)} className="text-xs font-medium text-[#0052D9] hover:underline disabled:text-[#8A94A6]">编辑</button>
                        <button type="button" disabled={!permissions.trigger || job.lastStatus === 'running'} onClick={() => onTriggerCronNow(job)}
                          className="text-xs font-medium text-[#0052D9] hover:underline disabled:text-[#8A94A6] disabled:no-underline">
                          立即执行
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {cronDraft && permissions.trigger && (
        <CronScheduleDialog job={cronDraft} journeys={journeys} defaultEnvironment={defaultEnvironment}
          defaultArchitecture={defaultArchitecture} onClose={() => setCronDraft(null)} onSave={saveCronJob} />
      )}

      {subTab === 'gate' && (
        <div className="-mt-4 rounded-b-sm border border-t-0 border-[#E7E7E7] bg-white">
          <GateWorkspace rules={gateRules} runs={runs} canEdit={permissions.ciToken} onSave={onSaveGateRules} onInspect={onInspectRun} />
        </div>
      )}

      {/* TAB 3: CI / API 触发集成 */}
      {subTab === 'ci' && (
        <div className="bg-white border border-[#E7E7E7] rounded-[4px] p-4 space-y-4 -mt-4 border-t-0 rounded-t-none">
          {/* Token 管理条 */}
          <div className="p-3.5 rounded-[4px] bg-[#F7F8FA] border border-[#E7E7E7] flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#1D2129] flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5 text-[#0052D9]" />
                <span>CI / OpenAPI 调用凭证 (Bearer Token)</span>
              </div>
              <p className="text-[11px] text-[#5E6D82] mt-0.5">
                用于 Gitee PR 门禁流水线与外部告警系统触发测试任务并回写质量评审报告
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center bg-white border border-[#DCDCDC] rounded-[3px] px-2.5 py-1.5 font-mono text-xs text-[#1D2129]">
                <span>{permissions.ciToken && tokenVisible ? apiToken : 'okqa_demo_••••••••••••••••••••••••'}</span>
                <button
                  disabled={!permissions.ciToken}
                  onClick={() => setTokenVisible(!tokenVisible)}
                  className="ml-2 text-[#5E6D82] hover:text-[#1D2129] cursor-pointer"
                >
                  {tokenVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                disabled={!permissions.ciToken}
                onClick={() => copyText('token', apiToken)}
                className="px-2.5 py-1.5 bg-white border border-[#DCDCDC] hover:bg-[#F3F4F7] rounded-[3px] text-xs flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'token' ? <Check className="w-3.5 h-3.5 text-[#00A870]" /> : <Copy className="w-3.5 h-3.5 text-[#5E6D82]" />}
                <span>复制</span>
              </button>
              <button
                disabled={!permissions.ciToken}
                onClick={() => {
                  setApiToken(`okqa_demo_${crypto.randomUUID()}`);
                  addToast('已重置当前预览的示例 Token', 'info');
                }}
                className="px-2.5 py-1.5 bg-white border border-[#DCDCDC] hover:bg-[#FFF0ED] hover:text-[#E34D59] hover:border-[#F8B4B4] rounded-[3px] text-xs cursor-pointer"
              >
                重置密钥
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* REST API Webhook */}
            <div className="border border-[#E7E7E7] rounded-[4px] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#FAFAFA] border-b border-[#E7E7E7] flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1D2129]">REST API 触发示例 (cURL)</span>
                <button
                  onClick={() => copyText('curl', curlSnippet)}
                  className="text-xs text-[#0052D9] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'curl' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>复制命令</span>
                </button>
              </div>
              <pre className="p-3.5 bg-[#1B1F2A] text-[#DCE4F0] font-mono text-[11px] leading-relaxed overflow-x-auto">
                {curlSnippet}
              </pre>
            </div>

            {/* Gitee CI 门禁流水线 */}
            <div className="border border-[#E7E7E7] rounded-[4px] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#FAFAFA] border-b border-[#E7E7E7] flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1D2129]">Gitee CI / PR 质量门禁配置 (YAML)</span>
                <button
                  onClick={() => copyText('ci', giteeCiYaml)}
                  className="text-xs text-[#0052D9] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'ci' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>复制配置</span>
                </button>
              </div>
              <pre className="p-3.5 bg-[#1B1F2A] text-[#DCE4F0] font-mono text-[11px] leading-relaxed overflow-x-auto">
                {giteeCiYaml}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 全局抽屉：快捷发起巡检任务 (Quick Run Drawer)
// ============================================================================

function CronScheduleDialog({ job, journeys, defaultEnvironment, defaultArchitecture, onClose, onSave }) {
  const dialogRef = useRef(null);
  const [cron, setCron] = useState(job.cron ?? CRON_PRESETS[0].cron);
  const [error, setError] = useState('');
  const title = job.id ? '编辑定时策略' : '新建定时策略';
  const fieldClass = 'mt-1 w-full rounded-sm border border-[#DCDCDC] bg-white px-3 py-2 text-sm outline-none focus:border-[#0052D9]';
  const previewTime = useMemo(() => {
    try {
      return nextCronTime(cron);
    } catch {
      return null;
    }
  }, [cron]);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const handleSubmit = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = form.get('name').trim();
    const journeyIds = form.getAll('journeyIds');
    const browsers = form.getAll('browsers');
    const viewports = form.getAll('viewports');
    if (!name || !journeyIds.length || !browsers.length || !viewports.length) {
      setError('请填写策略名称，并至少选择一条旅程、一个浏览器和一个视口。');
      return;
    }
    if (previewTime == null) {
      setError('请输入有效的五段 Cron 表达式。');
      return;
    }
    const enabled = form.has('enabled');
    const expression = cron.trim().replace(/\s+/g, ' ');
    onSave({
      name, cron: expression, journeyIds, browsers, viewports, enabled,
      env: form.get('env'),
      arch: form.get('arch'),
      nextRunAt: enabled ? nextCronTime(expression) : null
    });
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="cron-dialog-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-sm border border-[#E7E7E7] bg-white text-[#1D2129] shadow-xl backdrop:bg-black/40">
      <form onSubmit={handleSubmit}>
        <div className="flex items-center justify-between gap-3 border-b border-[#E7E7E7] px-4 py-3.5">
          <h2 id="cron-dialog-title" className="text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="关闭定时策略表单" className="p-1 text-[#5E6D82] hover:text-[#1D2129]"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-4 p-4 text-sm sm:grid-cols-2">
          <label className="sm:col-span-2">策略名称
            <input name="name" required defaultValue={job.name} placeholder="例如：工作日文档可用性巡检" className={fieldClass} />
          </label>
          <label>目标环境
            <select name="env" defaultValue={job.env ?? defaultEnvironment} className={fieldClass}>
              {Object.entries(RUN_ENVIRONMENTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>执行架构
            <select name="arch" defaultValue={job.arch ?? defaultArchitecture} className={fieldClass}>
              {RUN_ARCHITECTURES.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label>Cron 模板
            <select value={CRON_PRESETS.some((item) => item.cron === cron) ? cron : 'custom'}
              onChange={(event) => { if (event.target.value !== 'custom') setCron(event.target.value); else setCron(''); }} className={fieldClass}>
              <option value="custom">自定义</option>
              {CRON_PRESETS.map((item) => <option key={item.cron} value={item.cron}>{item.label}</option>)}
            </select>
          </label>
          <label>Cron 表达式
            <input required value={cron} maxLength={100} onChange={(event) => setCron(event.target.value)}
              placeholder="分 时 日 月 周" className={`font-mono ${fieldClass}`} />
          </label>
          <p aria-live="polite" className="rounded-sm bg-[#F3F4F7] px-3 py-2 text-xs text-[#4E5969] sm:col-span-2">
            {previewTime == null ? '输入五段数字表达式，可使用范围、列表及步长。'
              : `下次计划时间 ${runDateFormat.format(previewTime)} · ${SCHEDULE_TIME_ZONE}`}
          </p>
          <fieldset className="space-y-2 rounded-sm border border-[#E7E7E7] px-3 py-2 sm:col-span-2">
            <legend className="px-1 font-medium">用户旅程</legend>
            <div className="grid max-h-36 gap-2 overflow-y-auto sm:grid-cols-2">
              {journeys.map((journey) => (
                <label key={journey.id} className="flex items-start gap-2 text-xs">
                  <input type="checkbox" name="journeyIds" value={journey.id}
                    defaultChecked={(job.journeyIds ?? [journeys[0]?.id]).includes(journey.id)} className="mt-0.5 accent-[#0052D9]" />
                  <span><span className="font-mono text-[#0052D9]">{journey.id}</span> {journey.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {[
            { label: '执行浏览器', name: 'browsers', options: RUN_BROWSERS, selected: job.browsers ?? [RUN_BROWSERS[0]] },
            { label: '响应式视口', name: 'viewports', options: RUN_VIEWPORTS, selected: job.viewports ?? [RUN_VIEWPORTS[0]] }
          ].map(({ label, name, options, selected }) => (
            <fieldset key={name} className="min-w-0 rounded-sm border border-[#E7E7E7] px-3 py-2">
              <legend className="px-1 font-medium">{label}</legend>
              <div className="flex flex-wrap gap-3 text-xs">
                {options.map((option) => (
                  <label key={option} className="flex items-center gap-1.5">
                    <input type="checkbox" name={name} value={option} defaultChecked={selected.includes(option)} className="accent-[#0052D9]" /> {option}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <label className="flex items-center gap-2">
            <input type="checkbox" name="enabled" defaultChecked={job.enabled ?? true} className="accent-[#0052D9]" /> 启用定时策略
          </label>
          {error && <p role="alert" className="text-sm text-[#B42335] sm:col-span-2">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-[#E7E7E7] bg-[#FAFAFA] px-4 py-3 text-xs">
          <button type="button" onClick={onClose} className="rounded-sm border border-[#DCDCDC] bg-white px-3 py-2 hover:bg-[#F7F8FA]">取消</button>
          <button type="submit" className="rounded-sm bg-[#0052D9] px-3 py-2 font-medium text-white hover:bg-[#266FE8]">保存策略</button>
        </div>
      </form>
    </dialog>
  );
}

function QuickRunDrawer({ journeys, defaultArch, defaults, canSimulateCi, env, onClose, onSubmit }) {
  const [selectedJourneys, setSelectedJourneys] = useState([journeys[0].id, journeys[1].id]);
  const [browsers, setBrowsers] = useState(['Chromium', 'Firefox']);
  const [viewports, setViewports] = useState(['1440×900', '390×844']);
  const [arch, setArch] = useState(defaultArch);
  const [concurrency, setConcurrency] = useState(defaults.maxConcurrency);
  const [rateLimit, setRateLimit] = useState(defaults.rateLimitPerSec);
  const [retry, setRetry] = useState(defaults.defaultRetry);
  const [timeoutSec, setTimeoutSec] = useState(defaults.defaultTimeout);
  const [scenario, setScenario] = useState('normal');
  const [source, setSource] = useState('manual');
  const [pr, setPr] = useState('');
  const [checks, setChecks] = useState({ links: true, dom: true, a11y: true, visual: true });

  const toggleItem = (list, setList, val) => {
    if (list.includes(val)) {
      if (list.length === 1) return; // 至少保留一项
      setList(list.filter((x) => x !== val));
    } else {
      setList([...list, val]);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div className="bg-white w-full max-w-lg h-full flex flex-col shadow-2xl border-l border-[#E7E7E7]">
        {/* 抽屉头 */}
        <div className="px-5 py-3.5 border-b border-[#E7E7E7] flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-semibold text-[#1D2129]">发起自动化巡检任务</h3>
            <p className="text-[11px] text-[#5E6D82] mt-0.5">当前目标环境：{env}</p>
          </div>
          <button onClick={onClose} className="p-1 text-[#8A94A6] hover:text-[#1D2129] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 抽屉表单内容 */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          <div className="grid gap-3 rounded-sm border border-[#E7E7E7] bg-[#F7F8FA] p-3 sm:grid-cols-2">
            <label className="font-medium">触发来源
              <select value={source} onChange={(event) => setSource(event.target.value)}
                className="mt-1 block w-full rounded-sm border border-[#DCDCDC] bg-white p-2">
                <option value="manual">手动触发</option>
                {canSimulateCi && <option value="ci">模拟 CI / PR</option>}
              </select>
            </label>
            <label className="font-medium">演示结果
              <select value={scenario} onChange={(event) => setScenario(event.target.value)}
                className="mt-1 block w-full rounded-sm border border-[#DCDCDC] bg-white p-2">
                <option value="normal">正常运行</option>
                <option value="retried">首次失败，尝试重试</option>
                <option value="timed_out">步骤超时</option>
                <option value="failed">检测失败</option>
                <option value="cancelled">运行取消</option>
              </select>
            </label>
            {source === 'ci' && <label className="font-medium sm:col-span-2">PR 编号（选填）
              <input value={pr} inputMode="numeric" onChange={(event) => setPr(event.target.value.replace(/\D/g, '').slice(0, 12))}
                className="mt-1 block w-full rounded-sm border border-[#DCDCDC] bg-white p-2" />
            </label>}
          </div>
          {/* 选择旅程 */}
          <div>
            <label className="block font-semibold text-[#1D2129] mb-2">
              1. 选择用户旅程 ({selectedJourneys.length} 已选)
            </label>
            <div className="space-y-1.5 max-h-44 overflow-y-auto border border-[#E7E7E7] rounded-[4px] p-2 bg-[#FAFAFA]">
              {journeys.map((j) => {
                const checked = selectedJourneys.includes(j.id);
                return (
                  <label
                    key={j.id}
                    className={`flex items-center justify-between p-2 rounded-[3px] cursor-pointer border ${
                      checked ? 'bg-[#F2F6FF] border-[#B5C7FF]' : 'bg-white border-transparent hover:border-[#E7E7E7]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItem(selectedJourneys, setSelectedJourneys, j.id)}
                        className="accent-[#0052D9]"
                      />
                      <span className="font-mono text-[#0052D9] font-medium">{j.id}</span>
                      <span className="text-[#1D2129] truncate">{j.name}</span>
                    </div>
                    <span className="text-[11px] text-[#8A94A6] shrink-0 ml-2">{j.steps.length} 节点</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* 多浏览器 & 多视口 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-[#1D2129] mb-2">2. 执行浏览器矩阵</label>
              <div className="space-y-1.5">
                {['Chromium', 'Firefox', 'WebKit'].map((b) => (
                  <label key={b} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={browsers.includes(b)}
                      onChange={() => toggleItem(browsers, setBrowsers, b)}
                      className="accent-[#0052D9]"
                    />
                    <span className="font-mono text-[#1D2129]">{b}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-semibold text-[#1D2129] mb-2">3. 响应式视口矩阵</label>
              <div className="space-y-1.5">
                {[
                  { val: '1440×900', label: 'Desktop 1440×900' },
                  { val: '1280×800', label: 'Laptop 1280×800' },
                  { val: '390×844', label: 'Mobile 390×844' }
                ].map((v) => (
                  <label key={v.val} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={viewports.includes(v.val)}
                      onChange={() => toggleItem(viewports, setViewports, v.val)}
                      className="accent-[#0052D9]"
                    />
                    <span className="font-mono text-[#1D2129]">{v.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* 执行器架构 */}
          <div>
            <label className="block font-semibold text-[#1D2129] mb-2">4. 目标运行架构 (Runner Arch)</label>
            <div className="grid grid-cols-3 gap-2">
              {['x86_64', 'ARM64', 'RISC-V'].map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => setArch(a)}
                  className={`py-1.5 rounded-[3px] border font-mono text-xs cursor-pointer ${
                    arch === a
                      ? 'bg-[#F2F6FF] border-[#0052D9] text-[#0052D9] font-semibold'
                      : 'bg-white border-[#DCDCDC] text-[#4E5969]'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>

          {/* 并发、限流、重试与超时控制 */}
          <div className="p-3.5 rounded-[4px] bg-[#FAFAFA] border border-[#E7E7E7] space-y-3">
            <div className="font-semibold text-[#1D2129]">5. 并发、限流与稳定性保护策略</div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[#5E6D82]">并发度 (Workers)</span>
                  <span className="font-mono font-semibold text-[#0052D9]">{concurrency}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={16}
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  className="w-full accent-[#0052D9]"
                />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[#5E6D82]">请求限流 (req/s)</span>
                  <span className="font-mono font-semibold text-[#0052D9]">{rateLimit}/s</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={60}
                  value={rateLimit}
                  onChange={(e) => setRateLimit(Number(e.target.value))}
                  className="w-full accent-[#0052D9]"
                />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[#5E6D82]">失败重试次数</span>
                  <span className="font-mono font-semibold text-[#1D2129]">{retry} 次</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={5}
                  value={retry}
                  onChange={(e) => setRetry(Number(e.target.value))}
                  className="w-full accent-[#0052D9]"
                />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[#5E6D82]">单步超时阈值</span>
                  <span className="font-mono font-semibold text-[#1D2129]">{timeoutSec}s</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={120}
                  value={timeoutSec}
                  onChange={(e) => setTimeoutSec(Number(e.target.value))}
                  className="w-full accent-[#0052D9]"
                />
              </div>
            </div>
          </div>

          {/* 4 项规则检测开关 */}
          <div>
            <label className="block font-semibold text-[#1D2129] mb-2">6. 启用质量检测规则</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'links', label: '死链检测 (Links)' },
                { key: 'dom', label: 'DOM 结构校验' },
                { key: 'a11y', label: '无障碍审计 (WCAG 2.1)' },
                { key: 'visual', label: '视觉回归对比 (Pixel)' }
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-center gap-2 p-2 rounded-[3px] border border-[#E7E7E7] cursor-pointer hover:bg-[#FAFAFA]"
                >
                  <input
                    type="checkbox"
                    checked={checks[item.key]}
                    onChange={() => setChecks((p) => ({ ...p, [item.key]: !p[item.key] }))}
                    className="accent-[#0052D9]"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* 抽屉底部操作栏 */}
        <div className="px-5 py-3.5 border-t border-[#E7E7E7] bg-[#FAFAFA] flex items-center justify-between">
          <span className="text-[11px] text-[#5E6D82] font-mono">
            预计矩阵组合：{selectedJourneys.length * browsers.length * viewports.length} 组用例
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 border border-[#DCDCDC] bg-white hover:bg-[#F3F4F7] rounded-[3px] text-xs text-[#4E5969] cursor-pointer"
            >
              取消
            </button>
            <button
              onClick={() =>
                onSubmit({
                  journeyIds: selectedJourneys,
                  browsers,
                  viewports,
                  arch,
                  concurrency,
                  rateLimit,
                  retry,
                  timeoutSec,
                  checks,
                  scenario,
                  source,
                  pr
                })
              }
              className="px-4 py-1.5 bg-[#0052D9] hover:bg-[#266FE8] text-white rounded-[3px] text-xs font-medium cursor-pointer"
            >
              立即启动巡检
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 页面 4：证据中心与缺陷分析 (Evidence & Report Inspector)
// ============================================================================

const EVIDENCE_STATUS_LABELS = {
  passed: '通过',
  warning: '告警',
  failed: '失败',
  timed_out: '超时',
  skipped: '未执行',
  pending: '待采集',
  running: '执行中'
};
const EVIDENCE_STATUS_COLORS = {
  passed: { dot: 'bg-[#00A870]', text: 'text-[#00845B]' },
  warning: { dot: 'bg-[#ED7B2F]', text: 'text-[#A55012]' },
  failed: { dot: 'bg-[#E34D59]', text: 'text-[#B42335]' },
  timed_out: { dot: 'bg-[#E34D59]', text: 'text-[#B42335]' },
  skipped: { dot: 'bg-[#A6B3C6]', text: 'text-[#5E6D82]' },
  pending: { dot: 'bg-[#A6B3C6]', text: 'text-[#5E6D82]' }
};

function buildStepEvidence(run, steps, matrix, approvedSteps) {
  const totalDurationMs = Math.round(parseFloat(run.duration) * 1000);
  const weights = steps.map((_, index) => 320 + ((index * 197) % 580));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const isRunning = run.status === 'running';
  const affectedIndex = steps.findIndex((step) => step.id === run.affectedStepId);
  const failedIndex = run.failedSteps ? (affectedIndex >= 0 ? affectedIndex : Math.min(4, steps.length - 1)) : -1;
  let warningIndex = run.warningSteps ? Math.min(3, steps.length - 1) : -1;
  if (warningIndex === failedIndex) warningIndex = failedIndex - 1;

  let elapsed = 0;
  return steps.map((step, index) => {
    const skipped = run.status === 'cancelled' || (run.status === 'timed_out' && index > failedIndex);
    const timedOut = run.status === 'timed_out' && index === failedIndex;
    const noSnapshot = isRunning || skipped || timedOut;
    const status = isRunning ? 'pending' : skipped ? 'skipped' : timedOut ? 'timed_out'
      : index === failedIndex ? 'failed' : index === warningIndex ? 'warning' : 'passed';
    const durationMs = isRunning || skipped ? 0 : timedOut ? totalDurationMs : index === steps.length - 1 ? totalDurationMs - elapsed
      : Math.round(totalDurationMs * weights[index] / totalWeight);
    elapsed += durationMs;

    const hosts = step.site.split(/\s*(?:→|->)\s*/);
    const host = hosts.at(-1);
    const domain = INITIAL_SITES.find((site) => site.domain === host || site.domain.split('.')[0] === host)?.domain ?? host;
    const pageUrl = parseHttpUrl(step.target ?? '')?.href ?? `https://${domain}/`;
    const baselineKey = `${run.id}:${matrix}:${step.id}`;
    const approved = approvedSteps.has(baselineKey);
    const hasVisualWarning = run.journeyId === 'JRN-002' &&
      (status === 'warning' || (step.action === 'SNAPSHOT' && run.executionOptions?.checks?.visual !== false));
    const hasBaseline = approved || !run.executionOptions;
    const diffPercent = approved ? 0 : hasVisualWarning ? 2.41 : Number((0.08 + index * 0.03).toFixed(2));
    const sourceUrl = new URL(pageUrl);
    const brokenLinks = status === 'failed' ? [{
      status: 404,
      url: new URL('/zh/legacy/usb-writer-v1', sourceUrl).href,
      anchorText: '旧版 U 盘启动工具下载',
      detail: '示例目标已归档迁移'
    }] : [];
    const domChecks = noSnapshot ? [] : [
      { label: '主内容区域结构匹配', detail: '匹配预期 DOM 结构及可见状态' },
      { label: '当前步骤交互断言通过', detail: step.action }
    ];
    const a11yViolations = status === 'warning' && !hasVisualWarning ? [{
      rule: 'color-contrast', selector: 'main .secondary-tip', detail: '示例辅助文字的前景与背景对比度低于断言阈值。'
    }] : [];
    const networkLogs = noSnapshot ? [] : [
      { method: 'GET', url: pageUrl, status: 200, size: '48.2 KB', duration: 186 + index * 8, offset: 0 },
      { method: 'GET', url: new URL('/assets/app.bundle.js', sourceUrl).href, status: 200, size: '312 KB', duration: 142, offset: 120 },
      { method: 'GET', url: new URL('/assets/theme.css', sourceUrl).href, status: 200, size: '64.5 KB', duration: 78, offset: 156 },
      { method: 'GET', url: new URL('/api/v1/meta?readonly=1', sourceUrl).href, status: 200, size: '12.4 KB', duration: 118, offset: 218 },
      ...brokenLinks.map(({ url, status: code }) => ({ method: 'HEAD', url, status: code, size: '0.4 KB', duration: 215, offset: 296 }))
    ];
    const consoleLogs = timedOut
      ? [{ time: '00:00.000', level: 'ERROR', message: run.issueSummary }]
      : noSnapshot ? [] : [
      { time: '00:00.214', level: 'INFO', message: `[Playwright] 示例导航 ${pageUrl}` },
      { time: '00:00.842', level: 'INFO', message: `[RuleEngine] 已生成节点 ${step.id} 的示例检测结果` },
      ...brokenLinks.map(({ status: code, url }) => ({ time: '00:01.640', level: 'ERROR', message: `HTTP ${code} · ${url}` }))
    ];

    return {
      ...step, status, durationMs, elapsed, pageUrl, domain,
      retryAttempts: index === affectedIndex ? run.retryAttempts ?? 0 : 0,
      crossSite: step.crossSite || hosts.length > 1 || step.action.includes('跨站'),
      visualDiff: { diffPercent: noSnapshot || !hasBaseline ? null : diffPercent, hasSnapshot: !noSnapshot, hasBaseline,
        threshold: run.executionOptions?.visualThreshold ?? 1, approved, baselineKey },
      brokenLinks, domChecks, a11yViolations, networkLogs, consoleLogs
    };
  });
}

function PreviewTaskDetails({ run, steps }) {
  const [selectedStep, setSelectedStep] = useState(null);
  const matrix = `${run.browsers[0]} · ${run.viewports[0]}`;
  const results = buildStepEvidence(run, steps, matrix, new Set());
  const active = results.find((step) => step.id === selectedStep) ?? results[0];
  const headingId = `preview-node-heading-${run.id}`;

  return <section aria-labelledby={headingId} className="rounded-sm border border-[#E7E7E7] bg-white">
    <div className="flex flex-wrap items-center gap-2 border-b border-[#E7E7E7] bg-[#FAFAFA] px-4 py-3">
      <h2 id={headingId} className="text-sm font-semibold">节点详情</h2>
      <span className="font-mono text-xs text-[#5E6D82]">{run.id}</span>
      <StatusBadge status={run.status} />
    </div>
    {active ? <div className="grid gap-3 p-3 @[42rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="overflow-hidden rounded-sm border border-[#E7E7E7]">
        <h3 className="border-b border-[#E7E7E7] bg-[#FAFAFA] px-3 py-2 text-xs font-semibold">Playwright 执行步骤时间轴</h3>
        <div className="max-h-64 overflow-y-auto">
          {results.map((step, index) => <button key={step.id} type="button" aria-pressed={step.id === active.id}
            onClick={() => setSelectedStep(step.id)} className={`flex w-full items-center justify-between gap-2 border-b border-[#F0F0F0] px-3 py-2 text-left last:border-b-0 ${step.id === active.id ? 'bg-[#F2F6FF]' : 'hover:bg-[#FAFAFA]'}`}>
            <span className="min-w-0 break-words">{index + 1}. {step.name}</span><StatusBadge status={step.status} />
          </button>)}
        </div>
      </div>
      <div className="min-w-0 space-y-2 rounded-sm border border-[#E7E7E7] p-3 text-[#5E6D82]">
        <h3 className="text-sm font-semibold text-[#1D2129]">{active.name}</h3>
        <p className="break-all font-mono text-[#0052D9]">{active.pageUrl}</p>
        <p>{active.action} · {active.durationMs ? `${active.durationMs} ms` : '—'} · 已重试 {active.retryAttempts} 次</p>
        {['failed', 'timed_out', 'warning'].includes(active.status) && <p className="text-[#B42335]">{run.issueSummary}</p>}
      </div>
    </div> : <p className="px-4 py-3 text-[#5E6D82]">暂无节点记录。</p>}
  </section>;
}

function EvidenceInspectorPage({ runs, selectedRunId, setSelectedRunId, journeys, canApprove, addToast }) {
  const run = runs.find((item) => item.id === selectedRunId) ?? runs[0];
  const journey = journeys.find((item) => item.id === run.journeyId);
  const [approvedSteps, setApprovedSteps] = useState(() => new Set());

  return (
    <RunEvidenceView key={run.id} run={run} journey={journey} runs={runs} onSelectRun={setSelectedRunId}
      approvedSteps={approvedSteps} canApprove={canApprove} onApprove={(key) => {
        if (canApprove) setApprovedSteps((previous) => new Set([...previous, key]));
      }}
      addToast={addToast} />
  );
}

function RunEvidenceView({ run, journey, runs, onSelectRun, approvedSteps, canApprove, onApprove, addToast }) {
  const matrices = run.browsers.flatMap((browser) => run.viewports.map((viewport) => ({
    label: `${browser} · ${viewport}`, viewport
  })));
  const [matrix, setMatrix] = useState(matrices[0].label);
  const viewport = matrices.find((item) => item.label === matrix).viewport;
  const [tab, setTab] = useState('visual');
  const [selectedStepId, setSelectedStepId] = useState(null);
  const steps = buildStepEvidence(run, run.journeySteps ?? journey.steps, matrix, approvedSteps);
  const highlightedStep = steps.find((step) => ['failed', 'timed_out'].includes(step.status))
    ?? steps.find((step) => step.retryAttempts || step.status === 'warning') ?? steps[0];
  const activeStep = steps.find((step) => step.id === selectedStepId) ?? highlightedStep;
  const issueCount = activeStep.brokenLinks.length + activeStep.a11yViolations.length;
  const { diffPercent, threshold } = activeStep.visualDiff;
  const hasLogErrors = activeStep.networkLogs.some((request) => request.status >= 400)
    || activeStep.consoleLogs.some((entry) => entry.level === 'ERROR');
  const tabs = [
    { id: 'visual', label: '视觉回归对比 (Visual Diff)', icon: Eye, hasIssue: diffPercent != null && diffPercent > threshold },
    { id: 'rules', label: `检测规则结果 (${issueCount} 异常)`, icon: ShieldCheck, hasIssue: issueCount > 0 },
    { id: 'network', label: `网络与控制台日志 (${activeStep.networkLogs.length})`, icon: Terminal, hasIssue: hasLogErrors }
  ];

  const exportReport = (format) => {
    const json = format === 'json';
    const name = json ? `${run.id}-evidence.json` : `${run.id}-report.html`;
    const output = json ? JSON.stringify({
      run, matrix, activeStepId: activeStep.id, steps,
      visualDiff: activeStep.visualDiff,
      brokenLinks: steps.flatMap((step) => step.brokenLinks),
      a11yViolations: steps.flatMap((step) => step.a11yViolations),
      networkLogs: steps.flatMap((step) => step.networkLogs)
    }, null, 2) : formatEvidenceReport(run, matrix, steps);
    const blob = new Blob([output], { type: json ? 'application/json' : 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    addToast(`已导出 ${name}`, 'success');
  };

  return (
    <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      <PageHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-[#5E6D82]">openKylin 质量观测台 / 证据与缺陷中心</p>
            <h1 className="mt-1 text-lg font-semibold">全链路执行证据、视觉回归与无障碍分析</h1>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <select aria-label="选择旅程运行" value={run.id} onChange={(event) => onSelectRun(event.target.value)}
              className="h-9 min-w-0 max-w-full rounded-sm border border-[#DCDCDC] bg-white px-3 text-xs focus:border-[#0052D9] focus:outline-none sm:w-[22rem]">
              {runs.map((item) => <option key={item.id} value={item.id}>{item.id} — {item.journeyName}</option>)}
            </select>
            <button type="button" onClick={() => exportReport('html')} disabled={run.status === 'running'}
              className="inline-flex h-9 items-center gap-1.5 rounded-sm border border-[#DCDCDC] bg-white px-3 text-xs font-medium hover:bg-[#F7F8FA] disabled:opacity-50">
              <FileText className="h-4 w-4" /> 导出 HTML 报告
            </button>
            <button type="button" onClick={() => exportReport('json')} disabled={run.status === 'running'}
              className="inline-flex h-9 items-center gap-1.5 rounded-sm bg-[#0052D9] px-3 text-xs font-medium text-white hover:bg-[#266FE8] disabled:opacity-50">
              <FileJson className="h-4 w-4" /> 导出 JSON 证据包
            </button>
          </div>
        </div>
      </PageHeader>

      <dl className="grid grid-cols-2 gap-x-5 gap-y-3 rounded-sm border border-[#E7E7E7] bg-white px-4 py-3 text-sm md:grid-cols-3 2xl:grid-cols-6">
        <div><dt className="text-xs text-[#5E6D82]">任务 ID</dt><dd className="mt-1 break-all font-mono text-xs font-semibold text-[#0052D9]">{run.id}</dd></div>
        <div><dt className="text-xs text-[#5E6D82]">用户旅程 / 版本</dt><dd className="mt-1">{run.journeyName} <span className="text-xs text-[#5E6D82]">{run.journeyVersion} · {journey?.persona}</span></dd></div>
        <div><dt className="text-xs text-[#5E6D82]">触发来源</dt><dd className="mt-1 break-words">{run.triggerLabel}</dd></div>
        <div>
          <dt className="text-xs text-[#5E6D82]">浏览器 / 视口</dt>
          <dd className="mt-1">
            <select aria-label="执行矩阵" value={matrix} onChange={(event) => setMatrix(event.target.value)}
              className="max-w-full rounded-sm border border-[#E7E7E7] px-1.5 py-0.5 text-xs">
              {matrices.map(({ label }) => <option key={label}>{label}</option>)}
            </select>
          </dd>
        </div>
        <div><dt className="text-xs text-[#5E6D82]">总耗时</dt><dd className="mt-1 font-mono text-xs">{run.duration}</dd></div>
        <div>
          <dt className="text-xs text-[#5E6D82]">节点统计</dt>
          <dd className="mt-1 flex flex-wrap gap-x-2 text-xs font-medium">
            <span className="text-[#00845B]">通过 {run.passedSteps}</span>
            <span className="text-[#A55012]">告警 {run.warningSteps}</span>
            <span className="text-[#B42335]">失败 {run.failedSteps}</span>
          </dd>
        </div>
      </dl>
      {run.executionOptions && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-sm border border-[#E7E7E7] bg-white px-4 py-3 text-xs">
          <span className="font-semibold">执行配置</span>
          <span>默认重试 {run.executionOptions.retry} 次</span>
          <span>默认单步超时 {run.executionOptions.timeoutSec}s</span>
          <span>并发 {run.executionOptions.concurrency}</span>
          <span>限流 {run.executionOptions.rateLimit} req/s</span>
          {run.retryAttempts > 0 && <span className="text-[#A55012]">实际重试 {run.retryAttempts} 次</span>}
          <StatusBadge status={run.status} />
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <section className="min-w-0 overflow-hidden rounded-sm border border-[#E7E7E7] bg-white">
          <div className="flex justify-between gap-2 border-b border-[#E7E7E7] bg-[#F7F8FA] px-4 py-3">
            <h2 className="text-sm font-semibold">Playwright 执行步骤时间轴</h2>
            <span className="shrink-0 text-xs text-[#5E6D82]">{steps.length} 个节点</span>
          </div>
          <TraceActions key={matrix} runId={run.id} matrix={matrix} steps={steps} activeStepId={activeStep.id} disabled={run.status === 'running'} />
          <ol className="divide-y divide-[#EDEEF0]">
            {steps.map((step, index) => {
              const selected = step.id === activeStep.id;
              const Icon = { passed: CheckCircle2, warning: AlertTriangle, failed: XCircle, pending: Clock, timed_out: Clock, skipped: Clock }[step.status];
              const progress = steps.at(-1).elapsed ? step.elapsed / steps.at(-1).elapsed * 100 : 0;
              return (
                <li key={step.id}>
                  <button type="button" aria-pressed={selected} onClick={() => setSelectedStepId(step.id)}
                    className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1.5 px-4 py-3 text-left hover:bg-[#FAFAFA] aria-pressed:bg-[#F2F6FF]">
                    <Icon className={`mt-0.5 h-4 w-4 ${EVIDENCE_STATUS_COLORS[step.status].text}`} aria-hidden="true" />
                    <span className="min-w-0 break-words text-sm"><span className="sr-only">{EVIDENCE_STATUS_LABELS[step.status]}：</span>{index + 1}. {step.name}</span>
                    <span className="mt-0.5 font-mono text-xs text-[#5E6D82]">{step.durationMs ? `${step.durationMs}ms` : '—'}</span>
                    <span className="col-span-2 col-start-2 flex flex-wrap items-center gap-1.5">
                      {step.crossSite && <span className="rounded-xs bg-[#FFF1E9] px-1 text-xs text-[#A55012]">跨站</span>}
                      <span className="break-all font-mono text-xs text-[#5E6D82]">{step.domain}</span>
                    </span>
                    <span className="col-span-2 col-start-2 h-1 overflow-hidden rounded-full bg-[#EBEDF0]">
                      <span className={`block h-full ${EVIDENCE_STATUS_COLORS[step.status].dot}`} style={{ width: `${progress}%` }} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="min-w-0 overflow-hidden rounded-sm border border-[#E7E7E7] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E7E7] bg-[#F7F8FA] px-4 py-3.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-[#5E6D82]">{activeStep.id}</span>
                <h2 className="text-base font-semibold">{activeStep.name}</h2>
                <StatusBadge status={activeStep.status} text={EVIDENCE_STATUS_LABELS[activeStep.status]} />
              </div>
              <p className="mt-1 break-all font-mono text-xs text-[#0052D9]">{activeStep.pageUrl}</p>
            </div>
            <code className="max-w-full break-all rounded-sm border border-[#E7E7E7] bg-white px-2 py-1 text-xs text-[#4E5969]">{activeStep.action}</code>
            {(activeStep.retryAttempts > 0 || activeStep.status === 'timed_out') && (
              <p className="basis-full text-xs text-[#A55012]">
                节点已重试 {activeStep.retryAttempts} 次 · 单次超时上限 {activeStep.timeout}
              </p>
            )}
          </div>
          <div role="group" aria-label="节点证据类型" className="flex gap-4 overflow-x-auto border-b border-[#E7E7E7] px-4">
            {tabs.map(({ id, label, icon: Icon, hasIssue }) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
                aria-description={hasIssue ? '此项存在异常' : undefined}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent py-3 text-sm text-[#4E5969] hover:text-[#0052D9] aria-pressed:border-[#0052D9] aria-pressed:text-[#0052D9]">
                <Icon className="h-4 w-4" /> {label}
                {hasIssue && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[#E34D59]" />}
              </button>
            ))}
          </div>
          <div className="p-4">
            {['pending', 'skipped'].includes(activeStep.status) ? (
              <p className="py-8 text-center text-sm text-[#5E6D82]">
                {activeStep.status === 'pending' ? '正在模拟执行，完成后可查看该节点的证据。' : '该节点未执行。'}
              </p>
            ) : (
              <>
                {tab === 'visual' && (!activeStep.visualDiff.hasSnapshot ? <p className="text-sm text-[#5E6D82]">该节点没有采集到截图。</p>
                  : <VisualEvidencePanel key={activeStep.visualDiff.baselineKey} step={activeStep} viewport={viewport} canApprove={canApprove} onApprove={() => {
                  if (!canApprove) return;
                  onApprove(activeStep.visualDiff.baselineKey);
                  addToast('已为此节点更新示例基线', 'success');
                }} />)}
                {tab === 'rules' && (activeStep.status === 'timed_out' ? <p className="text-sm text-[#5E6D82]">该节点超时，检测规则未完成。</p>
                  : <RuleEvidencePanel key={activeStep.id} step={activeStep} />)}
                {tab === 'network' && <NetworkEvidencePanel key={activeStep.id} step={activeStep} />}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function formatEvidenceReport(run, matrix, steps) {
  const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const rows = steps.map((step, index) => `<tr><td>${index + 1}. ${escape(step.name)}</td><td>${escape(step.pageUrl)}</td>
    <td>${escape(EVIDENCE_STATUS_LABELS[step.status])}</td><td>${step.durationMs} ms</td><td>${step.retryAttempts} 次 / ${escape(step.timeout)}</td>
    <td>${step.visualDiff.diffPercent == null ? '—' : `${step.visualDiff.diffPercent}%`}</td>
    <td>${step.brokenLinks.length + step.a11yViolations.length}</td><td>${step.networkLogs.length}</td></tr>`).join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>openKylin 质量巡检报告 · ${escape(run.id)}</title>
    <style>body{font:16px system-ui;color:#1d2129;margin:2rem}table{border-collapse:collapse;width:100%}td,th{padding:.6rem;border:1px solid #ddd;text-align:left;overflow-wrap:anywhere}th{background:#f3f4f7}</style>
    <h1>openKylin 质量巡检报告</h1><p>${escape(run.id)} · ${escape(run.journeyName)} · ${escape(run.journeyVersion ?? '—')} · ${escape(matrix)}</p>
    <p>前端模拟证据 · ${escape(run.issueSummary)} · 总耗时 ${escape(run.duration)}</p>
    <table><thead><tr><th>节点</th><th>页面</th><th>状态</th><th>耗时</th><th>实际重试 / 超时上限</th><th>视觉差异</th><th>规则异常</th><th>网络请求</th></tr></thead>
    <tbody>${rows}</tbody></table></html>`;
}

function VisualEvidencePanel({ step, viewport, canApprove, onApprove }) {
  const [mode, setMode] = useState('slider');
  const [position, setPosition] = useState(52);
  const { diffPercent, threshold, approved, hasBaseline } = step.visualDiff;
  const overThreshold = (diffPercent ?? 0) > threshold;
  const compare = { step, shifted: (diffPercent ?? 0) > 0 };
  const modes = [
    { id: 'slider', label: '滑动对比' },
    { id: 'side', label: '并排对比' },
    { id: 'highlight', label: '差异高亮' }
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-[#E7E7E7] bg-[#F7F8FA] p-3">
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#5E6D82]">
          <div className="flex items-center gap-1.5">
            <dt>像素差异率</dt>
            <dd className={`font-mono font-semibold ${overThreshold ? 'text-[#A55012]' : 'text-[#00845B]'}`}>{diffPercent == null ? '—' : diffPercent.toFixed(2) + '%'}</dd>
          </div>
          <div className="flex items-center gap-1.5"><dt>告警阈值</dt><dd className="font-mono text-[#1D2129]">{threshold.toFixed(2)}%</dd></div>
          <div className="flex items-center gap-1.5"><dt>视口</dt><dd className="font-mono text-[#1D2129]">{viewport}</dd></div>
          <div><dt className="sr-only">对比结果</dt><dd><StatusBadge status={!hasBaseline || overThreshold ? 'warning' : 'passed'}
            text={!hasBaseline ? '待建立基线' : overThreshold ? '超过阈值' : '视觉一致'} /></dd></div>
        </dl>
        <button type="button" onClick={onApprove} disabled={approved || !canApprove}
          className="inline-flex items-center gap-1.5 rounded-sm border border-[#DCDCDC] bg-white px-2.5 py-1.5 text-xs text-[#4E5969] hover:bg-[#F2F6FF] disabled:text-[#00845B]">
          <CheckCircle2 className="h-3.5 w-3.5" /> {approved ? '示例基线已更新' : hasBaseline ? '确认无误，更新为新基线' : '新建基线'}
        </button>
      </div>

      {!hasBaseline && <div className="overflow-hidden rounded-sm border border-[#DCDCDC]"><MockEvidenceSnapshot step={step} label="Current 本次采集" /></div>}
      {hasBaseline && <div role="group" aria-label="视觉对比方式" className="inline-flex rounded-sm border border-[#DCDCDC] p-0.5 text-xs">
        {modes.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}
            className="rounded-xs px-2.5 py-1.5 text-[#4E5969] hover:bg-[#F7F8FA] aria-pressed:bg-[#EAF2FF] aria-pressed:text-[#0052D9]">{label}</button>
        ))}
      </div>}

      {hasBaseline && mode === 'slider' && (
        <div className="relative overflow-hidden rounded-sm border border-[#DCDCDC] focus-within:ring-2 focus-within:ring-[#0052D9]">
          <MockEvidenceSnapshot {...compare} label="Current 本次采集" />
          <div className="pointer-events-none absolute inset-0" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}>
            <MockEvidenceSnapshot step={step} label="Baseline 回归基线" />
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-[#0052D9]" style={{ left: `${position}%` }}>
            <span className="absolute top-1/2 left-1/2 grid h-8 w-8 -translate-1/2 place-items-center rounded-full border-2 border-white bg-[#0052D9] text-white shadow-md"><Sliders className="h-4 w-4" /></span>
          </div>
          <input type="range" min={5} max={95} value={position} onChange={(event) => setPosition(Number(event.target.value))}
            aria-label="视觉对比滑块" className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0" />
          <p className="pointer-events-none absolute inset-x-0 bottom-2 z-10 mx-auto w-fit rounded-sm bg-[#1E222D]/85 px-2 py-1 text-xs text-white">基线 / 当前 · {position}%</p>
        </div>
      )}
      {hasBaseline && mode === 'side' && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="min-w-0 overflow-hidden rounded-sm border border-[#DCDCDC]"><MockEvidenceSnapshot step={step} label="Baseline 回归基线" /></div>
          <div className="min-w-0 overflow-hidden rounded-sm border border-[#DCDCDC]"><MockEvidenceSnapshot {...compare} label="Current 本次采集" /></div>
        </div>
      )}
      {hasBaseline && mode === 'highlight' && (
        <div className="overflow-hidden rounded-sm border border-[#DCDCDC]">
          <MockEvidenceSnapshot {...compare} highlight={compare.shifted} label="像素差异高亮" />
          {diffPercent === 0 && <p className="border-t border-[#E7E7E7] px-3 py-2 text-xs text-[#5E6D82]">当前快照与示例基线无差异。</p>}
        </div>
      )}
    </div>
  );
}

function MockEvidenceSnapshot({ step, label, shifted = false, highlight = false }) {
  return (
    <div className="bg-[#F3F4F7] text-xs">
      <div className="flex min-w-0 items-center gap-2 bg-[#1E222D] px-3 py-2 text-white">
        <div className="flex shrink-0 gap-1.5" aria-hidden="true">
          <span className="h-2 w-2 rounded-full bg-[#E34D59]" />
          <span className="h-2 w-2 rounded-full bg-[#ED7B2F]" />
          <span className="h-2 w-2 rounded-full bg-[#00A870]" />
        </div>
        <span className="min-w-0 flex-1 truncate font-mono">{step.pageUrl}</span>
        <span className="shrink-0 rounded-xs bg-[#0052D9] px-1.5 py-0.5 text-[11px]">{label}</span>
      </div>
      <div className="flex items-center gap-3 border-b border-[#E7E7E7] bg-white px-4 py-3">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-sm bg-[#0052D9] font-semibold text-white">oK</span>
        <span className="text-sm font-semibold">openKylin</span>
        <span className="hidden truncate text-[#5E6D82] sm:inline">首页 / 下载 / 文档 / 论坛 / SIG</span>
      </div>
      <div className="space-y-3 p-4 pb-9">
        <div className="rounded-sm border border-[#E7E7E7] bg-white p-4">
          <p className="font-semibold text-[#1D2129]">{step.name}</p>
          <p className="mt-1 text-[#5E6D82]">openKylin 社区基础设施 · 示例截图</p>
          <span className={`mt-3 inline-flex rounded-sm bg-[#0052D9] px-2 py-1 text-white ${shifted ? 'translate-x-2' : ''} ${highlight ? 'outline-2 outline-offset-2 outline-[#E34D59]' : ''}`}>查看页面内容</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {['站点导航', '社区资料', '帮助入口'].map((item) => (
            <div key={item} className="space-y-2 rounded-sm border border-[#E7E7E7] bg-white p-3">
              <p>{item}</p>
              <div className="h-1.5 rounded-full bg-[#E7EAF0]" aria-hidden="true" />
              <div className="h-1.5 w-4/5 rounded-full bg-[#E7EAF0]" aria-hidden="true" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function RuleEvidencePanel({ step }) {
  return (
    <div className="space-y-3">
      <section className="overflow-hidden rounded-sm border border-[#E7E7E7]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] bg-[#F7F8FA] px-3 py-2.5">
          <h3 className="text-sm font-medium">死链与跳转可用性检测</h3>
          <StatusBadge status={step.brokenLinks.length ? 'failed' : 'passed'}
            text={step.brokenLinks.length ? `发现 ${step.brokenLinks.length} 处死链` : '无异常链接'} />
        </div>
        <div className="space-y-2 p-3 text-sm">
          {step.brokenLinks.length ? step.brokenLinks.map((item) => (
            <div key={item.url} className="space-y-1 rounded-sm border border-[#F8D2D5] bg-[#FFF3F3] p-3">
              <div className="flex flex-wrap justify-between gap-1">
                <span className="font-mono font-medium text-[#B42335]">HTTP {item.status}</span>
                <span className="text-xs text-[#5E6D82]">锚文本 · {item.anchorText}</span>
              </div>
              <p className="break-all font-mono text-xs">{item.url}</p>
              <p className="text-xs text-[#5E6D82]">{item.detail}</p>
            </div>
          )) : <p className="text-[#00845B]">示例链接与跳转检查通过。</p>}
        </div>
      </section>

      <section className="overflow-hidden rounded-sm border border-[#E7E7E7]">
        <h3 className="border-b border-[#E7E7E7] bg-[#F7F8FA] px-3 py-2.5 text-sm font-medium">DOM 结构与交互断言校验</h3>
        <ul className="divide-y divide-[#EDEEF0]">
          {step.domChecks.map(({ label, detail }) => (
            <li key={label} className="flex items-start justify-between gap-2 px-3 py-2.5 text-sm">
              <div className="flex min-w-0 items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#00845B]" />
                <div><p>{label}</p><p className="mt-0.5 text-xs text-[#5E6D82]">{detail}</p></div>
              </div>
              <StatusBadge status="passed" />
            </li>
          ))}
        </ul>
      </section>

      <section className="overflow-hidden rounded-sm border border-[#E7E7E7]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] bg-[#F7F8FA] px-3 py-2.5">
          <h3 className="text-sm font-medium">无障碍规范扫描（WCAG / axe-core）</h3>
          <StatusBadge status={step.a11yViolations.length ? 'warning' : 'passed'}
            text={step.a11yViolations.length ? `${step.a11yViolations.length} 条告警` : '无违规项'} />
        </div>
        <div className="space-y-2 p-3 text-sm">
          {step.a11yViolations.length ? step.a11yViolations.map((issue) => (
            <div key={issue.rule} className="rounded-sm bg-[#FFF1E9] p-3">
              <p className="font-mono text-xs font-semibold text-[#A55012]">{issue.rule} · {issue.selector}</p>
              <p className="mt-1 text-xs text-[#4E5969]">{issue.detail}</p>
            </div>
          )) : <p className="text-[#00845B]">示例无障碍规则检查通过。</p>}
        </div>
      </section>
      <DomSnapshot step={step} />
    </div>
  );
}

function NetworkEvidencePanel({ step }) {
  const [onlyErrors, setOnlyErrors] = useState(false);
  const errors = step.networkLogs.filter((request) => request.status >= 400);
  const requests = onlyErrors ? errors : step.networkLogs;
  const totalTime = Math.max(...step.networkLogs.map((request) => request.offset + request.duration));

  return (
    <div className="space-y-4">
      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Network 请求瀑布流</h3>
          <div role="group" aria-label="网络请求筛选" className="inline-flex rounded-sm border border-[#DCDCDC] p-0.5 text-xs">
            <button type="button" aria-pressed={!onlyErrors} onClick={() => setOnlyErrors(false)}
              className="rounded-xs px-2.5 py-1.5 text-[#4E5969] aria-pressed:bg-[#EAF2FF] aria-pressed:text-[#0052D9]">全部 ({step.networkLogs.length})</button>
            <button type="button" aria-pressed={onlyErrors} onClick={() => setOnlyErrors(true)}
              className="rounded-xs px-2.5 py-1.5 text-[#4E5969] aria-pressed:bg-[#EAF2FF] aria-pressed:text-[#0052D9]">4xx / 5xx 异常 ({errors.length})</button>
          </div>
        </div>
        <div className="overflow-x-auto rounded-sm border border-[#E7E7E7]">
          <table className="w-full min-w-[36rem] text-left text-xs">
            <thead className="border-b border-[#E7E7E7] bg-[#F7F8FA] text-[#4E5969]">
              <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                <th scope="col">Method</th><th scope="col">URL</th><th scope="col">Status</th><th scope="col">Size</th><th scope="col">耗时 / 瀑布</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDEEF0] font-mono">
              {requests.map((request) => (
                <tr key={`${request.offset} ${request.method} ${request.url}`} className={`[&>td]:px-3 [&>td]:py-2 ${request.status >= 400 ? 'bg-[#FFF3F3]' : ''}`}>
                  <td className="font-semibold">{request.method}</td>
                  <td className="break-all">{request.url}</td>
                  <td><span className={`rounded-xs px-1.5 py-0.5 ${request.status >= 400 ? 'bg-[#FFF0ED] text-[#B42335]' : 'bg-[#E3F9E9] text-[#00845B]'}`}>{request.status}</span></td>
                  <td className="whitespace-nowrap text-[#5E6D82]">{request.size}</td>
                  <td className="min-w-32">
                    <div className="flex items-center gap-2">
                      <div aria-hidden="true" className="relative h-1.5 flex-1 rounded-full bg-[#EDEEF0]">
                        <span className={`absolute inset-y-0 rounded-full ${request.status >= 400 ? 'bg-[#E34D59]' : 'bg-[#0052D9]'}`}
                          style={{ left: `${request.offset / totalTime * 100}%`, width: `${request.duration / totalTime * 100}%` }} />
                      </div>
                      <span className="shrink-0">{request.duration}ms</span>
                    </div>
                  </td>
                </tr>
              ))}
              {requests.length === 0 && <tr><td colSpan={5} className="px-3 py-5 text-center font-sans text-[#5E6D82]">
                {step.networkLogs.length === 0 ? '该节点没有采集到网络请求。' : '该节点没有 4xx 或 5xx 异常请求。'}
              </td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold">Console 浏览器控制台日志</h3>
        <ul className="space-y-2 rounded-sm bg-[#1E222D] p-3 font-mono text-xs text-[#E5EAF3]">
          {step.consoleLogs.map(({ time, level, message }) => (
            <li key={time} className="flex items-baseline gap-2">
              <span className="shrink-0 text-[#A6B3C6]">{time}</span>
              <span className={`shrink-0 rounded-xs px-1.5 ${level === 'ERROR' ? 'bg-[#6E2D38] text-[#FFB4BD]' : 'bg-[#29416B] text-[#C6D7FF]'}`}>{level}</span>
              <span className="min-w-0 break-all">{message}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ============================================================================

function AssetsRbacPage({ sites, setSites, rbacRoles, setRbacRoles, permissions, members, memberId, setMemberId,
  setMembers, onEditAccount, onDisableSelected, environments, setEnvironments, defaults, setDefaults, addToast }) {
  const [subTab, setSubTab] = useState('sites'); // sites | envs | rbac
  const [siteDraft, setSiteDraft] = useState(null);

  const handleTogglePerm = (roleIdx, permKey) => {
    if (!permissions.rbac || (roleIdx === 0 && permKey === 'rbac')) return;
    setRbacRoles((prev) =>
      prev.map((r, i) => {
        if (i !== roleIdx) return r;
        return { ...r, perms: { ...r.perms, [permKey]: !r.perms[permKey] } };
      })
    );
    addToast('已更新 RBAC 角色权限矩阵', 'success');
  };

  return (
    <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      <PageHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[18px] font-semibold text-[#1D2129]">测试资产、环境与权限管理</h1>
            <p className="mt-0.5 text-xs text-[#5E6D82]">管理社区站点、环境变量与角色权限</p>
          </div>
          {subTab === 'sites' && (
            <button type="button" onClick={() => setSiteDraft({})} disabled={!permissions.assets}
              className="inline-flex items-center gap-1.5 rounded-sm bg-[#0052D9] px-3 py-2 text-xs font-medium text-white hover:bg-[#266FE8] disabled:opacity-50">
              <Plus className="h-3.5 w-3.5" />
              新增站点资产
            </button>
          )}
        </div>
      </PageHeader>

      {/* 子标签页 */}
      <div className="border-b border-[#E7E7E7] flex items-center gap-6 bg-white px-4 rounded-t-[4px] border-x border-t">
        {[
          { id: 'sites', label: `社区站点资产 (${sites.length})`, icon: Globe },
          { id: 'envs', label: '环境与变量配置', icon: Sliders },
          { id: 'rbac', label: '角色与权限 (RBAC)', icon: ShieldCheck }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`py-3 text-xs font-medium flex items-center gap-1.5 border-b-2 cursor-pointer transition-colors ${
                active
                  ? 'border-[#0052D9] text-[#0052D9]'
                  : 'border-transparent text-[#5E6D82] hover:text-[#1D2129]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: 社区站点资产 */}
      {subTab === 'sites' && (
        <div className="bg-white border border-[#E7E7E7] rounded-[4px] overflow-hidden -mt-4 border-t-0 rounded-t-none">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFAFA] border-b border-[#E7E7E7] text-[11px] font-medium text-[#5E6D82]">
                  <th className="py-2.5 px-4">基础设施名称</th>
                  <th className="py-2.5 px-3">生产域名与健康探针</th>
                  <th className="py-2.5 px-3">SLA 耗时阈值</th>
                  <th className="py-2.5 px-3">关联旅程数</th>
                  <th className="py-2.5 px-3">责任团队</th>
                  <th className="py-2.5 px-3">当前状态</th>
                  <th className="py-2.5 px-4 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0] text-xs">
                {sites.map((site) => (
                  <tr key={site.id} className="hover:bg-[#FAFAFA]">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#1D2129]">{site.name}</div>
                      <div className="text-[11px] font-mono text-[#8A94A6]">{site.code}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px]">
                      <div className="text-[#1D2129]">https://{site.domain}</div>
                      <div className="text-[#8A94A6] mt-0.5">GET {site.healthPath}</div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-[#4E5969]">
                      &lt; {site.slaMs}ms <span className="text-[#8A94A6]">({site.latencyMs == null ? '暂无测量' : `当前 ${site.latencyMs}ms`})</span>
                    </td>
                    <td className="py-3 px-3 font-mono text-[#0052D9]">{site.journeysCount} 条旅程</td>
                    <td className="py-3 px-3 text-[#5E6D82]">{site.owner}</td>
                    <td className="py-3 px-3">
                      <StatusBadge status={site.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => setSiteDraft(site)}
                        disabled={!permissions.assets}
                        className="inline-flex items-center gap-1 text-xs text-[#0052D9] hover:underline cursor-pointer disabled:text-[#8A94A6]"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>编辑</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: 环境与变量配置 */}
      {subTab === 'envs' && (
        <div className="-mt-4 rounded-b-sm border border-t-0 border-[#E7E7E7] bg-white">
          <EnvironmentSettings environments={environments} defaults={defaults} canEdit={permissions.assets}
            onSaveEnvironment={(id, value) => {
              if (!permissions.assets) return;
              setEnvironments((previous) => ({ ...previous, [id]: value }));
              addToast('环境配置已保存', 'success');
            }}
            onSaveDefaults={(value) => {
              if (!permissions.assets) return;
              setDefaults(value);
              addToast('已保存全局默认执行配置', 'success');
            }} />
        </div>
      )}
      {/* TAB 3: 角色与权限 RBAC */}
      {subTab === 'rbac' && (
        <div className="bg-white border border-[#E7E7E7] rounded-[4px] overflow-hidden -mt-4 border-t-0 rounded-t-none">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFAFA] border-b border-[#E7E7E7] text-[11px] font-medium text-[#5E6D82]">
                  <th className="py-3 px-4">角色名称与职责</th>
                  <th className="py-3 px-3 text-center">资产管理</th>
                  <th className="py-3 px-3 text-center">DSL 编辑发布</th>
                  <th className="py-3 px-3 text-center">任务触发</th>
                  <th className="py-3 px-3 text-center">视觉基线审批</th>
                  <th className="py-3 px-3 text-center">CI / Token 管理</th>
                  <th className="py-3 px-3 text-center">系统权限配置</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0] text-xs">
                {rbacRoles.map((r, roleIdx) => (
                  <tr key={r.role} className="hover:bg-[#FAFAFA]">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#1D2129]">{r.role}</span>
                        <span className="text-[11px] font-mono text-[#8A94A6] bg-[#F3F4F7] px-1.5 py-0.2 rounded-[2px]">
                          {members.filter((member) => member.role === r.role).length} 人
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8A94A6] mt-0.5">{r.desc}</div>
                    </td>
                    {['assets', 'dsl', 'trigger', 'baseline', 'ciToken', 'rbac'].map((permKey) => (
                      <td key={permKey} className="py-3 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={r.perms[permKey]}
                          aria-label={`${r.role} · ${({ assets: '资产管理', dsl: 'DSL 编辑发布', trigger: '任务触发', baseline: '视觉基线审批', ciToken: 'CI 与门禁管理', rbac: '系统权限配置' })[permKey]}`}
                          disabled={!permissions.rbac || (roleIdx === 0 && permKey === 'rbac')}
                          onChange={() => handleTogglePerm(roleIdx, permKey)}
                          className="w-4 h-4 accent-[#0052D9] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MembersPanel members={members} roles={rbacRoles} currentId={memberId} canManage={permissions.rbac}
            onSwitch={setMemberId}
            onEdit={async (id, patch) => {
              const member = members.find((item) => item.id === id);
              if (!permissions.rbac || !member || member.protected) return;
              if (member.username) {
                await onEditAccount(id, patch);
              } else {
                setMembers((previous) => previous.map((item) => item.id === id ? { ...item, ...patch } : item));
              }
              if (patch.enabled === false) onDisableSelected(id);
              addToast(patch.enabled === false ? '成员已停用' : patch.enabled === true ? '成员已启用' : '成员信息已更新', 'success');
            }}
            onAdd={(name, role) => {
              if (!permissions.rbac) return;
              setMembers((previous) => [...previous, { id: crypto.randomUUID(), name, role }]);
              addToast('成员已添加', 'success');
            }} />
        </div>
      )}

      {siteDraft && permissions.assets && (
        <SiteAssetDialog
          site={siteDraft}
          sites={sites}
          onClose={() => setSiteDraft(null)}
          onSave={(saved) => {
            setSites((previous) => siteDraft.id
              ? previous.map((item) => item.id === saved.id ? saved : item)
              : [...previous, saved]);
            setSiteDraft(null);
            addToast(`${siteDraft.id ? '已更新' : '已新增'}站点资产 ${saved.name}`, 'success');
          }}
        />
      )}
    </div>
  );
}

function normalizeSiteDomain(value) {
  if (!value) return '';
  if (/[\s/@?#\\]/.test(value)) return null;

  return parseHttpUrl(`https://${value}/`)?.host ?? null;
}

function SiteAssetDialog({ site, sites, onClose, onSave }) {
  const dialogRef = useRef(null);
  const [error, setError] = useState('');
  const editing = Boolean(site.id);
  const inputClass = 'mt-1 w-full rounded-sm border border-[#DCDCDC] px-3 py-2 text-sm outline-none focus:border-[#0052D9]';

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const handleSubmit = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = form.get('name').trim();
    const code = form.get('code').trim().toLowerCase();
    const owner = form.get('owner').trim();
    const domain = normalizeSiteDomain(form.get('domain').trim());
    const stagingDomain = normalizeSiteDomain(form.get('stagingDomain').trim());
    const ciDomain = normalizeSiteDomain(form.get('ciDomain').trim());
    const healthPath = form.get('healthPath').trim();
    const slaMs = Number(form.get('slaMs'));

    if (!name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code) || !owner) {
      setError('请填写站点名称、责任团队和由字母、数字及连字符组成的资产标识。');
      return;
    }
    if (!domain || stagingDomain === null || ciDomain === null) {
      setError('请填写有效域名，例如 docs.openkylin.top。预发域名和 CI 域名可以留空。');
      return;
    }
    if (!/^\/(?!\/)[^\s\\#]*$/.test(healthPath) || !Number.isSafeInteger(slaMs) || slaMs < 1) {
      setError('请填写以 / 开头的探针路径，并将 SLA 阈值设为正整数。');
      return;
    }
    if (sites.some((item) => item.id !== site.id && (item.code === code || item.domain === domain))) {
      setError('该资产标识或生产域名已存在。');
      return;
    }

    onSave({
      latencyMs: null,
      status: 'pending',
      passNodes: 0,
      totalNodes: 0,
      journeysCount: 0,
      ...site,
      id: site.id ?? `site-${crypto.randomUUID()}`,
      name,
      code,
      domain,
      stagingDomain,
      ciDomain,
      healthPath,
      slaMs,
      owner
    });
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="site-asset-dialog-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-sm border border-[#E7E7E7] bg-white text-[#1D2129] shadow-xl backdrop:bg-black/40">
      <form onSubmit={handleSubmit}>
        <div className="flex items-center justify-between gap-3 border-b border-[#E7E7E7] px-4 py-3">
          <h2 id="site-asset-dialog-title" className="text-sm font-semibold">{editing ? `编辑站点资产 · ${site.name}` : '新增站点资产'}</h2>
          <button type="button" onClick={onClose} aria-label="关闭站点资产表单" className="p-1 text-[#5E6D82] hover:text-[#1D2129]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="grid gap-3 p-4 text-sm text-[#4E5969] sm:grid-cols-2">
          <label>站点名称<input name="name" required defaultValue={site.name} className={inputClass} /></label>
          <label>资产标识<input name="code" required defaultValue={site.code} placeholder="docs-hub" className={`font-mono ${inputClass}`} /></label>
          <label>生产域名<input name="domain" required defaultValue={site.domain} placeholder="docs.openkylin.top" className={`font-mono ${inputClass}`} /></label>
          <label>责任团队<input name="owner" required defaultValue={site.owner} className={inputClass} /></label>
          <label>预发域名（选填）<input name="stagingDomain" defaultValue={site.stagingDomain} className={`font-mono ${inputClass}`} /></label>
          <label>CI 域名（选填）<input name="ciDomain" defaultValue={site.ciDomain} className={`font-mono ${inputClass}`} /></label>
          <label>健康检查路径<input name="healthPath" required defaultValue={site.healthPath ?? '/'} className={`font-mono ${inputClass}`} /></label>
          <label>SLA 阈值（毫秒）<input name="slaMs" type="number" required min={1} step={1} defaultValue={site.slaMs ?? 1000} className={`font-mono ${inputClass}`} /></label>
          {error && <p role="alert" className="text-sm text-[#B42335] sm:col-span-2">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-[#E7E7E7] bg-[#FAFAFA] px-4 py-3 text-xs">
          <button type="button" onClick={onClose} className="rounded-sm border border-[#DCDCDC] bg-white px-3 py-2 hover:bg-[#F7F8FA]">取消</button>
          <button type="submit" className="rounded-sm bg-[#0052D9] px-3 py-2 font-medium text-white hover:bg-[#266FE8]">{editing ? '保存更改' : '添加站点'}</button>
        </div>
      </form>
    </dialog>
  );
}
