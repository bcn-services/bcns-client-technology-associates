import { randomUUID } from "node:crypto";
import { Fragment } from "react";
import Link from "next/link";
import { requireSession } from "@/lib/auth/session";
import { createServerClient } from "@/lib/db/client";
import { firmToday } from "@/lib/cases/presets";
import { NOT_LINKED, errorMessage, type Db } from "@/lib/time/entries";
import { commonItems } from "@/lib/time/common";
import { EntryForm } from "./entry-form";
import { Timer } from "./timer";
import { WeekSection } from "./week-view";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function TimePage({ searchParams }: { searchParams: Params }) {
  const session = await requireSession();
  const error = first(searchParams.error);
  const items = session.personId == null ? [] : await commonItems(createServerClient() as unknown as Db);
  const values = {
    case: first(searchParams.case),
    date: first(searchParams.date) || firmToday(new Date()),
    hours: first(searchParams.hours),
    description: first(searchParams.description),
  };
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <h1 className="text-xl font-semibold">Time</h1>
      <p className="text-sm"><Link href="/time/hours" className="underline">Hours by person</Link></p>
      {session.personId == null ? (
        <p role="alert" className="text-sm text-amber-800">{NOT_LINKED}</p>
      ) : (
        <>
          {first(searchParams.added) === "1" && <p role="status" className="text-sm text-green-700">Entry added</p>}
          {first(searchParams.saved) === "1" && <p role="status" className="text-sm text-green-700">Entry saved</p>}
          {first(searchParams.deleted) === "1" && <p role="status" className="text-sm text-green-700">Entry deleted</p>}
          {/* Fresh key per render: an add redirects back to the same URL, and React keeps uncontrolled
              inputs' typed values unless the form remounts — a second click would re-insert them. */}
          <Fragment key={randomUUID()}>
            <Timer clearOnAdded={first(searchParams.added) === "1"} items={items} />
            <EntryForm items={items} values={values} error={error ? errorMessage(error) : undefined} />
          </Fragment>
        </>
      )}
      <WeekSection session={session} week={first(searchParams.week)} who={first(searchParams.who)} />
    </main>
  );
}
