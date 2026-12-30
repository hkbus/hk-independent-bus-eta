import { FormEvent, useContext, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  SxProps,
  Theme,
  Typography,
  Snackbar,
  Button,
  FormControlLabel,
  Switch,
  TextField,
} from "@mui/material";
import {
  ContentCopy as ContentCopyIcon,
  Lock as LockIcon,
  LockOpen as LockOpenIcon,
  QrCode2 as QrCodeIcon,
  Save as SaveIcon,
  Share as ShareIcon,
} from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import dayjs from "dayjs";
import QRCode from "qrcode";
import AppContext from "../context/AppContext";
import useLanguage from "../hooks/useTranslation";
import CollectionContext from "../CollectionContext";
import PasswordField from "../components/settings/PasswordField";
import {
  MAX_QR_LENGTH,
  MIN_PASSWORD_LENGTH,
  encodeLegacy,
  encryptExport,
  saveFile,
} from "../dataTransfer";

const DataExport = () => {
  const { t } = useTranslation();
  const language = useLanguage();
  const { savedStops, savedEtas, collections } = useContext(CollectionContext);
  const {
    _colorMode,
    energyMode,
    platformMode,
    refreshInterval,
    annotateScheduled,
    vibrateDuration,
    etaFormat,
    numPadOrder,
    isRouteFilter,
    busSortOrder,
    analytics,
    isRecentSearchShown,
  } = useContext(AppContext);

  const exportData = useMemo(
    () => ({
      savedStops,
      savedEtas,
      collections,
      _colorMode,
      energyMode,
      platformMode,
      refreshInterval,
      annotateScheduled,
      vibrateDuration,
      etaFormat,
      numPadOrder,
      isRouteFilter,
      busSortOrder,
      analytics,
      isRecentSearchShown,
    }),
    [
      collections,
      savedEtas,
      savedStops,
      _colorMode,
      energyMode,
      platformMode,
      refreshInterval,
      annotateScheduled,
      vibrateDuration,
      etaFormat,
      numPadOrder,
      isRouteFilter,
      busSortOrder,
      analytics,
      isRecentSearchShown,
    ]
  );

  const [isProtected, setIsProtected] = useState<boolean>(true);
  const [password, setPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isFailed, setIsFailed] = useState<boolean>(false);
  const [result, setResult] = useState<{
    data: typeof exportData;
    // null if it is not encrypted
    password: string | null;
    payload: string;
  } | null>(null);
  const [qrCode, setQrCode] = useState<{ url: string; image: string } | null>(
    null
  );
  const [isCopied, setIsCopied] = useState<boolean>(false);

  const isTooShort = password.length < MIN_PASSWORD_LENGTH;
  const isMatched = password === confirmPassword;
  const isReady = !isProtected || (!isTooShort && isMatched);

  // an outdated result is never shown
  const payload =
    result !== null &&
    result.data === exportData &&
    result.password === (isProtected ? password : null) &&
    isReady
      ? result.payload
      : null;
  const exportUrl =
    payload &&
    `https://${window.location.hostname}${import.meta.env.BASE_URL}${language}/import/${payload}`;
  const isQrAvailable = !!exportUrl && exportUrl.length <= MAX_QR_LENGTH;
  const qrImage = qrCode?.url === exportUrl ? qrCode?.image : undefined;

  useEffect(() => {
    if (!exportUrl || !isQrAvailable) return;
    let isActive = true;
    QRCode.toDataURL(exportUrl, {
      errorCorrectionLevel: "L",
      margin: 4,
      scale: 8,
    })
      .then((image) => {
        if (isActive) setQrCode({ url: exportUrl, image });
      })
      .catch((e) => {
        console.error(e);
        if (isActive) setIsFailed(true);
      });
    return () => {
      isActive = false;
    };
  }, [exportUrl, isQrAvailable]);

  const generate = async (e: FormEvent) => {
    e.preventDefault();
    if (!isReady || isGenerating) return;
    setIsGenerating(true);
    setIsFailed(false);
    try {
      setResult({
        data: exportData,
        password: isProtected ? password : null,
        payload: isProtected
          ? await encryptExport(exportData, password)
          : encodeLegacy(exportData),
      });
    } catch (e) {
      console.error(e);
      setIsFailed(true);
    }
    setIsGenerating(false);
  };

  const fileName = `hkbus-backup-${dayjs().format("YYYY-MM-DD")}`;

  const saveBackup = () => {
    if (!payload) return;
    saveFile(new File([payload], `${fileName}.txt`, { type: "text/plain" }));
  };

  const saveQrCode = async () => {
    if (!qrImage) return;
    const blob = await (await fetch(qrImage)).blob();
    saveFile(new File([blob], `${fileName}.png`, { type: "image/png" }));
  };

  return (
    <Box sx={rootSx}>
      <Typography variant="h6" sx={{ textAlign: "center" }}>
        {t("資料匯出")}
      </Typography>
      <Alert severity="warning">{t("匯出資料私隱提示")}</Alert>
      <Box component="form" onSubmit={generate} sx={formSx}>
        <FormControlLabel
          control={
            <Switch
              checked={isProtected}
              onChange={({ target: { checked } }) => setIsProtected(checked)}
            />
          }
          label={t("以密碼加密")}
          sx={{ ml: 0 }}
        />
        {isProtected ? (
          <>
            <PasswordField
              label={t("密碼")}
              value={password}
              onChange={({ target: { value } }) => setPassword(value)}
              autoComplete="new-password"
              error={password !== "" && isTooShort}
              helperText={t("密碼最少 6 個字元")}
            />
            <PasswordField
              label={t("確認密碼")}
              value={confirmPassword}
              onChange={({ target: { value } }) => setConfirmPassword(value)}
              autoComplete="new-password"
              error={confirmPassword !== "" && !isMatched}
              helperText={
                confirmPassword !== "" && !isMatched
                  ? t("密碼不相符")
                  : undefined
              }
            />
          </>
        ) : (
          <Alert severity="error">{t("未加密匯出提示")}</Alert>
        )}
        <Button
          type="submit"
          startIcon={isProtected ? <LockIcon /> : <LockOpenIcon />}
          variant="outlined"
          disabled={!isReady || isGenerating}
          sx={buttonSx}
        >
          {t(
            isGenerating
              ? "加密中⋯⋯"
              : isProtected
                ? "產生加密匯出資料"
                : "產生未加密匯出資料"
          )}
        </Button>
      </Box>
      {isFailed && <Alert severity="error">{t("無法產生匯出資料")}</Alert>}
      {exportUrl && (
        <>
          {isQrAvailable ? (
            qrImage && (
              <Box
                component="img"
                src={qrImage}
                alt={t("匯出二維碼")}
                sx={qrSx}
              />
            )
          ) : (
            <Alert severity="info">{t("資料過多提示")}</Alert>
          )}
          <Button
            startIcon={<SaveIcon />}
            onClick={saveBackup}
            variant="outlined"
            sx={buttonSx}
          >
            {t("儲存備份檔案")}
          </Button>
          {qrImage && (
            <Button
              startIcon={<QrCodeIcon />}
              onClick={saveQrCode}
              variant="outlined"
              sx={buttonSx}
            >
              {t("儲存二維碼圖片")}
            </Button>
          )}
          <TextField
            variant="outlined"
            label={t("匯出網址")}
            value={exportUrl}
            fullWidth
            spellCheck={false}
            inputProps={{ readOnly: true }}
            onFocus={({ target }) => target.select()}
            sx={{ mt: 1 }}
          />
          <Button
            startIcon={<ContentCopyIcon />}
            onClick={() => {
              navigator.clipboard
                ?.writeText(exportUrl)
                .then(() => setIsCopied(true))
                .catch(console.error);
            }}
            variant="outlined"
            sx={buttonSx}
          >
            {t("複制匯出網址")}
          </Button>
          {!!navigator.share && (
            <Button
              startIcon={<ShareIcon />}
              onClick={() => {
                navigator
                  .share({ title: "Export hkbus.app", url: exportUrl })
                  // cancelled by user
                  .catch(console.log);
              }}
              variant="outlined"
              sx={buttonSx}
            >
              {t("分享匯出網址")}
            </Button>
          )}
        </>
      )}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={isCopied}
        autoHideDuration={1500}
        onClose={() => {
          setIsCopied(false);
        }}
        message={t("已複製到剪貼簿")}
      />
    </Box>
  );
};

export default DataExport;

const rootSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  gap: 1,
  p: 1,
  overflowY: "auto",
  // keep the height of the children, scroll instead
  "& > *": { flexShrink: 0 },
};

const formSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  gap: 1,
  mt: 1,
};

const qrSx: SxProps<Theme> = {
  width: "100%",
  imageRendering: "pixelated",
  backgroundColor: "#fff",
};

const buttonSx: SxProps<Theme> = {
  color: (t) =>
    t.palette.mode === "light"
      ? t.palette.text.primary
      : t.palette.primary.main,
  borderColor: (t) =>
    t.palette.mode === "light"
      ? t.palette.text.primary
      : t.palette.primary.main,
};
