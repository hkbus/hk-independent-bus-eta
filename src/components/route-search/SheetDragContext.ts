import { createContext, type HTMLAttributes } from "react";

interface SheetDrag {
  /** Attaches the touch listeners that turn a header drag into a sheet drag. */
  bindHeaderTouch: (el: HTMLElement) => () => void;
  headerProps: HTMLAttributes<HTMLDivElement>;
  isContentHidden: boolean;
}

/** Lets a SheetPage header drag the DraggableSheet around it. */
const SheetDragContext = createContext({} as SheetDrag);

export default SheetDragContext;
