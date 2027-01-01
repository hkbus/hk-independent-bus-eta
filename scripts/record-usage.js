import process from "process";
import fs from "fs";

const DAY = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 7;
const HEADER = "date,daily_checkins,monthly_checkins";
const QUERY = `query ($zone: string!, $from: Time!, $to: Time!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      httpRequestsAdaptiveGroups(
        limit: 2
        filter: {
          datetime_geq: $from
          datetime_lt: $to
          clientRequestHTTPHost: "hkbus.app"
          clientRequestHTTPMethodName: "POST"
          clientRequestPath_in: ["/p/d", "/p/m"]
        }
      ) {
        count
        dimensions {
          clientRequestPath
        }
      }
    }
  }
}`;

const fetchCheckins = async (date) => {
  const from = new Date(`${date}T00:00:00+08:00`);
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        zone: process.env.CLOUDFLARE_ZONE_ID,
        from: from.toISOString(),
        to: new Date(from.getTime() + DAY).toISOString(),
      },
    }),
  });
  const { data, errors } = await res.json();
  const zone = data?.viewer?.zones?.[0];
  if (errors?.length || !zone) {
    throw new Error(
      `Cloudflare: ${JSON.stringify(errors ?? "zone not found")}`
    );
  }
  const count = (path) =>
    zone.httpRequestsAdaptiveGroups.find(
      ({ dimensions }) => dimensions.clientRequestPath === path
    )?.count ?? 0;
  return [count("/p/d"), count("/p/m")];
};

const file = process.argv[2];
const rows = new Map(
  fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf-8")
        .trim()
        .split("\n")
        .slice(1)
        .map((line) => [line.slice(0, 10), line])
    : []
);

const hkNow = Date.now() + 8 * 60 * 60 * 1000;
for (let i = LOOKBACK_DAYS; i > 0; i--) {
  const date = new Date(hkNow - i * DAY).toISOString().slice(0, 10);
  if (rows.has(date)) continue;
  const [daily, monthly] = await fetchCheckins(date);
  if (daily > 0) rows.set(date, `${date},${daily},${monthly}`);
}

fs.writeFileSync(
  file,
  [HEADER, ...[...rows.keys()].sort().map((date) => rows.get(date))].join(
    "\n"
  ) + "\n"
);
