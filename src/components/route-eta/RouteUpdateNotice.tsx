import { ButtonBase, SxProps, Theme, Typography } from "@mui/material";
import { useContext, useEffect, useState } from "react";
import DbContext from "../../context/DbContext";
import { fetchRouteUpdatedAt, RouteListEntry } from "hk-bus-eta";
import { useTranslation } from "react-i18next";

interface RouteUpdateNoticeProps {
  route: RouteListEntry;
}

const RouteUpdateNotice = ({ route }: RouteUpdateNoticeProps) => {
  const [show, setShow] = useState<boolean>(false);
  const {
    db: { dbWriteTime },
    renewDb,
  } = useContext(DbContext);
  const { t } = useTranslation();

  useEffect(() => {
    fetchRouteUpdatedAt(route).then((updatedAt) =>
      setShow(updatedAt > dbWriteTime)
    );
  }, [route, dbWriteTime]);

  if (!show) {
    return null;
  }

  return (
    <ButtonBase sx={rootSx} onClick={renewDb}>
      <Typography component="span">⁉️ {t("db-renew-text")}</Typography>
    </ButtonBase>
  );
};

export default RouteUpdateNotice;

const rootSx: SxProps<Theme> = {
  display: "flex",
  justifyContent: "center",
  flex: 1,
  width: "100%",
  p: 2,
  my: 1,
  borderStyle: "solid",
  borderWidth: 1,
  borderRadius: (theme) => theme.shape.borderRadius / 2,
  cursor: "pointer",
};
