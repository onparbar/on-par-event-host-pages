import { Fragment, useState } from "react";
import { ChevronDown } from "lucide-react";
import { kitchenProgress } from "@/lib/kitchen/production";
import { quantityAwareReadinessKey } from "@/lib/kitchen/readiness";
import type { ServingChafingSetup } from "@/lib/operations/setup";
import type { KitchenCategory, KitchenChecklist, KitchenChecklistRow, KitchenChecklistSection } from "@/lib/kitchen/types";
import sheet from "./KitchenSheet.module.css";

type Props = {
  print?: boolean;
  checklist: KitchenChecklist;
  servingSetup: ServingChafingSetup | null;
  sections: KitchenChecklistSection[];
  labels: Record<KitchenCategory, string>;
  prep?: string;
  verifier?: string;
  formatQuantity: (row: KitchenChecklistRow) => string;
  formatTimestamp: (time: string | null) => string;
  pending: (key: string) => boolean;
  onPrep?: (key: string, value: boolean, employee: string) => void;
  onVerify?: (key: string, value: boolean) => void;
  onReady?: (key: string, value: boolean) => void;
};

const stages = ["Prepped", "Verified", "Ready"] as const;

function pans({ numberOfPans, panSize }: Pick<KitchenChecklistRow, "numberOfPans" | "panSize">) {
  if (numberOfPans == null) return panSize ? `— × ${panSize} pan` : "—";
  return `${numberOfPans}${panSize ? " × " + panSize : ""} ${numberOfPans === 1 ? "pan" : "pans"}`;
}

export function KitchenPrepTable({
  checklist, servingSetup, sections, labels, print, prep = "", verifier, formatQuantity, formatTimestamp, pending, onPrep, onVerify, onReady,
}: Props) {
  const [only, setOnly] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [hint, setHint] = useState("");
  const { ready, total } = kitchenProgress(checklist);

  function rowState(row: KitchenChecklistRow) {
    const key = quantityAwareReadinessKey({ ...row, itemKey: row.key, ruleVersion: checklist.ruleVersion });
    const prepped = checklist.preppedItemKeys?.includes(key) ?? false;
    const verified = checklist.finalCompletedItemKeys.includes(key);
    const done = checklist.completedItemKeys.includes(key);
    const audit = checklist.preppedItemDetails?.[key];
    return { row, key, prepped, verified, done, audit };
  }

  function change(item: ReturnType<typeof rowState>, stage: typeof stages[number], value: boolean) {
    const { key, prepped, verified, done, audit } = item;
    setHint("");
    if (stage === "Prepped") {
      if (value && !prep) return setHint("Select a prep employee first.");
      if (!value && (verified || done)) return setHint("Clear Ready and Verified before clearing Prepped.");
      onPrep?.(key, value, prep);
    } else if (stage === "Verified") {
      if (value && !prepped) return setHint("Mark this food prepped first.");
      if (value && !audit?.employeeName) return setHint("No preparer recorded. Confirm who prepped this item and correct its prep sign-off first.");
      if (value && (!verifier || verifier === audit?.employeeName)) return setHint("Choose a verifier other than the person who prepped this food.");
      if (value && verifier !== checklist.verifiedBy) return setHint("Save the selected verifier before verifying food.");
      if (!value && done) return setHint("Clear Ready before clearing Verified.");
      onVerify?.(key, value);
    } else {
      if (value && (!prepped || !verified)) return setHint("Prep and verify this food before marking it ready.");
      onReady?.(key, value);
    }
  }

  return <>
    {!print && <div className={sheet.progress}>
      <div aria-live="polite">
        <strong>{ready} of {total} ready</strong>
        {total > 0 && <><progress aria-label="Ready items" value={ready} max={total} />
          <b>{Math.round(ready / total * 100)}%</b></>}
      </div>
      <label><input type="checkbox" role="switch" checked={only} onChange={e => { setOnly(e.target.checked); setHint(""); }} />Unfinished only</label>
    </div>}
    {hint && <p role="status" className={sheet.issue}>{hint}</p>}
    {!total || (only && ready === total)
      ? <p className={sheet.empty}>{total ? `All ${total} items ready` : "No prep items listed."}</p>
      : <table className={sheet.table} aria-label="Food preparation">
        <thead><tr>
          <th scope="col">Food</th><th scope="col">Quantity</th><th scope="col">Pans</th>
          {stages.map(label => <th scope="col" key={label}>{label}</th>)}
        </tr></thead>
        {sections.map(section => {
          const rows = section.rows.map(rowState);
          const complete = rows.filter(item => item.done).length;
          if (only && complete === rows.length) return null;
          return <tbody key={section.category} data-category={section.category}>
            <tr className={sheet.group}><th scope="rowgroup" colSpan={6}>
              <span>{section.label || labels[section.category]}{!print && <small>{complete} / {rows.length} ready</small>}</span>
            </th></tr>
            {rows.map(item => {
              const { key, row, prepped, verified, done, audit } = item;
              if (only && done) return null;
              const serving = servingSetup?.pans[row.key] ?? row;
              return <Fragment key={key}>
                <tr className={sheet.row} data-ready={done}>
                  <th scope="row">
                    {print ? row.foodName : <button type="button" aria-expanded={detail === key} onClick={() => setDetail(detail === key ? null : key)}>
                      {row.foodName}<ChevronDown aria-hidden size={15} />
                    </button>}
                    {prepped && <small>{audit?.employeeName || "Employee not recorded"} · {pending(key) && !audit?.preppedAt ? "Saving…" : formatTimestamp(audit?.preppedAt ?? null)}</small>}
                  </th>
                  <td>{formatQuantity(row)}</td><td>{pans(serving)}</td>
                  {stages.map((stage, i) => <td key={stage}>
                    {print ? <span className={sheet.box}>{[prepped, verified, done][i] ? "✓" : ""}</span> : <label>
                      <input type="checkbox" aria-label={`Mark ${row.foodName} ${stage.toLowerCase()}${i === 1 ? " by a different person" : ""}`}
                        checked={[prepped, verified, done][i]} disabled={pending(key) || ![onPrep, onVerify, onReady][i]}
                        onChange={e => change(item, stage, e.target.checked)} />
                      <span>{stage}</span>
                    </label>}
                  </td>)}
                </tr>
                {detail === key && <tr className={sheet.detail}><td colSpan={6}>
                  {serving.description || "No additional food description is available."}
                </td></tr>}
              </Fragment>;
            })}
          </tbody>;
        })}
      </table>}
  </>;
}
