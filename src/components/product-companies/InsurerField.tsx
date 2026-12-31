"use client";

/**
 * An "Insurer" box on an insurance form: the lookup into Settings → Company
 * master, with "Add new company" for whoever may add one. The value is the
 * company's name, so a name that is not on the list (an older record, one read
 * off a document) stays as it is until someone picks another.
 *
 * If the list cannot be read it is a plain text box, as before.
 */
import { useEffect, useState } from "react";
import type { Company, CompanySection } from "@/lib/product-companies/entry";
import { CompanyDialog } from "./CompanyDialog";
import { CompanyLookup } from "./CompanyLookup";

export function InsurerField({ id, value, onChange, sections, placeholder = "Choose a company" }: {
  id?: string;
  value: string;
  onChange: (name: string) => void;
  /** Whose companies are offered: the side of the policy or claim. */
  sections: CompanySection[];
  placeholder?: string;
}) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [canAdd, setCanAdd] = useState(false);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/product-companies")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const j = await r.json();
        if (!live) return;
        setCompanies(j.companies);
        setCanAdd(!!j.canAdd);
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  if (failed) {
    return <input id={id} className="input-base" value={value} onChange={(e) => onChange(e.target.value)} />;
  }
  const names = [...new Set(companies.filter((c) => sections.includes(c.section)).map((c) => c.name))];

  return (
    <>
      <CompanyLookup
        id={id} value={value} options={names} onChange={onChange}
        onAdd={canAdd ? setAdding : undefined}
        placeholder={placeholder}
      />
      {canAdd && (
        <CompanyDialog
          open={adding !== null}
          onOpenChange={(o) => { if (!o) setAdding(null); }}
          sections={sections}
          defaultSection={sections[0]}
          defaultName={adding ?? ""}
          onSaved={(c) => {
            setCompanies((list) => [...list, c].sort((a, b) => a.name.localeCompare(b.name)));
            onChange(c.name);
          }}
        />
      )}
    </>
  );
}
