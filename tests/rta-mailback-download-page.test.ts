/**
 * A registrar's download link that answers with a WEB PAGE (2026-12-16, Ahpal: every large CAMS
 * WBR49 / WBR2 mail carried one www.camsonline.com link and all of them read "link returned a
 * web page, not a file"). The page is now searched ONCE for the real file link, on the approved
 * hosts only, and a refusal says what the page was.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { describePage, fetchRtaDownload, findFileLinksInPage } from "@/lib/rta/mailback-download";

const BASE = new URL("https://www.camsonline.com/Investors/mailback/dl?id=1");
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(600, 7)]);

function html(body: string, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}
function file(buf: Buffer, name = "219634703R2.zip") {
  // an ArrayBuffer, not the Buffer: the Response body type of the CI compiler does not take a Buffer
  const body = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${name}"` },
  });
}
afterEach(() => vi.unstubAllGlobals());

describe("findFileLinksInPage", () => {
  it("finds anchors, meta refresh and script redirects, resolved against the page", () => {
    const page = `
      <a href="/files/out.zip">Download</a>
      <meta http-equiv="refresh" content="0; url=https://mailback1.camsonline.com/x/report.zip">
      <script>window.location.href = 'https://www.camsonline.com/get?file=a.csv';</script>`;
    const links = findFileLinksInPage(page, BASE);
    expect(links).toContain("https://www.camsonline.com/files/out.zip");
    expect(links).toContain("https://mailback1.camsonline.com/x/report.zip");
    expect(links).toContain("https://www.camsonline.com/get?file=a.csv");
  });

  it("never offers a host that is not an approved registrar host, or a logo / privacy link", () => {
    const links = findFileLinksInPage(
      `<a href="https://evil.example.com/a.zip">x</a><a href="http://www.camsonline.com/a.zip">http</a>
       <a href="/images/logo.png">l</a><a href="/privacy.html">p</a>`,
      BASE,
    );
    expect(links).toEqual([]);
  });

  it("puts a direct file before a download endpoint", () => {
    const links = findFileLinksInPage(`<a href="/mailback/download?id=9">a</a><a href="/z/final.zip">b</a>`, BASE);
    expect(links[0]).toBe("https://www.camsonline.com/z/final.zip");
  });
});

describe("describePage", () => {
  it("names the title and the first words, without scripts", () => {
    const d = describePage("<html><title> Request  expired </title><script>var a=1</script><body><p>Your link has expired.</p></body></html>");
    expect(d).toContain('title "Request expired"');
    expect(d).toContain("Your link has expired.");
    expect(d).not.toContain("var a");
  });
});

describe("fetchRtaDownload on a web page", () => {
  it("follows the file link found in the page once and returns the report", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/landing") ? html('<a href="/files/report.zip">Click</a>') : file(ZIP),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await fetchRtaDownload("https://www.camsonline.com/landing");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.file.filename).toBe("219634703R2.zip");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("follows one level only: a page behind the page is not followed", async () => {
    const fetchMock = vi.fn(async () => html('<a href="/next.zip">again</a><title>Loop</title>'));
    vi.stubGlobal("fetch", fetchMock);
    const r = await fetchRtaDownload("https://www.camsonline.com/landing");
    expect(r.ok).toBe(false);
    // the mail's link, then at most two links of that page, none of them followed further
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("says what the page was when it holds no file", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => html("<title>Link expired</title><body>This download link has expired.</body>")));
    const r = await fetchRtaDownload("https://www.camsonline.com/landing");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain("link returned a web page, not a file");
      expect(r.reason).toContain("Link expired");
    }
  });

  it("a link inside the page that leaves the approved hosts is never fetched", async () => {
    const fetchMock = vi.fn(async () => html('<a href="https://evil.example.com/x.zip">x</a>'));
    vi.stubGlobal("fetch", fetchMock);
    await fetchRtaDownload("https://www.camsonline.com/landing");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
