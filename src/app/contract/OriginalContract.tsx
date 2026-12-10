import type { StaffContractDocument } from "@/lib/operations/contract-document";
import styles from "./Contract.module.css";

export default function OriginalContract({ document }: { document: StaffContractDocument }) {
  return <article className={styles.original} aria-label="Tripleseat contract staff copy">
    <header className={styles.originalHeader}>
      <p className={styles.eyebrow}>Tripleseat contract · Staff copy</p>
      <h2>{document.event.name}</h2>
      <p>POC details are included. Billing, payments, terms and signatures have been removed.</p>
      <button className="button-link" type="button" onClick={() => window.print()}>Print staff contract</button>
    </header>
    {document.poc ? <section className={styles.card} aria-label="Party point of contact">
      <h2>Party point of contact</h2>
      <dl className={styles.facts}>
        <div><dt>Name</dt><dd>{document.poc.name || "Not listed"}</dd></div>
        <div><dt>Phone</dt><dd>{document.poc.phone || "Not listed"}</dd></div>
        <div><dt>Email</dt><dd>{document.poc.email || "Not listed"}</dd></div>
      </dl>
    </section> : <p className={styles.notice}>A party POC is not listed in this contract.</p>}
    {document.needsReview ? <p className={styles.notice}>Some original details could not be included safely. Confirm any missing operational instructions with a manager.</p> : null}
    {document.notes.length ? <section className={styles.card}><h2>Special instructions</h2>{document.notes.map((note, index) => <p key={index}>{note}</p>)}</section> : null}
    {document.sections.map((section, index) => <section className={styles.card} key={`${index}:${section.title}`}>
      <h2>{section.title}</h2>
      <table><thead><tr><th scope="col">Contract quantity</th><th scope="col">Contract description</th></tr></thead>
        <tbody>{section.items.map((item, itemIndex) => <tr key={itemIndex}>
          <td>{item.quantity ?? (section.title === "Menu selections" ? "—" : "Not listed")}</td><td>{item.description.map((line, lineIndex) => <p className={styles.contractLine} key={lineIndex}>{line}</p>)}</td>
        </tr>)}</tbody>
      </table>
    </section>)}
    <p className={styles.source}>This is a staff reference made from the original Tripleseat document, not the complete signed agreement. Quantities and descriptions are shown as written; they are not kitchen prep calculations.</p>
  </article>;
}
