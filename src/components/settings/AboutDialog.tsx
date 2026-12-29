import { useContext } from "react";
import {
  Avatar,
  Dialog,
  DialogTitle,
  IconButton,
  List,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemText,
  SxProps,
  Theme,
} from "@mui/material";
import {
  Close as CloseIcon,
  DataUsage as DataUsageIcon,
  Fingerprint as FingerprintIcon,
  Gavel as GavelIcon,
  GitHub as GitHubIcon,
  Map as MapIcon,
  SsidChart as SsidChartIcon,
} from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import AppContext from "../../context/AppContext";
import ReactNativeContext from "../../context/ReactNativeContext";
import useLanguage from "../../hooks/useTranslation";
import { vibrate } from "../../utils";

interface AboutDialogProps {
  open: boolean;
  onClose: () => void;
}

const AboutDialog = ({ open, onClose }: AboutDialogProps) => {
  const { vibrateDuration, openUrl } = useContext(AppContext);
  const { debug, toggleDebug } = useContext(ReactNativeContext);
  const { t } = useTranslation();
  const language = useLanguage();

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={titleSx}>
        {t("關於本應用程式")}
        <IconButton aria-label={t("關閉視窗")} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <List sx={listSx}>
        <ListItemButton
          onClick={() => {
            vibrate(vibrateDuration);
            openUrl(
              import.meta.env.VITE_REPO_URL ||
                `https://github.com/hkbus/hk-independent-bus-eta`
            );
          }}
        >
          <ListItemAvatar>
            <Avatar>
              <GitHubIcon />
            </Avatar>
          </ListItemAvatar>
          <ListItemText
            primary={t("Source code")}
            secondary={"GPL-3.0 License"}
          />
        </ListItemButton>
        <ListItemButton
          onClick={() => {
            vibrate(vibrateDuration);
            openUrl(
              "https://datastudio.google.com/embed/reporting/de590428-525e-4865-9d37-a955204b807a/page/psfZC"
            );
          }}
        >
          <ListItemAvatar>
            <Avatar>
              <SsidChartIcon />
            </Avatar>
          </ListItemAvatar>
          <ListItemText
            primary={t("統計數據彙整")}
            secondary={t("整理從 Google 收集的數據")}
          />
        </ListItemButton>
        <ListItemButton
          onClick={() => {
            vibrate(vibrateDuration);
            openUrl(`https://instagram.com/chan_gua`);
          }}
        >
          <ListItemAvatar>
            <Avatar sx={iconSx} src="/img/logo128.png" alt="App Logo"></Avatar>
          </ListItemAvatar>
          <ListItemText primary={t("圖標來源")} secondary={"陳瓜 Chan Gua"} />
        </ListItemButton>
        <ListItemButton
          onClick={() => {
            vibrate(vibrateDuration);
            openUrl(`https://github.com/anscg/hk-pmtiles-generation`);
          }}
        >
          <ListItemAvatar>
            <Avatar>
              <MapIcon />
            </Avatar>
          </ListItemAvatar>
          <ListItemText
            primary={t("地圖資源")}
            secondary={"HK pmtiles Generation by @anscg"}
          />
        </ListItemButton>
        <ListItem onClick={toggleDebug}>
          <ListItemAvatar>
            <Avatar>
              <DataUsageIcon />
            </Avatar>
          </ListItemAvatar>
          <ListItemText
            primary={t("交通資料來源") + ` ${debug === true ? "DEBUG" : ""}`}
            secondary={t("開放數據平台") + "  https://data.gov.hk"}
          />
        </ListItem>
        <ListItemButton
          component={"a"}
          href={`/${language}/privacy`}
          onClick={() => {
            vibrate(vibrateDuration);
          }}
        >
          <ListItemAvatar>
            <Avatar>
              <FingerprintIcon />
            </Avatar>
          </ListItemAvatar>
          <ListItemText primary={t("隱私權聲明")} />
        </ListItemButton>
        <ListItemButton
          component={"a"}
          href={`/${language}/terms`}
          onClick={() => {
            vibrate(vibrateDuration);
          }}
        >
          <ListItemAvatar>
            <Avatar>
              <GavelIcon />
            </Avatar>
          </ListItemAvatar>
          <ListItemText primary={t("條款")} />
        </ListItemButton>
      </List>
    </Dialog>
  );
};

export default AboutDialog;

const titleSx: SxProps<Theme> = {
  backgroundColor: (theme) => theme.palette.background.default,
  color: (theme) => theme.palette.primary.main,
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
};

const listSx: SxProps<Theme> = {
  overflowY: "auto",
  "& .MuiAvatar-colorDefault": {
    color: (theme) =>
      theme.palette.mode === "dark"
        ? theme.palette.background.default
        : "white",
  },
};

const iconSx: SxProps<Theme> = {
  filter: (theme) =>
    theme.palette.mode === "dark" ? "grayscale(100%) brightness(0.5)" : "none",
};
