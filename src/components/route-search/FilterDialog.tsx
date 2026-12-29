import type { ReactNode } from "react";
import {
  Dialog,
  DialogTitle,
  IconButton,
  List,
  SxProps,
  Theme,
} from "@mui/material";
import { Close as CloseIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";

interface FilterDialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /** ListItemButton options. */
  children: ReactNode;
}

const FilterDialog = ({
  open,
  title,
  onClose,
  children,
}: FilterDialogProps) => {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={titleSx}>
        {title}
        <IconButton aria-label={t("關閉視窗")} onClick={onClose} edge="end">
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <List>{children}</List>
    </Dialog>
  );
};

export default FilterDialog;

const titleSx: SxProps<Theme> = {
  backgroundColor: (theme) => theme.palette.background.default,
  color: (theme) => theme.palette.primary.main,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
};
