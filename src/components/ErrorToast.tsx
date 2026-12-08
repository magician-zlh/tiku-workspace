import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import type { AppNotice } from '../notify';

export function ErrorToast() {
  const [notice, setNotice] = useState<(AppNotice & { id: number }) | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    function show(event: Event) {
      const detail = (event as CustomEvent<AppNotice>).detail;
      if (!detail?.message) return;
      setNotice({ ...detail, id: Date.now() });
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setNotice(null), detail.type === 'error' ? 6500 : 3500);
    }
    function showUnexpected(event: Event) {
      if (event instanceof ErrorEvent && !event.error && !event.message) return;
      show(
        new CustomEvent('app-notice', {
          detail: {
            type: 'error',
            title: '应用异常',
            message: '页面发生了未预期的错误，请刷新后重试；当前数据不会丢失。',
          },
        }),
      );
    }
    window.addEventListener('app-notice', show);
    window.addEventListener('unhandledrejection', showUnexpected);
    window.addEventListener('error', showUnexpected);
    return () => {
      window.removeEventListener('app-notice', show);
      window.removeEventListener('unhandledrejection', showUnexpected);
      window.removeEventListener('error', showUnexpected);
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!notice) return null;

  return (
    <div className={`app-toast ${notice.type}`} role="alert" aria-live="assertive" key={notice.id}>
      <div className="app-toast-icon">
        <Icon name={notice.type === 'success' ? 'checkCircle' : notice.type === 'info' ? 'alert' : 'alert'} />
      </div>
      <div className="app-toast-main">
        <strong>{notice.title || (notice.type === 'error' ? '操作失败' : '提示')}</strong>
        <p>{notice.message}</p>
      </div>
      <button type="button" className="app-toast-close" onClick={() => setNotice(null)} aria-label="关闭提示">
        <Icon name="close" className="sm" />
      </button>
    </div>
  );
}
