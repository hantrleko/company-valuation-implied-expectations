import { ReactNode, useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

export function WorkbenchDialog({ open, onClose, title, sheet, children }: {
  open: boolean; onClose: () => void; title: string; sheet?: boolean; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element || !open) return;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected && document.activeElement !== opener) opener.focus();
    };
  }, [open]);
  return <dialog ref={dialog} className={`wb-dialog ${sheet ? 'wb-sheet' : ''}`} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    {open && <div className="wb-dialog-body">
      <header className="wb-section-top"><h2 id={titleId}>{title}</h2>
        <button className="wb-icon-button" aria-label={`关闭${title}`} onClick={onClose}><X size={18}/></button>
      </header>
      {children}
    </div>}
  </dialog>;
}

const focusable = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"], summary';

export function WorkbenchOverlay({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    const element = wrapper.current;
    if (!element) return;
    const getControls = () => Array.from(element.querySelectorAll<HTMLElement>(focusable)).filter(control => control.getClientRects().length > 0);
    const target = element.querySelector<HTMLElement>('[data-dialog-autofocus]') || getControls()[0] || element;
    const content = document.querySelector<HTMLElement>('[data-workbench-content]');
    if (content) content.inert = true;
    target.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current(); return; }
      if (event.key !== 'Tab') return;
      const controls = getControls();
      const index = controls.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1)) {
        event.preventDefault();
        (controls[event.shiftKey ? controls.length - 1 : 0] || element).focus();
      }
    };
    document.addEventListener('keydown', handleKeys, true);
    return () => {
      document.removeEventListener('keydown', handleKeys, true);
      document.body.style.overflow = previousOverflow;
      if (content) content.inert = false;
      if (opener instanceof HTMLElement && opener.isConnected && !element.contains(opener)) opener.focus();
    };
  }, []);
  return <div ref={wrapper} className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>;
}
