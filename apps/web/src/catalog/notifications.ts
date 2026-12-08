export type Notice = { message: string; tone: 'success' | 'error' };
export const noticeEvent = 'openkylin:notice';
export function notify(message: string, tone: Notice['tone'] = 'success') {
  window.dispatchEvent(new CustomEvent<Notice>(noticeEvent, { detail: { message, tone } }));
}

export function mutationMessage(path: string, method: string) {
  if (method === 'DELETE') return '删除成功';
  if (path.endsWith('/approve')) return '审批已更新';
  if (path.endsWith('/validate')) return '校验通过';
  if (path.endsWith('/login')) return '登录成功';
  if (path.endsWith('/logout')) return '已退出登录';
  if (/\/(run-batches|page-probe-jobs)$|\/(run|trigger|rerun)$/.test(path)) return '执行任务已提交';
  if (path.endsWith('/cancel')) return '取消请求已提交';
  if (/\/versions$/.test(path)) return '旅程版本已发布';
  return '操作成功，数据已更新';
}
