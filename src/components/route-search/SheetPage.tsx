import { useContext, useEffect, useRef, type ReactNode } from "react";
import { Box, SxProps, Theme } from "@mui/material";
import SheetDragContext from "./SheetDragContext";

interface SheetPageProps {
  /** Stays visible when the sheet is minimized and can be dragged to resize it. */
  header: ReactNode;
  /** Use "pan-x" when the header itself scrolls horizontally. */
  headerTouchAction?: "none" | "pan-x";
  children: ReactNode;
}

const SheetPage = ({
  header,
  headerTouchAction = "none",
  children,
}: SheetPageProps) => {
  const { bindHeaderTouch, headerProps, isContentHidden } =
    useContext(SheetDragContext);
  const headerRef = useRef<HTMLDivElement | null>(null);

  useEffect(
    () => (headerRef.current ? bindHeaderTouch(headerRef.current) : undefined),
    [bindHeaderTouch]
  );

  return (
    <Box sx={pageSx}>
      <Box
        ref={headerRef}
        {...headerProps}
        sx={{
          flexShrink: 0,
          touchAction: headerTouchAction,
          cursor: "grab",
          userSelect: "none",
          "&:active": {
            cursor: "grabbing",
          },
        }}
      >
        {header}
      </Box>

      {/* Keep content mounted but hidden when minimized so scroll/ETAs preserve */}
      <Box
        sx={{
          ...contentSx,
          visibility: isContentHidden ? "hidden" : "visible",
        }}
      >
        {children}
      </Box>
    </Box>
  );
};

export default SheetPage;

const pageSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  height: "100%",
};

const contentSx: SxProps<Theme> = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};
