"use client";

import { Button } from "@/shared/components/ui/button";

export default function FinanceError({ reset }: { reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-5xl space-y-3 px-4 py-10 sm:px-7">
      <h1 className="text-xl font-semibold text-text-primary">Finance couldn’t load</h1>
      <p className="text-sm text-text-secondary">Please try loading your workspace again.</p>
      <Button type="button" onClick={reset}>Try again</Button>
    </div>
  );
}
