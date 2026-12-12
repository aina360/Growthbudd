/**
 * POST /api/public/risk-profile/general — the front door of the firm's general
 * risk-profile link (/rp/<token>).
 *
 * { token, pan, mobile, website? } → { path: "/r/<token>", mode, profiledAt }
 *
 * No-auth route; the firm's link token says WHICH firm, and the client proves
 * who they are by the PAN and mobile number the firm holds for them (both must
 * belong to one client). The answer is that client's own single-use
 * questionnaire, which then asks for the email code before saving anything
 * (app/api/public/risk-profile/submit). A wrong pair says only "not found".
 * Honeypotted and rate-limited, with a separate budget of wrong guesses per PAN
 * and per address (lib/risk-profile/general-link.ts).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { enforce, enforceLinkToken, PUBLIC_LINK_IP_CEILING, clientIdentifier } from "@/lib/rate-limit";
import {
  cleanIdNumber,
  cleanMobile,
  openClientQuestionnaire,
  resolveRiskForm,
} from "@/lib/risk-profile/general-link";

export const dynamic = "force-dynamic";

const Body = z.object({
  token: z.string().min(16).max(64),
  pan: z.string().max(40),
  mobile: z.string().max(40),
  website: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const limited = enforce(req, "public.risk-general", PUBLIC_LINK_IP_CEILING);
    if (limited) return limited;

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Please fill in both fields." }, { status: 400 });
    const { token, pan: rawPan, mobile: rawMobile, website } = parsed.data;

    // A person never sees the honeypot; a bot fills it. Same answer as a miss.
    if (website) return NextResponse.json({ error: "We couldn't find a client with those details." }, { status: 404 });

    // A firm sends this link to its whole book, so the cap is generous: it only
    // stops one link being hammered, not a busy day.
    const perLink = enforceLinkToken("public.risk-general", token, 600);
    if (perLink) return perLink;

    const form = await resolveRiskForm(token);
    if (!form) return NextResponse.json({ error: "This link is not valid." }, { status: 404 });
    if (!form.enabled) {
      return NextResponse.json(
        { error: `${form.firmName} is not taking risk profiles through this link right now.` },
        { status: 403 }
      );
    }

    const pan = cleanIdNumber(rawPan);
    const mobile = cleanMobile(rawMobile);
    if (!pan) return NextResponse.json({ error: "Enter your PAN, for example ABCDE1234F." }, { status: 400 });
    if (!mobile) return NextResponse.json({ error: "Enter your 10-digit mobile number." }, { status: 400 });

    const out = await openClientQuestionnaire({
      tenantId: form.tenantId,
      pan,
      mobile,
      ip: clientIdentifier(req),
      userAgent: req.headers.get("user-agent") ?? "",
    });

    if (out.kind === "blocked") {
      return NextResponse.json(
        { error: `Too many attempts. Please try again in an hour, or contact ${form.firmName}.` },
        { status: 429 }
      );
    }
    if (out.kind === "not_found") {
      return NextResponse.json(
        { error: `We couldn't find a client with that PAN and mobile number. Please check both, or contact ${form.firmName}.` },
        { status: 404 }
      );
    }
    if (out.kind === "minor") {
      return NextResponse.json(
        { error: `A child's risk profile is filled in by the parent or guardian. Please contact ${form.firmName}.` },
        { status: 409 }
      );
    }
    return NextResponse.json({ path: out.path, mode: out.mode, profiledAt: out.profiledAt });
  } catch (err) {
    console.error("[risk-profile/general]", err);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
