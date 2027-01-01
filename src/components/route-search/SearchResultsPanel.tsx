import { useContext } from "react";
import {
  Box,
  ButtonBase,
  CircularProgress,
  LinearProgress,
  Link,
  SxProps,
  Theme,
  Typography,
} from "@mui/material";
import {
  OpenInNew as OpenInNewIcon,
  WifiOff as WifiOffIcon,
} from "@mui/icons-material";
import type { Location } from "hk-bus-eta";
import { useTranslation } from "react-i18next";
import SearchContext from "../../SearchContext";
import AppContext from "../../context/AppContext";
import useLanguage from "../../hooks/useTranslation";
import EstimatedTimesBanner from "./EstimatedTimesBanner";
import SearchIntro from "./SearchIntro";
import SearchResultList, { BusEtaProbe } from "./SearchResultList";
import { scrollAreaSx } from "./searchLayoutSx";
import { DEFAULT_ENABLED_MODES } from "./types";
import type { EtaTracker } from "./useEtaTracker";
import type { RankedResults } from "./useRankedResults";
import { getHoverSurface, getSubtleSurface } from "./surfaceTheme";

interface SearchResultsPanelProps {
  /** Live ETA polling pauses while the detail covers the list. */
  isActive: boolean;
  ranked: RankedResults;
  etaTracker: EtaTracker;
  resultsReady: boolean;
  etasStillLoadingAfterReveal: boolean;
  etaWaitTimedOut: boolean;
  isOnline: boolean;
  isLiveDepartWindow: boolean;
  nowTick: number;
  leaveDate: Date;
  startLocation: Location;
  endLocation: Location | null;
  selectedItineraryId?: string;
  onSelect: (id: string) => void;
}

const SearchResultsPanel = ({
  isActive,
  ranked: {
    activeResults,
    groupedResults,
    visibleGroups,
    expectedEtaKeys,
    showMore,
    getItineraryDepartMs,
  },
  etaTracker,
  resultsReady,
  etasStillLoadingAfterReveal,
  etaWaitTimedOut,
  isOnline,
  isLiveDepartWindow,
  nowTick,
  leaveDate,
  startLocation,
  endLocation,
  selectedItineraryId,
  onSelect,
}: SearchResultsPanelProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const { openUrl } = useContext(AppContext);
  const { locations, enabledModes, leaveTime, status, results, setState } =
    useContext(SearchContext);

  const isSearching = status === "searching";
  const allModesOn = Object.values(enabledModes).every(Boolean);
  const hiddenCount = groupedResults.length - visibleGroups.length;
  const googleFallbackUrl = endLocation
    ? `https://www.google.com/maps/dir/?api=1&origin=${startLocation.lat},${startLocation.lng}&destination=${endLocation.lat},${endLocation.lng}&travelmode=transit`
    : "";
  const appleFallbackUrl = endLocation
    ? `https://maps.apple.com/?saddr=${startLocation.lat},${startLocation.lng}&daddr=${endLocation.lat},${endLocation.lng}&dirflg=r`
    : "";

  return (
    <>
      {isActive &&
        expectedEtaKeys.map(({ key, isMtr }) => (
          <BusEtaProbe
            key={key}
            routeKey={key}
            disabled={false}
            isLiveWindow={isLiveDepartWindow}
            isMtr={isMtr}
            onResult={etaTracker.handleEtaResult}
            onUnavailable={etaTracker.handleUnavailableRoute}
            onAvailabilityChange={etaTracker.handleEtaAvailabilityChange}
            onSettled={etaTracker.handleEtaSettled}
            onFirstEtaChange={etaTracker.handleFirstEtaChange}
          />
        ))}
      {(isSearching || etasStillLoadingAfterReveal) && (
        <Box sx={{ flexShrink: 0 }}>
          <LinearProgress sx={{ height: 2 }} />
          {isSearching && results.length > 0 && (
            <Typography sx={progressHintSx}>{t("正在搜尋轉乘路線")}</Typography>
          )}
        </Box>
      )}

      {!isOnline && locations.end && (
        <Box sx={offlineBannerSx}>
          <WifiOffIcon sx={{ fontSize: 15 }} />
          <span>{t("離線 — 依距離排序（暫停即時預報）")}</span>
        </Box>
      )}

      <Box sx={scrollAreaSx}>
        {!locations.end ? (
          <SearchIntro />
        ) : (
          <>
            {!resultsReady && (
              <Box
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 1.5,
                  py: 6,
                  px: 2,
                  color: "text.secondary",
                }}
              >
                <CircularProgress size={26} />
                <Typography sx={{ fontSize: "0.85rem" }}>
                  {t("正在載入路線及即時預報")}
                </Typography>
              </Box>
            )}
            {status === "done" && activeResults.length === 0 && resultsReady ? (
              <Box sx={emptySx}>
                <Typography sx={{ fontSize: "0.95rem", fontWeight: 600 }}>
                  {t("找不到符合條件的路線")}
                </Typography>
                <Typography
                  sx={{ fontSize: "0.8rem", color: "text.secondary" }}
                >
                  {t(
                    "可以嘗試更改出發時間、開啟更多交通工具，或改用外部地圖。"
                  )}
                </Typography>
                <Box
                  sx={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "center",
                    gap: 1,
                    pt: 0.5,
                  }}
                >
                  {!allModesOn && (
                    <ButtonBase
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          enabledModes: { ...DEFAULT_ENABLED_MODES },
                        }))
                      }
                      sx={relaxBtnSx}
                    >
                      {t("交通工具")}：{t("all")}
                    </ButtonBase>
                  )}
                </Box>
                <Box
                  sx={{
                    display: "flex",
                    justifyContent: "center",
                    gap: 2,
                    pt: 0.5,
                  }}
                >
                  <Link
                    component="button"
                    type="button"
                    underline="none"
                    onClick={() => openUrl(googleFallbackUrl)}
                    sx={externalLinkSx}
                  >
                    Google Maps
                    <OpenInNewIcon sx={{ fontSize: 13 }} />
                  </Link>
                  <Link
                    component="button"
                    type="button"
                    underline="none"
                    onClick={() => openUrl(appleFallbackUrl)}
                    sx={externalLinkSx}
                  >
                    Apple Maps
                    <OpenInNewIcon sx={{ fontSize: 13 }} />
                  </Link>
                </Box>
              </Box>
            ) : (
              status === "done" &&
              groupedResults.length > 0 && (
                <Box sx={resultsReady ? undefined : { display: "none" }}>
                  {(!isOnline ||
                    (!isLiveDepartWindow &&
                      !Object.values(etaTracker.rawEtaResults).some(
                        (r) => r.allFutureMs.length > 0
                      ))) && <EstimatedTimesBanner groups={groupedResults} />}
                  {visibleGroups.map((group) => (
                    <SearchResultList
                      key={group.key}
                      itinerary={group.primary}
                      group={group.items}
                      legOptions={group.legOptions}
                      selected={group.items.some(
                        (it) => it.id === selectedItineraryId
                      )}
                      isActive={true}
                      fetchLiveEta={true}
                      baseTimestamp={getItineraryDepartMs(group.primary)}
                      targetArriveMs={
                        leaveTime.mode === "arrive"
                          ? leaveDate.getTime()
                          : undefined
                      }
                      leaveTimeMode={leaveTime.mode}
                      onSelect={onSelect}
                      rawEtaResults={etaTracker.rawEtaResults}
                      rawScheduleEtaResults={etaTracker.rawScheduleEtaResults}
                      etaTimedOut={etaWaitTimedOut}
                      liveNowMs={nowTick}
                      onEffectiveDurationChange={
                        etaTracker.handleEffectiveDurationChange
                      }
                      onMissedConnectionChange={
                        etaTracker.handleMissedConnectionChange
                      }
                    />
                  ))}
                  {hiddenCount > 0 && (
                    <Box
                      sx={{
                        display: "flex",
                        justifyContent: "center",
                        py: 1.5,
                        px: 2,
                      }}
                    >
                      <ButtonBase
                        onClick={showMore}
                        sx={{
                          width: "100%",
                          py: 1.1,
                          borderRadius: 2,
                          fontSize: "0.85rem",
                          fontWeight: 600,
                          color: "text.primary",
                          border: (theme) =>
                            `1px solid ${theme.palette.divider}`,
                          backgroundColor: (theme) =>
                            theme.palette.mode === "dark"
                              ? "rgba(255,255,255,0.04)"
                              : "rgba(0,0,0,0.02)",
                          "&:hover": {
                            backgroundColor: (theme) =>
                              theme.palette.mode === "dark"
                                ? "rgba(255,255,255,0.08)"
                                : "rgba(0,0,0,0.05)",
                          },
                        }}
                      >
                        {language === "zh"
                          ? `顯示更多路線（餘下 ${hiddenCount} 個）`
                          : `Show more routes (${hiddenCount} more)`}
                      </ButtonBase>
                    </Box>
                  )}
                </Box>
              )
            )}
          </>
        )}
      </Box>
    </>
  );
};

export default SearchResultsPanel;

const relaxBtnSx: SxProps<Theme> = {
  px: 1.75,
  py: 0.75,
  borderRadius: "10px",
  fontSize: "0.8rem",
  fontWeight: 500,
  backgroundColor: getSubtleSurface,
  color: "text.primary",
  "&:hover": {
    backgroundColor: getHoverSurface,
  },
};

const progressHintSx: SxProps<Theme> = {
  px: 2,
  py: 0.75,
  fontSize: "0.75rem",
  color: "text.secondary",
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => t.palette.divider,
};

const offlineBannerSx: SxProps<Theme> = {
  mx: 2,
  my: 1,
  px: 1.5,
  py: 0.75,
  borderRadius: "8px",
  display: "flex",
  alignItems: "center",
  gap: 1,
  fontSize: "0.75rem",
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#3b2f00" : "#fef3c7"),
  color: (t) => (t.palette.mode === "dark" ? "#fde68a" : "#92400e"),
  flexShrink: 0,
};

const emptySx: SxProps<Theme> = {
  px: 3,
  py: 5,
  textAlign: "center",
  display: "flex",
  flexDirection: "column",
  gap: 1.25,
};

const externalLinkSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  gap: "3px",
  fontSize: "0.8rem",
  fontWeight: 600,
  color: (t) => t.palette.warning.main,
  cursor: "pointer",
};
