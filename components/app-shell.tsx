"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarBlank,
  Package,
  PauseCircle,
  Pulse,
  Receipt,
  ShieldCheck,
  Storefront,
  UsersThree,
  WarningCircle,
} from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { formatShortDate } from "@/lib/format";
import type { PersonaDefinition } from "@/lib/session";
import type { BusinessRow, RawIssuesCounts } from "@/lib/types";
import { PersonaSwitcher } from "@/components/persona-switcher";

interface AppShellProps {
  persona: PersonaDefinition;
  business: BusinessRow;
  rawCounts: RawIssuesCounts;
  appNow: string;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: "/issues", label: "Issues", icon: WarningCircle },
  { href: "/invoices", label: "Invoices", icon: Receipt },
  { href: "/products", label: "Products", icon: Package },
  { href: "/vendors", label: "Vendors", icon: Storefront },
  { href: "/healing-runs", label: "Healing Runs", icon: Pulse },
] as const;

export function AppShell({
  persona,
  business,
  rawCounts,
  appNow,
  children,
}: AppShellProps) {
  const pathname = usePathname();

  const isStoreScoped = persona.role === "gm" && persona.locationCode !== null;
  const isPathwayOps = persona.isPathwayOps;
  const isChurned = business.ingests_purchases === 0;

  return (
    <div className="flex min-h-screen bg-ds-workspace text-ds-ink">
      {/* Left fixed sidebar */}
      <aside className="sticky top-0 flex h-screen w-[244px] shrink-0 flex-col border-r border-ds-divider bg-ds-canvas">
        {/* Wordmark */}
        <div className="flex h-14 items-center gap-2.5 border-b border-ds-divider/80 px-4">
          <Link
            href="/issues"
            className="flex items-center gap-2.5 rounded-ds-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-primary/25"
          >
            <span
              className="flex h-7 w-7 items-center justify-center rounded-ds-control bg-ds-primary text-ds-on-primary shadow-xs"
              aria-hidden="true"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M3 12.5V4.5C3 3.67157 3.67157 3 4.5 3H9C11.2091 3 13 4.79086 13 7C13 9.20914 11.2091 11 9 11H6.25"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="6.25" cy="7" r="1.35" fill="currentColor" />
              </svg>
            </span>
            <span className="font-[family-name:var(--font-heading)] text-[18px] leading-[22px] font-semibold tracking-[-0.025em] text-ds-ink">
              Pathway
            </span>
          </Link>
        </div>

        {/* Persona Switcher + Scope Indicators */}
        <div className="space-y-2 border-b border-ds-divider/80 px-3 py-3">
          <PersonaSwitcher currentPersona={persona} />

          {isChurned && (
            <div className="flex items-center gap-1.5 rounded-ds-control border border-ds-context/25 bg-ds-bad-surface px-2.5 py-1.5 text-[11px] leading-[15px] font-medium text-ds-context">
              <PauseCircle className="h-3.5 w-3.5 shrink-0" weight="fill" />
              <span>Churned tenant · Ingestion off</span>
            </div>
          )}

          {isStoreScoped && (
            <div className="flex items-center gap-1.5 rounded-ds-control border border-ds-warning/25 bg-ds-warning-surface px-2.5 py-1.5 text-[11px] leading-[15px] font-medium text-ds-warning">
              <UsersThree className="h-3.5 w-3.5 shrink-0" weight="fill" />
              <span>Store-scoped · {persona.scopeLabel}</span>
            </div>
          )}

          {isPathwayOps && !isChurned && (
            <div className="flex items-center gap-1.5 rounded-ds-control border border-ds-primary/20 bg-ds-good-surface px-2.5 py-1.5 text-[11px] leading-[15px] font-medium text-ds-primary">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" weight="fill" />
              <span>Pathway Ops · Internal access</span>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav aria-label="Primary" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const isIssues = item.href === "/issues";

            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-ds-control px-2.5 py-2 text-ds-label transition-colors",
                  isActive
                    ? "bg-ds-selection font-medium text-ds-primary"
                    : "text-ds-supporting hover:bg-ds-hover hover:text-ds-ink"
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      isActive ? "text-ds-primary" : "text-ds-control"
                    )}
                    weight={isActive ? "fill" : "regular"}
                  />
                  <span className="truncate">{item.label}</span>
                </span>

                {isIssues &&
                  (rawCounts.totalRawFlags > 0 || rawCounts.openAsks > 0) && (
                    <span
                      className="flex shrink-0 items-center gap-1"
                      title={`${rawCounts.totalRawFlags} raw flags · ${rawCounts.openAsks} open asks`}
                    >
                      {rawCounts.totalRawFlags > 0 && (
                        <span className="inline-flex min-w-[20px] items-center justify-center rounded-ds-control bg-ds-warning-surface px-1.5 py-0.5 text-[11px] leading-[14px] font-semibold text-ds-warning tabular-nums">
                          {rawCounts.totalRawFlags}
                        </span>
                      )}
                      {rawCounts.openAsks > 0 && (
                        <span className="inline-flex min-w-[20px] items-center justify-center rounded-ds-control bg-ds-good-surface px-1.5 py-0.5 text-[11px] leading-[14px] font-semibold text-ds-primary tabular-nums">
                          {rawCounts.openAsks}
                        </span>
                      )}
                    </span>
                  )}
              </Link>
            );
          })}
        </nav>

        {/* Quiet footer: simulated app_clock date */}
        <div className="border-t border-ds-divider/80 px-4 py-3">
          <div className="flex items-center justify-between gap-2 text-ds-feedback text-ds-supporting">
            <span className="inline-flex items-center gap-1.5">
              <CalendarBlank className="h-3.5 w-3.5 text-ds-control" />
              <span>Clock</span>
            </span>
            <span className="font-medium text-ds-ink tabular-nums">
              {formatShortDate(appNow)}
            </span>
          </div>
        </div>
      </aside>

      {/* Main workspace */}
      <main className="min-w-0 flex-1 bg-ds-workspace">
        <div className="mx-auto max-w-[1360px] px-8 py-8">{children}</div>
      </main>
    </div>
  );
}
