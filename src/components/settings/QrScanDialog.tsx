import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import QrScanner from "qr-scanner";

interface QrScanDialogProps {
  open: boolean;
  onClose: () => void;
  onScan: (text: string) => void;
}

const QrScanDialog = ({ open, onClose, onScan }: QrScanDialogProps) => {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t("掃描二維碼")}</DialogTitle>
      <DialogContent>
        <QrCamera onScan={onScan} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit">
          {t("停止掃描")}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

/** The camera is on as long as this component is mounted */
const QrCamera = ({ onScan }: Pick<QrScanDialogProps, "onScan">) => {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const onScanRef = useRef(onScan);
  const [isFailed, setIsFailed] = useState<boolean>(false);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    if (!videoRef.current) return;
    let isActive = true;
    const scanner = new QrScanner(
      videoRef.current,
      ({ data }) => {
        if (!isActive || !data) return;
        isActive = false;
        scanner.stop();
        onScanRef.current(data);
      },
      {
        preferredCamera: "environment",
        returnDetailedScanResult: true,
        // no code in the current frame is not an error
        onDecodeError: () => {},
        calculateScanRegion,
      }
    );
    scanner.start().catch((e) => {
      console.error("cannot start camera", e);
      if (isActive) setIsFailed(true);
    });
    return () => {
      isActive = false;
      scanner.destroy();
    };
  }, []);

  return (
    <>
      {isFailed && (
        <Alert severity="error">
          {t("無法使用相機，請檢查相機權限，或改用「選擇二維碼圖片」。")}
        </Alert>
      )}
      <Box
        component="video"
        ref={videoRef}
        muted
        playsInline
        sx={{
          display: isFailed ? "none" : "block",
          width: "100%",
          aspectRatio: "1",
          objectFit: "cover",
          backgroundColor: "#000",
        }}
      />
    </>
  );
};

export default QrScanDialog;

/**
 * Scan the visible centre square. The default 400px canvas is too coarse for
 * dense QR codes.
 */
const calculateScanRegion = ({ videoWidth, videoHeight }: HTMLVideoElement) => {
  const size = Math.min(videoWidth, videoHeight);
  const downScaledSize = Math.min(size, 1200);
  return {
    x: Math.round((videoWidth - size) / 2),
    y: Math.round((videoHeight - size) / 2),
    width: size,
    height: size,
    downScaledWidth: downScaledSize,
    downScaledHeight: downScaledSize,
  };
};
