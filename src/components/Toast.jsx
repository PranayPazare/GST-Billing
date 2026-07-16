// Compatibility shim: the whole app calls `toast(message, type)` and mounts
// <ToastContainer/>. Both are preserved here, but now routed through shadcn's
// sonner so there is ONE toast system app-wide. No call site had to change.
import { toast as sonnerToast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';

// Same signature as the old toast(): (message, 'success'|'error'|'warning'|'info', duration).
export function toast(message, type = 'info', duration = 3500) {
  const opts = { duration };
  switch (type) {
    case 'success': return sonnerToast.success(message, opts);
    case 'error':   return sonnerToast.error(message, opts);
    case 'warning': return sonnerToast.warning(message, opts);
    case 'info':
    default:        return sonnerToast.info(message, opts);
  }
}

// Drop-in for the old <ToastContainer/> mount points in App.jsx. sonner
// renders a single global stack, so rendering this more than once is safe.
export default function ToastContainer() {
  return <Toaster position="top-right" richColors closeButton />;
}
