/**
 * Email Designer — block schemas + theme + body envelope.
 *
 * The template body for `channel='email'` now stores either:
 *   mode: 'designer'  → { theme, blocks, footer }
 *   mode: 'html'      → { html }
 *
 * Both modes share `subject`, `preheader`, `textFallback`. The server renderer
 * (`render.ts`) compiles either to inline-styled, email-client-safe HTML.
 *
 * Merge fields use mustache syntax: `{{investor.name}}`, `{{tenant.arn}}`, etc.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Theme — brand + typography + container
// ---------------------------------------------------------------------------

export const EmailThemeSchema = z.object({
  /** Logo URL — usually pulled from tenant brandingConfig.logoUrl. */
  logoUrl: z.string().optional(),
  logoHeight: z.number().int().min(20).max(160).default(56),
  logoAlign: z.enum(["left", "center", "right"]).default("center"),

  /** Brand color (primary). Used by buttons, links, accent strips. */
  brandColor: z.string().default("#0ea5e9"),
  /** Accent / heading color (usually darker). */
  accentColor: z.string().default("#0e2557"),
  /** Outer page bg (around the email card). */
  pageBackground: z.string().default("#f5f7fb"),
  /** Email card bg. */
  cardBackground: z.string().default("#ffffff"),
  /** Body text color. */
  textColor: z.string().default("#111827"),
  /** Muted text color. */
  mutedColor: z.string().default("#6b7280"),

  fontFamily: z
    .enum(["sans", "serif", "modern", "rounded"])
    .default("sans"),
  baseFontSize: z.number().int().min(12).max(20).default(15),

  /** Card width in px. */
  containerWidth: z.number().int().min(480).max(800).default(600),
  /** Rounded corners on the email card. */
  cornerRadius: z.number().int().min(0).max(24).default(12),
});

export type EmailTheme = z.infer<typeof EmailThemeSchema>;

// ---------------------------------------------------------------------------
// Block types — each is a typed editor + renderer pair
// ---------------------------------------------------------------------------

export const BLOCK_TYPES = [
  "logo",
  "hero",
  "heading",
  "text",
  "button",
  "image",
  "image_row",
  "data_table",
  "divider",
  "spacer",
  "quote",
  "social",
  "html",
  "columns",
  "video",
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

const baseBlock = {
  id: z.string(),
  type: z.string(),
  /** Show the block only when this merge field has a value ("firm.mission").
   *  Omitted → always shown. See blockIsShown in render.ts. */
  showIf: z.string().max(80).optional(),
};

export const LogoBlock = z.object({
  ...baseBlock,
  type: z.literal("logo"),
  /** Per-email overrides. Omitted → the theme's Logo settings apply. */
  height: z.number().int().min(20).max(160).optional(),
  align: z.enum(["left", "center", "right"]).optional(),
});
export const HeroBlock = z.object({
  ...baseBlock,
  type: z.literal("hero"),
  title: z.string().default("Welcome, {{investor.name}}"),
  subtitle: z.string().default(""),
  imageUrl: z.string().default(""),
  imageAlt: z.string().default(""),
  align: z.enum(["left", "center"]).default("center"),
});
export const HeadingBlock = z.object({
  ...baseBlock,
  type: z.literal("heading"),
  text: z.string().default("Section heading"),
  level: z.enum(["h1", "h2", "h3"]).default("h2"),
  align: z.enum(["left", "center", "right"]).default("left"),
});
export const TextBlock = z.object({
  ...baseBlock,
  type: z.literal("text"),
  /** Stored as light HTML (allows <b>, <i>, <a>, <br>). */
  html: z.string().default("Type your message here. Use the merge field picker to insert variables."),
  align: z.enum(["left", "center", "right"]).default("left"),
  /** "note" renders as separated small print — use it for disclaimers. */
  variant: z.enum(["body", "note"]).optional(),
});
export const ButtonBlock = z.object({
  ...baseBlock,
  type: z.literal("button"),
  label: z.string().default("View dashboard"),
  url: z.string().default("https://"),
  align: z.enum(["left", "center", "right"]).default("center"),
  style: z.enum(["solid", "outline"]).default("solid"),
  fullWidth: z.boolean().default(false),
});
export const ImageBlock = z.object({
  ...baseBlock,
  type: z.literal("image"),
  url: z.string().default(""),
  alt: z.string().default(""),
  width: z.number().int().min(50).max(800).default(560),
  align: z.enum(["left", "center", "right"]).default("center"),
  linkUrl: z.string().optional(),
});
export const ImageRowBlock = z.object({
  ...baseBlock,
  type: z.literal("image_row"),
  items: z.array(z.object({ url: z.string(), alt: z.string().default(""), linkUrl: z.string().optional() })).min(2).max(3).default([
    { url: "", alt: "" },
    { url: "", alt: "" },
  ]),
});
export const DataTableBlock = z.object({
  ...baseBlock,
  type: z.literal("data_table"),
  caption: z.string().default(""),
  rows: z
    .array(z.object({ label: z.string(), value: z.string() }))
    .default([
      { label: "Scheme", value: "{{transaction.scheme_name}}" },
      { label: "Amount", value: "₹{{transaction.amount}}" },
      { label: "Date", value: "{{transaction.transaction_date}}" },
    ]),
});
export const DividerBlock = z.object({
  ...baseBlock,
  type: z.literal("divider"),
  thickness: z.number().int().min(1).max(6).default(1),
  color: z.string().default("#e5e7eb"),
});
export const SpacerBlock = z.object({
  ...baseBlock,
  type: z.literal("spacer"),
  height: z.number().int().min(4).max(120).default(24),
});
/**
 * Sign-off block: the sender's signature image (when they have uploaded one),
 * then their name, designation and contact details, then the firm.
 *
 * Everything is a merge field resolved per send, so one block signs correctly
 * whoever the client's RM happens to be. A missing piece is simply omitted —
 * a firm with no uploaded signatures still gets a clean typed sign-off.
 */
export const SignatureBlock = z.object({
  ...baseBlock,
  type: z.literal("signature"),
  /** Closing line above the name. */
  closing: z.string().default("Warm regards,"),
  /** Draw the sender's uploaded signature image above their name. */
  showSignatureImage: z.boolean().default(true),
  /** Rendered height of that image, in px. */
  signatureHeight: z.number().int().min(24).max(120).default(56),
  showDesignation: z.boolean().default(true),
  /** Overrides the default "AMFI Registered Mutual Fund Distributor" line. */
  designation: z.string().max(120).optional(),
  showContact: z.boolean().default(true),
  /** Repeat the firm name + ARN under the person (the auto-footer also carries it). */
  showFirm: z.boolean().default(true),
  align: z.enum(["left", "center"]).default("left"),
});
export const QuoteBlock = z.object({
  ...baseBlock,
  type: z.literal("quote"),
  text: z.string().default("A great client relationship is built on trust."),
  author: z.string().default(""),
});
export const SocialBlock = z.object({
  ...baseBlock,
  type: z.literal("social"),
  links: z
    .object({
      website: z.string().default(""),
      linkedin: z.string().default(""),
      facebook: z.string().default(""),
      instagram: z.string().default(""),
      youtube: z.string().default(""),
      twitter: z.string().default(""),
    })
    .default({ website: "", linkedin: "", facebook: "", instagram: "", youtube: "", twitter: "" }),
});
export const HtmlBlock = z.object({
  ...baseBlock,
  type: z.literal("html"),
  html: z.string().default("<!-- Custom HTML — merge fields supported -->"),
});

/**
 * Two or three side-by-side columns, each a small card: an optional image, a
 * heading, a paragraph and a link. Stacks to one column on a phone.
 */
export const ColumnItem = z.object({
  imageUrl: z.string().default(""),
  imageAlt: z.string().default(""),
  heading: z.string().default(""),
  /** Basic HTML, like a text block. */
  text: z.string().default(""),
  linkLabel: z.string().default(""),
  linkUrl: z.string().default(""),
});
export const ColumnsBlock = z.object({
  ...baseBlock,
  type: z.literal("columns"),
  columns: z.array(ColumnItem).min(1).max(3),
  align: z.enum(["left", "center"]).default("left"),
});
/**
 * A video cannot play inside an email, so this is a thumbnail that links to
 * it. A YouTube link brings its own thumbnail.
 */
export const VideoBlock = z.object({
  ...baseBlock,
  type: z.literal("video"),
  url: z.string().default(""),
  thumbnailUrl: z.string().default(""),
  label: z.string().default("Watch the video"),
  width: z.number().int().min(120).max(600).default(560),
});

export const BlockSchema = z.discriminatedUnion("type", [
  LogoBlock,
  HeroBlock,
  HeadingBlock,
  TextBlock,
  ButtonBlock,
  ImageBlock,
  ImageRowBlock,
  DataTableBlock,
  DividerBlock,
  SpacerBlock,
  SignatureBlock,
  QuoteBlock,
  SocialBlock,
  HtmlBlock,
  ColumnsBlock,
  VideoBlock,
]);

export type EmailBlock = z.infer<typeof BlockSchema>;

// ---------------------------------------------------------------------------
// Footer config (auto-includes ARN, etc.)
// ---------------------------------------------------------------------------

export const EmailFooterSchema = z.object({
  includeArn: z.boolean().default(true),
  includeAddress: z.boolean().default(true),
  includeUnsubscribe: z.boolean().default(true),
  customText: z.string().optional(),
  /** A mail about insurance carries the insurance line, not the mutual fund one. */
  about: z.literal("insurance").optional(),
});

export type EmailFooter = z.infer<typeof EmailFooterSchema>;
/** Under a mail about insurance, in place of the mutual fund line and the ARN. */
export const INSURANCE_DISCLAIMER =
  "Insurance is the subject matter of solicitation. For more details on risk factors, terms and conditions, please read the policy document carefully.";

// ---------------------------------------------------------------------------
// Designer body — what gets stored in `template_versions.body` for emails
// ---------------------------------------------------------------------------

export const EmailDesignerBodySchema = z.object({
  /** Required across both modes. */
  subject: z.string().default(""),
  preheader: z.string().default("").optional(),

  /** "designer" — block UI; "html" — raw paste. */
  mode: z.enum(["designer", "html"]).default("designer"),

  /** When mode === "designer". */
  theme: EmailThemeSchema.optional(),
  blocks: z.array(BlockSchema).default([]),
  footer: EmailFooterSchema.default({}),

  /** When mode === "html". */
  html: z.string().optional(),

  /** Plain-text fallback for clients that can't render HTML. Auto-generated
   *  if blank when saving. */
  textFallback: z.string().optional(),
});

export type EmailDesignerBody = z.infer<typeof EmailDesignerBodySchema>;
