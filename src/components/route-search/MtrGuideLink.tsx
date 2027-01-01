import { useContext } from "react";
import { Box, Link } from "@mui/material";
import { OpenInNew as OpenInNewIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import AppContext from "../../context/AppContext";
import DbContext from "../../context/DbContext";
import useLanguage from "../../hooks/useTranslation";
import { getMtrJourneyPlannerUrl } from "./mtrStationIds";
import { compareLinkSx } from "./timelineSx";

interface MtrGuideLinkProps {
  route: string;
  onStopId: string;
  offStopId: string;
  /** Used when the stop itself has no name. */
  onName: string;
  offName: string;
}

const MtrGuideLink = ({
  route,
  onStopId,
  offStopId,
  onName,
  offName,
}: MtrGuideLinkProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const { openUrl } = useContext(AppContext);
  const {
    db: { stopList },
  } = useContext(DbContext);

  return (
    <Box sx={{ mt: 0.25 }}>
      <Link
        component="button"
        type="button"
        onClick={() =>
          openUrl(
            getMtrJourneyPlannerUrl(
              route,
              onStopId,
              offStopId,
              stopList[onStopId]?.name[language] ?? onName,
              stopList[offStopId]?.name[language] ?? offName,
              language
            )
          )
        }
        underline="none"
        sx={compareLinkSx}
      >
        {t("查看港鐵尾班車 / 行程指南")}
        <OpenInNewIcon sx={{ fontSize: 12 }} />
      </Link>
    </Box>
  );
};

export default MtrGuideLink;
