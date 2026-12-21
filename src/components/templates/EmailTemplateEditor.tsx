"use client";

/**
 * The full-screen email template editor (Zoho-style, 2026-12-19), shared by
 * New and Edit: the EmailDesigner canvas with the template's name in the top
 * bar, Save draft / Submit for approval beside it, the compliance check the
 * server will run, and the template settings in the panel's Settings tab.
 *
 * The host page owns the API calls (`onSave`); this owns the editing.
 */

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { notify } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { runComplianceChecks, missingMandatoryLines } from "@/lib/comms/compliance";
import { templateBodyToText } from "@/lib/comms/tokens";
import type { EmailDesignerBody } from "@/lib/email-designer/types";
import {
  TemplateSettingsPanel,
  syncDeclared,
  tokensIn,
  type DeclaredVar,
  type TemplateAudience,
  type TemplateCategory,
} from "@/components/templates/TemplateSettingsPanel";

const EmailDesigner = dynamic(
  () => import("@/components/email-designer/EmailDesigner").then((m) => m.EmailDesigner),
  {
    ssr: false,
    loading: () => (
      <div className="fixed inset-0 z-[80] grid place-items-center bg-background">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    ),
  }
);

export interface EmailTemplateValues {
  name: string;
  key?: string;
  category: TemplateCategory;
  locale: string;
  description: string;
  attachments: Array<{ name: string; url: string }>;
  variables: DeclaredVar[];
  body: EmailDesignerBody;
  folder?: string;
  audience?: TemplateAudience | null;
}

/** Everything the send-time gate reads from an email, plus raw HTML in code mode. */
function emailText(body: EmailDesignerBody): string {
  const text = templateBodyToText("email", body);
  return body.mode === "html" && body.html ? `${text}\n${body.html}` : text;
}

export function EmailTemplateEditor({
  initial,
  backHref,
  status,
  notice,
  categoryLockedReason,
  localeEditable,
  keyEditable,
  submitLabel = "Submit for approval",
  onLeave,
  onSave,
}: {
  initial: EmailTemplateValues;
  backHref: string;
  /** A chip beside the name: the version and its state. */
  status?: ReactNode;
  notice?: ReactNode;
  categoryLockedReason?: string;
  localeEditable?: boolean;
  keyEditable?: boolean;
  submitLabel?: string;
  /** Instead of going to backHref — e.g. back to the gallery. */
  onLeave?: () => void;
  /** Persist; throw with a readable message on failure. Navigation is the host's. */
  onSave: (values: EmailTemplateValues, submit: boolean) => Promise<void>;
}) {
  const [name, setName] = useState(initial.name);
  const [key, setKey] = useState(initial.key ?? "");
  const [keyEdited, setKeyEdited] = useState(false);
  const [category, setCategory] = useState<TemplateCategory>(initial.category);
  const [locale, setLocale] = useState(initial.locale);
  const [description, setDescription] = useState(initial.description);
  const [attachments, setAttachments] = useState(initial.attachments);
  const [variables, setVariables] = useState<DeclaredVar[]>(initial.variables);
  const [body, setBody] = useState<EmailDesignerBody>(initial.body);
  const [folder, setFolder] = useState(initial.folder ?? "");
  const [audience, setAudience] = useState<TemplateAudience | null>(initial.audience ?? null);
  const [saving, setSaving] = useState<null | "draft" | "submit">(null);
  const dirty = useRef(false);

  // Any edit after the first paint is unsaved work.
  const touch = useCallback(<T,>(set: (v: T) => void) => (v: T) => {
    dirty.current = true;
    set(v);
  }, []);

  // A new template's key follows its name until someone types one.
  useEffect(() => {
    if (!keyEditable || keyEdited) return;
    const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
    setKey(slug.length >= 2 ? slug : "new_template");
  }, [name, keyEditable, keyEdited]);

  // The firm's registration details, for the same check the server runs.
  const [tenant, setTenant] = useState<{ legalName: string; arn: string; principalEuin?: string; riaRegistered: boolean } | null>(null);
  useEffect(() => {
    fetch("/api/tenant")
      .then((r) => r.json())
      .then((d) => {
        if (d?.tenant)
          setTenant({
            legalName: d.tenant.legalName ?? "",
            arn: d.tenant.arn ?? "",
            principalEuin: d.tenant.principalEuin ?? undefined,
            riaRegistered: !!d.tenant.riaRegistered,
          });
      })
      .catch(() => {});
  }, []);

  const text = useMemo(() => emailText(body), [body]);

  // Merge fields used in the email get a format entry; ones removed lose it.
  const tokenKey = useMemo(() => tokensIn(text).join("\n"), [text]);
  useEffect(() => {
    const keys = tokenKey ? tokenKey.split("\n") : [];
    setVariables((prev) => {
      const next = syncDeclared(prev, keys);
      return next.length === prev.length && next.every((v, i) => v === prev[i]) ? prev : next;
    });
  }, [tokenKey]);

  // Checked exactly as the send gate checks it (lib/comms/pipeline.ts): every
  // email goes out with the footer carrying the firm name, ARN and risk
  // disclaimer, so those lines count even when the body does not repeat them.
  const compliance = useMemo(() => {
    const firm = tenant ?? { legalName: "", arn: "", riaRegistered: false };
    const footer = missingMandatoryLines({ category, text, tenant: { legalName: firm.legalName, arn: firm.arn } });
    return runComplianceChecks({
      channel: "email",
      category,
      tenant: firm,
      text: footer.length ? `${text}\n\n${footer.join("\n")}` : text,
      subject: body.subject,
      whatsappSessionActive: false,
      hasMarketingConsent: true,
    });
  }, [category, tenant, text, body.subject]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!dirty.current || saving) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [saving]);

  async function back() {
    if (dirty.current) {
      const ok = await confirmDialog({
        title: "Leave without saving?",
        message: "Your changes to this email will be lost.",
        confirmLabel: "Leave",
        cancelLabel: "Keep editing",
        tone: "danger",
      });
      if (!ok) return;
    }
    dirty.current = false;
    if (onLeave) onLeave();
    else window.location.assign(backHref);
  }

  async function save(submit: boolean) {
    if (name.trim().length < 2) {
      notify.error("Give the template a name first.");
      return;
    }
    if (!body.subject?.trim()) {
      notify.error("Add a subject line.");
      return;
    }
    setSaving(submit ? "submit" : "draft");
    try {
      await onSave(
        { name: name.trim(), key, category, locale, description, attachments, variables, body, folder: folder.trim(), audience },
        submit
      );
      dirty.current = false;
    } catch (e: any) {
      notify.error(e?.message ?? "Could not save the template");
    } finally {
      setSaving(null);
    }
  }

  const title = (
    <div className="flex min-w-0 items-center gap-2">
      <input
        aria-label="Template name"
        value={name}
        onChange={(e) => touch(setName)(e.target.value)}
        placeholder="Template name"
        className="min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-semibold hover:border-border focus:border-primary focus:outline-none sm:max-w-xs"
      />
      {status}
    </div>
  );

  const actions = (
    <>
      <Button variant="secondary" size="sm" loading={saving === "draft"} disabled={!!saving} onClick={() => save(false)}>
        Save draft
      </Button>
      <Button
        variant="primary"
        size="sm"
        icon={<Send className="size-3.5" />}
        loading={saving === "submit"}
        disabled={!!saving || compliance.blocked}
        title={compliance.blocked ? "Fix what the compliance check found first" : undefined}
        onClick={() => save(true)}
      >
        <span className="hidden sm:inline">{submitLabel}</span>
        <span className="sm:hidden">Submit</span>
      </Button>
    </>
  );

  return (
    <EmailDesigner
      value={body}
      onChange={touch(setBody)}
      title={title}
      actions={actions}
      onBack={back}
      notice={notice}
      compliance={{ score: compliance.score, blocked: compliance.blocked, findings: compliance.findings }}
      settings={
        <TemplateSettingsPanel
          category={category}
          onCategory={touch(setCategory)}
          categoryLockedReason={categoryLockedReason}
          locale={locale}
          onLocale={localeEditable ? touch(setLocale) : undefined}
          description={description}
          onDescription={touch(setDescription)}
          attachments={attachments}
          onAttachments={touch(setAttachments)}
          variables={variables}
          onVariables={touch(setVariables)}
          folder={folder}
          onFolder={touch(setFolder)}
          audience={audience}
          onAudience={touch(setAudience)}
          templateKey={keyEditable ? key : undefined}
          onTemplateKey={
            keyEditable
              ? (k) => {
                  setKeyEdited(true);
                  touch(setKey)(k);
                }
              : undefined
          }
        />
      }
    />
  );
}
