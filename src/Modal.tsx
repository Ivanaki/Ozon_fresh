import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function Modal({
  children,
  onClose,
  label,
  wide = false,
  focusField = false,
}: {
  children: ReactNode;
  onClose: () => void;
  label: string;
  wide?: boolean;
  focusField?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    if (focusField) el.querySelector<HTMLInputElement>('input, textarea')?.focus();
    return () => el.close();
  }, [focusField]);
  return (
    <dialog
      className={`modal ${wide ? 'modal-wide' : ''}`}
      ref={ref}
      aria-label={label}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <button
        type="button"
        className="close-modal icon-button"
        aria-label="Закрыть"
        autoFocus={!focusField}
        onClick={() => ref.current?.close()}
      >
        <X size={22} />
      </button>
      {children}
    </dialog>
  );
}
