// Small inline SVG icon set (24×24, stroke icons that follow `currentColor`).
// Kept as path data so there are no extra requests and they recolor with the theme.

const P = {
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z|m15.5 8.5-2 5-5 2 2-5 5-2Z",
  bookmark: "M6.5 4.5h11a1 1 0 0 1 1 1V20l-6.5-4-6.5 4V5.5a1 1 0 0 1 1-1Z",
  inbox: "M4 13.5 6.2 6a1.5 1.5 0 0 1 1.4-1h8.8a1.5 1.5 0 0 1 1.4 1l2.2 7.5|M4 13.5V18a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 18v-4.5h-4.5a3.5 3.5 0 0 1-7 0H4Z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z|M4.5 20c.8-3.4 3.8-5.5 7.5-5.5s6.7 2.1 7.5 5.5",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z|m20 20-4-4",
  chevron: "m14.5 6-6 6 6 6", // points left = "forward" in RTL
  back: "m9.5 6 6 6-6 6", // points right = "back" in RTL
  external: "M14 4.5h5.5V10|M19.5 4.5 11 13|M18 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1H10",
  close: "M6.5 6.5l11 11|M17.5 6.5l-11 11",
  check: "m5 12.5 4.5 4.5L19 7.5",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z|M12 7.5V12l3 2",
  building: "M4 20.5h16|M6 20.5V5.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v15|M9.5 8.5h1M13.5 8.5h1M9.5 12h1M13.5 12h1M10.5 20.5v-4h3v4",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z|M3.5 12h17|M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z",
  thumbDown: "M16.5 13.5V4.5h2.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-2.5Z|M16.5 13.5 13 20.5a2 2 0 0 1-2.5-2l.5-4H6a2 2 0 0 1-2-2.3l1-6.2a2 2 0 0 1 2-1.5h9.5",
  sparkle: "M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8L12 3.5Z|M18.5 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z",
  pencil: "M15.5 5.5l3 3L8.5 18.5 4.5 19.5l1-4 10-10Z",
  wallet: "M4.5 7.5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-11Zm0 0V6a1.5 1.5 0 0 1 1.5-1.5h10.5|M16 13.5h.5",
  cap: "M2.5 9.5 12 5l9.5 4.5L12 14 2.5 9.5Z|M6.5 11.5v4c1.5 1.5 3.5 2.3 5.5 2.3s4-.8 5.5-2.3v-4|M21.5 9.5V14",
  book: "M4.5 5.5c2.5-1 5-1 7.5.5v13c-2.5-1.5-5-1.5-7.5-.5v-13Z|M19.5 5.5c-2.5-1-5-1-7.5.5v13c2.5-1.5 5-1.5 7.5-.5v-13Z",
  key: "M8 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z|M11.5 12h9|M17.5 12v3|M20.5 12v2",
  ban: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z|M5.6 5.6l12.8 12.8",
  bell: "M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2Z|M10 20.5a2 2 0 0 0 4 0",
  lock: "M6.5 10.5h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z|M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5",
  hourglass: "M7 3.5h10|M7 20.5h10|M8 3.5c0 4 4 5 4 8.5s-4 4.5-4 8.5|M16 3.5c0 4-4 5-4 8.5s4 4.5 4 8.5",
  alert: "M12 8v5|M12 16.5h.01|M10.3 4.3 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z",
};

const NS = "http://www.w3.org/2000/svg";

/** icon("search", "lg") → <svg class="ic ic-lg">; decorative (aria-hidden). */
export function icon(name, size = "") {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", size ? `ic ic-${size}` : "ic");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const d of (P[name] ?? "").split("|")) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
