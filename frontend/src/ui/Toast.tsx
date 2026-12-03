import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';

export type ToastKind = 'ok' | 'warn' | 'err';
interface ToastItem { id: number; kind: ToastKind; text: string }

interface ToastApi {
  push(kind: ToastKind, text: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);
const LIFETIME_MS = 6000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems(current => current.filter(item => item.id !== id));
  }, []);

  const push = useCallback((kind: ToastKind, text: string) => {
    const id = next.current++;
    setItems(current => [...current.slice(-3), { id, kind, text }]);
    timers.current.set(id, setTimeout(() => dismiss(id), LIFETIME_MS));
  }, [dismiss]);

  useEffect(() => {
    const pending = timers.current;
    return () => { for (const timer of pending.values()) clearTimeout(timer); };
  }, []);

  const api = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" role="region" aria-label="Thông báo" aria-live="polite">
        {items.map(item => (
          <div className="toast" key={item.id} data-kind={item.kind}>
            <span>{item.text}</span>
            <Button variant="ghost" size="icon" aria-label="Đóng thông báo" onClick={() => dismiss(item.id)}><X aria-hidden="true" /></Button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('ToastProvider is missing');
  return api;
}
