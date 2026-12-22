import { useCallback, useMemo, useRef, useState } from "react";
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
  Close as CloseIcon,
  History as HistoryIcon,
} from "@mui/icons-material";
import { styled, useTheme } from "@mui/material/styles";
import proj4 from "proj4";
import { Location, StopList } from "hk-bus-eta";
import useLanguage from "../../hooks/useTranslation";
import { formatDisplayName } from "./types";

export interface Address {
  label: string;
  location: Location;
  isCurrentLocation?: boolean;
}

interface AddressOption extends Address {
  isRecent?: boolean;
}

interface AddressInputProps {
  placeholder?: string;
  onChange: (newValue: Address | null) => void;
  stopList: StopList;
  value: Address | null;
  recentLocations?: Address[];
  onRemoveRecent?: (addr: Address) => void;
}

const getOptionKey = (addr: Address): string => addr.label.trim().toLowerCase();

const stripOption = (opt: AddressOption | null): Address | null => {
  if (!opt) return null;
  return {
    label: opt.label,
    location: opt.location,
    ...(opt.isCurrentLocation ? { isCurrentLocation: true } : {}),
  };
};

const AddressInput = ({
  placeholder = "",
  onChange,
  stopList,
  value,
  recentLocations = [],
  onRemoveRecent,
}: AddressInputProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const abortController = useRef<AbortController | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [geoSuggestions, setGeoSuggestions] = useState<AddressOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const recentOptions = useMemo<AddressOption[]>(
    () => recentLocations.map((addr) => ({ ...addr, isRecent: true })),
    [recentLocations]
  );

  // Refs keep the stable custom Option component up to date without losing focus
  const onRemoveRecentRef = useRef(onRemoveRecent);
  onRemoveRecentRef.current = onRemoveRecent;

  const removeLabelRef = useRef(t("移除最近搜尋"));
  removeLabelRef.current = t("移除最近搜尋");

  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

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

      loadAddressFromGeodata(trimmed, {
        signal: controller.signal,
      })
        .then((suggestions) => {
          if (controller.signal.aborted) return;
          setGeoSuggestions(
            suggestions.map(({ name, address, lat, lng }) => ({
              label: formatDisplayName(
                [name[lang], address[lang]].filter((e) => e).join(" - ")
              ),
              location: { lat, lng },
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

  // Always reactive: show all recents when empty, or matching recents on top while typing
  const visibleOptions = useMemo<AddressOption[]>(() => {
    const trimmed = inputValue.trim();
    if (!trimmed) return recentOptions;

    const lower = trimmed.toLowerCase();
    const matchingRecents = recentOptions.filter((item) =>
      item.label.toLowerCase().includes(lower)
    );
    const seenKeys = new Set(matchingRecents.map(getOptionKey));

    const stopAddresses: AddressOption[] = Object.values(stopList)
      .filter(
        (stop) =>
          stop.name.zh.includes(trimmed) ||
          stop.name.en.toLowerCase().includes(lower)
      )
      .map((stop) => ({
        label: `${formatDisplayName(stop.name[language])} - ${t("車站")}`,
        location: stop.location,
      }))
      .filter((opt) => {
        const key = getOptionKey(opt);
        if (seenKeys.has(key)) return false;
        seenKeys.add(key);
        return true;
      })
      .slice(0, 10);

    const dedupedGeo = geoSuggestions.filter((opt) => {
      const key = getOptionKey(opt);
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    return matchingRecents.concat(stopAddresses, dedupedGeo);
  }, [inputValue, recentOptions, stopList, language, t, geoSuggestions]);

  const customComponents = useMemo(
    () => ({
      Option: (props: OptionProps<AddressOption, false>) => {
        const { data } = props;
        const canRemove = Boolean(data.isRecent && onRemoveRecentRef.current);
        return (
          <selectComponents.Option {...props}>
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                width: "100%",
                minWidth: 0,
              }}
            >
              {data.isRecent && (
                <HistoryIcon
                  sx={{
                    fontSize: 17,
                    flexShrink: 0,
                    color: isDarkRef.current ? "#a3a3a3" : "#5f6368",
                  }}
                />
              )}
              <Box sx={{ flex: 1, minWidth: 0, wordBreak: "break-word" }}>
                {data.label}
              </Box>
              {canRemove && (
                <IconButton
                  size="small"
                  aria-label={removeLabelRef.current}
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
                    onRemoveRecentRef.current?.(stripOption(data) ?? data);
                  }}
                  sx={{
                    p: 0.5,
                    mr: -0.5,
                    flexShrink: 0,
                    color: isDarkRef.current ? "#a3a3a3" : "#5f6368",
                    "&:hover": {
                      color: isDarkRef.current ? "#ffffff" : "#111111",
                      backgroundColor: isDarkRef.current
                        ? "rgba(255,255,255,0.1)"
                        : "rgba(0,0,0,0.06)",
                    },
                  }}
                >
                  <CloseIcon sx={{ fontSize: 16 }} />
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
  const selectStyles = useMemo<StylesConfig<AddressOption, false>>(
    () => ({
      control: (base, state) => ({
        ...base,
        minHeight: "36px",
        borderRadius: "8px",
        backgroundColor: isDark ? "#171717" : "#ffffff",
        borderColor: state.isFocused
          ? isDark
            ? theme.palette.primary.main
            : "#111111"
          : isDark
            ? "#2e2e2e"
            : "rgba(0, 0, 0, 0.08)",
        boxShadow: "none",
        "&:hover": {
          borderColor: state.isFocused
            ? isDark
              ? theme.palette.primary.main
              : "#111111"
            : isDark
              ? "#525252"
              : "rgba(0, 0, 0, 0.24)",
        },
      }),
      valueContainer: (base) => ({
        ...base,
        padding: "2px 10px",
        fontSize: "0.875rem",
      }),
      input: (base) => ({
        ...base,
        color: isDark ? "#f5f5f5" : "#111111",
        fontWeight: 500,
      }),
      singleValue: (base) => ({
        ...base,
        color: isDark ? "#f5f5f5" : "#111111",
        fontWeight: 500,
      }),
      placeholder: (base) => ({
        ...base,
        color: isDark ? "#a3a3a3" : "#5f6368",
        fontSize: "0.875rem",
      }),
      clearIndicator: (base) => ({
        ...base,
        padding: "4px 6px",
        color: isDark ? "#a3a3a3" : "#5f6368",
        "&:hover": {
          color: isDark ? "#ffffff" : "#111111",
        },
      }),
      loadingIndicator: (base) => ({
        ...base,
        color: isDark ? theme.palette.primary.main : "#5f6368",
      }),
      indicatorSeparator: () => ({ display: "none" }),
      dropdownIndicator: () => ({ display: "none" }),
      menuPortal: (base) => ({ ...base, zIndex: 1300 }),
      menu: (base) => ({
        ...base,
        backgroundColor: isDark ? "#1a1a1a" : "#ffffff",
        color: isDark ? "#f5f5f5" : "#111111",
        border: isDark
          ? "1px solid rgba(255,255,255,0.14)"
          : "1px solid rgba(0,0,0,0.08)",
        borderRadius: "10px",
        overflow: "hidden",
        boxShadow: isDark
          ? "0 10px 28px rgba(0,0,0,0.55)"
          : "0 8px 24px rgba(0,0,0,0.16)",
      }),
      menuList: (base) => ({
        ...base,
        padding: 0,
        backgroundColor: isDark ? "#1a1a1a" : "#ffffff",
      }),
      option: (base, state) => ({
        ...base,
        fontSize: "0.875rem",
        padding: "8px 12px",
        cursor: "pointer",
        borderBottom: isDark ? "1px solid #262626" : "1px solid #eeeeee",
        backgroundColor: state.isSelected
          ? isDark
            ? "#2e2a00"
            : "#e8f0fe"
          : state.isFocused
            ? isDark
              ? "#262626"
              : "#f5f5f5"
            : isDark
              ? "#1a1a1a"
              : "#ffffff",
        color: state.isSelected
          ? isDark
            ? theme.palette.primary.main
            : "#1967d2"
          : isDark
            ? "#f5f5f5"
            : "#111111",
        ":active": {
          backgroundColor: isDark ? "#333333" : "#e8f0fe",
        },
      }),
      noOptionsMessage: (base) => ({
        ...base,
        color: isDark ? "#a3a3a3" : "#5f6368",
        fontSize: "0.875rem",
      }),
      loadingMessage: (base) => ({
        ...base,
        color: isDark ? "#a3a3a3" : "#5f6368",
        fontSize: "0.875rem",
      }),
    }),
    [isDark, theme.palette.primary.main]
  );

  return (
    <AddressSelect
      isClearable
      value={value}
      inputValue={inputValue}
      onInputChange={handleInputChange}
      options={visibleOptions}
      isLoading={isLoading}
      menuIsOpen={
        inputValue.trim().length === 0 && recentOptions.length === 0
          ? false
          : undefined
      }
      placeholder={placeholder}
      aria-label={placeholder}
      filterOption={() => true}
      formatOptionLabel={(opt) => formatDisplayName(opt.label)}
      getOptionValue={(opt) =>
        `${opt.isRecent ? "r:" : "s:"}${getOptionKey(opt)}:${opt.location.lat.toFixed(5)},${opt.location.lng.toFixed(5)}`
      }
      components={customComponents}
      noOptionsMessage={({ inputValue: q }) =>
        q.trim() ? t("route-search-no-result") : null
      }
      onChange={(newVal) => onChange(stripOption(newVal ?? null))}
      classNamePrefix="react-select"
      menuPortalTarget={typeof document !== "undefined" ? document.body : null}
      styles={selectStyles}
    />
  );
};

interface Suggestion {
  address: { zh: string; en: string };
  name: { zh: string; en: string };
  lat: number;
  lng: number;
}

interface GeoAddrData {
  x: number;
  y: number;
  addressZH: string;
  addressEN: string;
  nameZH: string;
  nameEN: string;
}

const loadAddressFromGeodata = async (
  addr: string,
  options: RequestInit
): Promise<Suggestion[]> => {
  if (!addr || !navigator.onLine) return [];

  // use www.map.gov.hk api, potentially add als.ogcio.gov.hk api
  const res = await fetch(
    `https://www.map.gov.hk/gs/api/v1.0.0/locationSearch?q=${encodeURIComponent(
      addr
    )}`,
    options
  );
  if (!res.ok) return [];
  const suggestions: GeoAddrData[] = await res.json();
  if (!Array.isArray(suggestions)) return [];

  return suggestions.map((sug) => {
    const [lng, lat] = proj4(
      // from EPSG:2326 to EPSG:4326
      "+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 +ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.24365,-1.15883,-1.09425 +units=m +no_defs",
      "+proj=longlat +ellps=WGS84 +datum=WGS84 +no_defs",
      [sug.x, sug.y]
    );
    return {
      address: { zh: sug.addressZH, en: sug.addressEN },
      name: { zh: sug.nameZH, en: sug.nameEN },
      lat,
      lng,
    };
  });
};

export default AddressInput;

const AddressSelect = styled(Select<AddressOption>)({
  width: "100%",
});
