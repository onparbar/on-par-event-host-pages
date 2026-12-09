import { isValidEntertainmentDate } from "@/lib/entertainment/time";
import { loadStaffContract } from "@/lib/operations/staff-contract";
import ContractClient from "./ContractClient";

export const metadata = {
  title: "Event Contract | On Par Entertainment",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ContractPage({ searchParams }: {
  searchParams: Promise<{ eventId?: string | string[]; date?: string | string[] }>;
}) {
  const query = await searchParams;
  const selectionProvided = query.eventId !== undefined || query.date !== undefined;
  const eventId = typeof query.eventId === "string" && /^[1-9]\d{0,15}$/.test(query.eventId) ? query.eventId : null;
  const date = typeof query.date === "string" && isValidEntertainmentDate(query.date) ? query.date : null;
  let contract = null;
  if (eventId && date) {
    try { contract = await loadStaffContract(eventId, date); }
    catch { /* No private provider or storage diagnostics are sent to staff. */ }
  }
  return <ContractClient contract={contract} selectionProvided={selectionProvided} />;
}
