import { useContext } from "react";
import { Box, SxProps, Theme } from "@mui/material";
import { WarningAmberRounded as WarningIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import DbContext from "../../context/DbContext";
import type { ItineraryGroup } from "./types";

const EstimatedTimesBanner = ({ groups }: { groups: ItineraryGroup[] }) => {
  const { t } = useTranslation();
  const {
    db: { routeList },
  } = useContext(DbContext);

  let anyExactScheduled = false;
  let anyMidScheduled = false;
  let anyUnknown = false;
  for (const g of groups) {
    let tIdx = 0;
    for (const leg of g.primary.legs) {
      if (leg.type !== "transit") continue;
      const alts = g.legOptions[tIdx++];
      const cands = alts && alts.length > 0 ? alts : [leg];
      let legHasExact = false;
      let legHasMid = false;
      for (const c of cands) {
        if (c.co === "mtr") continue;
        const freq = routeList[c.routeId]?.freq;
        if (!freq || Object.keys(freq).length === 0) continue;
        if (c.on === 0) legHasExact = true;
        else legHasMid = true;
      }
      if (legHasExact) anyExactScheduled = true;
      else if (legHasMid) anyMidScheduled = true;
      else anyUnknown = true;
    }
  }
  const bannerText =
    anyUnknown && (anyExactScheduled || anyMidScheduled)
      ? t("暫無即時預報：部分班次按預定／預計時間計算，其餘未計入候車時間")
      : anyUnknown
        ? t("時間為估算值，未有即時預報及未計入候車時間")
        : anyMidScheduled
          ? t("部分班次為預計時間（已按時間表估算候車，非即時預報）")
          : t("以下為預定班次時間（非即時預報）");
  return (
    <Box sx={estimatedListBannerSx}>
      <WarningIcon sx={{ fontSize: 15, flexShrink: 0 }} />
      <span>{bannerText}</span>
    </Box>
  );
};

export default EstimatedTimesBanner;

const estimatedListBannerSx: SxProps<Theme> = {
  mx: 2,
  mt: 1,
  mb: 0.5,
  px: 1.25,
  py: 0.75,
  borderRadius: "8px",
  display: "flex",
  alignItems: "center",
  gap: 0.75,
  fontSize: "0.75rem",
  lineHeight: 1.35,
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#3b2f00" : "#fef3c7"),
  color: (t) => (t.palette.mode === "dark" ? "#fde68a" : "#92400e"),
};
