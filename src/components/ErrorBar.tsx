import { Icon } from '../Icon';

export function ErrorBar({
  message,
  onClose,
  className = '',
}: {
  message: string;
  onClose?: () => void;
  className?: string;
}) {
  if (!message) return null;
  return (
    <div className={`error-text error-dismissible ${className}`} role="alert">
      <span>{message}</span>
      {onClose ? (
        <button type="button" className="error-close" onClick={onClose} aria-label="关闭错误提示">
          <Icon name="close" className="sm" />
        </button>
      ) : null}
    </div>
  );
}
