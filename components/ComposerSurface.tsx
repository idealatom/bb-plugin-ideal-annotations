import { useEffect, useRef } from "react";
import {
  experimental_useAppPanel as useAppPanel,
  experimental_usePanelTabs as usePanelTabs,
  useComposer,
} from "@get-bb/plugin-sdk/app";
import { registerSurface, type Surface } from "@/lib/app-host";

/** Draws nothing: marks where in the page its composer is; see `surfaceOf`. */
export function ComposerSurface() {
  const marker = useRef<HTMLSpanElement>(null);
  const composer = useComposer();
  const panel = useAppPanel();
  const tabs = usePanelTabs();
  const surface = useRef<Surface>(null);

  useEffect(() => {
    surface.current = { marker: marker.current!, composer, panel, tabs };
    return registerSurface(surface.current);
  }, [composer, panel, tabs]);

  return <span ref={marker} hidden />;
}
