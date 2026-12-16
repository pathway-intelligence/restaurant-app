export const PAGE_TITLE =
  "font-[family-name:var(--font-heading)] text-ds-title font-semibold tracking-[-0.02em] text-ds-ink";

export const SECTION_TITLE =
  "font-[family-name:var(--font-heading)] text-[17px] leading-[24px] font-semibold tracking-[-0.01em] text-ds-ink";

export const STRIP =
  "flex flex-wrap items-center gap-x-8 gap-y-4 rounded-ds-surface border border-ds-divider bg-ds-canvas px-5 py-4";

export const STAT_LABEL =
  "text-ds-feedback font-medium text-ds-supporting";

export const STAT_VALUE =
  "font-[family-name:var(--font-heading)] text-ds-metric font-semibold tracking-[-0.02em] text-ds-ink tabular-nums";

export const BUTTON_PRIMARY =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-ds-control bg-ds-primary px-3.5 text-ds-label font-medium text-ds-on-primary transition-colors hover:bg-ds-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-primary/30 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const BUTTON_SECONDARY =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-ds-control border border-ds-divider bg-ds-workspace px-3.5 text-ds-label font-medium text-ds-ink transition-colors hover:bg-ds-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-primary/25 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const BUTTON_QUIET =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-ds-control px-2.5 text-ds-label font-medium text-ds-supporting transition-colors hover:bg-ds-hover hover:text-ds-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-primary/25 disabled:pointer-events-none disabled:opacity-50 cursor-pointer";

export const LINK =
  "font-medium text-ds-primary underline decoration-ds-primary/30 underline-offset-2 transition-colors hover:text-ds-primary-hover hover:decoration-ds-primary-hover";

export const FIELD =
  "h-9 w-full rounded-ds-field border border-ds-divider bg-ds-workspace px-3 text-ds-body text-ds-ink placeholder:text-ds-control transition-colors hover:border-ds-control/70 focus:border-ds-primary focus:outline-none focus:ring-2 focus:ring-ds-primary/15 disabled:cursor-not-allowed disabled:bg-ds-canvas disabled:opacity-60";

export const CHIP =
  "inline-flex items-center gap-1 rounded-ds-control border border-ds-divider bg-ds-secondary px-2 py-0.5 text-ds-feedback font-medium text-ds-supporting whitespace-nowrap";

export const CHIP_WARNING =
  "inline-flex items-center gap-1 rounded-ds-control border border-ds-warning/20 bg-ds-warning-surface px-2 py-0.5 text-ds-feedback font-medium text-ds-warning whitespace-nowrap";

export const CHIP_SUCCESS =
  "inline-flex items-center gap-1 rounded-ds-control border border-ds-success/20 bg-ds-good-surface px-2 py-0.5 text-ds-feedback font-medium text-ds-success whitespace-nowrap";

export const CHIP_DESTRUCTIVE =
  "inline-flex items-center gap-1 rounded-ds-control border border-ds-context/20 bg-ds-bad-surface px-2 py-0.5 text-ds-feedback font-medium text-ds-context whitespace-nowrap";

export const TABLE = "w-full border-collapse text-left text-ds-body";

export const TABLE_HEAD_ROW = "border-b border-ds-divider bg-ds-canvas";

export const TABLE_HEAD_CELL =
  "px-3.5 py-2.5 text-left text-ds-feedback font-medium text-ds-supporting whitespace-nowrap";

export const TABLE_ROW =
  "border-b border-ds-divider/80 transition-colors hover:bg-ds-hover/70 last:border-b-0";

export const TABLE_CELL = "px-3.5 py-3 align-middle text-ds-body text-ds-ink";

export const CARD =
  "rounded-ds-surface border border-ds-divider bg-ds-workspace";

export const QUIET_STATE =
  "flex flex-col items-center justify-center rounded-ds-surface border border-dashed border-ds-divider bg-ds-canvas px-6 py-12 text-center text-ds-detail text-ds-supporting";

export const DIALOG_CONTENT =
  "fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-ds-surface border border-ds-divider bg-ds-workspace p-6 shadow-ds-surface focus:outline-none";

export const SHEET_CONTENT =
  "fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-xl flex-col border-l border-ds-divider bg-ds-workspace shadow-ds-surface focus:outline-none";

export const DIALOG_TITLE =
  "font-[family-name:var(--font-heading)] text-[18px] leading-[24px] font-semibold tracking-[-0.01em] text-ds-ink";

export const FIELD_LABEL = "block text-ds-label font-medium text-ds-ink mb-1.5";

export const ERROR_TEXT = "text-ds-feedback font-medium text-ds-destructive";
