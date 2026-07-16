import { useState, useEffect } from 'react';
import { HelpCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/*
 * v1.10.22 — Per-view help button.
 *
 * Reported: "in all tools or sidebar option there should be help button
 * in header whch will have how to use current tool."
 *
 * Consumers pass a `title` and either `children` (JSX) or a `body` string.
 * The button sits inline where dropped (typically next to a page title);
 * clicking opens a small modal explaining how to use the current view.
 * Esc closes.
 */
export default function HelpButton({ title, body, children, size = 18 }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <Button type="button" variant="ghost" size="icon" className="size-7 text-primary"
        title="How to use this section"
        onClick={() => setOpen(true)}>
        <HelpCircle size={size} />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <HelpCircle className="size-4 text-primary" /> {title}
            </DialogTitle>
          </DialogHeader>
          <div className="text-sm leading-relaxed text-foreground">
            {children ? children : (
              <div className="whitespace-pre-wrap">{body}</div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
