const ping = (path: "d" | "m", period: string) => {
  const key = `ping-${path}`;
  if (localStorage.getItem(key) === period) return;
  // Mark first: focus, pageshow and visibilitychange can fire together.
  localStorage.setItem(key, period);
  // GitHub Pages answers 405; Cloudflare has counted the request by then.
  fetch(`/p/${path}`, {
    method: "POST",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  }).catch(() => localStorage.removeItem(key));
};

export const reportVisit = () => {
  if (navigator.userAgent === "prerendering") return;
  const hkDate = new Date(Date.now() + 8 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  ping("d", hkDate);
  ping("m", hkDate.slice(0, 7));
};
