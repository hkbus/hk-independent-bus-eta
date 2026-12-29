import {
  FormEvent,
  ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  Box,
  Button,
  SxProps,
  TextField,
  Theme,
  Typography,
  List,
  ListItem,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import {
  Check as CheckIcon,
  FileOpen as FileOpenIcon,
  Image as ImageIcon,
  LockOpen as LockOpenIcon,
  QrCodeScanner as QrCodeScannerIcon,
} from "@mui/icons-material";
import QrScanner from "qr-scanner";
import AppContext from "../context/AppContext";
import { DEFAULT_SEARCH_RANGE } from "../utils";
import CollectionContext from "../CollectionContext";
import PasswordField from "../components/settings/PasswordField";
import QrScanDialog from "../components/settings/QrScanDialog";
import {
  ImportData,
  MIN_PASSWORD_LENGTH,
  decodeLegacy,
  decryptExport,
  extractPayload,
  isEncryptedPayload,
} from "../dataTransfer";

const MAX_BACKUP_SIZE = 5 * 1024 * 1024;

const parseLegacy = (payload: string): ImportData | null => {
  if (payload === "" || isEncryptedPayload(payload)) return null;
  try {
    return decodeLegacy(payload);
  } catch (e) {
    return null;
  }
};

const DataImport = () => {
  const { data } = useParams();
  const { t } = useTranslation();
  const { importAppState } = useContext(AppContext);
  const { importCollectionState } = useContext(CollectionContext);
  const navigate = useNavigate();
  const [input, setInput] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [isUnlocking, setIsUnlocking] = useState<boolean>(false);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [unlocked, setUnlocked] = useState<{
    payload: string;
    obj: ImportData;
  } | null>(null);

  const payload = useMemo(() => extractPayload(data ?? input), [data, input]);
  const isEncrypted = isEncryptedPayload(payload);
  const legacyObj = useMemo(() => parseLegacy(payload), [payload]);
  const obj = isEncrypted
    ? unlocked?.payload === payload
      ? unlocked.obj
      : null
    : legacyObj;
  const isInvalid = payload !== "" && !isEncrypted && !legacyObj;

  // increases on every new input, so that an outdated async result is ignored
  const inputId = useRef<number>(0);

  const load = useCallback((text: string) => {
    inputId.current += 1;
    setInput(text);
    setPassword("");
    setUnlocked(null);
    setError("");
  }, []);

  const loadBackup = async (file: File) => {
    load("");
    const id = inputId.current;
    try {
      if (file.size > MAX_BACKUP_SIZE) throw new Error("File is too large");
      const text = extractPayload(await file.text());
      if (!isEncryptedPayload(text) && !parseLegacy(text)) {
        throw new Error("Invalid backup file");
      }
      if (id === inputId.current) load(text);
    } catch (e) {
      console.error(e);
      if (id !== inputId.current) return;
      setError("無效的匯出資料");
    }
  };

  const loadQrImage = async (file: File) => {
    load("");
    const id = inputId.current;
    try {
      const { data } = await QrScanner.scanImage(file, {
        returnDetailedScanResult: true,
      });
      if (id === inputId.current) load(data);
    } catch (e) {
      console.error(e);
      if (id !== inputId.current) return;
      setError("圖片中找不到二維碼");
    }
  };

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    if (isUnlocking) return;
    const id = inputId.current;
    setIsUnlocking(true);
    setError("");
    try {
      setUnlocked({ payload, obj: await decryptExport(payload, password) });
    } catch (e) {
      console.error(e);
      if (id === inputId.current) setError("密碼錯誤或資料已損壞");
    }
    setIsUnlocking(false);
  };

  const totalEtas = useMemo(
    () =>
      (obj?.savedEtas.length ?? 0) +
      (obj?.collections.reduce(
        (acc, collection) => acc + collection.list.length,
        0
      ) ?? 0),
    [obj]
  );

  const confirm = useCallback(() => {
    if (!obj) return;
    importCollectionState({
      savedStops: obj.savedStops ?? [],
      savedEtas: obj.savedEtas ?? [],
      collections: obj.collections ?? [],
      collectionDrawerRoute: null,
      collectionIdx: null,
    });
    importAppState({
      geoPermission: null,
      compassPermission: "default",
      manualGeolocation: null,
      searchRoute: "",
      selectedRoute: "1-1-CHUK-YUEN-ESTATE-STAR-FERRY",
      routeSearchHistory: obj.routeSearchHistory ?? [],
      isRouteFilter: obj.isRouteFilter ?? true,
      busSortOrder: obj.busSortOrder ?? "KMB first",
      numPadOrder: obj.numPadOrder ?? "123456789c0b",
      etaFormat: obj.etaFormat ?? "diff",
      _colorMode: obj._colorMode ?? "system",
      energyMode: obj.energyMode ?? false,
      platformMode: obj.platformMode ?? false,
      vibrateDuration: obj.vibrateDuration ?? 1,
      isVisible: true,
      analytics: obj.analytics ?? true,
      refreshInterval: obj.refreshInterval ?? 30,
      annotateScheduled: obj.annotateScheduled ?? true,
      isRecentSearchShown: obj.isRecentSearchShown ?? true,
      fontSize: obj.fontSize ?? 16,
      searchRange: obj.searchRange ?? DEFAULT_SEARCH_RANGE,
      isSearching: obj.isSearching ?? false,
    });

    navigate("/");
  }, [obj, importAppState, importCollectionState, navigate]);

  return (
    <Box sx={rootSx}>
      <Typography variant="h6" sx={{ textAlign: "center" }}>
        {t("資料匯入")}
      </Typography>
      {!data && (
        <>
          <TextField
            variant="outlined"
            value={input}
            onChange={({ target: { value } }) => load(value)}
            fullWidth
            spellCheck={false}
            label={t("匯出網址或文字")}
          />
          <Button
            startIcon={<QrCodeScannerIcon />}
            variant="outlined"
            onClick={() => {
              load("");
              setIsScanning(true);
            }}
            sx={buttonSx}
          >
            {t("掃描二維碼")}
          </Button>
          <FileButton
            icon={<ImageIcon />}
            label={t("選擇二維碼圖片")}
            accept="image/*"
            onSelect={loadQrImage}
          />
          <FileButton
            icon={<FileOpenIcon />}
            label={t("選擇備份檔案")}
            accept=".txt,text/plain"
            onSelect={loadBackup}
          />
          <QrScanDialog
            open={isScanning}
            onClose={() => setIsScanning(false)}
            onScan={(text) => {
              setIsScanning(false);
              load(text);
            }}
          />
        </>
      )}

      {isEncrypted && !obj && (
        <Box component="form" onSubmit={unlock} sx={formSx}>
          <Typography>{t("此匯出資料已加密，請輸入密碼。")}</Typography>
          <PasswordField
            label={t("密碼")}
            value={password}
            onChange={({ target: { value } }) => setPassword(value)}
            autoComplete="off"
          />
          <Button
            type="submit"
            startIcon={<LockOpenIcon />}
            variant="outlined"
            disabled={password.length < MIN_PASSWORD_LENGTH || isUnlocking}
            sx={buttonSx}
          >
            {t(isUnlocking ? "解鎖中⋯⋯" : "解鎖")}
          </Button>
        </Box>
      )}

      {(error || isInvalid) && (
        <Alert severity="error">{t(error || "無效的匯出資料")}</Alert>
      )}

      {obj && (
        <Box sx={{ pl: 1 }}>
          <Typography variant="h6">{t("資料匯入概括")}</Typography>
          <List
            disablePadding
            dense={true}
            sx={{ listStyleType: "disc", pl: 4 }}
          >
            {obj.savedStops.length > 0 && (
              <ListItem sx={{ display: "list-item" }}>
                {obj.savedStops.length +
                  t("個已收藏車站", { count: obj.savedStops.length })}
              </ListItem>
            )}
            {totalEtas > 0 && (
              <ListItem sx={{ display: "list-item" }}>
                {totalEtas + t("個到站預報", { count: totalEtas })}
              </ListItem>
            )}
            <ListItem sx={{ display: "list-item" }}>{t("個性化設定")}</ListItem>
          </List>
        </Box>
      )}

      <Button
        startIcon={<CheckIcon />}
        variant="outlined"
        disabled={!obj}
        onClick={confirm}
        sx={buttonSx}
      >
        {t("確定")}
      </Button>
    </Box>
  );
};

export default DataImport;

interface FileButtonProps {
  icon: ReactNode;
  label: string;
  accept: string;
  onSelect: (file: File) => void;
}

const FileButton = ({ icon, label, accept, onSelect }: FileButtonProps) => {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <Button
        startIcon={icon}
        variant="outlined"
        onClick={() => inputRef.current?.click()}
        sx={buttonSx}
      >
        {label}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={({ target }) => {
          const file = target.files?.[0];
          // allow choosing the same file again
          target.value = "";
          if (file) onSelect(file);
        }}
      />
    </>
  );
};

const rootSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-start",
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
