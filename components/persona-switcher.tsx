"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ds";
import { cn } from "@/lib/cn";
import {
  PERSONA_LIST,
  type PersonaDefinition,
  type PersonaRole,
} from "@/lib/personas";
import { switchPersona } from "@/app/actions";

interface PersonaSwitcherProps {
  currentPersona: PersonaDefinition;
}

function roleBadgeClass(role: PersonaRole): string {
  switch (role) {
    case "gm":
      return "border border-ds-warning/25 bg-ds-warning-surface text-ds-warning";
    case "pathway_ops":
      return "border border-ds-primary/20 bg-ds-good-surface text-ds-primary";
    default:
      return "border border-ds-divider bg-ds-secondary text-ds-supporting";
  }
}

export function PersonaSwitcher({ currentPersona }: PersonaSwitcherProps) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [selectedKey, setSelectedKey] = React.useState(currentPersona.key);

  React.useEffect(() => {
    setSelectedKey(currentPersona.key);
  }, [currentPersona.key]);

  const activePersona =
    PERSONA_LIST.find((p) => p.key === selectedKey) ?? currentPersona;

  const handleChange = (nextKey: string) => {
    if (nextKey === activePersona.key) return;
    const prevKey = selectedKey;
    setSelectedKey(nextKey as PersonaDefinition["key"]);

    startTransition(async () => {
      const result = await switchPersona(nextKey);
      if (!result.ok) {
        setSelectedKey(prevKey);
        return;
      }
      router.refresh();
    });
  };

  return (
    <Select
      value={activePersona.key}
      onValueChange={handleChange}
      disabled={isPending}
    >
      <SelectTrigger
        aria-label="Switch persona"
        className={cn(
          "h-auto w-full items-center justify-between gap-2 px-2.5 py-2 text-left",
          isPending && "opacity-70"
        )}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-ds-label font-semibold text-ds-ink">
              {activePersona.businessName}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "inline-flex items-center rounded-ds-check px-1.5 py-0.25 text-[11px] leading-[16px] font-medium whitespace-nowrap",
                roleBadgeClass(activePersona.role)
              )}
            >
              {activePersona.roleLabel}
            </span>
            <span className="truncate text-[11px] leading-[16px] text-ds-supporting">
              {activePersona.scopeLabel}
            </span>
          </div>
        </div>
      </SelectTrigger>

      <SelectContent align="start" className="w-[268px] min-w-[268px]">
        {PERSONA_LIST.map((persona) => (
          <SelectItem
            key={persona.key}
            value={persona.key}
            className="items-start py-2"
          >
            <div className="flex flex-col gap-0.5 pr-1">
              <div className="flex items-center gap-1.5">
                <span className="text-ds-label font-medium text-ds-ink">
                  {persona.businessName}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center rounded-ds-check px-1.5 py-0 text-[10px] leading-[16px] font-medium whitespace-nowrap",
                    roleBadgeClass(persona.role)
                  )}
                >
                  {persona.roleLabel}
                </span>
              </div>
              <span className="text-[11px] leading-[15px] text-ds-supporting">
                {persona.scopeLabel}
              </span>
            </div>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
