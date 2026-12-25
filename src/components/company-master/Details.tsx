/** Label / value pairs on a company's or a person's page. Blank values are left out. */

export function Details({ items }: { items: Array<[label: string, value: React.ReactNode]> }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false);
  if (!shown.length) return <p className="text-sm text-muted-foreground">No details recorded.</p>;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {shown.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-2xs uppercase tracking-wide text-muted-foreground">{label}</dt>
          <dd className="whitespace-pre-line break-words text-sm">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
