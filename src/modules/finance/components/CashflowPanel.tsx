"use client";
import { useId, useState } from "react";
import { Panel } from "@/shared/components/ui/panel";
import { Button } from "@/shared/components/ui/button";
import { useFinanceCashflow } from "../hooks/useFinanceCashflow";
import { completedMonthWindow } from "../lib/cashflow";
import { cashflowScale, axisMoney } from "../lib/overview-presentation";
import { formatBalance } from "../lib/account-values";
import type { FinanceScope } from "../types";

export function CashflowPanel({ scope }: { scope: FinanceScope }) {
  const { start, end } = completedMonthWindow();
  const query = useFinanceCashflow(scope, start, end);
  const [active, setActive] = useState<number | null>(null);
  const tooltipId = useId();
  const months = query.data;
  const income = months?.reduce((s,m) => s + m.income, BigInt(0));
  const expenses = months?.reduce((s,m) => s + m.expenses, BigInt(0));
  const { top, step } = cashflowScale(months?.flatMap(m => [m.income,m.expenses]) ?? []);
  const height = (value: bigint) => Number(value * BigInt(1000000) / top) / 10000 + "%";
  const monthLabel = (month: string, long = false) => new Intl.DateTimeFormat("en-GB", {month:long?"long":"short", ...(long?{year:"numeric" as const}:{}), timeZone:"UTC"}).format(new Date(month+"-01T00:00:00Z"));
  const selected = active === null ? undefined : months?.[active];
  return <Panel title="Cashflow" actions={months ? <span className="text-label text-text-secondary">{monthLabel(months[0].month)}{months[0].month.slice(0,4) !== months[months.length-1].month.slice(0,4) ? " " + months[0].month.slice(0,4) : ""} - {monthLabel(months[months.length-1].month)} {months[months.length-1].month.slice(0,4)}</span> : undefined} className="min-w-0">
    {query.isPending && <div role="status" className="h-44 rounded-control bg-surface-2 motion-safe:animate-pulse"><span className="sr-only">Loading complete cashflow history</span></div>}
    {query.isError && <div role="alert" className="space-y-3 py-6 text-sm text-text-secondary"><p>Cashflow could not be calculated. No partial totals are shown.</p><Button onClick={() => void query.refetch()} disabled={query.isFetching}>Retry</Button></div>}
    {months && income !== undefined && expenses !== undefined && <>
      <dl className="mb-4 flex flex-wrap gap-x-5 gap-y-2">
        {[{label:"Income",value:income,color:"bg-(--color-accent-finance)"},{label:"Expenses",value:expenses,color:"bg-text-secondary"}].map(item => <div key={item.label} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <dt className="flex items-center gap-1.5 text-label text-text-secondary"><span className={"size-2 rounded-chip "+item.color} />{item.label}</dt>
          <dd className="break-all text-label font-semibold tabular-nums text-text-primary">{formatBalance(item.value)}</dd>
        </div>)}
      </dl>
      <div className="relative pl-14" aria-label="Cashflow chart in EUR, from zero">
        <div className="relative h-32">
          {[0,1,2,3,4].map(tick => <div key={tick} className="pointer-events-none absolute inset-x-0 border-t border-border-subtle" style={{bottom:tick*25+"%"}}>
            <span title={formatBalance(step*BigInt(tick))} className="absolute -left-14 -top-2 w-12 text-right text-label tabular-nums text-text-secondary">{axisMoney(step*BigInt(tick))}</span>
          </div>)}
          <div className="absolute inset-0 grid grid-cols-6 gap-1 sm:gap-2">
            {months.map((m,i) => <button key={m.month} type="button"
              aria-label={`${monthLabel(m.month,true)}: income ${formatBalance(m.income)}, expenses ${formatBalance(m.expenses)}`}
              aria-describedby={active===i?tooltipId:undefined}
              onPointerEnter={()=>setActive(i)} onPointerLeave={()=>setActive(null)} onFocus={()=>setActive(i)} onBlur={()=>setActive(null)}
              onClick={()=>setActive(i)} onKeyDown={e=>{if(e.key==="Escape")setActive(null);}}
              className="group relative flex h-full min-w-0 items-end justify-center gap-1 rounded-control outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-(--color-accent-finance)">
              <span className="w-2.5 rounded-t-control bg-(--color-accent-finance) sm:w-4" style={{height:height(m.income)}} />
              <span className="w-2.5 rounded-t-control bg-text-secondary sm:w-4" style={{height:height(m.expenses)}} />
            </button>)}
          </div>
          {selected && <div id={tooltipId} role="tooltip" className="pointer-events-none absolute inset-x-0 top-0 z-10 rounded-control border border-border-default bg-surface-3 p-3 text-label">
            <p className="font-medium text-text-primary">{monthLabel(selected.month,true)}</p>
            <p className="mt-1 break-all text-(--color-accent-finance)">Income {formatBalance(selected.income)}</p>
            <p className="mt-1 break-all text-text-primary">Expenses {formatBalance(selected.expenses)}</p>
          </div>}
        </div>
        <div className="mt-2 grid grid-cols-6 gap-1 text-center text-label text-text-secondary">{months.map(m=><span key={m.month}>{monthLabel(m.month)}</span>)}</div>
      </div>
      <p className="mt-4 text-micro text-text-secondary">{income===BigInt(0)&&expenses===BigInt(0)?"No income or expenses in this period.":"Net of reversals. Transfers excluded. Select a month for details."}</p>
    </>}
  </Panel>;
}
