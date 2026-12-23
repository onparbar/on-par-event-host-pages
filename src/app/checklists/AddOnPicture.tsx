import type { ReactNode } from "react";
import { CircleDot, CreditCard, DoorOpen, Flag, Gamepad2, Target, type LucideIcon } from "lucide-react";

const activities: Record<string, LucideIcon> = {
  bowling: CircleDot,
  darts: Target,
  "mini-golf": Flag,
  shuffleboard: Gamepad2,
  "pool-tables": CircleDot,
  "prepaid-drink-cards": CreditCard,
  "gem-room": DoorOpen,
  "disco-room": DoorOpen,
  "prime-room": DoorOpen,
  "ocean-room": DoorOpen,
  "royal-room": DoorOpen,
};

function dish(fill: string, herb: string) {
  return <>
    <path d="M12 19h40q-2 16-20 16T12 19" fill="#e7efe9" />
    <ellipse cx="32" cy="18" rx="21" ry="10" fill="#fcfffe" />
    <ellipse cx="32" cy="19" rx="17" ry="7" fill={fill} />
    <path d="m21 19 3-2m7 6 2-2m5-5 3 2m-12-3 2 2" stroke={herb} strokeWidth="2.4" />
  </>;
}

const scatter = [[20, 17, -25], [28, 13, 18], [36, 12, -21], [43, 16, 32], [25, 20, 28], [33, 18, -32], [40, 21, 9], [31, 23, -13]] as const;

function pieces(shape: ReactNode, positions: readonly (readonly [number, number, number])[]) {
  return positions.map(([x, y, angle], index) => (
    <g key={index} transform={`translate(${x} ${y}) rotate(${angle})`}>{shape}</g>
  ));
}

const platter = <>
  <path d="M4 23Q7 37 32 37T60 23" fill="#c6dcd8" />
  <ellipse cx="32" cy="22" rx="28" ry="12" fill="#fffdf2" />
  <ellipse cx="32" cy="22" rx="24" ry="9" stroke="#b6c7bf" fill="#edf4ee" />
</>;

function foodDrawing(itemKey: string) {
  switch (itemKey) {
    case "chicken-tenders":
    case "appetizer-refill-chicken-tenders":
      return <>
        <g fill="#e99b37">
          <path d="M9 26Q4 20 12 17L34 7Q43 3 45 12L42 17 16 30Z" />
          <path d="M17 31Q13 24 24 20L47 12Q55 12 53 21L28 33Z" />
          <path d="M24 32Q21 26 32 24L52 19Q62 21 55 29L35 35Z" />
        </g>
        <path d="m13 20 8-3m7 7 6-3m3 7 9-2" stroke="#ffdd8a" />
      </>;
    case "tater-kegs":
    case "appetizer-refill-tater-kegs":
      return <>
        <g fill="#efa83e">
          <rect x="11" y="21" width="22" height="13" rx="5" />
          <rect x="33" y="20" width="21" height="14" rx="5" />
          <rect x="20" y="8" width="23" height="14" rx="5" transform="rotate(-9 29 16)" />
        </g>
        <path d="M17 22q6 6 0 11m21-12q6 6 0 12M26 10q6 5 2 11" />
        <path d="m25 26 1 1m18 0h2m-12-13h2" stroke="#a25a22" />
      </>;
    case "mozzarella-sticks":
    case "appetizer-refill-mozzarella-sticks":
      return <>
        <g transform="rotate(-24 31 23)" fill="#e9a438">
          <rect x="12" y="9" width="36" height="8" rx="4" />
          <rect x="9" y="17" width="42" height="8" rx="4" />
          <rect x="16" y="25" width="33" height="8" rx="4" />
        </g>
        <path d="M43 18q1-7 8-6l3 5-6 4Z" fill="#fff3ca" />
        <path d="M45 16q8-4 11-4" stroke="#f6c773" />
      </>;
    case "appetizer-refill-marinara":
      return dish("#d84b28", "#8c3021");
    case "ranch":
    case "appetizer-refill-ranch":
    case "wing-refill-ranch":
      return dish("#faf7dd", "#568044");
    case "bbq-sauce":
    case "appetizer-refill-bbq":
    case "wing-refill-bbq":
      return dish("#963e25", "#fda758");
    case "dessert-platter":
      return <>
        {platter}
        <path d="M32 14L34 25H49L52 14Z" fill="#d89350" />
        <path d="M37 17L38 23M43 17V23M48 17L47 23" stroke="#ffe6a1" />
        <path d="M32 16Q28 13 34 10Q33 6 39 6Q43 0 47 7Q52 7 51 11Q57 14 51 17Q47 19 43 16Q38 19 32 16Z" fill="#ffb4c5" />
        <path d="M35 10L44 11M40 6L46 7" stroke="#fff1dc" />
        <circle cx="43" cy="5" r="3" fill="#e33d38" />
        {pieces(<>
          <circle r="8.2" fill="#f1b65f" />
          <path d="M-4-3h1M3-4v1M0 1h1M-4 4h1M4 3v1" stroke="#693620" strokeWidth="2.5" />
        </>, [[19, 16, -8], [16, 24, 24]])}
        {pieces(<>
          <rect x="-7" y="-5" width="14" height="10" rx="2" fill="#693c2b" />
          <rect x="-7" y="-7" width="14" height="8" rx="1.5" fill="#a35b3a" />
          <path d="M-5-2L-2-5L1-2L4-5" stroke="#ffe0bd" />
        </>, [[30, 21, -14], [44, 25, 9], [30, 28, 5]])}
      </>;
    case "veggie-tray":
      return <>
        {platter}
        {pieces(<>
          <ellipse rx="5.3" ry="4.5" fill="#c3ea93" stroke="#387e39" strokeWidth="2" />
          <path d="M-1-1L1 1" stroke="#78a94c" />
        </>, [[14, 19, 10], [20, 15, 0], [27, 13, -10], [34, 13, 0]])}
        {pieces(<rect x="-2.1" y="-7" width="4.2" height="14" rx="1" fill="#ff9036" stroke="#ac4f19" strokeWidth="1.2" />, [
          [41, 15, 29], [46, 17, 42], [50, 20, 51],
        ])}
        {pieces(<>
          <circle r="4.1" fill="#ef4434" stroke="#8b301d" />
          <path d="M-2-1L-1-2" stroke="#ffd7ad" />
        </>, [[49, 26, 0], [42, 28, 0], [35, 29, 0]])}
        {pieces(<path d="M-5 1Q-7-4-3-4Q0-9 3-4Q8-4 5 1Q2 5-1 3Q-5 5-5 1Z" fill="#64b14c" stroke="#31612d" />, [
          [14, 26, 1], [21, 28, 5], [28, 29, 5],
        ])}
        <path d="M22 20L25 26Q32 30 39 26L42 20" fill="#bbd6ce" />
        <ellipse cx="32" cy="20" rx="10" ry="5.4" fill="#fff9dc" />
        <path d="M27 20L29 19M34 22L35 21M35 18H36" stroke="#588846" />
      </>;
    case "fry-platters":
      return <>
        {platter}
        {pieces(<>
          <rect x="-2.2" y="-11" width="4.4" height="22" rx=".8" fill="#ffcb46" stroke="#985415" strokeWidth="1.3" />
          <path d="M-.6-9V4" stroke="#fff296" />
        </>, [
          [15, 20, -27], [19, 17, -12], [24, 17, 10], [30, 18, 23], [37, 17, 36],
          [22, 22, -52], [35, 20, -14], [27, 21, 49], [22, 25, 68], [32, 24, -50],
          [30, 29, -80],
        ])}
        <path d="M39 22L41 30Q48 34 54 29L56 22" fill="#f8edd6" />
        <ellipse cx="47.5" cy="22" rx="8.5" ry="5" fill="#e44428" />
        <path d="M43 22Q45 19 49 20" stroke="#ffa478" />
      </>;
    case "wings":
    case "wing-refill-wings":
      return <>
        {pieces(<>
          <path d="M9 0H0C-2-5-8-1-5 2C-9 6-2 10 0 6L9 5Z" fill="#ffedcc" />
          <path d="M5-1Q14-1 19-6C32-13 39 1 32 9Q26 15 16 9L5 7Q2 4 5-1Z" fill="#df6024" />
          <path d="M11 2Q18 1 22-3L27-4" stroke="#ffb550" strokeWidth="2.4" />
          <path d="M23 7q5 2 8-3" stroke="#aa3616" />
        </>, [[14, 20, -21], [52, 24, 174]])}
      </>;
    case "wing-refill-fries":
      return <>
        {pieces(<rect x="-2.6" y="-12" width="5.2" height="23" fill="#ffcc4a" rx="1" />, [
          [18, 19, -22], [25, 15, -13], [32, 18, 5], [39, 16, 12], [46, 20, 24],
          [29, 21, -14], [37, 21, 8],
        ])}
        <path d="M14 18Q32 28 50 18L45 36H19Z" fill="#de4c30" />
        <path d="M22 25L24 33M40 33L42 25" stroke="#ffb68b" />
        <path d="M29 29h6" stroke="#ffecbe" strokeWidth="3" />
      </>;
    case "garlic-parm":
    case "wing-refill-garlic-parm":
      return <>
        {dish("#ffe095", "#be772e")}
        <path d="M37 30Q34 25 43 22L47 17Q47 22 53 24Q60 32 49 35Q40 36 37 30Z" fill="#fff4d9" />
        <path d="M46 23Q40 30 45 34M49 25Q54 30 50 34" stroke="#c99d62" />
      </>;
    case "buffalo-sauce":
    case "wing-refill-buffalo":
      return <>
        {dish("#f47624", "#bb3b11")}
        <path d="M37 13Q48 17 38 21T25 19Q25 16 32 17" stroke="#ffd468" strokeWidth="2" />
      </>;
    case "taco-beef":
      return <>
        {dish("#965130", "#6a3420")}
        {pieces(<>
          <path d="M-5 0q-1-4 4-3q3-3 5 2q3 4-3 4q-4 2-6-3Z" fill="#b86938" stroke="#67311b" strokeWidth="1.2" />
          <path d="M-2 0l2-1" stroke="#f4ab65" />
        </>, scatter)}
      </>;
    case "taco-chicken":
      return <>
        {pieces(<>
          <path d="M-8-3L0-6L9-3L8 3L-1 6L-9 3Z" fill="#ffd99a" />
          <path d="M-8-3L0 0L9-3M0 0V5" stroke="#be7138" />
          <path d="M-4-4L1-2M1-5L6-3" stroke="#924021" />
        </>, [[18, 19, -21], [33, 13, 6], [46, 22, 17], [27, 26, -6], [38, 29, -14]])}
      </>;
    case "taco-black-beans":
      return <>
        {dish("#604454", "#513031")}
        {pieces(<>
          <path d="M-5 0C-6-6 6-5 5 1Q4 5 0 3Q-5 5-5 0Z" stroke="#2b1b28" fill="#493249" />
          <path d="M-2-1L1-2" stroke="#bf9bb7" />
        </>, scatter)}
      </>;
    case "taco-tortillas":
      return <>
        {[26, 22, 18, 14].map(y => <ellipse key={y} cx="32" cy={y} rx="22" ry="9" fill="#ffe1a6" />)}
        <path d="M17 13l4-1m6-3 3 1m-5 7 4 1m4-5h3m6 4 3-2m-5-4h1" stroke="#c98a48" strokeWidth="2.4" />
      </>;
    case "taco-lettuce-wraps":
      return <>
        {pieces(<>
          <path d="M0 12Q-15 5-10-2Q-13-10-5-9Q0-18 6-10Q15-9 10-1Q12 5 0 12Z" fill="#8bc74d" stroke="#396929" />
          <path d="M0 11V-6M0 2L-6-3M0 5L6-2" stroke="#e3f390" />
        </>, [[21, 21, -48], [44, 21, 48], [32, 22, 0]])}
      </>;
    case "taco-tomatoes":
      return <>
        <path d="M23 11Q6 6 9 23C12 38 37 37 40 20Q40 7 23 11Z" fill="#ef4733" />
        <path d="M23 10L17 5L26 8L31 5L29 11L35 14L26 13L21 17L22 13L15 12Z" fill="#6eac3b" stroke="#44661d" />
        <path d="M14 17L13 20" stroke="#ffe0a5" strokeWidth="3" />
        <ellipse cx="43" cy="24" rx="13" ry="12" fill="#ff6043" />
        <path d="M34 24H43L47 15M43 24L47 33" stroke="#ffb582" strokeWidth="3" />
        <path d="M38 20l2 1m0 6-2 1m12-5v2" stroke="#fff3a1" strokeWidth="2" />
      </>;
    case "taco-lettuce":
      return <>
        {dish("#b7df65", "#558b2c")}
        {pieces(<>
          <path d="M-5 2L-3-2L1 0L4-3" stroke="#42802a" strokeWidth="4" />
          <path d="M-5 2L-3-2L1 0L4-3" stroke="#bdea63" strokeWidth="2" />
        </>, scatter)}
      </>;
    case "taco-sour-cream":
      return <>
        {dish("#fffdf2", "#e9dfd1")}
        <path d="M17 21Q12 15 23 12Q23 8 31 8Q38 7 36 3Q47 7 42 13Q53 18 44 22Q31 27 17 21Z" fill="#fffef8" />
        <path d="M21 13Q30 14 35 10M20 19Q32 20 42 14" stroke="#d3c0aa" strokeWidth="2" />
      </>;
    case "taco-diced-onion":
      return <>
        <path d="M25 4Q26 10 36 14C53 34 9 42 9 22Q8 15 18 11Z" fill="#c575aa" />
        <path d="M23 10Q9 24 22 31M27 12Q38 20 29 29" stroke="#ffe7fa" />
        {pieces(<>
          <rect x="-4" y="-4" width="8" height="8" rx="1.5" fill="#ffedfa" stroke="#8d4575" />
          <path d="M-2-2H2" stroke="#d790c3" />
        </>, [[36, 21, -19], [46, 19, 23], [52, 28, -14], [32, 31, 9], [42, 30, -20]])}
      </>;
    case "taco-shredded-cheese":
      return pieces(<rect x="-8" y="-2" width="16" height="4" fill="#ffc435" stroke="#b46711" rx="1" strokeWidth="1.2" />, [
          [17, 30, -18], [27, 31, 10], [44, 31, 1], [21, 25, 21], [31, 26, -22],
          [45, 25, 18], [24, 20, -28], [36, 21, -31], [43, 19, 25], [31, 15, 13],
          [37, 14, 44], [31, 11, -19],
        ]);
    case "taco-salsa":
      return <>
        {dish("#ec4833", "#a53819")}
        {pieces(<rect x="-3" y="-2" width="6" height="4" rx="1" stroke="#bd3923" fill="#ff8555" />, scatter)}
        <path d="M20 19L26 16M32 22L30 19M40 16L43 18" stroke="#558832" strokeWidth="3" />
        <path d="M24 13l2 1m9 3h1m3 5h2" stroke="#fff4bb" strokeWidth="2.5" />
      </>;
    default:
      return null;
  }
}

export function AddOnPicture({ itemKey }: { itemKey: string }) {
  const Icon = activities[itemKey];
  if (Icon) return <Icon size={26} strokeWidth={1.65} aria-hidden="true" />;
  const drawing = foodDrawing(itemKey);
  if (!drawing) return null;
  return (
    <svg width="60" height="42" viewBox="0 0 64 44" aria-hidden="true" stroke="#663e22"
      strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" fill="none">
      <ellipse cx="32" cy="36" rx="23" ry="3" fill="#ba8e4b" opacity=".18" stroke="none" />
      {drawing}
    </svg>
  );
}
