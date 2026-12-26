interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: ToggleSwitchProps) {
  const switchEl = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-accent-ring)] ${
        checked
          ? 'bg-[var(--studio-accent)]'
          : 'bg-[var(--studio-surface-hover)] ring-1 ring-inset ring-[var(--studio-border-strong)]'
      } ${disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}
    >
      <span
        className={`inline-block h-[14px] w-[14px] transform rounded-full shadow transition-transform ${
          checked
            ? 'translate-x-[16px] bg-[var(--studio-accent-contrast)]'
            : 'translate-x-[2px] bg-[var(--studio-elevated)] ring-1 ring-[var(--studio-border)]'
        }`}
      />
    </button>
  );

  if (!label) return switchEl;

  return (
    <div
      className={`flex items-center justify-between gap-3 ${
        disabled ? 'opacity-50' : 'cursor-pointer'
      }`}
      onClick={() => !disabled && onChange(!checked)}
    >
      <div className="min-w-0">
        <div className="text-[12px] text-[var(--studio-text-secondary)]">{label}</div>
        {description && <div className="text-[10px] text-[var(--studio-muted)]">{description}</div>}
      </div>
      <div onClick={(e) => e.stopPropagation()}>{switchEl}</div>
    </div>
  );
}
