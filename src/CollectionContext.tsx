import { sanitizeCollections } from "./utils/collectionOps";
import React, {
  useState,
  useCallback,
  useContext,
  useEffect,
  useMemo,
} from "react";
import { DaySchedule, RouteCollection } from "./@types/types";
import { followRenamedRoutes, isStrings } from "./utils";
import { DEFAULT_DAY_SCHEDULE, DEFAULT_ROUTE_COLLECTION } from "./constants";
import { produce } from "immer";
import DbContext from "./context/DbContext";

export interface CollectionState {
  savedStops: string[];
  savedEtas: string[];
  collections: RouteCollection[];
  collectionDrawerRoute: string | null;
  collectionIdx: number | null;
}

interface CollectionContextValue extends CollectionState {
  updateSavedStops: (key: string) => void;
  setSavedStops: (savedStops: string[]) => void;
  updateSavedEtas: (keys: string) => void;
  setSavedEtas: (savedEtas: string[]) => void;
  setCollectionDrawerRoute: (routeId: string | null) => void;
  addNewCollection: () => void;
  removeCollection: (idx: number) => void;
  toggleCollectionDialog: (idx: number | null) => void;
  updateCollectionName: (v: any) => void;
  addCollectionSchedule: () => void;
  removeCollectionSchedule: (idx: number) => void;
  updateCollectionSchedule: (
    idx: number,
    field: keyof DaySchedule,
    value: any
  ) => void;
  toggleCollectionEta: (eta: string, idx: number) => void;
  setCollectionEtas: (etas: string[]) => void;
  setCollections: (collections: RouteCollection[]) => void;
  importCollectionState: (collectionState: CollectionState) => void;
}

const CollectionContext = React.createContext<CollectionContextValue>(
  {} as CollectionContextValue
);

interface CollectionContextProviderProps {
  children: React.ReactNode;
}

// Never let a full/blocked storage crash the app; tell the editor instead.
const persist = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.error(`Failed to save ${key}`, e);
    window.dispatchEvent(new Event("collection-save-failed"));
  }
};

export const CollectionContextProvider = ({
  children,
}: CollectionContextProviderProps) => {
  type State = CollectionState;
  // Corrupt/unreadable storage must not crash the provider.
  const readJson = (key: string): unknown => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  };
  const getInitialState = (): CollectionState => {
    const savedStops: unknown = readJson("savedStops");
    const savedEtas: unknown = readJson("savedEtas");
    const storedCollections = readJson("collections");
    return {
      savedStops:
        Array.isArray(savedStops) && isStrings(savedStops) ? savedStops : [],
      savedEtas:
        Array.isArray(savedEtas) && isStrings(savedEtas) ? savedEtas : [],
      collections: (Array.isArray(storedCollections)
        ? sanitizeCollections(storedCollections)
        : null) ?? [
        {
          name: "Home",
          list: [],
          schedules: Array(7)
            .fill(0)
            .map((_, idx) => ({
              ...DEFAULT_DAY_SCHEDULE,
              day: idx,
            })),
        },
        {
          name: "Work",
          list: [],
          schedules: [1, 2, 3, 4, 5].map((day) => ({
            day,
            start: {
              hour: 7,
              minute: 30,
            },
            end: {
              hour: 11,
              minute: 30,
            },
          })),
        },
      ],
      collectionDrawerRoute: null,
      collectionIdx: null,
    };
  };

  const [state, setStateRaw] = useState<CollectionState>(getInitialState());

  const updateSavedStops = useCallback((key: string) => {
    setStateRaw(
      produce((state: State) => {
        const prevSavedStops = state.savedStops;
        if (prevSavedStops.includes(key)) {
          prevSavedStops.splice(prevSavedStops.indexOf(key), 1);
          state.savedStops = prevSavedStops;
          return;
        }
        const newSavedStops = prevSavedStops
          .concat(key)
          .filter((v, i, s) => s.indexOf(v) === i);
        state.savedStops = newSavedStops;
      })
    );
  }, []);

  // for re-ordering
  const setSavedStops = useCallback((savedStops: string[]) => {
    setStateRaw(
      produce((state: State) => {
        state.savedStops = savedStops;
      })
    );
  }, []);

  const updateSavedEtas = useCallback((key: string) => {
    setStateRaw(
      produce((state: State) => {
        const prevSavedEtas = state.savedEtas;
        if (prevSavedEtas.includes(key)) {
          prevSavedEtas.splice(prevSavedEtas.indexOf(key), 1);
          state.savedEtas = prevSavedEtas;
          return;
        }
        const newSavedEtas = prevSavedEtas
          .concat(key)
          .filter((v, i, s) => s.indexOf(v) === i);
        state.savedEtas = newSavedEtas;
      })
    );
  }, []);

  // for re-ordering
  const setSavedEtas = useCallback((savedEtas: string[]) => {
    setStateRaw(
      produce((state: State) => {
        state.savedEtas = savedEtas;
      })
    );
  }, []);

  const toggleCollectionDialog = useCallback((idx: number | null) => {
    setStateRaw(
      produce((state: State) => {
        state.collectionIdx = idx;
      })
    );
  }, []);

  const addNewCollection = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const newCollections = state.collections.concat(
          DEFAULT_ROUTE_COLLECTION
        );
        state.collections = newCollections;
        state.collectionIdx = newCollections.length - 1;
      })
    );
  }, []);

  const removeCollection = useCallback((idx: number) => {
    setStateRaw(
      produce((state: State) => {
        const newCollections = state.collections.filter(
          (_, _idx) => idx !== _idx
        );
        state.collections = newCollections;
        state.collectionIdx = null;
      })
    );
  }, []);

  const updateCollectionName = useCallback((v: any) => {
    setStateRaw(
      produce((state: State) => {
        if (state.collectionIdx === null) return;
        const idx = state.collectionIdx;
        const newCollections = state.collections;
        newCollections[idx].name = v;
        state.collections = newCollections;
      })
    );
  }, []);

  const updateCollectionSchedule = useCallback(
    (idx: number, field: keyof DaySchedule, value: any) => {
      setStateRaw(
        produce((state: State) => {
          if (state.collectionIdx === null) return;
          const collectionIdx = state.collectionIdx;
          const newCollections = state.collections;
          newCollections[collectionIdx].schedules[idx][field] = value;
          state.collections = newCollections;
        })
      );
    },
    []
  );

  const addCollectionSchedule = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        if (state.collectionIdx === null) return;
        const collectionIdx = state.collectionIdx;
        const newCollections = state.collections;
        newCollections[collectionIdx].schedules =
          newCollections[collectionIdx].schedules.concat(DEFAULT_DAY_SCHEDULE);
        state.collections = newCollections;
      })
    );
  }, []);

  const removeCollectionSchedule = useCallback((idx: number) => {
    setStateRaw(
      produce((state: State) => {
        if (state.collectionIdx === null) return;
        const collectionIdx = state.collectionIdx;
        const newCollections = state.collections;
        newCollections[collectionIdx].schedules = newCollections[
          collectionIdx
        ].schedules.filter((_, _idx) => idx !== _idx);
        state.collections = newCollections;
      })
    );
  }, []);

  const toggleCollectionEta = useCallback(
    (eta: string, idx: number) => {
      if (idx === -1) {
        updateSavedEtas(eta);
        return;
      }
      setStateRaw(
        produce((state: State) => {
          const newCollections = state.collections;
          if (newCollections[idx].list.includes(eta)) {
            newCollections[idx].list = newCollections[idx].list.filter(
              (v) => v !== eta
            );
          } else {
            newCollections[idx].list = [eta].concat(newCollections[idx].list);
          }
          state.collections = newCollections;
        })
      );
    },
    [updateSavedEtas]
  );

  // for re-ordering
  const setCollectionEtas = useCallback((etas: string[]) => {
    setStateRaw(
      produce((state: State) => {
        if (state.collectionIdx === null) return;
        const collectionIdx = state.collectionIdx;
        const newCollections = state.collections;
        newCollections[collectionIdx].list = etas;
        state.collections = newCollections;
      })
    );
  }, []);

  const setCollectionDrawerRoute = useCallback(
    (collectionDrawerRoute: string | null) => {
      setStateRaw(
        produce((state: State) => {
          state.collectionDrawerRoute = collectionDrawerRoute;
        })
      );
    },
    []
  );

  const setCollections = useCallback((collections: RouteCollection[]) => {
    setStateRaw(
      produce((state: State) => {
        state.collections = collections;
      })
    );
  }, []);

  const importCollectionState = useCallback(
    (collectionState: CollectionState) => {
      setStateRaw(collectionState);
    },
    []
  );

  const {
    db: { routeList },
  } = useContext(DbContext);

  useEffect(() => {
    setStateRaw((prev) => {
      const savedEtas = followRenamedRoutes(prev.savedEtas, routeList);
      const collections = prev.collections.map((collection) => {
        const list = followRenamedRoutes(collection.list, routeList);
        return list === collection.list ? collection : { ...collection, list };
      });
      return savedEtas === prev.savedEtas &&
        collections.every((v, idx) => v === prev.collections[idx])
        ? prev
        : { ...prev, savedEtas, collections };
    });
  }, [routeList, state.savedEtas, state.collections]);

  useEffect(() => {
    persist("savedEtas", state.savedEtas);
  }, [state.savedEtas]);

  useEffect(() => {
    persist("savedStops", state.savedStops);
  }, [state.savedStops]);

  useEffect(() => {
    persist("collections", state.collections);
  }, [state.collections]);

  const contextValue: CollectionContextValue = useMemo(
    () => ({
      ...state,
      updateSavedStops,
      setSavedStops,
      updateSavedEtas,
      setSavedEtas,
      setCollectionDrawerRoute,
      addNewCollection,
      removeCollection,
      toggleCollectionDialog,
      updateCollectionName,
      updateCollectionSchedule,
      addCollectionSchedule,
      removeCollectionSchedule,
      toggleCollectionEta,
      setCollectionEtas,
      setCollections,
      importCollectionState,
    }),
    [
      state,
      updateSavedStops,
      setSavedStops,
      updateSavedEtas,
      setSavedEtas,
      setCollectionDrawerRoute,
      addNewCollection,
      removeCollection,
      toggleCollectionDialog,
      updateCollectionName,
      updateCollectionSchedule,
      addCollectionSchedule,
      removeCollectionSchedule,
      toggleCollectionEta,
      setCollectionEtas,
      setCollections,
      importCollectionState,
    ]
  );

  return (
    <CollectionContext.Provider value={contextValue}>
      {children}
    </CollectionContext.Provider>
  );
};

export default CollectionContext;

export type { CollectionContextValue };
