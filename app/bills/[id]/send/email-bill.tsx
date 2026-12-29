"use client";

/**
 * Opens the prepared draft in the mail program and downloads the invoice in the same click: a mailto: link
 * can't attach files.
 */
export function EmailBill({ billid, href }: { billid: number; href: string }) {
  const download = () => {
    const a = document.createElement("a");
    a.href = `/bills/${billid}/pdf`;
    a.download = ""; // the route's Content-Disposition supplies the file name
    document.body.append(a);
    a.click();
    a.remove();
  };
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <a href={href} onClick={download} data-testid="bill-email" className="inline-block rounded border border-slate-300 px-3 py-1 hover:bg-slate-100">Email bill</a>
      <span className="text-slate-500">Attach the downloaded PDF</span>
    </p>
  );
}
