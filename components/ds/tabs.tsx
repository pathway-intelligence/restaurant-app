"use client";

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/cn";

export const Tabs = TabsPrimitive.Root;

export interface TabsListProps
  extends React.ComponentProps<typeof TabsPrimitive.List> {
  variant?: "underline" | "segmented";
}

export function TabsList({
  className,
  variant = "underline",
  ...props
}: TabsListProps) {
  return (
    <TabsPrimitive.List
      data-variant={variant}
      className={cn(
        variant === "underline"
          ? "inline-flex items-center gap-1 border-b border-ds-divider"
          : "inline-flex items-center gap-1 rounded-ds-field border border-ds-divider bg-ds-canvas p-1",
        className
      )}
      {...props}
    />
  );
}

export interface TabsTriggerProps
  extends React.ComponentProps<typeof TabsPrimitive.Trigger> {
  variant?: "underline" | "segmented";
}

export function TabsTrigger({
  className,
  variant = "underline",
  ...props
}: TabsTriggerProps) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-ds-label font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-primary/25 disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
        variant === "underline"
          ? "relative -mb-px rounded-t-ds-control border-b-2 border-transparent px-3 py-2 text-ds-supporting hover:text-ds-ink data-[state=active]:border-ds-primary data-[state=active]:text-ds-ink"
          : "rounded-ds-control px-3 py-1.5 text-ds-supporting hover:text-ds-ink data-[state=active]:bg-ds-workspace data-[state=active]:text-ds-ink data-[state=active]:shadow-xs",
        className
      )}
      {...props}
    />
  );
}

export function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      className={cn("mt-4 focus-visible:outline-none", className)}
      {...props}
    />
  );
}
