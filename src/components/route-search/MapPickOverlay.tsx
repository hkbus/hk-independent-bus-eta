import {
  Box,
  Button,
  CircularProgress,
  Paper,
  Typography,
} from "@mui/material";
import { Place as PlaceIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import type { MapPick } from "./useMapPick";
import { getElevatedBg, getPrimaryButtonColors } from "./surfaceTheme";

const MapPickOverlay = ({
  mapPick: {
    mapPickTarget,
    mapPickCenter,
    mapPickResolved,
    mapPickLoading,
    handleConfirmMapPick,
    handleCancelMapPick,
  },
}: {
  mapPick: MapPick;
}) => {
  const { t } = useTranslation();

  return (
    <>
      <Box
        aria-hidden="true"
        sx={{
          position: "absolute",
          top: "calc(50% - 68px)",
          left: "50%",
          transform: "translate(-50%, -100%)",
          pointerEvents: "none",
          zIndex: 9,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <PlaceIcon
          sx={{
            fontSize: 44,
            color:
              mapPickTarget === "start" || mapPickTarget === "home"
                ? "#1a73e8"
                : "#ea4335",
            filter: "drop-shadow(0 3px 5px rgba(0,0,0,0.35))",
          }}
        />
        <Box
          sx={{
            width: 10,
            height: 4,
            borderRadius: "50%",
            backgroundColor: "rgba(0,0,0,0.35)",
            mt: "-4px",
          }}
        />
      </Box>
      <Paper
        elevation={6}
        sx={{
          position: "absolute",
          left: 12,
          right: 12,
          bottom: 12,
          zIndex: 10,
          borderRadius: "14px",
          p: 1.75,
          backgroundColor: getElevatedBg,
          backgroundImage: "none",
          border: (theme) => `1px solid ${theme.palette.divider}`,
        }}
      >
        <Typography
          sx={{
            fontSize: "0.75rem",
            fontWeight: 700,
            color: "text.secondary",
            mb: 0.5,
          }}
        >
          {t(
            mapPickTarget === "start"
              ? "選擇起點"
              : mapPickTarget === "end"
                ? "選擇目的地"
                : mapPickTarget === "home"
                  ? "設定住家位置"
                  : "設定公司位置"
          )}
        </Typography>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 1,
            minHeight: 36,
            mb: 1.25,
          }}
        >
          {mapPickLoading ? (
            <>
              <CircularProgress size={16} thickness={5} />
              <Typography sx={{ fontSize: "0.85rem", color: "text.secondary" }}>
                {t("正在查詢地址")}
              </Typography>
            </>
          ) : (
            <Box sx={{ minWidth: 0 }}>
              <Typography
                sx={{
                  fontSize: "0.95rem",
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {mapPickResolved?.title ?? t("拖曳地圖以定位")}
              </Typography>
              {mapPickResolved?.subtitle && (
                <Typography
                  sx={{
                    fontSize: "0.78rem",
                    color: "text.secondary",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {mapPickResolved.subtitle}
                </Typography>
              )}
            </Box>
          )}
        </Box>
        <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end" }}>
          <Button
            size="small"
            variant="outlined"
            onClick={handleCancelMapPick}
            sx={{
              textTransform: "none",
              borderRadius: "8px",
              color: "text.primary",
              borderColor: (theme) => theme.palette.divider,
            }}
          >
            {t("取消")}
          </Button>
          <Button
            size="small"
            variant="contained"
            disabled={!mapPickCenter}
            onClick={handleConfirmMapPick}
            sx={(theme) => {
              const c = getPrimaryButtonColors(theme);
              return {
                textTransform: "none",
                borderRadius: "8px",
                fontWeight: 700,
                backgroundColor: c.bg,
                color: c.fg,
                "&:hover": { backgroundColor: c.hoverBg },
              };
            }}
          >
            {t("確定")}
          </Button>
        </Box>
      </Paper>
    </>
  );
};

export default MapPickOverlay;
