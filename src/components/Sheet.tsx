import { useEffect, useRef, type ReactNode } from 'react';
import { CloseIcon } from './icons';

/** Bottom sheet on a native dialog, so focus and Escape behave. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="sheet-body">
        <header>
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="סגירה"><CloseIcon /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
