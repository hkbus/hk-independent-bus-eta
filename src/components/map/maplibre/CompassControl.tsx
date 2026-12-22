import { useCallback, useContext } from "react";
import { Box, type SxProps, type Theme } from "@mui/material";
import { Explore as ExploreIcon } from "@mui/icons-material";
import AppContext from "../../../context/AppContext";

type PermissionRequester = {
  requestPermission?: () => Promise<"granted" | "denied">;
};

/**
 * True on iOS/iPadOS WebKit browsers (Safari, standalone PWA, CriOS, FxiOS)
 * that gate Motion & Orientation access behind an explicit user gesture.
 */
export const supportsMotionPermissionRequest = (): boolean =>
  typeof window !== "undefined" &&
  typeof DeviceOrientationEvent !== "undefined" &&
  typeof (DeviceOrientationEvent as unknown as PermissionRequester)
    .requestPermission === "function";

/**
 * Requests Motion & Orientation access synchronously inside a user gesture
 * so Safari shows the permission dialog instead of silently rejecting.
 */
export const requestMotionOrientationPermission = (): Promise<
  "granted" | "denied"
> => {
  if (!supportsMotionPermissionRequest()) {
    return Promise.resolve("granted");
  }
  const req = (DeviceOrientationEvent as unknown as PermissionRequester)
    .requestPermission;
  if (!req) return Promise.resolve("granted");
  try {
    return req().catch(() => "denied");
  } catch {
    return Promise.resolve("denied");
  }
};

/**
 * Compass-permission prompt. Rendered as an absolutely-positioned
 * overlay inside `<BaseMap>`. Visible on iOS/iPadOS browsers while
 * Motion & Orientation permission has not been granted.
 */
interface CompassControlProps {
  sx?: Record<string, unknown>;
}

const CompassControl = ({ sx }: CompassControlProps = {}) => {
  const { compassPermission, setCompassPermission } = useContext(AppContext);
  const handleClick = useCallback(() => {
    requestMotionOrientationPermission().then((r) => {
      setCompassPermission(r);
    });
  }, [setCompassPermission]);

  if (!supportsMotionPermissionRequest() || compassPermission === "granted") {
    return null;
  }

  return (
    <Box
      role="button"
      tabIndex={0}
      aria-label="Enable compass direction"
      sx={
        sx
          ? ({ ...compassControlSx, ...sx } as SxProps<Theme>)
          : compassControlSx
      }
      onClick={handleClick}
    >
      <ExploreIcon sx={{ p: "3px", color: "black" }} />
    </Box>
  );
};

export default CompassControl;

const compassControlSx: SxProps<Theme> = {
  position: "absolute",
  // Stacks above CenterControl (bottom: 40, height: 32) with a 5 px gap.
  bottom: 77,
  right: 5,
  width: 32,
  height: 32,
  background: "white",
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  cursor: "pointer",
  borderRadius: "2px",
  boxShadow: "0 1px 5px rgba(0,0,0,0.4)",
  zIndex: 2,
};
