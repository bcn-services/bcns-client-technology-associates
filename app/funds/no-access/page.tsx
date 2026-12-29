/** Where requireFinance() sends a signed-in user without finance access. Reads nothing. */
export default function NoFinanceAccessPage() {
  return (
    <main className="mx-auto max-w-4xl space-y-2 px-4 py-6">
      <h1 className="text-xl font-semibold">No access</h1>
      <p role="alert" className="text-sm text-red-700">You don&apos;t have access to income and expenses.</p>
      <p className="text-sm text-slate-600">An admin can turn it on for your account.</p>
    </main>
  );
}
