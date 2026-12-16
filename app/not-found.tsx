import Link from "next/link";
import { Compass } from "@phosphor-icons/react/dist/ssr";
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  PAGE_TITLE,
  QUIET_STATE,
} from "@/components/ds";

export default function NotFound() {
  return (
    <div className="py-12">
      <div className={`${QUIET_STATE} mx-auto max-w-lg py-14`}>
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-ds-surface border border-ds-divider bg-ds-workspace text-ds-supporting">
          <Compass className="h-5 w-5" weight="duotone" />
        </div>
        <div className="text-ds-feedback font-medium uppercase tracking-[0.06em] text-ds-supporting tabular-nums">
          404 · Not found
        </div>
        <h1 className={`${PAGE_TITLE} mt-1.5 text-[24px] leading-[32px]`}>
          Page outside scope or missing
        </h1>
        <p className="mt-2 max-w-sm text-ds-detail text-ds-supporting">
          This record doesn&apos;t exist for the active persona or store scope.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <Link href="/issues" className={BUTTON_PRIMARY}>
            Go to Issues
          </Link>
          <Link href="/invoices" className={BUTTON_SECONDARY}>
            Browse Invoices
          </Link>
        </div>
      </div>
    </div>
  );
}
