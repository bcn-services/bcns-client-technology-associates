import { createServerClient } from "@/lib/db/client";
import type { Db } from "@/lib/time/entries";
import { listCaseBills } from "@/lib/bills/case";
import { billMailto, loadSend } from "@/lib/bills/send";
import { getConfig } from "@/lib/env";
import { resolveLegacyFile } from "@/lib/documents/legacy";
import { RecipientAlert } from "../../recipient-alert";
import { EmailBill } from "./email-bill";

/**
 * "Email bill" for the case page: the latest bill that isn't cancelled or superseded, as legacy did.
 * The caller shows it to admins only. A failed read shows no button.
 */
export async function CaseEmailBill({ caseId, db = createServerClient() as unknown as Db }: { caseId: number; db?: Db }) {
  try {
    const latest = (await listCaseBills(db, caseId)).find((b) => b.billnotice !== "Cancelled");
    if (!latest) return null;
    const { billCcEmail, legacyDocsDir } = getConfig();
    if (!latest.billpdfpath && !legacyDocsDir) return null;
    const data = await loadSend(db, latest.billid);
    if (!data) return null;
    const { billpdfpath, billfilename } = data.bill;
    const legacyFile = !billpdfpath && !!billfilename && !!legacyDocsDir && !!(await resolveLegacyFile(legacyDocsDir, "bill", billfilename));
    const href = billMailto(data, billCcEmail, legacyFile);
    return href ? (
      <>
        <RecipientAlert alert={data.billingalert} cc={data.billingcc} />
        <EmailBill billid={latest.billid} href={href} />
      </>
    ) : null;
  } catch (e) {
    console.error("bill email draft, case:", caseId, e);
    return null;
  }
}
