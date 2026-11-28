/**
 * 带转场的导航。
 *
 * 浏览器支持 View Transitions 时（Chrome 111+）用它做新旧页面交叉过渡；
 * 不支持就退回普通跳转——功能一样，只是没那段动画。
 *
 * 恒等要点：无论走哪条分支，nav 都只被调用一次，转场出错也不会跳两次。
 */
export function navWithTransition(nav, to) {
  const go = () => nav(to);

  const supported =
    typeof document !== "undefined" && typeof document.startViewTransition === "function";
  if (!supported) return go();

  try {
    document.startViewTransition(go);
  } catch {
    go();
  }
}
