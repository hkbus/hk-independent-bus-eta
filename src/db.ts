import { fetchEtaDb, fetchEtaDbMd5 } from "hk-bus-eta";
import type { EtaDb } from "hk-bus-eta";

const isEtaDb = (input: unknown): input is EtaDb => {
  return (
    input !== null &&
    typeof input === "object" &&
    "routeList" in input &&
    "stopList" in input &&
    "stopMap" in input &&
    "holidays" in input &&
    "serviceDayMap" in input &&
    Array.isArray(input["holidays"]) &&
    input["holidays"].length > 0
  );
};

const DB_UPDATED_AT_URLS = [
  "https://data.hkbus.app/routeFareList.updatedAt",
  "https://hkbus.github.io/hk-bus-crawling/routeFareList.updatedAt",
];

const fetchEtaDbUpdatedAt = async (): Promise<number | null> => {
  for (const url of DB_UPDATED_AT_URLS) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      const parsed = Date.parse(text);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    } catch {
      // try fallback URL
    }
  }
  return null;
};

// implant the DB Context logic into code to avoid loading error
export const DB_CONTEXT_VERSION = "1.2.0";

export interface DatabaseType extends EtaDb {
  schemaVersion: string;
  versionMd5: string;
  updateTime: number; // Client's last successful DB fetch time (for auto-renew throttling)
  dbWriteTime: number; // Remote DB build/write time from routeFareList.updatedAt
}

// to optimize the data fetching significantly
// we define the fetchDbFunc outside the components
// and we hence able to fetch data before rendering
/**
 *
 * @param {boolean} forceRenew
 * @returns {Promise<DatabaseType>}
 */
export const fetchDbFunc = async (
  forceRenew = false
): Promise<DatabaseType> => {
  const autoRenew = !!JSON.parse(localStorage.getItem("autoRenew") ?? "false");
  if (localStorage.getItem("dbv") !== DB_CONTEXT_VERSION) {
    console.log("New DB, will refetch data");
    localStorage.removeItem("db");
    localStorage.removeItem("versionMd5");
    localStorage.removeItem("routeList");
    localStorage.removeItem("stopList");
    localStorage.removeItem("stopMap");
    localStorage.setItem("dbv", DB_CONTEXT_VERSION);
  }
  const schemaVersion = localStorage.getItem("schemaVersion") ?? "";
  const versionMd5 = localStorage.getItem("versionMd5") ?? "";
  const lastUpdateTime = parseInt(
    localStorage.getItem("updateTime") || "" + Date.now(),
    10
  );
  const storedDbWriteTime = parseInt(
    localStorage.getItem("dbWriteTime") ?? "",
    10
  );
  const lastDbWriteTime = Number.isFinite(storedDbWriteTime)
    ? storedDbWriteTime
    : lastUpdateTime;

  const loadStoredDb = (): Promise<DatabaseType> =>
    new Promise((resolve, reject) => {
      let request = indexedDB.open("hkbus", 1);
      request.onupgradeneeded = (event) => {
        let idb = (event.target as IDBOpenDBRequest).result;
        idb.createObjectStore("etadb", { keyPath: "versionMd5" });
      };
      request.onsuccess = (event) => {
        let idb = (event.target as IDBOpenDBRequest).result;
        let transaction = idb.transaction(["etadb"], "readonly");
        let store = transaction.objectStore("etadb");
        let req = store.get(versionMd5);
        req.onsuccess = () => {
          idb.close();
          if (req.result) {
            const cached: Partial<DatabaseType> = req.result;
            const mergedUpdateTime = cached.updateTime ?? lastUpdateTime;
            resolve({
              schemaVersion,
              versionMd5,
              ...cached,
              updateTime: mergedUpdateTime,
              dbWriteTime:
                cached.dbWriteTime ??
                (Number.isFinite(storedDbWriteTime)
                  ? storedDbWriteTime
                  : mergedUpdateTime),
            } as DatabaseType);
          }
          reject();
        };
        req.onerror = () => {
          idb.close();
          reject();
        };
      };
      request.onerror = () => {
        reject();
      };
    });

  if (!forceRenew) {
    let isOffline = !navigator.onLine;
    let shouldAutoRenew =
      autoRenew && Date.now() - lastUpdateTime > 7 * 24 * 3600 * 1000;
    if (isOffline || !shouldAutoRenew) {
      try {
        const db = await loadStoredDb();
        return db;
      } catch (e) {
        console.error("not able to retrieve db");
      }
    }
  }

  try {
    const [_schemaVersion, _md5] = await Promise.all([
      fetch(`${import.meta.env.BASE_URL}schema-version.txt`).then((res) =>
        res.text()
      ),
      fetchEtaDbMd5(),
    ]);
    let needRenew = forceRenew;
    if (schemaVersion !== _schemaVersion) {
      needRenew = true;
    }
    if (versionMd5 !== _md5) {
      needRenew = true;
    }
    if (!needRenew) {
      const db = await loadStoredDb().catch(() => null);
      if (isEtaDb(db)) {
        return db;
      }
    }
    return new Promise((resolve_1) => {
      const timerId = setTimeout(() => {
        if (!forceRenew) {
          const _cachedDb = loadStoredDb();
          if (isEtaDb(_cachedDb)) {
            resolve_1(_cachedDb);
          }
        }
      }, 1000);
      Promise.all([fetchEtaDb(), fetchEtaDbUpdatedAt()])
        .then(([db_1, remoteDbWriteTime]) => {
          const fetchedAt = Date.now();
          const dbWriteTime =
            remoteDbWriteTime ??
            (versionMd5 === _md5 && Number.isFinite(storedDbWriteTime)
              ? storedDbWriteTime
              : fetchedAt);
          return {
            ...db_1,
            routeList: Object.keys(db_1.routeList)
              .sort()
              .reduce(
                (acc, k) => {
                  acc[k.replace(/\+/g, "-").replace(/ /g, "-").toUpperCase()] =
                    db_1.routeList[k];
                  return acc;
                },
                {} as EtaDb["routeList"]
              ),
            schemaVersion: _schemaVersion,
            versionMd5: _md5,
            updateTime: fetchedAt,
            dbWriteTime,
          };
        })
        .then((ret) => {
          localStorage.setItem("schemaVersion", _schemaVersion);
          localStorage.setItem("versionMd5", _md5);
          localStorage.setItem("updateTime", ret.updateTime + "");
          localStorage.setItem("dbWriteTime", ret.dbWriteTime + "");
          clearTimeout(timerId);
          resolve_1(ret);
        });
    });
  } catch (e) {
    console.error("cannot get db", e);
    return {
      schemaVersion: "",
      versionMd5: "",
      updateTime: lastUpdateTime,
      dbWriteTime: lastDbWriteTime,
      holidays: [],
      routeList: {},
      stopList: {},
      stopMap: {},
      serviceDayMap: {},
    };
  }
};
