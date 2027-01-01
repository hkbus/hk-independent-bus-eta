import { Box } from "@mui/material";
import { Accessible as AccessibleIcon } from "@mui/icons-material";
import useLanguage from "../../hooks/useTranslation";
import type { MtrExitInfo } from "./mtrExits";

const MtrExitBadge = ({ exit }: { exit: MtrExitInfo }) => {
  const language = useLanguage();

  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.35,
        px: 0.65,
        py: 0.15,
        borderRadius: "4px",
        backgroundColor: "#facc15",
        color: "#111827",
        border: "1px solid #111827",
        fontSize: "0.7rem",
        fontWeight: 700,
        lineHeight: 1.2,
        whiteSpace: "nowrap",
        verticalAlign: "middle",
        flexShrink: 0,
      }}
    >
      <span>
        {language === "zh" ? `${exit.exit} 出口` : `Exit ${exit.exit}`}
      </span>
      {exit.barrierFree && (
        <AccessibleIcon sx={{ fontSize: 12, color: "#111827" }} />
      )}
    </Box>
  );
};

export default MtrExitBadge;
