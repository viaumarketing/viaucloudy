import type { Plan } from '@viaucloudy/contracts';
import { Check, Minus } from 'lucide-react';
import { cn } from '@/lib/cn';
import { comparisonRows, monthlyEquivalentLabel } from './plan-logic';

/** Feature-by-feature comparison of the plans on show (scrolls sideways on narrow screens). */
export function PlanComparison({ plans, currentPlanId }: { plans: readonly Plan[]; currentPlanId?: string | null }) {
  if (plans.length === 0) return null;
  const rows = comparisonRows(plans);
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface/60 backdrop-blur-xl">
      <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
        <caption className="sr-only">Compare plans</caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="sticky left-0 z-10 w-[34%] bg-surface px-4 py-4 sm:px-6">
              <span className="sr-only">Feature</span>
            </th>
            {plans.map((plan) => (
              <th
                key={plan.id}
                scope="col"
                className={cn(
                  'px-4 py-4 text-center align-bottom font-display text-base font-bold text-fg',
                  plan.isFeatured && 'bg-primary/8',
                )}
              >
                {plan.name}
                {plan.id === currentPlanId && (
                  <span className="mt-1 block text-xs font-semibold text-success">Your plan</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-border last:border-0">
              <th
                scope="row"
                className="sticky left-0 z-10 bg-surface px-4 py-3.5 text-sm font-medium text-muted sm:px-6"
              >
                {row.label}
              </th>
              {row.values.map((value, index) => {
                const plan = plans[index]!;
                return (
                  <td
                    key={plan.id}
                    className={cn('px-4 py-3.5 text-center text-fg', plan.isFeatured && 'bg-primary/8')}
                  >
                    {value === true ? (
                      <>
                        <Check className="mx-auto size-5 text-primary" aria-hidden="true" />
                        <span className="sr-only">Included</span>
                      </>
                    ) : value === false ? (
                      <>
                        <Minus className="mx-auto size-5 text-subtle" aria-hidden="true" />
                        <span className="sr-only">Not included</span>
                      </>
                    ) : (
                      <>
                        <span className={row.key === 'price' ? 'font-semibold' : undefined}>{value}</span>
                        {row.key === 'price' && monthlyEquivalentLabel(plan) && (
                          <span className="block text-xs text-subtle">{monthlyEquivalentLabel(plan)}</span>
                        )}
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
