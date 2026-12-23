import { eventFoodDeliveryState, type EventFoodDelivery } from "@/lib/gotab/delivery";
import styles from "./KitchenTickets.module.css";

const groups = ["Event Food", "Event Add-Ons", "Event Refills", "Other · Needs review"] as const;

// Match GoTab routing by source, never by product name. VIP preorders and
// later VIP add-ons share a source type but have different source keys.
function ticketGroup(item: EventFoodDelivery) {
  switch (item.sourceType) {
    case "TRIPLESEAT_CONTRACT": return "Event Food";
    case "REFILL": return "Event Refills";
    case "EVENT_HOST_ADDON": return "Event Add-Ons";
    case "VIP_ADDON":
      if (!item.sourceKey?.trim()) return "Other · Needs review";
      return item.sourceKey.startsWith("addon:") ? "Event Add-Ons" : "Event Food";
    default: return "Other · Needs review";
  }
}

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

function Ticket({ item }: { item: EventFoodDelivery }) {
  const status = eventFoodDeliveryState(item);
  const acceptedAt = status.accepted && item.acceptedAt;
  const time = Date.parse(acceptedAt || item.updatedAt);
  const pan = item.panSize === "HALF_PAN" ? " · ½ pan" : item.panSize === "THIRD_PAN" ? " · ⅓ pan" : "";
  return <li>
    <strong>{item.quantity} × {item.foodName}{pan}</strong>
    <div><span data-tone={status.tone}>{status.label}</span>{Number.isFinite(time) && <> · {!acceptedAt && "Updated "}{clock.format(time)}</>}</div>
    {item.orderReference && <details><summary>Order reference</summary>{item.orderReference}</details>}
  </li>;
}

export function KitchenTickets({ eventId, items, error }: {
  eventId: string;
  items?: readonly EventFoodDelivery[];
  error?: string | null;
}) {
  if (error || !items) {
    return <div className={styles.panel} role="alert">
      {error || "Ticket history unavailable. Check GoTab before resubmitting any order."}
    </div>;
  }
  const tickets = items.filter(item => item.eventId === eventId);
  return <section className={styles.panel} aria-label="KDS ticket history">
    <h2>Kitchen tickets</h2>
    <p>GoTab acceptance does not confirm a ticket appeared on the KDS. Check GoTab before resubmitting.</p>
    <div className={styles.groups}>
      {groups.map(group => {
        const orders = tickets.filter(item => ticketGroup(item) === group);
        if (!orders.length && group === "Other · Needs review") return null;
        return <section key={group}>
          <h3>{group}</h3>
          {orders.length
            ? <ul>{orders.map(item => <Ticket key={item.requestId} item={item} />)}</ul>
            : <p>No saved tickets</p>}
        </section>;
      })}
    </div>
  </section>;
}
