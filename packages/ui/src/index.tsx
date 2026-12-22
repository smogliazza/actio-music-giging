// SPDX-License-Identifier: Apache-2.0
/** Presentational building blocks. No musical knowledge, no data access. */
import { X, type LucideIcon } from 'lucide-react';
import {
  Dialog as RDialog,
  Popover as RPopover,
  Slider as RSlider,
  Switch as RSwitch,
} from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';

export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ');

const VARIANTS = {
  primary: 'bg-ink text-canvas hover:opacity-90',
  quiet: 'text-ink hover:bg-sunken',
  outline: 'border border-line bg-panel text-ink hover:bg-sunken',
  danger: 'bg-danger text-white hover:opacity-90',
} as const;

export function Button({
  variant = 'outline',
  className,
  ...props
}: ComponentProps<'button'> & { variant?: keyof typeof VARIANTS }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap',
        'disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11',
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}

/** The label is required: it is the accessible name and the tooltip. */
export function IconButton({
  icon: Icon,
  label,
  active,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'children'> & {
  icon: LucideIcon;
  label: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cx(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-md pointer-coarse:size-11',
        'disabled:cursor-not-allowed disabled:opacity-35',
        active ? 'bg-ink text-canvas' : 'text-ink hover:bg-sunken',
        className,
      )}
      {...props}
    >
      <Icon aria-hidden size={18} />
    </button>
  );
}

const control =
  'min-h-9 rounded-md border border-line bg-panel px-2.5 text-sm text-ink pointer-coarse:min-h-11 aria-invalid:border-danger';

/** Full width unless the caller chooses a width. */
const field = (className?: string, extra?: string) =>
  cx(control, !/(^|\s)(w-|flex-)/.test(className ?? '') && 'w-full', extra, className);

export const Input = ({ className, ...props }: ComponentProps<'input'>) => (
  <input className={field(className)} {...props} />
);
export const TextArea = ({ className, ...props }: ComponentProps<'textarea'>) => (
  <textarea className={field(className, 'py-2')} rows={3} {...props} />
);
export const Select = ({ className, ...props }: ComponentProps<'select'>) => (
  <select className={field(className, 'pr-7')} {...props} />
);

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | undefined;
  children: (props: {
    id: string;
    'aria-describedby'?: string;
    'aria-invalid'?: true;
  }) => ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted">
        {label}
      </label>
      {children({
        id,
        ...(note ? { 'aria-describedby': `${id}-note` } : {}),
        ...(error ? { 'aria-invalid': true as const } : {}),
      })}
      {note && (
        <p id={`${id}-note`} className={cx('text-xs', error ? 'text-danger' : 'text-muted')}>
          {note}
        </p>
      )}
    </div>
  );
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  closeLabel: string;
  children: ReactNode;
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <RDialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border border-line bg-panel p-5 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <RDialog.Title className="font-display text-xl font-semibold">{title}</RDialog.Title>
              {description && (
                <RDialog.Description className="mt-1 text-sm text-muted">
                  {description}
                </RDialog.Description>
              )}
            </div>
            <RDialog.Close asChild>
              <IconButton icon={X} label={closeLabel} className="-mt-1 -mr-1" />
            </RDialog.Close>
          </div>
          {children}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export function Popover({
  trigger,
  label,
  children,
  align = 'start',
}: {
  trigger: ReactNode;
  label: string;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
}) {
  return (
    <RPopover.Root>
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content
          aria-label={label}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 flex max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-panel p-4 shadow-xl"
        >
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  valueText,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  valueText?: string;
}) {
  return (
    <RSlider.Root
      value={[value]}
      onValueChange={([next]) => next !== undefined && onChange(next)}
      min={min}
      max={max}
      step={step}
      className="relative flex h-9 w-full touch-none items-center select-none"
    >
      <RSlider.Track className="relative h-1.5 grow rounded-full bg-line">
        <RSlider.Range className="absolute h-full rounded-full bg-ink" />
      </RSlider.Track>
      <RSlider.Thumb
        aria-label={label}
        aria-valuetext={valueText}
        className="block size-5 rounded-full border-2 border-ink bg-panel shadow"
      />
    </RSlider.Root>
  );
}

export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-9 items-center justify-between gap-3">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <RSwitch.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        className="h-6 w-10 shrink-0 rounded-full bg-line p-0.5 data-[state=checked]:bg-ink"
      >
        <RSwitch.Thumb className="block size-5 rounded-full bg-panel shadow transition-transform data-[state=checked]:translate-x-4" />
      </RSwitch.Root>
    </div>
  );
}

/** A small set of exclusive choices, exposed as a radio group. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="inline-flex w-fit rounded-md border border-line bg-sunken p-0.5">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className="relative flex min-h-8 cursor-pointer items-center rounded px-2.5 text-sm has-checked:bg-panel has-checked:font-semibold has-checked:shadow-sm has-focus-visible:outline-2 pointer-coarse:min-h-10"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
            className="absolute inset-0 cursor-pointer appearance-none outline-none"
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
