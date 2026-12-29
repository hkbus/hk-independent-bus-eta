import { Box, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";

const SearchIntro = () => {
  const { t } = useTranslation();
  return (
    <Box sx={{ px: 2.5, py: 2.5 }}>
      <Typography variant="subtitle1" fontWeight={700} gutterBottom>
        {t("Route Search header")}
      </Typography>
      <Typography variant="body2" color="text.secondary" gutterBottom>
        {t("Route Search description")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        1. {t("Route Search caption 1")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        2. {t("Route Search caption 2")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        3. {t("Route Search caption 3")}
      </Typography>
    </Box>
  );
};

export default SearchIntro;
