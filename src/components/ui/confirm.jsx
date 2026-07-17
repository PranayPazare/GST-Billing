// Promise-based confirmation dialog — a drop-in replacement for the native
// window.confirm(). Mirrors the toast() singleton pattern: one <ConfirmDialog/>
// is mounted at the app root, and any module can call `await confirm(...)`
// without prop-drilling a handler.
//
//   if (await confirm('Delete this item?')) { ... }
//
//   await confirm({
//     title: 'Delete backup?',
//     description: 'This cannot be undone.',
//     confirmText: 'Delete',
//     variant: 'destructive',
//   });
//
// Resolves to `true` when the user confirms, `false` on Cancel / Esc / backdrop.
import { useState, useEffect, useRef } from 'react';
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel,
} from '@/components/ui/alert-dialog';

// Module-level bridge between the confirm() call and the mounted dialog.
let listener = null;
const pending = [];

export function confirm(optionsOrMessage) {
  const options = typeof optionsOrMessage === 'string'
    ? { description: optionsOrMessage }
    : (optionsOrMessage || {});
  return new Promise((resolve) => {
    const req = { options, resolve };
    if (listener) listener(req);
    else pending.push(req); // dialog not mounted yet — flush on mount
  });
}

export default function ConfirmDialog() {
  // Requests are served one at a time; queue[0] is the one on screen.
  const [queue, setQueue] = useState([]);
  // The pending result is written by the buttons and read by the single
  // resolution path (onOpenChange), so Cancel/Confirm and Esc/backdrop all
  // resolve exactly once.
  const resultRef = useRef(false);
  const current = queue[0] || null;

  useEffect(() => {
    listener = (req) => setQueue(q => [...q, req]);
    if (pending.length) {
      const flushed = pending.splice(0);
      setQueue(q => [...q, ...flushed]);
    }
    return () => { listener = null; };
  }, []);

  const handleOpenChange = (open) => {
    if (open) return;
    const req = queue[0];
    if (req) req.resolve(resultRef.current);
    resultRef.current = false;
    setQueue(q => q.slice(1)); // advance to the next queued request, if any
  };

  const o = current?.options || {};
  const destructive = o.variant === 'destructive' || o.destructive === true;

  return (
    <AlertDialog open={!!current} onOpenChange={handleOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{o.title || 'Are you sure?'}</AlertDialogTitle>
          {o.description && (
            <AlertDialogDescription className="whitespace-pre-line">{o.description}</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => { resultRef.current = false; }}>
            {o.cancelText || 'Cancel'}
          </AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? 'destructive' : 'default'}
            onClick={() => { resultRef.current = true; }}
          >
            {o.confirmText || 'Confirm'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
