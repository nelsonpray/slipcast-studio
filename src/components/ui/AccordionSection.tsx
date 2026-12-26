import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

interface AccordionSectionProps {
  title: string;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  badge?: ReactNode;
  rightSlot?: ReactNode;
  children: ReactNode;
}

export function AccordionSection({
  title,
  defaultOpen = true,
  open: controlledOpen,
  onToggle,
  badge,
  rightSlot,
  children,
}: AccordionSectionProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen ?? internalOpen;

  const toggle = () => {
    const next = !isOpen;
    if (onToggle) onToggle(next);
    else setInternalOpen(next);
  };

  return (
    <section className="border-t border-[var(--studio-border)] py-3.5 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={toggle}
          className="group flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
        >
          <ChevronRight
            strokeWidth={1.5}
            className={`h-3.5 w-3.5 shrink-0 text-[var(--studio-dim)] transition-transform duration-150 group-hover:text-[var(--studio-text)] ${
              isOpen ? 'rotate-90 text-[var(--studio-muted)]' : ''
            }`}
          />
          <span className="truncate text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase transition-colors group-hover:text-[var(--studio-text)]">
            {title}
          </span>
          {badge && <span className="ml-1 shrink-0">{badge}</span>}
        </button>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>

      {isOpen && <div className="mt-3 space-y-3">{children}</div>}
    </section>
  );
}
