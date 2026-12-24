"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { WEEKDAY_LABELS, WEEKDAY_NAMES, calendarWeeks, clampTo, dateInMonth, dateLabel, monthOf, moveDate } from "@/lib/calendar";
import { cn } from "@/lib/cn";
import { formatDate, formatMonth, isValidDate, shiftMonth } from "@/lib/dates";
import { controlClasses } from "./input";
import { MonthGrid, pickerNavButton } from "./month-grid";
import { CalendarIcon, ChevronIcon, XIcon } from "./picker-icons";
import { Popover } from "./popover";

const MIN_MONTH = "1900-01";
const MAX_MONTH = "2999-12";

export type DatePickerProps = {
  /** On the trigger button, so `<Label htmlFor>` / `<Field id>` point at it. */
  id: string;
  /** Name of the hidden input that carries the `YYYY-MM-DD` value. */
  name: string;
  /**
   * Today (`YYYY-MM-DD`), marked in the calendar and where it opens without a value. From the server (the user's
   * today, `todayInZone`), never the browser's clock: it is in the account's zone, and SSR and hydration agree.
   */
  today: string;
  /** `YYYY-MM-DD`, or "" for no date. Read once: remount (key) the form to reset it. */
  defaultValue?: string;
  required?: boolean;
  /** Marks the control invalid and points aria-describedby at `${id}-error` (rendered by <Field>). */
  error?: string;
  /** Optional dates (filters): show a clear button, and post nothing while empty. */
  allowEmpty?: boolean;
  /** Latest selectable date (`YYYY-MM-DD`), inclusive. */
  max?: string;
  /** Which edge of the control the calendar lines up with; use "end" at the right edge of a layout. */
  align?: "start" | "end";
  placeholder?: string;
  className?: string;
  /** Controlled: the `YYYY-MM-DD` value (or ""), paired with `onChange`. Without it the picker is uncontrolled. */
  value?: string;
  /** Called with the picked date (or "" when cleared), in both modes. */
  onChange?: (value: string) => void;
  /** Replaces the trigger's text (the formatted date or the placeholder), e.g. "Other date". */
  display?: ReactNode;
  /** An accessible name for the trigger when no `<label for>` names it. */
  "aria-label"?: string;
  /** Replaces the trigger's field styling (e.g. a pill next to other date pills). */
  triggerClassName?: string;
  /**
   * The accessible name of the native date input that stands in without JavaScript, when no `<label for={id}>`
   * names the control ("Date"; the trigger's `aria-label` describes a button, not the field).
   */
  fieldLabel?: string;
};

const noopSubscribe = () => () => {};
/** False during SSR and hydration, true afterwards. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/**
 * A themed date picker: a button showing the date ("5 Nov 2026") that opens a calendar popover, plus a hidden
 * input posting `YYYY-MM-DD` under `name`, so forms submit exactly what an `<input type="date">` would.
 * Uncontrolled (starts from `defaultValue`) unless `value` is given; `display` / `triggerClassName` restyle the
 * trigger (the Add form's date pills).
 *
 * Without JavaScript the trigger opens nothing, so until hydration the field is a native `<input type="date">` under
 * the same `id` and `name` (with `max`, `required` and the error wiring), and no hidden input: exactly one field
 * posts `name` before and after hydration. The native input is hidden while scripts run and the trigger is hidden
 * without them (`noscript:`, the CSS `scripting: none` media feature), so a normal load shows the trigger only and
 * nothing moves when hydration swaps the native input for the hidden one. The trigger takes the `id` once hydrated.
 */
export function DatePicker({
  id,
  name,
  today,
  defaultValue = "",
  required,
  error,
  allowEmpty = false,
  max,
  align = "start",
  placeholder = "Pick a date",
  className,
  value: controlledValue,
  onChange,
  display,
  "aria-label": ariaLabel,
  triggerClassName,
  fieldLabel,
}: DatePickerProps) {
  const hydrated = useHydrated();
  const [ownValue, setOwnValue] = useState(() => (isValidDate(defaultValue) ? defaultValue : ""));
  const controlled = controlledValue !== undefined;
  const value = controlled ? (isValidDate(controlledValue) ? controlledValue : "") : ownValue;
  const setValue = (next: string) => {
    if (!controlled) setOwnValue(next);
    onChange?.(next);
  };
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const showClear = allowEmpty && value !== "";
  const dialogId = `${id}-dialog`;

  return (
    <div ref={anchor} className={cn("relative", className)}>
      <button
        ref={trigger}
        type="button"
        id={hydrated ? id : undefined}
        className={cn(triggerClassName ?? cn(controlClasses, "flex h-11 items-center gap-2 text-left"), "noscript:hidden!")}
        // A select-only combobox: the label names it, its text is the value, and (unlike a plain button) the role
        // supports aria-invalid / aria-required, so <Field> errors still attach the way they do for <Input>.
        role="combobox"
        aria-haspopup="dialog"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {display ?? (
          <>
            <span className={cn("min-w-0 flex-1 truncate tabular-nums", !value && "text-muted-foreground")}>
              {value ? formatDate(value) : placeholder}
            </span>
            {/* Room for the clear button, which sits on top of the trigger (a button cannot contain a button). */}
            {showClear && <span className="size-6 shrink-0" aria-hidden="true" />}
            <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />
          </>
        )}
      </button>
      {showClear && (
        <button
          type="button"
          aria-label="Clear date"
          className="absolute inset-y-0 right-8 my-auto inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring noscript:hidden!"
          onClick={() => {
            setValue("");
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          <XIcon className="size-4" />
        </button>
      )}
      {hydrated ? (
        (value || !allowEmpty) && <input type="hidden" name={name} value={value} />
      ) : (
        <input
          type="date"
          id={id}
          name={name}
          defaultValue={value}
          max={max}
          required={required}
          aria-label={fieldLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn(controlClasses, "h-11 tabular-nums hidden! noscript:block!")}
        />
      )}
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        trigger={trigger}
        align={align}
        id={dialogId}
        role="dialog"
        aria-label="Choose a date"
        className="w-72"
      >
        <CalendarPanel
          value={value}
          today={today}
          max={max}
          allowEmpty={allowEmpty}
          onPick={(date) => {
            setValue(date);
            setOpen(false);
          }}
        />
      </Popover>
    </div>
  );
}

const dayButton =
  "flex h-9 w-full items-center justify-center rounded-lg text-sm tabular-nums transition-colors " +
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring " +
  "disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent";

const footerButton =
  "rounded-md px-2 py-1 text-sm font-medium transition-colors hover:bg-surface-muted " +
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40";

/**
 * The popover's content; mounted on open, so its view state starts fresh from the current value each time.
 * Exported for tests (`initialView`); the app renders it only through `DatePicker`.
 */
export function CalendarPanel({
  value,
  today,
  max,
  allowEmpty,
  onPick,
  initialView = "days",
}: {
  value: string;
  /** See `DatePickerProps.today`. */
  today: string;
  max?: string;
  allowEmpty: boolean;
  onPick: (date: string) => void;
  initialView?: "days" | "months";
}) {
  const [view, setView] = useState<"days" | "months">(initialView);
  const [focusDate, setFocusDate] = useState(() => clampTo(value || today, undefined, max));
  const [viewMonth, setViewMonth] = useState(() => monthOf(clampTo(value || today, undefined, max)));
  const shouldFocus = useRef(true);
  const cells = useRef(new Map<string, HTMLButtonElement>());

  // Roving focus: after a key press (and on open) move DOM focus to the focusable day. Without scrolling: on open this
  // runs before the Popover has re-placed itself above a trigger near the bottom, and the browser would scroll the
  // page to the panel's first (below) position instead.
  useEffect(() => {
    if (view !== "days" || !shouldFocus.current) return;
    shouldFocus.current = false;
    const cell = cells.current.get(focusDate);
    cell?.focus({ preventScroll: true });
    // A calendar cut to the room above its trigger scrolls itself (see Popover): keep the day in its view.
    const panel = cell?.closest("[data-placement]");
    if (!cell || !panel) return;
    const day = cell.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    if (day.bottom > box.bottom) panel.scrollTop += day.bottom - box.bottom + 12;
    else if (day.top < box.top) panel.scrollTop -= box.top - day.top + 12;
  }, [focusDate, view]);

  const maxMonth = max ? monthOf(max) : MAX_MONTH;
  const canPrev = viewMonth > MIN_MONTH;
  const canNext = viewMonth < maxMonth;
  const prevMonth = shiftMonth(viewMonth, -1);
  const nextMonth = shiftMonth(viewMonth, 1);

  function showMonth(month: string, moveFocus: boolean) {
    setViewMonth(month);
    setFocusDate(clampTo(dateInMonth(focusDate, month), undefined, max));
    shouldFocus.current = moveFocus;
  }

  const outOfRange = (date: string) => !isValidDate(date) || (max !== undefined && date > max);

  /** Back from the month view to the days of the month shown before, focus on the focusable day. */
  function backToDays() {
    shouldFocus.current = true;
    setView("days");
  }

  return (
    <div
      onKeyDown={(e) => {
        // Escape in the month view steps back to the days instead of closing (the Popover skips handled keys).
        if (e.key === "Escape" && view === "months") {
          e.preventDefault();
          backToDays();
        }
      }}
    >
      {view === "months" ? (
        <MonthGrid
          value={value ? monthOf(value) : null}
          thisMonth={monthOf(today)}
          focusMonth={viewMonth}
          minMonth={MIN_MONTH}
          maxMonth={maxMonth}
          autoFocus
          onSelect={(month) => {
            showMonth(month, true);
            setView("days");
          }}
        />
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-2">
            <button
              type="button"
              className={pickerNavButton}
              onClick={(e) => {
                // WebKit does not focus a clicked button: keep focus here, not on a day cell the change removes.
                e.currentTarget.focus();
                showMonth(prevMonth, false);
              }}
              disabled={!canPrev}
              aria-label={`Previous month, ${formatMonth(prevMonth)}`}
            >
              <ChevronIcon dir="left" />
            </button>
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-foreground transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={() => setView("months")}
            >
              <span aria-live="polite">{formatMonth(viewMonth)}</span>
              <span className="sr-only">, choose a month</span>
              <ChevronIcon dir="right" className="size-3.5 rotate-90 text-muted-foreground" />
            </button>
            <button
              type="button"
              className={pickerNavButton}
              onClick={(e) => {
                // WebKit does not focus a clicked button: keep focus here, not on a day cell the change removes.
                e.currentTarget.focus();
                showMonth(nextMonth, false);
              }}
              disabled={!canNext}
              aria-label={`Next month, ${formatMonth(nextMonth)}`}
            >
              <ChevronIcon dir="right" />
            </button>
          </div>

          <div
            role="grid"
            aria-label={formatMonth(viewMonth)}
            onKeyDown={(e) => {
              const next = moveDate(focusDate, e.key, e.shiftKey);
              if (!next) return;
              e.preventDefault();
              const target = clampTo(next, undefined, max);
              shouldFocus.current = true;
              setFocusDate(target);
              if (monthOf(target) !== viewMonth) setViewMonth(monthOf(target));
            }}
          >
            <div role="row" className="grid grid-cols-7">
              {WEEKDAY_LABELS.map((label, i) => (
                <div
                  key={label}
                  role="columnheader"
                  aria-label={WEEKDAY_NAMES[i]}
                  className="flex h-8 items-center justify-center text-xs font-medium text-muted-foreground"
                >
                  {label}
                </div>
              ))}
            </div>
            {calendarWeeks(viewMonth).map((week) => (
              <div key={week[0]} role="row" className="grid grid-cols-7 gap-0.5 py-px">
                {week.map((date) => {
                  const selected = date === value;
                  const isToday = date === today;
                  const inMonth = monthOf(date) === viewMonth;
                  return (
                    <button
                      key={date}
                      ref={(el) => {
                        if (el) cells.current.set(date, el);
                        else cells.current.delete(date);
                      }}
                      type="button"
                      role="gridcell"
                      tabIndex={date === focusDate ? 0 : -1}
                      aria-selected={selected}
                      aria-current={isToday ? "date" : undefined}
                      aria-label={dateLabel(date)}
                      disabled={outOfRange(date)}
                      onFocus={() => setFocusDate(date)}
                      onClick={() => onPick(date)}
                      className={cn(
                        dayButton,
                        selected
                          ? "bg-accent font-semibold text-accent-foreground hover:bg-accent-hover"
                          : cn(
                              "hover:bg-surface-muted",
                              isToday
                                ? "font-semibold text-accent-hover ring-1 ring-accent/50 ring-inset"
                                : inMonth
                                  ? "text-foreground"
                                  : "text-muted-foreground",
                            ),
                      )}
                    >
                      {Number(date.slice(8))}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
        {view === "months" && (
          <button type="button" className={cn(footerButton, "inline-flex items-center gap-1 text-foreground")} onClick={backToDays}>
            <ChevronIcon dir="left" className="size-3.5 text-muted-foreground" />
            Back to days<span className="sr-only">, {formatMonth(viewMonth)}</span>
          </button>
        )}
        <button
          type="button"
          className={cn(footerButton, "text-accent")}
          disabled={outOfRange(today)}
          onClick={() => onPick(today)}
        >
          Today
        </button>
        {allowEmpty && (
          <button type="button" className={cn(footerButton, "text-muted-foreground hover:text-foreground")} onClick={() => onPick("")}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
