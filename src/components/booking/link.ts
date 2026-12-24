"use client";

import { notify } from "@/components/ui/Toast";

/** On the address the person is signed in on, so a firm on its own domain shares that domain. */
export const bookingUrl = (token: string) => `${window.location.origin}/book/${token}`;

export async function copyBookingLink(token: string) {
  try {
    await navigator.clipboard.writeText(bookingUrl(token));
    notify.success("Booking link copied.");
  } catch {
    notify.error("Couldn't copy the link. Open it and copy the address.");
  }
}
