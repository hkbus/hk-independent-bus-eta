import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import debounce from "lodash.debounce";
import Select, {
  components as selectComponents,
  type InputActionMeta,
  type OptionProps,
  type StylesConfig,
} from "react-select";
import { Box, IconButton } from "@mui/material";
import {
  AddLocationAlt as MapPickIcon,
  Close as CloseIcon,
  DirectionsBus as BusIcon,
  DirectionsSubway as SubwayIcon,
  Edit as EditIcon,
  History as HistoryIcon,
  Home as HomeIcon,
  MyLocation as MyLocationIcon,
  Place as PlaceIcon,
  Star as StarIcon,
  StarBorder as StarBorderIcon,
  Work as WorkIcon,
} from "@mui/icons-material";
import { alpha, styled, useTheme } from "@mui/material/styles";
import type { Location, StopList } from "hk-bus-eta";
import useLanguage from "../../hooks/useTranslation";
import { formatDisplayName } from "./types";
import {
  getActiveChipBg,
  getElevatedBg,
  getHoverSurface,
  getInputBorderColor,
  getInputSurfaceBg,
  getSubtleSurface,
} from "./surfaceTheme";
import {
  formatDistance,
  haversineDistanceMeters,
  scorePlaceMatch,
  searchPlaces,
} from "./geocoder";

export interface Address {
  label: string;
  subtitle?: string;
  location: Location;
  isCurrentLocation?: boolean;
}

type OptionKind =
  | "current"
  | "pick-map"
  | "home"
  | "work"
  | "starred"
  | "recent"
  | "mtr-stop"
  | "bus-stop"
  | "place";

interface AddressOption extends Address {
  kind: OptionKind;
  distanceMeters: number | null;
  score: number;
  isDisabled?: boolean;
  action?: "pick-map" | "set-home" | "set-work" | "request-location";
  isStarred?: boolean;
}

interface AddressInputProps {
  placeholder?: string;
  onChange: (newValue: Address | null) => void;
  stopList: StopList;
  value: Address | null;
  recentLocations?: Address[];
  onRemoveRecent?: (addr: Address) => void;
  savedHome?: Address | null;
  savedWork?: Address | null;
  starredPlaces?: Address[];
  onRequestSetSaved?: (slot: "home" | "work") => void;
  onClearSaved?: (slot: "home" | "work") => void;
  onToggleStarred?: (addr: Address) => void;
  onPickOnMap?: () => void;
  onRequestCurrentLocation?: () => void;
  isGeoDenied?: boolean;
  userLocation?: Location | null;
  hasGeoFix?: boolean;
  isOtherCurrentLocation?: boolean;
  otherRole?: "start" | "end";
  hideCurrentLocation?: boolean;
  mtrStopIds?: Set<string>;
}

const getOptionKey = (addr: Address): string => addr.label.trim().toLowerCase();

// Safe helper comparing two locations (~11m threshold)
const coordsClose = (a: Location, b: Location): boolean =>
  Math.abs(a.lat - b.lat) < 0.0001 && Math.abs(a.lng - b.lng) < 0.0001;

// Wider threshold (~300m) for collapsing identically named stops/places
// (e.g. multiple bays at the same terminus all labeled "沙田站 / 巴士站").
const coordsNearby = (a: Location, b: Location, maxMeters = 300): boolean =>
  haversineDistanceMeters(a, b) <= maxMeters;

const stripOption = (opt: AddressOption | null): Address | null => {
  if (!opt || opt.action) return null;
  return {
    label: opt.label,
    ...(opt.subtitle ? { subtitle: opt.subtitle } : {}),
    location: opt.location,
    ...(opt.isCurrentLocation ? { isCurrentLocation: true } : {}),
  };
};

const renderHighlighted = (text: string, query: string) => {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const idx = lower.indexOf(qLower);
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <Box component="strong" sx={{ fontWeight: 700 }}>
        {text.slice(idx, idx + q.length)}
      </Box>
      {text.slice(idx + q.length)}
    </>
  );
};

const AddressInput = ({
  placeholder = "",
  onChange,
  stopList,
  value,
  recentLocations = [],
  onRemoveRecent,
  savedHome = null,
  savedWork = null,
  starredPlaces = [],
  onRequestSetSaved,
  onClearSaved,
  onToggleStarred,
  onPickOnMap,
  onRequestCurrentLocation,
  isGeoDenied = false,
  userLocation = null,
  hasGeoFix = false,
  isOtherCurrentLocation = false,
  otherRole = "start",
  hideCurrentLocation = false,
  mtrStopIds,
}: AddressInputProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const abortController = useRef<AbortController | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [geoSuggestions, setGeoSuggestions] = useState<AddressOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const distFromUser = useCallback(
    (loc: Location): number | null => {
      if (!hasGeoFix || !userLocation) return null;
      return haversineDistanceMeters(userLocation, loc);
    },
    [hasGeoFix, userLocation]
  );

  const isStarredAddr = useCallback(
    (addr: Address) =>
      starredPlaces.some((s) => coordsClose(s.location, addr.location)),
    [starredPlaces]
  );

  // Refs keep the stable custom Option component up to date without losing focus
  const inputQueryRef = useRef(inputValue);
  inputQueryRef.current = inputValue;

  const onRemoveRecentRef = useRef(onRemoveRecent);
  onRemoveRecentRef.current = onRemoveRecent;

  const onToggleStarredRef = useRef(onToggleStarred);
  onToggleStarredRef.current = onToggleStarred;

  const onRequestSetSavedRef = useRef(onRequestSetSaved);
  onRequestSetSavedRef.current = onRequestSetSaved;

  const onClearSavedRef = useRef(onClearSaved);
  onClearSavedRef.current = onClearSaved;

  const labelsRef = useRef({
    removeRecent: t("移除最近搜尋"),
    star: t("收藏地點"),
    unstar: t("取消收藏"),
    setAddr: t("設定位置"),
    removeSaved: t("移除已儲存地點"),
  });
  labelsRef.current = {
    removeRecent: t("移除最近搜尋"),
    star: t("收藏地點"),
    unstar: t("取消收藏"),
    setAddr: t("設定位置"),
    removeSaved: t("移除已儲存地點"),
  };

  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const fetchGeodata = useRef(
    debounce((trimmed: string, lang: "zh" | "en") => {
      if (abortController.current) {
        abortController.current.abort();
      }
      if (!trimmed) {
        setGeoSuggestions([]);
        setIsLoading(false);
        return;
      }

      const controller = new AbortController();
      abortController.current = controller;
      setIsLoading(true);

      searchPlaces(trimmed, lang, { signal: controller.signal })
        .then((places) => {
          if (controller.signal.aborted) return;
          setGeoSuggestions(
            places.map((p) => ({
              label: p.title,
              subtitle: p.subtitle,
              location: p.location,
              kind: "place",
              distanceMeters: null,
              score: p.sourceScore,
            }))
          );
          setIsLoading(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setGeoSuggestions([]);
            setIsLoading(false);
          }
        });
    }, 200)
  ).current;

  useEffect(() => {
    return () => {
      fetchGeodata.cancel();
      abortController.current?.abort();
    };
  }, [fetchGeodata]);

  const handleInputChange = useCallback(
    (next: string, meta: InputActionMeta) => {
      if (meta.action === "input-change") {
        setInputValue(next);
        const trimmed = next.trim();
        if (!trimmed) {
          fetchGeodata.cancel();
          if (abortController.current) abortController.current.abort();
          setGeoSuggestions([]);
          setIsLoading(false);
        } else {
          fetchGeodata(trimmed, language);
        }
      } else if (
        meta.action === "menu-close" ||
        meta.action === "input-blur" ||
        meta.action === "set-value"
      ) {
        fetchGeodata.cancel();
        if (abortController.current) abortController.current.abort();
        setInputValue("");
        setGeoSuggestions([]);
        setIsLoading(false);
      }
    },
    [fetchGeodata, language]
  );

  const visibleOptions = useMemo<AddressOption[]>(() => {
    const trimmed = inputValue.trim();

    const quickActions: AddressOption[] = [];
    let currentLocOption: AddressOption | null = null;
    if (
      !hideCurrentLocation &&
      ((hasGeoFix && userLocation) || onRequestCurrentLocation)
    ) {
      currentLocOption = {
        label: t("你的位置"),
        subtitle:
          hasGeoFix && isOtherCurrentLocation
            ? otherRole === "start"
              ? t("已設為起點")
              : t("已設為終點")
            : !hasGeoFix && isGeoDenied
              ? t("無法獲得地理位置定位功能權限")
              : t("使用目前位置"),
        location: userLocation ?? { lat: 22.3027, lng: 114.1772 },
        isCurrentLocation: hasGeoFix,
        kind: "current",
        action: hasGeoFix ? undefined : "request-location",
        distanceMeters: null,
        score: 1000,
        isDisabled: hasGeoFix && isOtherCurrentLocation,
      };
      quickActions.push(currentLocOption);
    }
    if (onPickOnMap) {
      quickActions.push({
        label: t("在地圖上選擇"),
        subtitle: t("移動地圖選擇位置"),
        location: userLocation ?? { lat: 22.3027, lng: 114.1772 },
        kind: "pick-map",
        action: "pick-map",
        distanceMeters: null,
        score: 990,
      });
    }

    if (!trimmed) {
      const savedRows: AddressOption[] = [];
      if (onRequestSetSaved || savedHome) {
        savedRows.push(
          savedHome
            ? {
                ...savedHome,
                label: t("住家"),
                subtitle: savedHome.subtitle
                  ? `${savedHome.label} · ${savedHome.subtitle}`
                  : savedHome.label,
                kind: "home",
                distanceMeters: distFromUser(savedHome.location),
                score: 900,
              }
            : {
                label: t("住家"),
                subtitle: t("設定位置"),
                location: userLocation ?? { lat: 22.3027, lng: 114.1772 },
                kind: "home",
                action: "set-home",
                distanceMeters: null,
                score: 900,
              }
        );
      }
      if (onRequestSetSaved || savedWork) {
        savedRows.push(
          savedWork
            ? {
                ...savedWork,
                label: t("公司"),
                subtitle: savedWork.subtitle
                  ? `${savedWork.label} · ${savedWork.subtitle}`
                  : savedWork.label,
                kind: "work",
                distanceMeters: distFromUser(savedWork.location),
                score: 890,
              }
            : {
                label: t("公司"),
                subtitle: t("設定位置"),
                location: userLocation ?? { lat: 22.3027, lng: 114.1772 },
                kind: "work",
                action: "set-work",
                distanceMeters: null,
                score: 890,
              }
        );
      }

      const starredRows: AddressOption[] = starredPlaces.map((addr) => ({
        ...addr,
        kind: "starred",
        distanceMeters: distFromUser(addr.location),
        score: 800,
        isStarred: true,
      }));

      const seenCoords: Location[] = [
        ...(savedHome ? [savedHome.location] : []),
        ...(savedWork ? [savedWork.location] : []),
        ...starredPlaces.map((s) => s.location),
      ];

      const recentRows: AddressOption[] = recentLocations
        .filter(
          (addr) => !seenCoords.some((c) => coordsClose(c, addr.location))
        )
        .map((addr) => ({
          ...addr,
          kind: "recent",
          distanceMeters: distFromUser(addr.location),
          score: 700,
          isStarred: isStarredAddr(addr),
        }));

      return quickActions.concat(savedRows, starredRows, recentRows);
    }

    const lower = trimmed.toLowerCase();
    const candidates: AddressOption[] = [];

    // Include matching quick actions if user types relevant words
    const showCurrentForQuery =
      Boolean(currentLocOption) &&
      (t("你的位置").toLowerCase().includes(lower) ||
        "your location".includes(lower) ||
        "my location".includes(lower));
    if (showCurrentForQuery && currentLocOption) {
      candidates.push({ ...currentLocOption, score: 500 });
    }

    // Matching saved places (starred + home/work labels)
    if (
      savedHome &&
      (t("住家").toLowerCase().includes(lower) ||
        "home".includes(lower) ||
        savedHome.label.toLowerCase().includes(lower))
    ) {
      const aliasHit =
        t("住家").toLowerCase().includes(lower) || "home".includes(lower);
      candidates.push({
        ...savedHome,
        kind: "home",
        distanceMeters: distFromUser(savedHome.location),
        score: Math.max(
          aliasHit ? 180 : 0,
          scorePlaceMatch(
            savedHome.label,
            savedHome.subtitle ?? "",
            trimmed,
            35
          )
        ),
      });
    }
    if (
      savedWork &&
      (t("公司").toLowerCase().includes(lower) ||
        "work".includes(lower) ||
        savedWork.label.toLowerCase().includes(lower))
    ) {
      const aliasHit =
        t("公司").toLowerCase().includes(lower) || "work".includes(lower);
      candidates.push({
        ...savedWork,
        kind: "work",
        distanceMeters: distFromUser(savedWork.location),
        score: Math.max(
          aliasHit ? 180 : 0,
          scorePlaceMatch(
            savedWork.label,
            savedWork.subtitle ?? "",
            trimmed,
            35
          )
        ),
      });
    }
    starredPlaces.forEach((item) => {
      if (
        item.label.toLowerCase().includes(lower) ||
        (item.subtitle ?? "").toLowerCase().includes(lower)
      ) {
        candidates.push({
          ...item,
          kind: "starred",
          distanceMeters: distFromUser(item.location),
          isStarred: true,
          score: scorePlaceMatch(item.label, item.subtitle ?? "", trimmed, 28),
        });
      }
    });

    recentLocations.forEach((item) => {
      if (
        item.label.toLowerCase().includes(lower) ||
        (item.subtitle ?? "").toLowerCase().includes(lower)
      ) {
        candidates.push({
          ...item,
          kind: "recent",
          distanceMeters: distFromUser(item.location),
          isStarred: isStarredAddr(item),
          score: scorePlaceMatch(item.label, item.subtitle ?? "", trimmed, 22),
        });
      }
    });

    // Ranked geodata places (LandsD native rank + OGCIO ALS score)
    geoSuggestions.forEach((item) => {
      candidates.push({
        ...item,
        distanceMeters: distFromUser(item.location),
        isStarred: isStarredAddr(item),
        score: scorePlaceMatch(
          item.label,
          item.subtitle ?? "",
          trimmed,
          10 + Math.min(25, item.score * 0.25)
        ),
      });
    });

    // Ranked transit stops (MTR promoted; ordinary bus stops sit behind matching places unless query mentions "stop"/"站")
    const wantsStop =
      lower.includes("站") ||
      lower.includes("stop") ||
      lower.includes("station") ||
      lower.includes("bus") ||
      lower.includes("mtr");
    const stopMatches: AddressOption[] = [];
    Object.entries(stopList).forEach(([stopId, stop]) => {
      if (
        !stop.name.zh.includes(trimmed) &&
        !stop.name.en.toLowerCase().includes(lower)
      ) {
        return;
      }
      const isMtr = Boolean(mtrStopIds?.has(stopId));
      const title = formatDisplayName(stop.name[language]);
      const subtitle = t(isMtr ? "港鐵站" : "巴士站");
      stopMatches.push({
        label: title,
        subtitle,
        location: stop.location,
        kind: isMtr ? "mtr-stop" : "bus-stop",
        distanceMeters: distFromUser(stop.location),
        isStarred: isStarredAddr({ label: title, location: stop.location }),
        score: scorePlaceMatch(
          title,
          subtitle,
          trimmed,
          isMtr ? 18 : wantsStop ? 6 : -8
        ),
      });
    });
    stopMatches.sort((a, b) => b.score - a.score);
    const dedupedStops: AddressOption[] = [];
    for (const stop of stopMatches) {
      const stopKey = getOptionKey(stop);
      const isDupStop = dedupedStops.some(
        (existing) =>
          existing.kind === stop.kind &&
          getOptionKey(existing) === stopKey &&
          coordsNearby(existing.location, stop.location, 300)
      );
      if (!isDupStop) {
        dedupedStops.push(stop);
        if (dedupedStops.length >= 8) break;
      }
    }
    candidates.push(...dedupedStops);

    // Sort strictly by text/source relevance and dedupe near-identical hits
    candidates.sort((a, b) => b.score - a.score);
    const deduped: AddressOption[] = [];
    for (const item of candidates) {
      const key = getOptionKey(item);
      const sub = (item.subtitle || "").trim().toLowerCase();
      const isDup = deduped.some(
        (existing) =>
          existing.kind !== "current" &&
          item.kind !== "current" &&
          getOptionKey(existing) === key &&
          (existing.subtitle || "").trim().toLowerCase() === sub &&
          coordsNearby(existing.location, item.location, 300)
      );
      if (!isDup) deduped.push(item);
    }

    return deduped.slice(0, 18);
  }, [
    inputValue,
    userLocation,
    hasGeoFix,
    onRequestCurrentLocation,
    isGeoDenied,
    isOtherCurrentLocation,
    otherRole,
    hideCurrentLocation,
    onPickOnMap,
    onRequestSetSaved,
    savedHome,
    savedWork,
    starredPlaces,
    recentLocations,
    geoSuggestions,
    stopList,
    language,
    t,
    distFromUser,
    isStarredAddr,
    mtrStopIds,
  ]);

  const customComponents = useMemo(
    () => ({
      Option: (props: OptionProps<AddressOption, false>) => {
        const { data } = props;
        const dark = isDarkRef.current;
        const activeTheme = themeRef.current;
        const mutedColor = activeTheme.palette.text.secondary;
        const accentColor = activeTheme.palette.primary.main;
        const query = inputQueryRef.current;

        const canRemoveRecent = Boolean(
          data.kind === "recent" && onRemoveRecentRef.current
        );
        const canStar = Boolean(
          onToggleStarredRef.current &&
          !data.action &&
          data.kind !== "current" &&
          data.kind !== "pick-map" &&
          data.kind !== "home" &&
          data.kind !== "work"
        );
        const canEditSaved = Boolean(
          (data.kind === "home" || data.kind === "work") &&
          !data.action &&
          onRequestSetSavedRef.current
        );

        const iconNode = (() => {
          switch (data.kind) {
            case "current":
              return (
                <MyLocationIcon
                  sx={{
                    fontSize: 18,
                    color: data.isDisabled ? mutedColor : accentColor,
                  }}
                />
              );
            case "pick-map":
              return <MapPickIcon sx={{ fontSize: 19, color: accentColor }} />;
            case "home":
              return <HomeIcon sx={{ fontSize: 19, color: mutedColor }} />;
            case "work":
              return <WorkIcon sx={{ fontSize: 19, color: mutedColor }} />;
            case "starred":
              return <StarIcon sx={{ fontSize: 19, color: "#f59e0b" }} />;
            case "recent":
              return <HistoryIcon sx={{ fontSize: 18, color: mutedColor }} />;
            case "mtr-stop":
              return <SubwayIcon sx={{ fontSize: 18, color: accentColor }} />;
            case "bus-stop":
              return <BusIcon sx={{ fontSize: 18, color: mutedColor }} />;
            default:
              return <PlaceIcon sx={{ fontSize: 19, color: mutedColor }} />;
          }
        })();

        const distText =
          data.distanceMeters !== null
            ? formatDistance(data.distanceMeters)
            : "";

        return (
          <selectComponents.Option {...props}>
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1.25,
                width: "100%",
                minWidth: 0,
                opacity: data.isDisabled ? 0.5 : 1,
              }}
            >
              <Box
                sx={{
                  width: 28,
                  height: 28,
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  backgroundColor:
                    data.kind === "current" || data.kind === "pick-map"
                      ? alpha(accentColor, dark ? 0.18 : 0.1)
                      : getSubtleSurface(activeTheme),
                }}
              >
                {iconNode}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box
                  sx={{
                    fontSize: "0.875rem",
                    fontWeight:
                      data.kind === "current" || data.kind === "pick-map"
                        ? 600
                        : 500,
                    lineHeight: 1.25,
                    wordBreak: "break-word",
                    color:
                      (data.kind === "current" || data.kind === "pick-map") &&
                      !data.isDisabled
                        ? accentColor
                        : "inherit",
                  }}
                >
                  {data.kind === "current" ||
                  data.kind === "pick-map" ||
                  data.action
                    ? data.label
                    : renderHighlighted(data.label, query)}
                </Box>
                {data.subtitle && (
                  <Box
                    sx={{
                      fontSize: "0.75rem",
                      color: mutedColor,
                      lineHeight: 1.25,
                      mt: "2px",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {data.subtitle}
                  </Box>
                )}
              </Box>
              {distText && (
                <Box
                  sx={{
                    fontSize: "0.72rem",
                    color: mutedColor,
                    whiteSpace: "nowrap",
                    fontVariantNumeric: "tabular-nums",
                    flexShrink: 0,
                  }}
                >
                  {distText}
                </Box>
              )}
              {canStar && (
                <IconButton
                  size="small"
                  aria-label={
                    data.isStarred
                      ? labelsRef.current.unstar
                      : labelsRef.current.star
                  }
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const addr = stripOption(data);
                    if (addr) onToggleStarredRef.current?.(addr);
                  }}
                  sx={{
                    p: 0.4,
                    flexShrink: 0,
                    color: data.isStarred ? "#f59e0b" : mutedColor,
                  }}
                >
                  {data.isStarred ? (
                    <StarIcon sx={{ fontSize: 16 }} />
                  ) : (
                    <StarBorderIcon sx={{ fontSize: 16 }} />
                  )}
                </IconButton>
              )}
              {canEditSaved && (
                <Box
                  sx={{ display: "flex", alignItems: "center", flexShrink: 0 }}
                >
                  <IconButton
                    size="small"
                    aria-label={labelsRef.current.setAddr}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onTouchStart={(e) => {
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (data.kind === "home" || data.kind === "work") {
                        onRequestSetSavedRef.current?.(data.kind);
                      }
                    }}
                    sx={{ p: 0.4, color: mutedColor }}
                  >
                    <EditIcon sx={{ fontSize: 15 }} />
                  </IconButton>
                  {onClearSavedRef.current && (
                    <IconButton
                      size="small"
                      aria-label={labelsRef.current.removeSaved}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onTouchStart={(e) => {
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (data.kind === "home" || data.kind === "work") {
                          onClearSavedRef.current?.(data.kind);
                        }
                      }}
                      sx={{ p: 0.4, mr: -0.5, color: mutedColor }}
                    >
                      <CloseIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  )}
                </Box>
              )}
              {canRemoveRecent && (
                <IconButton
                  size="small"
                  aria-label={labelsRef.current.removeRecent}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const addr = stripOption(data);
                    if (addr) onRemoveRecentRef.current?.(addr);
                  }}
                  sx={{
                    p: 0.4,
                    mr: -0.5,
                    flexShrink: 0,
                    color: mutedColor,
                  }}
                >
                  <CloseIcon sx={{ fontSize: 15 }} />
                </IconButton>
              )}
            </Box>
          </selectComponents.Option>
        );
      },
    }),
    []
  );

  // Apply menu/option colors via react-select `styles` so they follow the theme
  // even when rendered inside the document.body portal (outside styled wrapper).
  const selectStyles = useMemo<StylesConfig<AddressOption, false>>(() => {
    const inputBg = getInputSurfaceBg(theme);
    const elevatedBg = getElevatedBg(theme);
    const selectedBg = getActiveChipBg(theme);
    const hoverBg = getHoverSurface(theme);
    const textPrimary = isDark ? "#f5f5f5" : "#111111";
    const textMuted = theme.palette.text.secondary;
    const borderMuted = theme.palette.divider;
    const primary = theme.palette.primary.main;

    return {
      control: (base, state) => ({
        ...base,
        minHeight: "36px",
        borderRadius: "8px",
        backgroundColor: inputBg,
        borderColor: getInputBorderColor(theme, state.isFocused),
        boxShadow: "none",
        "&:hover": {
          borderColor: state.isFocused
            ? primary
            : alpha(primary, isDark ? 0.45 : 0.35),
        },
      }),
      valueContainer: (base) => ({
        ...base,
        padding: "2px 10px",
        fontSize: "0.875rem",
      }),
      input: (base) => ({
        ...base,
        color: textPrimary,
        fontWeight: 500,
      }),
      singleValue: (base) => ({
        ...base,
        color: textPrimary,
        fontWeight: 500,
      }),
      placeholder: (base) => ({
        ...base,
        color: isDark ? "#c4c4c4" : "#5f6368",
        fontSize: "0.875rem",
      }),
      clearIndicator: (base) => ({
        ...base,
        padding: "4px 6px",
        color: isDark ? "#c4c4c4" : "#5f6368",
        "&:hover": {
          color: textPrimary,
        },
      }),
      loadingIndicator: (base) => ({
        ...base,
        color: primary,
      }),
      indicatorSeparator: () => ({ display: "none" }),
      dropdownIndicator: () => ({ display: "none" }),
      menuPortal: (base) => ({ ...base, zIndex: 1500 }),
      menu: (base) => ({
        ...base,
        backgroundColor: elevatedBg,
        color: theme.palette.text.primary,
        border: `1px solid ${borderMuted}`,
        borderRadius: "10px",
        overflow: "hidden",
        boxShadow: isDark
          ? "0 10px 28px rgba(0,0,0,0.55)"
          : "0 8px 24px rgba(0,0,0,0.16)",
      }),
      menuList: (base) => ({
        ...base,
        padding: 0,
        maxHeight: "340px",
        backgroundColor: elevatedBg,
      }),
      option: (base, state) => ({
        ...base,
        fontSize: "0.875rem",
        padding: "9px 12px",
        cursor: state.isDisabled ? "not-allowed" : "pointer",
        borderBottom: `1px solid ${borderMuted}`,
        backgroundColor: state.isDisabled
          ? elevatedBg
          : state.isSelected
            ? selectedBg
            : state.isFocused
              ? hoverBg
              : elevatedBg,
        color: state.isSelected ? primary : theme.palette.text.primary,
        ":active": {
          backgroundColor: state.isDisabled ? elevatedBg : selectedBg,
        },
      }),
      noOptionsMessage: (base) => ({
        ...base,
        color: textMuted,
        fontSize: "0.875rem",
      }),
      loadingMessage: (base) => ({
        ...base,
        color: textMuted,
        fontSize: "0.875rem",
      }),
    };
  }, [isDark, theme]);

  const selectedOption = useMemo<AddressOption | null>(() => {
    if (!value) return null;
    return {
      ...value,
      kind: value.isCurrentLocation ? "current" : "place",
      distanceMeters: null,
      score: 0,
    };
  }, [value]);

  return (
    <AddressSelect
      isClearable
      value={selectedOption}
      inputValue={inputValue}
      onInputChange={handleInputChange}
      options={visibleOptions}
      isLoading={isLoading}
      placeholder={placeholder}
      aria-label={placeholder}
      filterOption={() => true}
      isOptionDisabled={(opt) => Boolean(opt.isDisabled)}
      formatOptionLabel={(opt) => formatDisplayName(opt.label)}
      getOptionValue={(opt) =>
        `${opt.kind}:${getOptionKey(opt)}:${opt.location.lat.toFixed(5)},${opt.location.lng.toFixed(5)}`
      }
      components={customComponents}
      noOptionsMessage={({ inputValue: q }) =>
        q.trim() ? t("route-search-no-result") : null
      }
      onChange={(newVal) => {
        if (!newVal) {
          onChange(null);
          return;
        }
        if (newVal.action === "pick-map") {
          onPickOnMap?.();
          return;
        }
        if (newVal.action === "request-location") {
          onRequestCurrentLocation?.();
          return;
        }
        if (newVal.action === "set-home") {
          onRequestSetSaved?.("home");
          return;
        }
        if (newVal.action === "set-work") {
          onRequestSetSaved?.("work");
          return;
        }
        if (newVal.kind === "home" && savedHome) {
          onChange(savedHome);
          return;
        }
        if (newVal.kind === "work" && savedWork) {
          onChange(savedWork);
          return;
        }
        onChange(stripOption(newVal));
      }}
      classNamePrefix="react-select"
      menuPortalTarget={typeof document !== "undefined" ? document.body : null}
      styles={selectStyles}
    />
  );
};

export default AddressInput;

const AddressSelect = styled(Select<AddressOption, false>)({
  width: "100%",
});
