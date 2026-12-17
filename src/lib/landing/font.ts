import localFont from "next/font/local";

/**
 * The public website's heading face — Plus Jakarta Sans, a clean geometric sans
 * (body text stays Inter, from the root layout). Both faces are files in src/fonts, not a build-time
 * download from Google, so a network hiccup cannot fail the image build. Weight and emphasis styling
 * for `.font-brand` live in globals.css ("Public website headings").
 */
export const brandFont = localFont({
  src: "../../fonts/plus-jakarta-sans-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-brand",
  display: "swap",
});
