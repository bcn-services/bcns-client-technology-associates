import { requireSession } from "@/lib/auth/session";
import { HoursSection } from "./hours-view";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function HoursPage({ searchParams }: { searchParams: Params }) {
  const session = await requireSession();
  return <HoursSection session={session} who={first(searchParams.who)} from={first(searchParams.from)} to={first(searchParams.to)} />;
}
