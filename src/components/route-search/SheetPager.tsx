import {
  useContext,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import SwipeableViews from "react-swipeable-views";
import { Box } from "@mui/material";
import AppContext from "../../context/AppContext";

interface SheetPagerProps {
  list: ReactElement;
  /** Slides in from the right while set; must have a key per itinerary. */
  detail: ReactElement | null;
  onBack: () => void;
}

/** List and detail as two pages of one sheet: swipe right on the detail to go back. */
const SheetPager = ({ list, detail, onBack }: SheetPagerProps) => {
  const { reduceMotion } = useContext(AppContext);
  const isOpen = detail !== null;
  const [wasOpen, setWasOpen] = useState(isOpen);
  const [isSliding, setIsSliding] = useState(false);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    setIsSliding(!reduceMotion);
  }

  // Keeps the detail on screen while it slides out.
  const lastDetailRef = useRef(detail);
  if (detail) lastDetailRef.current = detail;
  const detailPage = detail ?? (isSliding ? lastDetailRef.current : null);

  return (
    <Box sx={{ flex: 1, minHeight: 0 }}>
      <SwipeableViews
        index={isOpen ? 1 : 0}
        disabled={!isOpen}
        animateTransitions={!reduceMotion}
        onChangeIndex={onBack}
        onSwitching={() => setIsSliding(true)}
        onTransitionEnd={() => setIsSliding(false)}
        style={fullHeight}
        containerStyle={fullHeight}
        slideStyle={slideStyle}
      >
        {[
          <Box
            key="list"
            sx={{ height: "100%" }}
            // Off-screen rows must not take focus. React 18 has no inert prop type.
            {...(isOpen && { inert: "" })}
          >
            {list}
          </Box>,
          ...(detailPage
            ? [
                <Box key={`detail-${detailPage.key}`} sx={{ height: "100%" }}>
                  {detailPage}
                </Box>,
              ]
            : []),
        ]}
      </SwipeableViews>
    </Box>
  );
};

export default SheetPager;

const fullHeight: CSSProperties = { height: "100%" };

const slideStyle: CSSProperties = { height: "100%", overflow: "hidden" };
