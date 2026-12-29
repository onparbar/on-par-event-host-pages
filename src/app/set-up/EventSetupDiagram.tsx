"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import type { EventServingPlan, ServingObject } from "@/lib/operations/serving-plan";
import { setupStations, type SetupStation } from "@/lib/operations/setup-stations";
import { buildTableMockup, type Art, type TableMockup, type Target } from "./table-mockup";
import styles from "./EventSetupDiagram.module.css";

function allObjects(objects: ServingObject[]): ServingObject[] {
  return objects.flatMap((item) => [item, ...allObjects(item.children ?? [])]);
}

function quantity(item: ServingObject) {
  return item.quantity === null ? "See item details" : `${item.quantity}${item.unit ? ` ${item.unit}` : ""}`;
}

type DiagramProps = {
  plan: EventServingPlan;
  mockup?: TableMockup;
  stations?: SetupStation[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  expanded?: boolean;
  onExpand?: () => void;
};

export default function EventSetupDiagram({
  plan, mockup = buildTableMockup(plan), stations = setupStations(plan, mockup),
  selectedId, onSelect, expanded, onExpand,
}: DiagramProps) {
  const supportTable: ServingObject | null = mockup.dessertSupport ? {
    id: "dessert-support-table", kind: "table", label: "Round black cocktail table",
    quantity: 1, unit: "cocktail table per serving line", contents: ["Dessert Platter"],
    description: "Place a round black cocktail table at the end of the rectangular buffet table for the dessert platter on its clear riser with two tongs. Keep the main serving line on the buffet table. Cocktail-table measurements and equipment clearances are not supplied; confirm spacing before setup. This support table does not change purchased food, kitchen prep or booked seating.",
  } : null;
  const displayObjects = supportTable ? [...plan.objects, supportTable] : plan.objects;
  const items = allObjects(displayObjects);
  const [localId, setLocalId] = useState<string>();
  const [localExpanded, setLocalExpanded] = useState(false);
  const isExpanded = expanded ?? localExpanded;
  const active = stations.find((station) => station.id === (selectedId ?? localId)) ?? stations[0];
  const select = onSelect ?? setLocalId;
  const [objectId, setObjectId] = useState<string | null>(null);
  const selected = items.find((item) => item.id === objectId);
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogId = useId();
  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal();
    if (!selected && dialog.current?.open) dialog.current.close();
  }, [selected?.id]);

  if (plan.status === "no-food") return null;
  const identify = (item: ServingObject) => {
    const station = stations.find((entry) => entry.targetIds.includes(item.id));
    if (station) select(station.id);
    if (item.id === selected?.id) dialog.current?.showModal();
    else setObjectId(item.id);
  };
  const equipment = (tableIndex: number, surface: "buffet" | "dessert-cocktail" = "buffet") => <>
    <div className={styles.artwork} aria-hidden="true">{mockup.art.filter((item) => item.tableIndex === tableIndex && (item.surface ?? "buffet") === surface).map((item) => <span key={item.key} data-equipment-sprite={item.sprite} className={styles.sprite} style={{ ...position(item), ...equipmentStyle(item), ...(item.rotate ? { transform: `rotate(${item.rotate}deg)` } : {}) }} />)}</div>
    {mockup.targets.filter((target) => target.tableIndex === tableIndex && (target.surface ?? "buffet") === surface).map((target) => {
      const item = target.item;
      return <button key={target.id} className={styles.hotspot} data-serving-object={item.id} data-table-index={tableIndex} data-serving-surface={surface} data-active={active?.items.some((entry) => entry.id === item.id)} type="button" style={position(target)} aria-label={`Identify: ${item.label}`} aria-haspopup="dialog" aria-controls={dialogId} title={item.label} onClick={() => identify(item)}><span className={styles.srOnly}>{item.label} · {quantity(item)}{item.contents.length ? ` · ${item.contents.join(" · ")}` : ""}</span></button>;
    })}
  </>;
  return <section className={styles.card} data-setup-diagram="" data-expanded={isExpanded} aria-label="Event serving layout">
    <div className={styles.heading}>
      <div>
        <h2>Buffet layout</h2>
        <p className={styles.totals}>
          {plan.servingLines === 1 ? "1 serving line · 2 marble carts · " : plan.servingLines === 2 ? "2 lines · 2 carts per line · " : "Serving lines need review · "}
          {plan.plates === null ? "Plate total needs review" : `${plan.plates} plates · event total`}
          {plan.chafingDishesPerLine !== null && plan.chafingDishesPerLine > 0 ? ` · ${plan.chafingDishesPerLine} chafing dish${plan.chafingDishesPerLine === 1 ? "" : "es"}${plan.servingLines === 1 ? "" : " per line"}` : ""}
          {plan.tacoStands === null ? " · Taco-stand total needs review" : plan.tacoStands > 0 ? ` · ${plan.tacoStands} taco stands · event total` : ""}
        </p>
      </div>
      <button type="button" className={styles.expand} data-setup-controls="" aria-label={isExpanded ? "Collapse table layout" : "Expand table layout"} aria-pressed={isExpanded} onClick={onExpand ?? (() => setLocalExpanded(!isExpanded))}>
        {isExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}<span>{isExpanded ? "Collapse" : "Expand"}</span>
      </button>
    </div>
    {plan.servingLines === 2 ? <p className={styles.mirrored}>Two mirrored serving lines: repeat the equipment arrangement on each line. Food is shared between the lines, not doubled. Plate and taco-stand totals above are for the entire event.</p> : null}
    <div className={styles.tables} role="group" aria-label="What the setup should resemble">
      {Array.from({ length: mockup.tableCount }, (_, tableIndex) => <figure key={tableIndex} className={styles.figure} aria-label={tableIndex ? `Whole table mockup ${tableIndex + 1}` : "Whole table mockup"}>
        {mockup.tableCount > 1 ? <figcaption className={styles.tableTitle}>{tableIndex ? `Layout continuation ${tableIndex + 1}` : "Start of the serving line"}</figcaption> : null}
        <div className={styles.stage}>
          <div className={styles.board}>
            <div className={`${styles.mockup} ${tableIndex ? styles.continuation : ""}`}>
              <img className={styles.furniture} src={mockup.referenceImage ?? "/setup/empty-buffet-table-v1.png"} width="1024" height="1536" alt={mockup.referenceImage ? "One complete buffet table: two chafing dishes with side utensil plates, one long sauce plate with three spoons, a dessert riser with two tongs, and two marble serving carts." : tableIndex ? "Equipment layout continuation on a black table with an emerald-green runner." : "Whole black buffet table with an emerald-green runner and two marble serving carts."} />
              {!tableIndex && <button type="button" className={`${styles.hotspot} ${styles.tableSurface}`} aria-label="Show buffet table and linens" data-active={active?.id === "buffet-table"} onClick={() => select("buffet-table")} />}
              {equipment(tableIndex)}
            </div>
            <StationMarkers stations={stations} targets={mockup.targets} tableIndex={tableIndex} active={active} select={select} />
          </div>
          {supportTable && mockup.dessertSupport?.tableIndex === tableIndex ? <>
            <div className={styles.board}>
              <div className={styles.cocktailStage} role="group" aria-label="Dessert cocktail table at the end of the buffet">
                <button className={`${styles.hotspot} ${styles.cocktailFurniture}`} data-serving-object={supportTable.id} data-active={active?.id === supportTable.id} type="button" aria-label={`Identify: ${supportTable.label}`} aria-haspopup="dialog" aria-controls={dialogId} onClick={() => identify(supportTable)}><span className={styles.srOnly}>{supportTable.label}</span></button>
                {equipment(tableIndex, "dessert-cocktail")}
              </div>
              <StationMarkers stations={stations} targets={mockup.targets} tableIndex={tableIndex} active={active} select={select} cocktail />
            </div>
            <p className={styles.cocktailCaption}>Dessert on a round black cocktail table at the end of the buffet.</p>
          </> : null}
        </div>
      </figure>)}
    </div>
    {active && <div className={styles.tip} data-setup-controls="" aria-live="polite">
      <span className={styles.badge}>{stations.indexOf(active) + 1}</span>
      <div><h3>{active.label}</h3><p>{active.detail}</p></div>
    </div>}
    {mockup.crowded ? <p className={styles.mirrored}>The illustration continues to keep all equipment readable. Confirm equipment spacing before setup; these views do not change the event’s food-table reservation or purchased quantities.</p> : null}
    <details className={styles.instructions} data-setup-controls="">
      <summary>Build the serving line</summary>
      <p className={styles.measurements}>Not a scale drawing or physical-fit approval. Buffet table: 8 ft × 3 ft (96 × 36 in). Two marble carts per serving line, each 21.5 × 15.5 in; together 21.5 × 31 in.</p>
      <label className={styles.picker}><span>Find an item</span><select value="" onChange={(change) => { const item = items.find((entry) => entry.id === change.target.value); if (item) identify(item); }}><option value="">Choose an object…</option>{items.map((item) => <option key={item.id} value={item.id}>{item.label} · {quantity(item)}</option>)}</select></label>
      <ObjectInstructions objects={displayObjects} />
    </details>
    <dialog ref={dialog} id={dialogId} className={styles.dialog} aria-labelledby={`${dialogId}-title`} aria-describedby={`${dialogId}-description`}>
      <form method="dialog"><button type="submit" aria-label="Close setup item details">Close</button></form>
      <span className={styles.eyebrow}>Event setup item</span><h2 id={`${dialogId}-title`}>{selected?.label}</h2>
      {selected ? <><p className={styles.quantity}>{quantity(selected)}</p>{servingStationNote(selected) ? <p>{servingStationNote(selected)}</p> : null}<p id={`${dialogId}-description`}>{selected.description}</p>{selected.contents.length ? <ul>{selected.contents.map((content, index) => <li key={`${index}:${content}`}>{content}</li>)}</ul> : null}</> : <p id={`${dialogId}-description`} />}
    </dialog>
    <div data-setup-instructions=""><div className={styles.printGuide}><h3>Build the serving line</h3>{plan.status === "needs-review" && <p>Check flagged items before setup.</p>}<ObjectInstructions objects={displayObjects} /></div></div>
  </section>;
}

function StationMarkers({ stations, targets, tableIndex, active, select, cocktail = false }: {
  stations: SetupStation[]; targets: Target[]; tableIndex: number;
  active: SetupStation | undefined; select: (id: string) => void; cocktail?: boolean;
}) {
  const surface = targets.filter((target) => target.tableIndex === tableIndex && (target.surface === "dessert-cocktail") === cocktail);
  const markers = stations.flatMap((station, index) => {
    const target = surface.find(({ item }) => station.targetIds.includes(item.id));
    if (station.id === "buffet-table" && !tableIndex && !cocktail) return [{ station, index, y: 31 }];
    if (station.id === "dessert-support-table" && cocktail) return [{ station, index, y: 50 }];
    if (!target) return [];
    const center = target.top + target.height / 2;
    // Continuation illustrations trim the top 26% (the carts only appear once).
    return [{ station, index, y: tableIndex && !cocktail ? (center - 26) / .74 : center }];
  });
  // Alternate sides in checklist order, allowing a full 44px tap target per row
  // even when several items share the same shelf or chafing dish.
  const minHeight = Math.max(cocktail ? 44 : tableIndex ? 220 : 300, Math.ceil(markers.length / 2) * 44);
  const step = 44 / minHeight * 100;
  const previous = [-step / 2, -step / 2];
  return <div className={styles.markers} style={{ minHeight }} role="group" aria-label="Serving stations">
    {markers.map(({ station, index, y }, i) => {
      const side = i % 2;
      const remaining = Math.floor((markers.length - i - 1) / 2);
      const top = Math.max(previous[side] + step, Math.min(y, 100 - (remaining + .5) * step));
      previous[side] = top;
      return <button key={station.id} type="button" className={styles.marker} data-station={station.id}
        data-side={side ? "right" : "left"} style={{ top: `${top}%` }}
        aria-label={`Show station ${index + 1}: ${station.label}`} aria-pressed={active === station} onClick={() => select(station.id)}>
        <span className={styles.badge}>{index + 1}</span><span className={styles.short}>{station.short}</span>
      </button>;
    })}
  </div>;
}

function position(item: { left: number; top: number; width: number; height: number }): CSSProperties {
  return { left: `${item.left}%`, top: `${item.top}%`, width: `${item.width}%`, height: `${item.height}%` };
}

/** Reuse the equipment from the existing mockups; no new images or pictured food are generated. */
function equipmentStyle(item: Art): CSSProperties {
  const referenceCrops: Record<number, [number, number, number, number]> = {
    1: [29.4, 8.4, 15.6, 8.4], 2: [33.4, 1.8, 8.3, 6.4], 3: [46.2, 3.9, 7.5, 11.6],
    4: [38.5, 48.9, 23.4, 22], 5: [38.5, 48.9, 23.4, 22],
    7: [24.4, 61.4, 11.1, 2.8], 8: [24.6, 54.4, 10.6, 2.8],
    9: [27.2, 27.1, 14.6, 11.4], 10: [43.3, 25.6, 14.2, 12.8], 12: [35.7, 72.7, 27.7, 20.2],
  };
  const atlasCrops: Record<number, [number, number, number, number]> = {
    6: [55.1, 27, 14.9, 21.8], 15: [76.9, 79.4, 21.1, 17.9],
  };
  const lettuce = item.key === "taco-lettuce-wraps-plate";
  const dessert = item.key.startsWith("cold-platter-dessert") && item.key.endsWith("-plate");
  const [left, top, width, height] = lettuce ? [42.1, 41.1, 16, 5.7] : dessert ? [30.6, 78.8, 39, 12.5] : referenceCrops[item.sprite] ?? atlasCrops[item.sprite];
  return {
    backgroundImage: `url('/setup/${dessert ? "appetizer-wings-dessert-reference-v1.png" : lettuce || referenceCrops[item.sprite] ? "taco-bar-reference-v1.png" : "equipment-atlas-v2.png"}')`,
    backgroundSize: `${10000 / width}% ${10000 / height}%`,
    backgroundPosition: `${left / (100 - width) * 100}% ${top / (100 - height) * 100}%`,
    ...(item.sprite === 4 || item.sprite === 5 ? { clipPath: "polygon(12% 0, 88% 0, 100% 6%, 100% 86%, 70% 100%, 30% 100%, 0 86%, 0 6%)" } : {}),
  };
}

function ObjectInstructions({ objects }: { objects: ServingObject[] }) {
  return <ol>{objects.map((item) => <li key={item.id}><strong>{item.label} · {quantity(item)}{item.panSize ? ` · ${item.panSize} pan` : ""}</strong>{servingStationNote(item) ? <p>{servingStationNote(item)}</p> : null}<p>{item.description}</p>{item.contents.length ? <p>Contents: {item.contents.join("; ")}</p> : null}{item.children?.length ? <ObjectInstructions objects={item.children} /> : null}</li>)}</ol>;
}

function servingStationNote(item: ServingObject) {
  if (item.id === "sauce-station" && item.children?.length) return `Service setup: one long black sauce plate with ${item.children.length} spoons — one per sauce type. Full event totals include refill containers and spare serving tools; do not repeat the sauce station for each container.`;
  if (["sauce-ranch", "sauce-bbq", "sauce-marinara"].includes(item.id)) return "Service setup: one spoon for this sauce type on the shared long black sauce plate. Full event totals include refill containers and spare serving tools.";
  if (item.kind === "cold-platter") return `Service setup: one ${item.id === "cold-platter-dessert" ? "dessert platter on a clear riser" : "cold serving plate"} with two tongs. Serve the purchased quantity from this station and hold extra prepared food for refills. The full event quantities and spare serving tools remain listed separately.`;
  if (item.id === "dessert-tongs") return "Service setup: two tongs at the shared dessert riser. The full serving-tool total also includes spares for the purchased platters.";
  return null;
}
