import { useContext } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  SxProps,
  Theme,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import SearchContext from "../../SearchContext";
import AppContext from "../../context/AppContext";
import DbContext from "../../context/DbContext";
import AddressInput from "./AddressInput";

interface SavedPlaceDialogProps {
  slot: "home" | "work" | null;
  mtrStopIds: Set<string>;
  onClose: () => void;
  onPickOnMap: (slot: "home" | "work") => void;
}

const SavedPlaceDialog = ({
  slot,
  mtrStopIds,
  onClose,
  onPickOnMap,
}: SavedPlaceDialogProps) => {
  const { t } = useTranslation();
  const {
    db: { stopList },
  } = useContext(DbContext);
  const { geolocation, geoPermission, energyMode } = useContext(AppContext);
  const { recentLocations, savedPlaces, setSavedPlace } =
    useContext(SearchContext);

  return (
    <Dialog
      open={Boolean(slot)}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      disableEnforceFocus
    >
      <DialogTitle sx={titleSx}>
        {t(slot === "home" ? "設定住家位置" : "設定公司位置")}
      </DialogTitle>
      <DialogContent sx={{ overflow: "visible", mt: 2 }}>
        {slot && (
          <AddressInput
            value={savedPlaces[slot]}
            placeholder={t(slot === "home" ? "住家" : "公司")}
            onChange={(addr) => {
              if (addr) {
                setSavedPlace(slot, addr);
                onClose();
              } else {
                setSavedPlace(slot, null);
              }
            }}
            stopList={stopList}
            recentLocations={recentLocations}
            starredPlaces={savedPlaces.starred}
            onPickOnMap={
              energyMode
                ? undefined
                : () => {
                    onClose();
                    onPickOnMap(slot);
                  }
            }
            userLocation={geolocation.current}
            hasGeoFix={geoPermission === "granted"}
            hideCurrentLocation
            mtrStopIds={mtrStopIds}
          />
        )}
      </DialogContent>
      <DialogActions sx={{ px: 2.5, pb: 2 }}>
        {slot && savedPlaces[slot] && (
          <Button
            size="small"
            color="error"
            onClick={() => {
              setSavedPlace(slot, null);
              onClose();
            }}
            sx={{ mr: "auto", textTransform: "none" }}
          >
            {t("移除已儲存地點")}
          </Button>
        )}
        <Button
          size="small"
          onClick={onClose}
          sx={{ textTransform: "none", color: "text.secondary" }}
        >
          {t("取消")}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default SavedPlaceDialog;

const titleSx: SxProps<Theme> = {
  backgroundColor: (theme) => theme.palette.background.default,
  color: (theme) => theme.palette.primary.main,
};
