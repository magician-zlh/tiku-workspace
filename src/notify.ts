export type AppNotice = {
  type: 'error' | 'success' | 'info';
  title?: string;
  message: string;
};

let lastMessage = '';
let lastAt = 0;

export function notifyError(message: string, title = '操作失败') {
  const text = String(message || '').trim();
  if (!text) return;
  const now = Date.now();
  if (text === lastMessage && now - lastAt < 1500) return;
  lastMessage = text;
  lastAt = now;
  window.dispatchEvent(
    new CustomEvent<AppNotice>('app-notice', {
      detail: { type: 'error', title, message: text },
    }),
  );
}

export function notifyInfo(message: string, title = '提示', type: AppNotice['type'] = 'info') {
  window.dispatchEvent(
    new CustomEvent<AppNotice>('app-notice', {
      detail: { type, title, message },
    }),
  );
}
