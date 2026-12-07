import { isValidEntertainmentDate, todayInEntertainmentTimeZone } from "@/lib/entertainment/time";
import { entertainmentEditRequest } from "@/lib/entertainment/edit-link";
import EntertainmentScheduleDashboard from "./EntertainmentScheduleDashboard";

export const metadata = {
  title: "Entertainment Schedule | On Par Event Host",
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = "force-dynamic";

export default async function EntertainmentSchedulesPage({ searchParams }: {
  searchParams: Promise<{ date?: string | string[]; reservationId?: string | string[]; eventId?: string | string[] }>;
}) {
  const query = await searchParams;
  const date = typeof query.date === "string" && isValidEntertainmentDate(query.date) ? query.date : todayInEntertainmentTimeZone();
  return (
    <EntertainmentScheduleDashboard
      initialDate={date}
      requestedEdit={entertainmentEditRequest(query)}
    />
  );
}
