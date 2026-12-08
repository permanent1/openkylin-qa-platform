import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, X, AlertCircle } from 'lucide-react';
import { noticeEvent, type Notice } from './notifications';

export default function ToastHost() {
  const [items, setItems] = useState<(Notice & { id: number })[]>([]);
  const host = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<HTMLElement>(document.body);
  useEffect(() => {
    const sync = () => setContainer([...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1) ?? document.body);
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    sync(); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let id = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const receive = (event: Event) => {
      const item = { ...(event as CustomEvent<Notice>).detail, id: ++id };
      setItems(previous => [...previous.slice(-2), item]);
      const timer = setTimeout(() => { setItems(previous => previous.filter(entry => entry.id !== item.id)); timers.delete(timer); }, 4500);
      timers.add(timer);
    };
    window.addEventListener(noticeEvent, receive);
    return () => { window.removeEventListener(noticeEvent, receive); timers.forEach(clearTimeout); };
  }, []);
  useEffect(() => {
    // A successful mutation can unmount its dialog in the same commit. The
    // observer moves the portal to the body before the next effect; never call
    // a top-layer API on the intermediate detached element.
    if (!host.current?.isConnected) return;
    if (items.length) host.current?.showPopover?.();
    else host.current?.hidePopover?.();
  }, [items, container]);
  return createPortal(<div ref={host} popover="manual" aria-live="polite" aria-relevant="additions"
    className="pointer-events-none fixed inset-auto bottom-5 right-5 m-0 w-[min(24rem,calc(100vw-2rem))] overflow-visible border-0 bg-transparent p-0">
    <div className="flex flex-col gap-2">{items.map(item => <div key={item.id} role={item.tone === 'error' ? 'alert' : 'status'}
      className={'pointer-events-auto flex items-start gap-2 rounded-md px-4 py-3 text-sm text-white shadow-lg ' + (item.tone === 'success' ? 'bg-[#00875A]' : 'bg-[#C6283D]')}>
      {item.tone === 'success' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <AlertCircle className="mt-0.5 size-4 shrink-0" />}
      <span className="min-w-0 flex-1 break-words">{item.message}</span><button type="button" aria-label="关闭操作提醒" className="shrink-0 rounded hover:bg-white/15"
        onClick={() => setItems(previous => previous.filter(entry => entry.id !== item.id))}><X className="size-4" /></button>
    </div>)}</div>
  </div>, container);
}
