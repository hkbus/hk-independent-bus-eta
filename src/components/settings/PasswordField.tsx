import { useState } from "react";
import {
  IconButton,
  InputAdornment,
  TextField,
  TextFieldProps,
} from "@mui/material";
import {
  Visibility as VisibilityIcon,
  VisibilityOff as VisibilityOffIcon,
} from "@mui/icons-material";
import { useTranslation } from "react-i18next";

const PasswordField = (props: TextFieldProps) => {
  const { t } = useTranslation();
  const [isShown, setIsShown] = useState<boolean>(false);

  return (
    <TextField
      variant="outlined"
      fullWidth
      {...props}
      type={isShown ? "text" : "password"}
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton
              aria-label={t(isShown ? "隱藏密碼" : "顯示密碼")}
              onClick={() => setIsShown((prev) => !prev)}
              edge="end"
            >
              {isShown ? <VisibilityOffIcon /> : <VisibilityIcon />}
            </IconButton>
          </InputAdornment>
        ),
      }}
    />
  );
};

export default PasswordField;
