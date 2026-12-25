/** HTML 转义：昵称、聊天、日志这些内容会拼进 innerHTML，进模板前统一过这里。
 *  以前每个界面文件各抄了一份一模一样的实现，改一处漏一处就容易出现 XSS 或显示错乱。 */
export function esc(s: any) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
  );
}
