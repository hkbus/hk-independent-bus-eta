import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import debounce from "lodash.debounce";
import AsyncSelect from "react-select/async";
import type { StylesConfig } from "react-select";
import { styled, useTheme } from "@mui/material/styles";
import proj4 from "proj4";
import { Location, StopList } from "hk-bus-eta";
import useLanguage from "../../hooks/useTranslation";

export interface Address {
  label: string;
  location: Location;
  isCurrentLocation?: boolean;
}

interface AddressInputProps {
  placeholder?: string;
  onChange: (newValue: Address | null) => void;
  stopList: StopList;
  value: Address | null;
}

const AddressInput = ({
  placeholder = "",
  onChange,
  stopList,
  value,
}: AddressInputProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const abortController = useRef<AbortController | null>(null);

  const loadAddress = useRef(
    debounce((addr: string, callback: (options: Address[]) => void) => {
      const trimmed = addr.trim();
      if (!trimmed) {
        callback([]);
        return;
      }

      const lower = trimmed.toLowerCase();
      const stopAddresses: Address[] = Object.values(stopList)
        .filter(
          (stop) =>
            stop.name.zh.includes(trimmed) ||
            stop.name.en.toLowerCase().includes(lower)
        )
        .map((stop) => ({
          label: `${stop.name[language]} - ${t("車站")}`,
          location: stop.location,
        }))
        .slice(0, 10);

      if (abortController.current) {
        abortController.current.abort();
      }
      const controller = new AbortController();
      abortController.current = controller;

      loadAddressFromGeodata(trimmed, {
        signal: controller.signal,
      })
        .then((suggestions) => {
          if (controller.signal.aborted) return;
          callback(
            stopAddresses.concat(
              suggestions.map(({ name, address, lat, lng }) => ({
                label: [name[language], address[language]]
                  .filter((e) => e)
                  .join(" - "),
                location: { lat, lng },
              }))
            )
          );
        })
        .catch(() => {
          // Gracefully keep local stop matches when offline or aborted
          if (!controller.signal.aborted) {
            callback(stopAddresses);
          }
        });
    }, 200)
  ).current;

  // Apply menu/option colors via react-select `styles` so they follow the theme
  // even when rendered inside the document.body portal (outside styled wrapper).
  const selectStyles = useMemo<StylesConfig<Address, false>>(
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
        padding: "10px 12px",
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
    <AddressAsyncSelect
      isClearable
      value={value}
      loadOptions={loadAddress}
      placeholder={placeholder}
      aria-label={placeholder}
      noOptionsMessage={({ inputValue }) =>
        inputValue ? t("route-search-no-result") : null
      }
      onChange={(newVal) => onChange(newVal ?? null)}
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

const AddressAsyncSelect = styled(AsyncSelect<Address>)({
  width: "100%",
});
